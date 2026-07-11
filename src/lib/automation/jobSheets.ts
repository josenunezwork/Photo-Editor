import {
  automationTaskPackAgentHandoff,
  automationTaskPackBundle,
  findAutomationTaskPack,
  type AutomationTaskPackBundle,
  type AutomationTaskPackJobOverride,
} from './taskPacks';
import { validateAutomationCommandText, type AutomationValidationReport } from './validation';
import type { AutomationRecipeVariables } from './recipes';

export interface AutomationJobSheetJob {
  bundleDir?: string;
  id: string;
  jobs?: AutomationTaskPackJobOverride[];
  label?: string;
  notes?: string[];
  taskPackId: string;
  variables?: AutomationRecipeVariables;
}

export interface AutomationJobSheet {
  description?: string;
  jobs: AutomationJobSheetJob[];
  outputDir?: string;
  title: string;
}

export interface AutomationJobSheetBundleResult {
  bundle: AutomationTaskPackBundle;
  bundleDir: string;
  commandValidation: AutomationValidationReport;
  job: AutomationJobSheetJob;
}

export interface AutomationJobSheetRun {
  bundles: AutomationJobSheetBundleResult[];
  errors: string[];
  manifest: {
    bundleCount: number;
    jobCount: number;
    jobs: Array<{
      bundleDir: string;
      id: string;
      recipeId: string;
      taskPackId: string;
      title: string;
      validationOk: boolean;
      variantCount: number;
    }>;
    title: string;
  };
  ok: boolean;
}

export interface AutomationJobSheetIndex {
  example: AutomationJobSheet;
  schema: typeof AUTOMATION_JOB_SHEET_SCHEMA;
  usage: {
    emitBundles: string;
    validateGeneratedCommand: string;
    validateSheet: string;
  };
}

export const AUTOMATION_JOB_SHEET_SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'GIMPshop Automation Job Sheet',
  description: 'A compact queue of designer-loop task-pack jobs that can emit one validated handoff bundle per row.',
  type: 'object',
  additionalProperties: false,
  required: ['jobs'],
  properties: {
    title: { type: 'string', minLength: 1 },
    description: { type: 'string', minLength: 1 },
    outputDir: { type: 'string', minLength: 1 },
    outDir: { type: 'string', minLength: 1 },
    jobs: {
      type: 'array',
      minItems: 1,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'taskPackId'],
        properties: {
          id: { type: 'string', minLength: 1 },
          name: { type: 'string', minLength: 1 },
          label: { type: 'string', minLength: 1 },
          taskPackId: { type: 'string', minLength: 1 },
          taskPack: { type: 'string', minLength: 1 },
          packId: { type: 'string', minLength: 1 },
          bundle: { type: 'string', minLength: 1 },
          bundleDir: { type: 'string', minLength: 1 },
          variables: {
            type: 'object',
            additionalProperties: {
              type: ['boolean', 'number', 'string'],
            },
          },
          variants: {
            type: 'array',
            items: { $ref: '#/$defs/variantOverride' },
          },
          jobs: {
            type: 'array',
            items: { $ref: '#/$defs/variantOverride' },
          },
          variantOverrides: {
            type: 'array',
            items: { $ref: '#/$defs/variantOverride' },
          },
          notes: {
            type: 'array',
            items: { type: 'string', minLength: 1 },
          },
        },
      },
    },
  },
  $defs: {
    variantOverride: {
      type: 'object',
      additionalProperties: false,
      required: ['index', 'variables'],
      properties: {
        index: { type: 'integer', minimum: 0 },
        variables: {
          type: 'object',
          additionalProperties: {
            type: ['boolean', 'number', 'string'],
          },
        },
      },
    },
  },
} as const;

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function nonEmptyString(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

function automationVariablesFromUnknown(value: unknown, path: string, errors: string[]): AutomationRecipeVariables | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!isRecord(value)) {
    errors.push(path + ' must be an object.');
    return undefined;
  }

  const variables: AutomationRecipeVariables = {};

  Object.entries(value).forEach(([key, item]) => {
    if (typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean') {
      variables[key] = item;
      return;
    }

    errors.push(path + '.' + key + ' must be a string, number, or boolean.');
  });

  return variables;
}

function automationJobOverridesFromUnknown(value: unknown, path: string, errors: string[]): AutomationTaskPackJobOverride[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    errors.push(path + ' must be an array.');
    return undefined;
  }

  return value.map((item, index): AutomationTaskPackJobOverride => {
    const itemPath = path + '[' + index.toString() + ']';

    if (!isRecord(item)) {
      errors.push(itemPath + ' must be an object.');
      return { index: 0, variables: {} };
    }

    if (typeof item.index !== 'number' || !Number.isInteger(item.index) || item.index < 0) {
      errors.push(itemPath + '.index must be a zero-based non-negative integer.');
    }

    return {
      index: typeof item.index === 'number' && Number.isInteger(item.index) && item.index >= 0 ? item.index : 0,
      variables: automationVariablesFromUnknown(item.variables, itemPath + '.variables', errors) ?? {},
    };
  });
}

function notesFromUnknown(value: unknown, path: string, errors: string[]): string[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    errors.push(path + ' must be an array of strings.');
    return undefined;
  }

  const notes: string[] = [];

  value.forEach((item, index) => {
    if (typeof item === 'string' && item.trim().length > 0) {
      notes.push(item.trim());
      return;
    }

    errors.push(path + '[' + index.toString() + '] must be a non-empty string.');
  });

  return notes;
}

function safeBundleDirFromUnknown(value: unknown, path: string, errors: string[]): string | undefined {
  if (value === undefined) {
    return undefined;
  }

  const bundleDir = nonEmptyString(value);

  if (!bundleDir) {
    errors.push(path + ' must be a non-empty string when provided.');
    return undefined;
  }

  if (bundleDir.startsWith('/') || bundleDir.includes('..') || bundleDir.includes('\\')) {
    errors.push(path + ' must be a relative folder name without .. segments.');
    return undefined;
  }

  return bundleDir;
}

function slugify(value: string): string {
  const slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  return slug.length > 0 ? slug : 'job';
}

function uniqueBundleDir(job: AutomationJobSheetJob, index: number, used: Set<string>): string {
  const base = job.bundleDir ?? slugify(job.id || 'job-' + (index + 1).toString());
  let candidate = base;
  let suffix = 2;

  while (used.has(candidate)) {
    candidate = base + '-' + suffix.toString();
    suffix += 1;
  }

  used.add(candidate);
  return candidate;
}

export function automationJobSheetExample(): AutomationJobSheet {
  return {
    title: 'Weekly launch creative queue',
    description: 'One compact queue for recurring campaign proofs across social, thumbnail, and client handoff loops.',
    outputDir: './automation-handoff-queue',
    jobs: [
      {
        id: 'social-launch',
        label: 'Launch social variants',
        taskPackId: 'social-launch-variant-pack',
        variables: { accent: '#14b8a6' },
        jobs: [
          { index: 1, variables: { headline: 'Try It Today', suffix: 'try-it-today-teal' } },
        ],
        notes: ['Paste agent-command.json into the visible Automation agent command inbox.'],
      },
      {
        id: 'thumbnail-ab',
        label: 'Course thumbnail A/B',
        taskPackId: 'thumbnail-ab-test-pack',
        variables: { title: 'Design Faster', accent: '#facc15' },
      },
    ],
  };
}

export function automationJobSheetIndex(): AutomationJobSheetIndex {
  return {
    example: automationJobSheetExample(),
    schema: AUTOMATION_JOB_SHEET_SCHEMA,
    usage: {
      emitBundles: 'npm run automation:job-sheet -- --config ./automation-job-sheet.json --out-dir ./automation-handoff-queue',
      validateGeneratedCommand: 'npm run automation:validate -- --command ./automation-handoff-queue/social-launch/agent-command.json',
      validateSheet: 'npm run automation:validate -- --job-sheet ./automation-job-sheet.json',
    },
  };
}

export function automationJobSheetFromUnknown(value: unknown): { errors: string[]; sheet: AutomationJobSheet | null } {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return { errors: ['Automation job sheet must be an object.'], sheet: null };
  }

  const title = nonEmptyString(value.title) ?? 'Automation job sheet';
  const outputDir = safeBundleDirFromUnknown(value.outputDir ?? value.outDir, 'outputDir', errors);

  if (value.jobs === undefined) {
    errors.push('jobs must be a non-empty array.');
  } else if (!Array.isArray(value.jobs) || value.jobs.length === 0) {
    errors.push('jobs must be a non-empty array.');
  }

  const jobs = Array.isArray(value.jobs)
    ? value.jobs.map((item, index): AutomationJobSheetJob => {
      const path = 'jobs[' + index.toString() + ']';

      if (!isRecord(item)) {
        errors.push(path + ' must be an object.');
        return { id: 'job-' + (index + 1).toString(), taskPackId: '' };
      }

      const id = nonEmptyString(item.id) ?? nonEmptyString(item.name);
      const taskPackId = nonEmptyString(item.taskPackId) ?? nonEmptyString(item.taskPack) ?? nonEmptyString(item.packId);

      if (!id) {
        errors.push(path + '.id must be a non-empty string.');
      }

      if (!taskPackId) {
        errors.push(path + '.taskPackId must be a non-empty string.');
      }

      const variantOverrides = item.variantOverrides ?? item.variants ?? item.jobs;
      const bundleDir = safeBundleDirFromUnknown(item.bundleDir ?? item.bundle, path + '.bundleDir', errors);
      const jobOverrides = automationJobOverridesFromUnknown(variantOverrides, path + '.variantOverrides', errors);
      const label = nonEmptyString(item.label);
      const notes = notesFromUnknown(item.notes, path + '.notes', errors);
      const variables = automationVariablesFromUnknown(item.variables, path + '.variables', errors);

      return {
        ...(bundleDir === undefined ? {} : { bundleDir }),
        id: id ?? 'job-' + (index + 1).toString(),
        ...(jobOverrides === undefined ? {} : { jobs: jobOverrides }),
        ...(label === null ? {} : { label }),
        ...(notes === undefined ? {} : { notes }),
        taskPackId: taskPackId ?? '',
        ...(variables === undefined ? {} : { variables }),
      };
    })
    : [];

  if (errors.length > 0) {
    return { errors, sheet: null };
  }

  return {
    errors,
    sheet: {
      ...(nonEmptyString(value.description) === null ? {} : { description: nonEmptyString(value.description) ?? undefined }),
      jobs,
      ...(outputDir === undefined ? {} : { outputDir }),
      title,
    },
  };
}

export function automationJobSheetRun(sheet: AutomationJobSheet): AutomationJobSheetRun {
  const bundles: AutomationJobSheetBundleResult[] = [];
  const errors: string[] = [];
  const usedBundleDirs = new Set<string>();

  sheet.jobs.forEach((job, index) => {
    const pack = findAutomationTaskPack(job.taskPackId);
    const bundleDir = uniqueBundleDir(job, index, usedBundleDirs);

    if (!pack) {
      errors.push(job.id + ': unknown task pack id "' + job.taskPackId + '".');
      return;
    }

    try {
      const handoff = automationTaskPackAgentHandoff(pack, {
        jobs: job.jobs,
        variables: job.variables,
      });
      const commandValidation = validateAutomationCommandText(handoff.commandJson);

      if (!commandValidation.ok) {
        errors.push(job.id + ': generated command is invalid: ' + commandValidation.errors.join('; '));
      }

      bundles.push({
        bundle: automationTaskPackBundle(handoff, commandValidation),
        bundleDir,
        commandValidation,
        job: cloneJson(job),
      });
    } catch (error) {
      errors.push(job.id + ': ' + (error instanceof Error ? error.message : 'Automation job could not be built.'));
    }
  });

  return {
    bundles,
    errors,
    manifest: {
      bundleCount: bundles.length,
      jobCount: sheet.jobs.length,
      jobs: bundles.map((bundle) => ({
        bundleDir: bundle.bundleDir,
        id: bundle.job.id,
        recipeId: bundle.bundle.summary.recipeId,
        taskPackId: bundle.bundle.summary.taskPackId,
        title: bundle.bundle.summary.title,
        validationOk: bundle.commandValidation.ok,
        variantCount: bundle.commandValidation.variantCount ?? 1,
      })),
      title: sheet.title,
    },
    ok: errors.length === 0,
  };
}

export function automationJobSheetReadme(sheet: AutomationJobSheet, run: AutomationJobSheetRun): string {
  return [
    '# ' + sheet.title,
    '',
    sheet.description ?? 'Validated GIMPshop Web automation handoff bundles for repeatable designer loops.',
    '',
    '- Jobs: ' + run.manifest.jobCount.toString(),
    '- Bundles: ' + run.manifest.bundleCount.toString(),
    '- Status: ' + (run.ok ? 'ready' : 'needs attention'),
    '',
    '## Bundles',
    '',
    run.manifest.jobs.map((job) => '- ' + job.bundleDir + ': ' + job.title + ' (' + job.variantCount.toString() + ' variant' + (job.variantCount === 1 ? '' : 's') + ')').join('\n'),
    '',
    '## Run Each Job',
    '',
    '1. Open a bundle folder.',
    '2. Paste agent-command.json into the visible Automation agent command textarea.',
    '3. Click Run Agent Command.',
    '4. Wait for data-automation-run-report="ready", then copy or download the Run Report.',
  ].join('\n');
}
