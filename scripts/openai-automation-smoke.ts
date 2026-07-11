import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

import {
  isAutomationPhotoActionId,
  runOpenAiAutomationSmoke,
  type OpenAiAutomationSmokeMode,
} from '../src/lib/automation/openaiSmoke';
import type { AutomationPhotoActionId } from '../src/lib/automation/recipes';
import { imageContextFromPath } from './openai-automation-image';

interface ParsedArgs {
  expectedAction: AutomationPhotoActionId;
  help: boolean;
  imagePath?: string;
  instruction?: string;
  maxRounds?: number;
  mode: OpenAiAutomationSmokeMode;
  model?: string;
  outPath?: string;
}

interface CommandSummary {
  actionIds: string[];
  command: string;
  preview: string;
  stepTypes: string[];
}

interface ConsoleSmokeReport {
  commandCount: number;
  commands: CommandSummary[];
  errors: string[];
  expectedAction: AutomationPhotoActionId;
  imageContextIncluded: boolean;
  imageContextLabel: string;
  imageEditCommandCount: number;
  instruction: string;
  mode: OpenAiAutomationSmokeMode;
  model: string;
  ok: boolean;
  responseIds: string[];
  rounds: number;
  sourceImageName: string;
  toolCallCount: number;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:openai-smoke -- --mock',
    '  npm run automation:openai-smoke -- --mock --image ./sample.png',
    '  OPENAI_API_KEY=... npm run automation:openai-smoke -- --live',
    '  OPENAI_API_KEY=... npm run automation:openai-smoke -- --live --image ./sample.png --action denoise --instruction "Denoise the active image"',
    '',
    'Runs the OpenAI AI Edit harness smoke path and prints a JSON report.',
    '--mock uses a local fake Responses payload and never makes a network request.',
    '--live calls OpenAI with OPENAI_API_KEY and fails unless the returned tools include the expected photo action.',
    '--image attaches a local PNG, JPEG, or WebP file as Responses image context.',
  ].join('\n');
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function recipePayload(command: Record<string, unknown>): Record<string, unknown> | null {
  const payload = command.payload;

  if (!isRecord(payload)) {
    return null;
  }

  if (isRecord(payload.json)) {
    return payload.json;
  }

  return payload;
}

function commandSummary(commandJson: string): CommandSummary {
  try {
    const parsed = JSON.parse(commandJson) as unknown;

    if (!isRecord(parsed)) {
      return {
        actionIds: [],
        command: 'unknown',
        preview: commandJson.slice(0, 240),
        stepTypes: [],
      };
    }

    const recipe = recipePayload(parsed);
    const steps = Array.isArray(recipe?.steps) ? recipe.steps : [];

    return {
      actionIds: steps.flatMap((step) => (isRecord(step) && typeof step.action === 'string' ? [step.action] : [])),
      command: asString(parsed.command) || 'unknown',
      preview: commandJson.slice(0, 240),
      stepTypes: steps.flatMap((step) => (isRecord(step) && typeof step.type === 'string' ? [step.type] : [])),
    };
  } catch {
    return {
      actionIds: [],
      command: 'invalid-json',
      preview: commandJson.slice(0, 240),
      stepTypes: [],
    };
  }
}

function consoleReport(report: Awaited<ReturnType<typeof runOpenAiAutomationSmoke>>): ConsoleSmokeReport {
  return {
    commandCount: report.agentCommandJsons.length,
    commands: report.agentCommandJsons.map((commandJson) => commandSummary(commandJson)),
    errors: report.errors,
    expectedAction: report.expectedAction,
    imageContextIncluded: report.imageContextIncluded,
    imageContextLabel: report.imageContextLabel,
    imageEditCommandCount: report.imageEditCommandCount,
    instruction: report.instruction,
    mode: report.mode,
    model: report.model,
    ok: report.ok,
    responseIds: report.responseIds,
    rounds: report.rounds,
    sourceImageName: report.sourceImageName,
    toolCallCount: report.toolCallCount,
  };
}

function nextValue(argv: string[], index: number, label: string): string {
  const value = argv[index + 1];

  if (!value) {
    throw new Error(label + ' requires a value.');
  }

  return value;
}

function positiveInteger(value: string, label: string): number {
  const parsed = Number(value);

  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(label + ' must be a positive number.');
  }

  return Math.round(parsed);
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    expectedAction: 'denoise',
    help: false,
    mode: 'mock',
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--mock') {
      parsed.mode = 'mock';
    } else if (arg === '--live') {
      parsed.mode = 'live';
    } else if (arg === '--action') {
      const action = nextValue(argv, index, '--action');

      if (!isAutomationPhotoActionId(action)) {
        throw new Error('--action must be a supported photo action id.');
      }

      parsed.expectedAction = action;
      index += 1;
    } else if (arg === '--instruction') {
      parsed.instruction = nextValue(argv, index, '--instruction');
      index += 1;
    } else if (arg === '--image') {
      parsed.imagePath = nextValue(argv, index, '--image');
      index += 1;
    } else if (arg === '--max-rounds') {
      parsed.maxRounds = positiveInteger(nextValue(argv, index, '--max-rounds'), '--max-rounds');
      index += 1;
    } else if (arg === '--model') {
      parsed.model = nextValue(argv, index, '--model');
      index += 1;
    } else if (arg === '--out') {
      parsed.outPath = nextValue(argv, index, '--out');
      index += 1;
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }

  return parsed;
}

function writeReport(text: string, outPath: string | undefined): void {
  if (!outPath) {
    console.log(text);
    return;
  }

  const resolvedPath = resolve(process.cwd(), outPath);

  mkdirSync(dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, text + '\n', 'utf8');
  console.log(JSON.stringify({ ok: true, outPath: resolvedPath }, null, 2));
}

async function run(): Promise<{ exitCode: number }> {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(usage());
    return { exitCode: 0 };
  }

  const report = await runOpenAiAutomationSmoke({
    apiKey: process.env.OPENAI_API_KEY,
    expectedAction: args.expectedAction,
    imageContext: args.imagePath ? imageContextFromPath(args.imagePath) : null,
    instruction: args.instruction,
    maxRounds: args.maxRounds,
    mode: args.mode,
    model: args.model,
    sourceImageName: args.imagePath ? basename(resolve(process.cwd(), args.imagePath)) : '',
  });
  const reportText = JSON.stringify(args.outPath ? report : consoleReport(report), null, 2);

  writeReport(reportText, args.outPath);

  return { exitCode: report.ok ? 0 : 1 };
}

try {
  const result = await run();

  process.exitCode = result.exitCode;
} catch (error) {
  console.error(error instanceof Error ? error.message : 'OpenAI automation smoke failed.');
  process.exitCode = 1;
}
