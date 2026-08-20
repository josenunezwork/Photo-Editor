import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import {
  automationTaskPackAgentHandoff,
  automationTaskPackBundle,
  automationTaskPackConfigFromUnknown,
  automationTaskPackHandoffMarkdown,
  automationTaskPackIndex,
  findAutomationTaskPack,
  type AutomationTaskPackConfig,
  type AutomationTaskPackJobOverride,
  type AutomationTaskPackOutputFormat,
} from '../src/lib/automation/recipe/taskPacks';
import { validateAutomationCommandText } from '../src/lib/automation/recipe/validation';
import type { AutomationRecipeVariables } from '../src/lib/automation/recipe/recipeTypes';

interface ParsedArgs {
  bundleDir?: string;
  configPath?: string;
  format?: AutomationTaskPackOutputFormat;
  help: boolean;
  id?: string;
  jobOverrides: AutomationTaskPackJobOverride[];
  list: boolean;
  outPath?: string;
  variables: AutomationRecipeVariables;
}

interface RunResult {
  bundleDir?: string;
  text: string;
  outPath?: string;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:task-pack -- --list',
    '  npm run automation:task-pack -- --config ./task-pack.config.json',
    '  npm run automation:task-pack -- --config ./task-pack.config.json --bundle-dir ./automation-handoff',
    '  npm run automation:task-pack -- --id social-launch-variant-pack',
    '  npm run automation:task-pack -- --id social-launch-variant-pack --set accent=#facc15',
    '  npm run automation:task-pack -- --id social-launch-variant-pack --job 1:headline="Waitlist Open"',
    '  npm run automation:task-pack -- --id social-launch-variant-pack --format markdown',
    '  npm run automation:task-pack -- --id social-launch-variant-pack --set accent=#facc15 --format command --out ./agent-command.json',
    '',
    'Formats:',
    '  json      Machine-readable handoff with summary, commandJson, validation command, and visible fallback hints.',
    '  markdown  Human-readable handoff with embedded command JSON.',
    '  command   Raw visible Agent Command JSON only.',
  ].join('\n');
}

function parseAssignment(value: string | undefined, label: string): { key: string; value: string } {
  if (!value) {
    throw new Error(label + ' requires key=value.');
  }

  const separatorIndex = value.indexOf('=');

  if (separatorIndex <= 0) {
    throw new Error(label + ' requires key=value.');
  }

  const key = value.slice(0, separatorIndex).trim();
  const assignedValue = value.slice(separatorIndex + 1);

  if (key.length === 0) {
    throw new Error(label + ' requires a non-empty key.');
  }

  return { key, value: assignedValue };
}

function parseJobOverride(value: string | undefined): AutomationTaskPackJobOverride {
  if (!value) {
    throw new Error('--job requires index:key=value.');
  }

  const separatorIndex = value.indexOf(':');

  if (separatorIndex <= 0) {
    throw new Error('--job requires index:key=value.');
  }

  const index = Number.parseInt(value.slice(0, separatorIndex), 10);

  if (!Number.isInteger(index) || index < 0) {
    throw new Error('--job index must be a zero-based non-negative integer.');
  }

  const assignment = parseAssignment(value.slice(separatorIndex + 1), '--job');

  return { index, variables: { [assignment.key]: assignment.value } };
}

function parseFormat(value: string | undefined): AutomationTaskPackOutputFormat {
  if (value === 'json' || value === 'markdown' || value === 'command') {
    return value;
  }

  throw new Error('--format must be json, markdown, or command.');
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = { help: false, jobOverrides: [], list: false, variables: {} };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--list') {
      parsed.list = true;
    } else if (arg === '--config') {
      parsed.configPath = argv[index + 1];
      index += 1;
    } else if (arg === '--bundle-dir') {
      parsed.bundleDir = argv[index + 1];
      index += 1;
    } else if (arg === '--id') {
      parsed.id = argv[index + 1];
      index += 1;
    } else if (arg === '--format') {
      parsed.format = parseFormat(argv[index + 1]);
      index += 1;
    } else if (arg === '--out') {
      parsed.outPath = argv[index + 1];
      index += 1;
    } else if (arg === '--set') {
      const assignment = parseAssignment(argv[index + 1], '--set');

      parsed.variables[assignment.key] = assignment.value;
      index += 1;
    } else if (arg === '--job') {
      parsed.jobOverrides.push(parseJobOverride(argv[index + 1]));
      index += 1;
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }

  return parsed;
}

function readConfig(path: string | undefined): AutomationTaskPackConfig | null {
  if (!path) {
    return null;
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8'));
  } catch (error) {
    throw new Error(error instanceof Error ? 'Task-pack config could not be read: ' + error.message : 'Task-pack config could not be read.');
  }

  const result = automationTaskPackConfigFromUnknown(parsed);

  if (!result.config) {
    throw new Error('Task-pack config is invalid:\n' + result.errors.join('\n'));
  }

  return result.config;
}

function writeOutput(text: string, outPath: string | undefined): void {
  if (!outPath) {
    console.log(text);
    return;
  }

  const resolvedPath = resolve(process.cwd(), outPath);
  mkdirSync(dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, text + (text.endsWith('\n') ? '' : '\n'), 'utf8');
  console.log('Wrote ' + resolvedPath);
}

function writeBundle(bundleDir: string, text: string): void {
  const parsed = JSON.parse(text) as { files: Array<{ content: string; path: string }> };
  const resolvedDir = resolve(process.cwd(), bundleDir);

  mkdirSync(resolvedDir, { recursive: true });
  parsed.files.forEach((file) => {
    writeFileSync(resolve(resolvedDir, file.path), file.content + (file.content.endsWith('\n') ? '' : '\n'), 'utf8');
  });
  console.log(JSON.stringify({
    directory: resolvedDir,
    files: parsed.files.map((file) => file.path),
    ok: true,
  }, null, 2));
}

function run(): RunResult {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    return { text: usage() };
  }

  const config = readConfig(args.configPath);

  if (args.list) {
    if (args.id || config) {
      throw new Error('Use --list without --id or --config.');
    }

    return { outPath: args.outPath, text: JSON.stringify(automationTaskPackIndex(), null, 2) };
  }

  const id = args.id ?? config?.id;

  if (!id) {
    throw new Error('Choose --list, provide --id, or provide --config.\n' + usage());
  }

  const pack = findAutomationTaskPack(id);

  if (!pack) {
    throw new Error('Unknown task pack id: ' + id);
  }

  const format = args.format ?? config?.format ?? 'json';
  const outPath = args.outPath ?? config?.outPath;
  const bundleDir = args.bundleDir ?? config?.bundleDir;
  const handoff = automationTaskPackAgentHandoff(pack, {
    jobs: [...(config?.jobs ?? []), ...args.jobOverrides],
    variables: {
      ...(config?.variables ?? {}),
      ...args.variables,
    },
  });

  if (bundleDir) {
    const validationReport = validateAutomationCommandText(handoff.commandJson);
    const bundle = automationTaskPackBundle(handoff, validationReport);

    return { bundleDir, text: JSON.stringify(bundle, null, 2) };
  }

  if (format === 'command') {
    return { outPath, text: handoff.commandJson };
  }

  if (format === 'markdown') {
    return { outPath, text: automationTaskPackHandoffMarkdown(handoff) };
  }

  return { outPath, text: JSON.stringify(handoff, null, 2) };
}

try {
  const result = run();
  if (result.bundleDir) {
    writeBundle(result.bundleDir, result.text);
  } else {
    writeOutput(result.text, result.outPath);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Automation task-pack command failed.');
  process.exitCode = 1;
}
