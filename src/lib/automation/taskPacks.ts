import {
  AUTOMATION_DESIGNER_LOOP_TASK_PACKS,
  bindAutomationRecipeParameters,
} from './recipes';
import type {
  AutomationDesignerLoopTaskPack,
  AutomationRecipeParameter,
  AutomationRecipeVariables,
  AutomationTaskPackCommand,
  AutomationTaskPackDocument,
} from './recipes';

export type AutomationTaskPackOutputFormat = 'command' | 'json' | 'markdown';

export interface AutomationTaskPackSummary {
  command: AutomationDesignerLoopTaskPack['command']['command'];
  document: AutomationTaskPackDocument;
  handoffChecks: string[];
  id: string;
  loop: AutomationDesignerLoopTaskPack['loop'];
  parameterIds: string[];
  recipeId: string;
  task: string;
  title: string;
  variantCount: number;
}

export interface AutomationTaskPackAgentHandoff {
  commandJson: string;
  customizations?: AutomationTaskPackOverrides;
  nextSteps: string[];
  summary: AutomationTaskPackSummary;
  validationCommand: string;
  visibleFallback: {
    agentCommandAttribute: 'data-automation-agent-command';
    resultAttribute: 'data-automation-agent-command-result';
    runButtonLabel: 'Run Agent Command';
    runReportAttribute: 'data-automation-run-report';
    textareaLabel: 'Automation agent command';
  };
}

export interface AutomationTaskPackBundleFile {
  content: string;
  path: 'README.md' | 'agent-command.json' | 'handoff.json' | 'handoff.md' | 'validation.json';
}

export interface AutomationTaskPackBundle {
  files: AutomationTaskPackBundleFile[];
  summary: {
    fileCount: number;
    recipeId: string;
    taskPackId: string;
    title: string;
  };
}

export interface AutomationTaskPackIndex {
  packs: AutomationTaskPackSummary[];
  usage: {
    bundle: string;
    config: string;
    emitCommand: string;
    inspect: string;
    list: string;
    validateCommand: string;
  };
}

export interface AutomationTaskPackJobOverride {
  index: number;
  variables: AutomationRecipeVariables;
}

export interface AutomationTaskPackOverrides {
  jobs?: AutomationTaskPackJobOverride[];
  variables?: AutomationRecipeVariables;
}

export interface AutomationTaskPackConfig {
  bundleDir?: string;
  format?: AutomationTaskPackOutputFormat;
  id: string;
  jobs?: AutomationTaskPackJobOverride[];
  outPath?: string;
  variables?: AutomationRecipeVariables;
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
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

function automationJobOverridesFromUnknown(value: unknown, errors: string[]): AutomationTaskPackJobOverride[] | undefined {
  if (value === undefined) {
    return undefined;
  }

  if (!Array.isArray(value)) {
    errors.push('jobs must be an array.');
    return undefined;
  }

  return value.map((item, index): AutomationTaskPackJobOverride => {
    const path = 'jobs[' + index.toString() + ']';

    if (!isRecord(item)) {
      errors.push(path + ' must be an object.');
      return { index: 0, variables: {} };
    }

    if (typeof item.index !== 'number' || !Number.isInteger(item.index) || item.index < 0) {
      errors.push(path + '.index must be a zero-based non-negative integer.');
    }

    return {
      index: typeof item.index === 'number' && Number.isInteger(item.index) && item.index >= 0 ? item.index : 0,
      variables: automationVariablesFromUnknown(item.variables, path + '.variables', errors) ?? {},
    };
  });
}

export function automationTaskPackConfigFromUnknown(value: unknown): { config: AutomationTaskPackConfig | null; errors: string[] } {
  const errors: string[] = [];

  if (!isRecord(value)) {
    return { config: null, errors: ['Task-pack config must be an object.'] };
  }

  const id = typeof value.id === 'string' && value.id.trim().length > 0
    ? value.id.trim()
    : typeof value.taskPackId === 'string' && value.taskPackId.trim().length > 0
      ? value.taskPackId.trim()
      : null;

  if (!id) {
    errors.push('id or taskPackId must be a non-empty string.');
  }

  const format = value.format === undefined
    ? undefined
    : value.format === 'json' || value.format === 'markdown' || value.format === 'command'
      ? value.format
      : null;

  if (format === null) {
    errors.push('format must be json, markdown, or command when provided.');
  }

  const outPath = value.outPath === undefined && value.out === undefined
    ? undefined
    : typeof (value.outPath ?? value.out) === 'string' && String(value.outPath ?? value.out).trim().length > 0
      ? String(value.outPath ?? value.out).trim()
      : null;

  if (outPath === null) {
    errors.push('out or outPath must be a non-empty string when provided.');
  }

  const bundleDir = value.bundleDir === undefined && value.bundle === undefined
    ? undefined
    : typeof (value.bundleDir ?? value.bundle) === 'string' && String(value.bundleDir ?? value.bundle).trim().length > 0
      ? String(value.bundleDir ?? value.bundle).trim()
      : null;

  if (bundleDir === null) {
    errors.push('bundle or bundleDir must be a non-empty string when provided.');
  }

  const variables = automationVariablesFromUnknown(value.variables, 'variables', errors);
  const jobs = automationJobOverridesFromUnknown(value.jobs, errors);

  if (errors.length > 0 || !id || format === null || outPath === null || bundleDir === null) {
    return { config: null, errors };
  }

  return {
    config: {
      ...(format === undefined ? {} : { format }),
      ...(bundleDir === undefined ? {} : { bundleDir }),
      id,
      ...(jobs === undefined ? {} : { jobs }),
      ...(outPath === undefined ? {} : { outPath }),
      ...(variables === undefined ? {} : { variables }),
    },
    errors,
  };
}

function taskPackParameters(pack: AutomationDesignerLoopTaskPack): AutomationRecipeParameter[] {
  return pack.command.payload.json.parameters ?? [];
}

export function automationTaskPackVariantCount(pack: AutomationDesignerLoopTaskPack): number {
  return pack.command.command === 'create-and-run-recipe-json-variants'
    ? pack.command.payload.jobs.length
    : 1;
}

export function automationTaskPackSummary(pack: AutomationDesignerLoopTaskPack): AutomationTaskPackSummary {
  return {
    command: pack.command.command,
    document: cloneJson(pack.command.payload.document),
    handoffChecks: [...pack.handoffChecks],
    id: pack.id,
    loop: pack.loop,
    parameterIds: taskPackParameters(pack).map((parameter) => parameter.id),
    recipeId: pack.command.payload.json.id,
    task: pack.task,
    title: pack.title,
    variantCount: automationTaskPackVariantCount(pack),
  };
}

export function findAutomationTaskPack(id: string): AutomationDesignerLoopTaskPack | null {
  const normalizedId = id.trim();

  return AUTOMATION_DESIGNER_LOOP_TASK_PACKS.find((pack) => pack.id === normalizedId) ?? null;
}

export function automationTaskPackIndex(): AutomationTaskPackIndex {
  return {
    packs: AUTOMATION_DESIGNER_LOOP_TASK_PACKS.map(automationTaskPackSummary),
    usage: {
      bundle: 'npm run automation:task-pack -- --config ./task-pack.config.json --bundle-dir ./automation-handoff',
      config: 'npm run automation:task-pack -- --config ./task-pack.config.json',
      list: 'npm run automation:task-pack -- --list',
      inspect: 'npm run automation:task-pack -- --id <task-pack-id>',
      emitCommand: 'npm run automation:task-pack -- --id <task-pack-id> --set headline="Launch Friday" --format command --out ./agent-command.json',
      validateCommand: 'npm run automation:validate -- --command ./agent-command.json',
    },
  };
}

function automationVariablesEntries(variables: AutomationRecipeVariables | undefined): Array<[string, AutomationRecipeVariables[string]]> {
  return Object.entries(variables ?? {});
}

function assertKnownParameterIds(pack: AutomationDesignerLoopTaskPack, overrides: AutomationTaskPackOverrides): void {
  const allowedIds = new Set(taskPackParameters(pack).map((parameter) => parameter.id));
  const unknownIds = new Set<string>();

  automationVariablesEntries(overrides.variables).forEach(([key]) => {
    if (!allowedIds.has(key)) {
      unknownIds.add(key);
    }
  });
  overrides.jobs?.forEach((job) => {
    automationVariablesEntries(job.variables).forEach(([key]) => {
      if (!allowedIds.has(key)) {
        unknownIds.add(key);
      }
    });
  });

  if (unknownIds.size > 0) {
    throw new Error('Unknown task-pack parameter: ' + Array.from(unknownIds).sort((a, b) => a.localeCompare(b)).join(', '));
  }
}

function assertResolvedVariables(pack: AutomationDesignerLoopTaskPack, variables: AutomationRecipeVariables): void {
  bindAutomationRecipeParameters(pack.command.payload.json, variables);
}

export function automationTaskPackCommandWithOverrides(
  pack: AutomationDesignerLoopTaskPack,
  overrides: AutomationTaskPackOverrides = {},
): AutomationTaskPackCommand {
  assertKnownParameterIds(pack, overrides);

  const command = cloneJson(pack.command);
  const globalVariables = overrides.variables ?? {};
  const jobOverrides = overrides.jobs ?? [];

  if (command.command === 'create-and-run-recipe-json') {
    if (jobOverrides.length > 0) {
      throw new Error('Variant job overrides require a variant task pack.');
    }

    command.payload.variables = {
      ...(command.payload.variables ?? {}),
      ...globalVariables,
    };
    assertResolvedVariables(pack, command.payload.variables);

    return command;
  }

  command.payload.jobs = command.payload.jobs.map((job) => ({
    ...job,
    variables: {
      ...job.variables,
      ...globalVariables,
    },
  }));

  jobOverrides.forEach((override) => {
    const job = command.payload.jobs[override.index];

    if (!job) {
      throw new Error('Variant job index ' + override.index.toString() + ' does not exist.');
    }

    job.variables = {
      ...job.variables,
      ...override.variables,
    };
  });

  command.payload.jobs.forEach((job) => {
    assertResolvedVariables(pack, job.variables);
  });

  return command;
}

export function automationTaskPackAgentHandoff(
  pack: AutomationDesignerLoopTaskPack,
  overrides: AutomationTaskPackOverrides = {},
): AutomationTaskPackAgentHandoff {
  const command = automationTaskPackCommandWithOverrides(pack, overrides);

  return {
    commandJson: JSON.stringify(command, null, 2),
    ...(Object.keys(overrides.variables ?? {}).length > 0 || (overrides.jobs?.length ?? 0) > 0
      ? { customizations: cloneJson(overrides) }
      : {}),
    nextSteps: [
      'Validate the emitted command before browser execution.',
      'Open GIMPshop Web and prefer window.gimpshopAutomation.runTaskPackById("' + pack.id + '") when page globals are visible.',
      'If page globals are hidden, paste the command JSON into the visible Automation agent command textarea and click Run Agent Command.',
      'Wait for data-automation-run-report="ready", then copy or download the Run Report for handoff.',
    ],
    summary: automationTaskPackSummary(pack),
    validationCommand: 'npm run automation:validate -- --command ./agent-command.json',
    visibleFallback: {
      agentCommandAttribute: 'data-automation-agent-command',
      resultAttribute: 'data-automation-agent-command-result',
      runButtonLabel: 'Run Agent Command',
      runReportAttribute: 'data-automation-run-report',
      textareaLabel: 'Automation agent command',
    },
  };
}

export function automationTaskPackHandoffMarkdown(handoff: AutomationTaskPackAgentHandoff): string {
  const summary = handoff.summary;

  return [
    '# ' + summary.title,
    '',
    summary.task,
    '',
    '- Task pack id: ' + summary.id,
    '- Recipe id: ' + summary.recipeId,
    '- Loop: ' + summary.loop,
    '- Command: ' + summary.command,
    '- Canvas: ' + summary.document.width.toString() + 'x' + summary.document.height.toString() + ' (' + summary.document.name + ')',
    '- Variants: ' + summary.variantCount.toString(),
    '- Parameters: ' + (summary.parameterIds.length > 0 ? summary.parameterIds.join(', ') : 'none'),
    '',
    '## Handoff Checks',
    '',
    summary.handoffChecks.map((check) => '- ' + check).join('\n'),
    '',
    '## Agent Steps',
    '',
    handoff.nextSteps.map((step, index) => (index + 1).toString() + '. ' + step).join('\n'),
    '',
    '## Command JSON',
    '',
    '~~~json',
    handoff.commandJson,
    '~~~',
  ].join('\n');
}

export function automationTaskPackBundle(
  handoff: AutomationTaskPackAgentHandoff,
  validationReport: unknown,
): AutomationTaskPackBundle {
  const readme = [
    '# ' + handoff.summary.title + ' Automation Bundle',
    '',
    handoff.summary.task,
    '',
    '## Files',
    '',
    '- agent-command.json: paste this into the visible Automation agent command textarea, or run the equivalent browser API command.',
    '- handoff.md: human-readable task brief, handoff checks, and command JSON.',
    '- handoff.json: machine-readable summary and visible fallback instructions.',
    '- validation.json: local validation report for agent-command.json.',
    '',
    '## Browser Run',
    '',
    '1. Open GIMPshop Web.',
    '2. Paste agent-command.json into the textarea labeled Automation agent command.',
    '3. Click Run Agent Command.',
    '4. Wait for data-automation-run-report="ready" before copying or downloading the Run Report.',
  ].join('\n');
  const files: AutomationTaskPackBundleFile[] = [
    { path: 'README.md', content: readme },
    { path: 'agent-command.json', content: handoff.commandJson },
    { path: 'handoff.json', content: JSON.stringify(handoff, null, 2) },
    { path: 'handoff.md', content: automationTaskPackHandoffMarkdown(handoff) },
    { path: 'validation.json', content: JSON.stringify(validationReport, null, 2) },
  ];

  return {
    files,
    summary: {
      fileCount: files.length,
      recipeId: handoff.summary.recipeId,
      taskPackId: handoff.summary.id,
      title: handoff.summary.title,
    },
  };
}
