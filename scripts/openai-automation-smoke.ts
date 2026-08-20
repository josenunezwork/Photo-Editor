import { mkdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';

import {
  isAutomationPhotoActionId,
  runOpenAiAutomationSmoke,
  type OpenAiAutomationSmokeMode,
} from '../src/lib/automation/provider/openaiSmoke';
import { disposeGeminiNodeResponder, geminiNodeResponder, resolveGeminiApiKey } from '../src/lib/automation/provider/geminiNodeTransport';
import { openAiNodeResponder } from '../src/lib/automation/provider/openaiNodeTransport';
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from '../src/lib/automation/provider/providerDefaults';
import { assertProviderModelMatch } from '../src/lib/automation/provider/providerModelSelection';
import type { AutomationPhotoActionId } from '../src/lib/automation/recipe/recipeTypes';
import { createProviderImageDecoder } from './openai-automation-image';
import { createProviderDeadline } from './provider-deadline';

interface ParsedArgs {
  expectedAction: AutomationPhotoActionId;
  allowRemoteContent: boolean;
  help: boolean;
  imagePath?: string;
  instruction?: string;
  maxRounds?: number;
  mode: OpenAiAutomationSmokeMode;
  model?: string;
  outPath?: string;
  provider?: 'gemini' | 'openai';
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
    '  ~/.config/ai-keys/run.zsh npm run automation:ai-smoke -- --live --allow-remote-content',
    '  OPENAI_API_KEY=... npm run automation:ai-smoke -- --live --provider openai --allow-remote-content --image ./sample.png --action denoise --instruction "Denoise the active image"',
    '',
    'Runs the provider-neutral AI Edit smoke path and prints a JSON report.',
    '--mock uses a local fake Responses payload and never makes a network request.',
    '--live --allow-remote-content defaults to Gemini (GEMINI_API_KEY, then GOOGLE_API_KEY) and ' + GEMINI_AUTOMATION_DEFAULT_MODEL + '. Missing Gemini credentials fail closed; use --provider openai to select OpenAI explicitly.',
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
    allowRemoteContent: false,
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
    } else if (arg === '--allow-remote-content') {
      parsed.allowRemoteContent = true;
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
    } else if (arg === '--provider') {
      const provider = nextValue(argv, index, '--provider');
      if (provider !== 'gemini' && provider !== 'openai') throw new Error('--provider must be gemini or openai.');
      parsed.provider = provider;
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

function selectedProvider(args: ParsedArgs): 'gemini' | 'openai' {
  return args.provider ?? 'gemini';
}

function selectedModel(args: ParsedArgs, provider: 'gemini' | 'openai'): string | undefined {
  const requested = args.model?.trim();

  assertProviderModelMatch(provider, requested);
  return requested || (provider === 'gemini' ? GEMINI_AUTOMATION_DEFAULT_MODEL : undefined);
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

  if (args.mode === 'live' && !args.allowRemoteContent) {
    throw new Error('--live requires --allow-remote-content because instructions and optional image context leave this device.');
  }

  const provider = selectedProvider(args);

  if (args.mode === 'live' && provider === 'gemini' && !resolveGeminiApiKey(process.env)) {
    throw new Error('GEMINI_API_KEY or GOOGLE_API_KEY is required for live Gemini automation. Use --provider openai to choose OpenAI explicitly.');
  }

  const decoder = args.imagePath ? await createProviderImageDecoder() : null;
  let imageContext = null;
  try { imageContext = args.imagePath && decoder ? await decoder.imageContextFromPath(args.imagePath) : null; }
  finally { await decoder?.close(); }
  const deadline = args.mode === 'live' ? createProviderDeadline() : null;
  // Gemini continuation replay is responder-local, so one smoke run must use
  // one responder across all provider rounds.
  let providerResponder: ReturnType<typeof geminiNodeResponder> | ReturnType<typeof openAiNodeResponder> | null = null;
  try {
    providerResponder = args.mode === 'live'
      ? provider === 'gemini'
        ? geminiNodeResponder({ apiKey: resolveGeminiApiKey(process.env), signal: deadline!.signal })
        : openAiNodeResponder({ apiKey: process.env.OPENAI_API_KEY, signal: deadline!.signal })
      : null;
    const report = await runOpenAiAutomationSmoke({
      expectedAction: args.expectedAction,
      imageContext,
      instruction: args.instruction,
      maxRounds: args.maxRounds,
      mode: args.mode,
      model: selectedModel(args, provider),
      responder: args.mode === 'live'
        ? (request) => deadline!.race(providerResponder!(request))
        : undefined,
      sourceImageName: args.imagePath ? basename(resolve(process.cwd(), args.imagePath)) : '',
    });
    const reportText = JSON.stringify(args.outPath ? report : consoleReport(report), null, 2);

    writeReport(reportText, args.outPath);

    return { exitCode: report.ok ? 0 : 1 };
  } finally {
    deadline?.clear();
    if (provider === 'gemini' && providerResponder) disposeGeminiNodeResponder(providerResponder);
  }
}

try {
  const result = await run();

  process.exitCode = result.exitCode;
} catch (error) {
  console.error(error instanceof Error ? error.message : 'OpenAI automation smoke failed.');
  process.exitCode = 1;
}
