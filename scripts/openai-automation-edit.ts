import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';

import { runOpenAiAutomationEditPlan } from '@/lib/automation/provider/openaiEditPlan';
import { disposeGeminiNodeResponder, geminiNodeResponder, resolveGeminiApiKey } from '@/lib/automation/provider/geminiNodeTransport';
import { openAiNodeResponder } from '@/lib/automation/provider/openaiNodeTransport';
import { GEMINI_AUTOMATION_DEFAULT_MODEL } from '@/lib/automation/provider/providerDefaults';
import { assertProviderModelMatch } from '@/lib/automation/provider/providerModelSelection';
import type { OpenAiAutomationImageContext, OpenAiAutomationImageRole } from '@/lib/automation/provider/responsesProtocol';
import {
  openAiAutomationEditQueueFromUnknown,
  type OpenAiAutomationEditQueue,
  type OpenAiAutomationEditQueueJob,
} from '@/lib/automation/provider/openaiEditQueue';
import { mockOpenAiAutomationEditFetcher, mockOpenAiAutomationResponder } from '@/lib/automation/provider/openaiSmoke';
import type { ProviderImageDecoder } from './openai-automation-image';
import { createProviderDeadline } from './provider-deadline';

interface ParsedArgs {
  commandOutPath?: string;
  help: boolean;
  imageContexts: Array<{ path: string; role: OpenAiAutomationImageRole }>;
  instruction?: string;
  instructionFilePath?: string;
  maxRounds?: number;
  allowRemoteContent: boolean;
  live: boolean;
  mock: boolean;
  model?: string;
  outPath?: string;
  outDir?: string;
  provider?: 'gemini' | 'openai';
  queuePath?: string;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:ai-edit -- --mock --instruction "Denoise this image" --out ./mock-ai-edit-report.json',
    '  ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:ai-edit -- --live --allow-remote-content --instruction "Denoise this image"',
    '  ~/.config/ai-keys/session-node ~/.config/ai-keys/session/cli.mjs run --profile photo-editor --aliases gemini -- npm run automation:ai-edit -- --live --allow-remote-content --instruction-file ./edit-instructions.txt --image ./sample.png',
    '  npm run automation:ai-edit -- --mock --before ./example-before.png --desired-after ./example-after.png --target ./target-a.png --target ./target-b.png --instruction "Transfer the example treatment"',
    '  OPENAI_API_KEY=... npm run automation:ai-edit -- --live --provider openai --allow-remote-content --instruction "Denoise this image"',
    '  npm run automation:ai-edit -- --mock --queue ./ai-edit-queue.json --out-dir ./ai-edit-runs',
    '',
    'Runs either a local mock or an explicit Node-side Gemini-first handoff with the GIMPshop automation tool manifest and prints validated Agent Command JSON.',
    '--live defaults to Gemini (GEMINI_API_KEY, then GOOGLE_API_KEY) and model ' + GEMINI_AUTOMATION_DEFAULT_MODEL + '. Missing Gemini credentials fail closed; use --provider openai to select OpenAI explicitly.',
    '--mock uses a deterministic local payload, chooses a photo action from instruction keywords, and does not require a provider key.',
    'Use the returned agentCommandJsons in the visible Agent Command inbox or browser automation bridge.',
    '--command-out writes the terminal validated executable Agent Command JSON to a standalone file.',
    'Live plans are produced in Node; use --command-out to write the validated browser-ready Agent Command returned by the provider.',
    '--before, --desired-after, --target, and --reference are repeatable ordered image inputs. --image remains a compatible alias for --reference.',
    'Each --before input requires a corresponding --desired-after input; target paths must be distinct.',
    '--instruction-file reads the edit instruction from a UTF-8 text file and is mutually exclusive with --instruction.',
    '--queue reads { jobs: [{ id?, instruction|instructionFile, image?, model?, maxRounds? }] } and writes one report folder per job.',
  ].join('\n');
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
  const parsed: ParsedArgs = { allowRemoteContent: false, help: false, imageContexts: [], live: false, mock: true };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--mock') {
      parsed.mock = true;
      parsed.live = false;
    } else if (arg === '--live') {
      parsed.live = true;
      parsed.mock = false;
    } else if (arg === '--allow-remote-content') {
      parsed.allowRemoteContent = true;
    } else if (arg === '--instruction') {
      parsed.instruction = nextValue(argv, index, '--instruction');
      index += 1;
    } else if (arg === '--instruction-file') {
      parsed.instructionFilePath = nextValue(argv, index, '--instruction-file');
      index += 1;
    } else if (arg === '--image' || arg === '--reference' || arg === '--before' || arg === '--desired-after' || arg === '--target') {
      const role: OpenAiAutomationImageRole = arg === '--before'
        ? 'before'
        : arg === '--desired-after'
          ? 'desired-after'
          : arg === '--target'
            ? 'target'
            : 'reference';
      parsed.imageContexts.push({ path: nextValue(argv, index, arg), role });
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
    } else if (arg === '--out-dir') {
      parsed.outDir = nextValue(argv, index, '--out-dir');
      index += 1;
    } else if (arg === '--command-out') {
      parsed.commandOutPath = nextValue(argv, index, '--command-out');
      index += 1;
    } else if (arg === '--browser-command-out') {
      throw new Error('--browser-command-out was removed because the browser no longer calls providers. Use --live --allow-remote-content with --command-out.');
    } else if (arg === '--queue') {
      parsed.queuePath = nextValue(argv, index, '--queue');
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

function selectedModel(args: ParsedArgs, provider: 'gemini' | 'openai', candidate?: string): string | undefined {
  const requested = candidate?.trim() || args.model?.trim();

  assertProviderModelMatch(provider, requested);
  return requested || (provider === 'gemini' ? GEMINI_AUTOMATION_DEFAULT_MODEL : undefined);
}

function liveResponder(provider: 'gemini' | 'openai', signal?: AbortSignal) {
  return provider === 'gemini'
    ? geminiNodeResponder({ apiKey: resolveGeminiApiKey(process.env), signal })
    : openAiNodeResponder({ apiKey: process.env.OPENAI_API_KEY, signal });
}

function instructionFromArgs(args: ParsedArgs): string {
  if (args.instruction !== undefined && args.instructionFilePath !== undefined) {
    throw new Error('--instruction and --instruction-file cannot be used together.');
  }

  if (args.instructionFilePath !== undefined) {
    const resolvedPath = resolve(process.cwd(), args.instructionFilePath);

    return readFileSync(resolvedPath, 'utf8').trim();
  }

  return args.instruction?.trim() ?? '';
}

function validateVisualInputs(imageContexts: ParsedArgs['imageContexts']): void {
  const beforeCount = imageContexts.filter((context) => context.role === 'before').length;
  const desiredAfterCount = imageContexts.filter((context) => context.role === 'desired-after').length;

  if (beforeCount !== desiredAfterCount) {
    throw new Error('--before and --desired-after must be supplied as matching example pairs.');
  }

  const targets = imageContexts
    .filter((context) => context.role === 'target')
    .map((context) => resolve(process.cwd(), context.path));

  if (new Set(targets).size !== targets.length) {
    throw new Error('--target paths must be distinct.');
  }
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

function writeAgentCommand(commandJson: string | null, outPath: string | undefined): void {
  if (!outPath) {
    return;
  }

  if (!commandJson) {
    throw new Error('--command-out requires a terminal validated executable automation handoff.');
  }

  const resolvedPath = resolve(process.cwd(), outPath);

  mkdirSync(dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, commandJson.trim() + '\n', 'utf8');
  console.log(JSON.stringify({ agentCommandPath: resolvedPath, ok: true }, null, 2));
}

function readJsonFile(path: string, label: string): unknown {
  try {
    return JSON.parse(readFileSync(resolve(process.cwd(), path), 'utf8')) as unknown;
  } catch (error) {
    throw new Error(error instanceof Error ? label + ' could not be read: ' + error.message : label + ' could not be read.');
  }
}

function readOpenAiEditQueue(path: string | undefined): OpenAiAutomationEditQueue {
  if (!path) {
    throw new Error('--queue requires a path.');
  }

  const result = openAiAutomationEditQueueFromUnknown(readJsonFile(path, 'OpenAI edit queue'));

  if (!result.queue) {
    throw new Error('OpenAI edit queue is invalid:\n' + result.errors.join('\n'));
  }

  return result.queue;
}

function resolveInside(root: string, child: string): string {
  const resolved = resolve(root, child);
  const relativePath = relative(root, resolved);

  if (relativePath.startsWith('..') || relativePath.includes('..' + sep) || relativePath === '..') {
    throw new Error('Refusing to write outside output directory: ' + child);
  }

  return resolved;
}

function queueJobInstruction(job: OpenAiAutomationEditQueueJob): string {
  if (job.instruction !== undefined) {
    return job.instruction.trim();
  }

  if (job.instructionFilePath !== undefined) {
    return readFileSync(resolve(process.cwd(), job.instructionFilePath), 'utf8').trim();
  }

  return '';
}

async function queueJobImageContext(job: OpenAiAutomationEditQueueJob, decoder: ProviderImageDecoder | null): Promise<OpenAiAutomationImageContext | null> {
  return job.imagePath && decoder ? decoder.imageContextFromPath(job.imagePath, 'reference') : null;
}

interface QueueJobSummary {
  agentCommandPath: string;
  appliedMutationCount: number;
  id: string;
  imageContextIncluded: boolean;
  ok: boolean;
  reportPath: string;
  sourceImageName: string;
  toolCallCount: number;
}

async function runOpenAiEditQueue(args: ParsedArgs): Promise<{ exitCode: number }> {
  const queue = readOpenAiEditQueue(args.queuePath);
  const root = resolve(process.cwd(), args.outDir ?? queue.outputDir ?? './openai-edit-queue-runs');
  const useMock = args.mock || queue.mock;
  const provider = selectedProvider(args);
  if (!useMock && provider === 'gemini' && !resolveGeminiApiKey(process.env)) {
    throw new Error('GEMINI_API_KEY or GOOGLE_API_KEY is required for live Gemini automation. Use --provider openai to choose OpenAI explicitly.');
  }
  const summaries: QueueJobSummary[] = [];
  const decoder = queue.jobs.some((job) => job.imagePath) ? await (await import('./openai-automation-image')).createProviderImageDecoder() : null;

  try {
    mkdirSync(root, { recursive: true });

    for (const job of queue.jobs) {
    const jobRoot = resolveInside(root, job.id);
    const reportPath = resolveInside(jobRoot, 'report.json');
    const agentCommandPath = resolveInside(jobRoot, 'agent-command.json');

    // A handoff proves only this attempt's terminal validated plan. Clear a
    // previous attempt before any work that might fail, so a reused job id can
    // never expose an executable command from an earlier run.
    mkdirSync(jobRoot, { recursive: true });
    rmSync(agentCommandPath, { force: true });

    const instruction = queueJobInstruction(job);
    const imageContext = await queueJobImageContext(job, decoder);
    const sourceImageName = job.imagePath ? basename(resolve(process.cwd(), job.imagePath)) : '';
    const deadline = useMock ? null : createProviderDeadline();
    // Gemini carries opaque continuation bindings in the responder. Create it
    // once for the complete job, not once per provider round.
    let providerResponder: ReturnType<typeof liveResponder> | null = null;
    // Each queue job receives a new controller and wall-clock budget so a
    // stalled provider call becomes that job's closed failure only.
    try {
      providerResponder = useMock ? null : liveResponder(provider, deadline!.signal);
      const report = await runOpenAiAutomationEditPlan({
        imageContexts: imageContext ? [imageContext] : [],
        instruction,
        maxRounds: job.maxRounds ?? args.maxRounds ?? queue.maxRounds,
        model: selectedModel(args, provider, job.model ?? queue.model),
        responder: useMock
          ? mockOpenAiAutomationResponder(mockOpenAiAutomationEditFetcher(instruction))
          : (request) => deadline!.race(providerResponder!(request)),
        sourceImageName,
      });
      writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

      if (report.terminalAgentCommandJson) {
        writeFileSync(agentCommandPath, report.terminalAgentCommandJson.trim() + '\n', 'utf8');
      }

      summaries.push({
        agentCommandPath: report.terminalAgentCommandJson ? agentCommandPath : '',
        appliedMutationCount: report.appliedMutationCount,
        id: job.id,
        imageContextIncluded: report.imageContextIncluded,
        ok: report.ok,
        reportPath,
        sourceImageName,
        toolCallCount: report.toolCallCount,
      });
    } finally {
      deadline?.clear();
      if (provider === 'gemini' && providerResponder) disposeGeminiNodeResponder(providerResponder);
    }
    }

    const ok = summaries.every((summary) => summary.ok);
    const summaryPath = resolveInside(root, 'queue-summary.json');

    writeFileSync(summaryPath, JSON.stringify({
    jobCount: summaries.length,
    jobs: summaries,
    mode: useMock ? 'mock' : 'live-' + provider,
    ok,
  }, null, 2) + '\n', 'utf8');
    console.log(JSON.stringify({
    directory: root,
    jobCount: summaries.length,
    ok,
    summaryPath,
  }, null, 2));

    return { exitCode: ok ? 0 : 1 };
  } finally { await decoder?.close(); }
}

async function run(): Promise<{ exitCode: number }> {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(usage());
    return { exitCode: 0 };
  }

  if (args.live && !args.allowRemoteContent) {
    throw new Error('--live requires --allow-remote-content because instructions and optional image context leave this device.');
  }

  if (args.queuePath) {
    if (args.instruction !== undefined
      || args.instructionFilePath !== undefined
      || args.imageContexts.length > 0
      || args.outPath !== undefined
      || args.commandOutPath !== undefined) {
      throw new Error('--queue cannot be combined with --instruction, --instruction-file, visual image inputs, --out, or --command-out.');
    }

    return runOpenAiEditQueue(args);
  }

  validateVisualInputs(args.imageContexts);
  const decoder = args.imageContexts.length > 0 ? await (await import('./openai-automation-image')).createProviderImageDecoder() : null;
  const roleOrdinals: Record<OpenAiAutomationImageRole, number> = { before: 0, 'desired-after': 0, reference: 0, target: 0 };
  let imageContexts: OpenAiAutomationImageContext[];
  try { imageContexts = []; for (const { path, role } of args.imageContexts) { roleOrdinals[role] += 1; imageContexts.push(await decoder!.imageContextFromPath(path, role, roleOrdinals[role])); } }
  finally { await decoder?.close(); }
  const provider = selectedProvider(args);
  if (args.live && provider === 'gemini' && !resolveGeminiApiKey(process.env)) {
    throw new Error('GEMINI_API_KEY or GOOGLE_API_KEY is required for live Gemini automation. Use --provider openai to choose OpenAI explicitly.');
  }
  const sourceImageName = args.imageContexts.find((context) => context.role === 'target')?.path
    ?? args.imageContexts[0]?.path
    ?? '';
  const instruction = instructionFromArgs(args);

  const deadline = args.live ? createProviderDeadline() : null;
  // The responder owns Gemini continuation state, so keep one instance for
  // every planning run and release it after every terminal outcome.
  let providerResponder: ReturnType<typeof liveResponder> | null = null;
  try {
    providerResponder = args.live ? liveResponder(provider, deadline!.signal) : null;
    const report = await runOpenAiAutomationEditPlan({
      imageContexts,
      instruction,
      maxRounds: args.maxRounds,
      model: selectedModel(args, provider),
      responder: args.live
        ? (request) => deadline!.race(providerResponder!(request))
        : mockOpenAiAutomationResponder(mockOpenAiAutomationEditFetcher(instruction)),
      sourceImageName: sourceImageName ? basename(resolve(process.cwd(), sourceImageName)) : '',
    });

    writeAgentCommand(report.terminalAgentCommandJson, args.commandOutPath);
    writeReport(JSON.stringify(report, null, 2), args.outPath);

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
  console.error(error instanceof Error ? error.message : 'OpenAI automation edit planning failed.');
  process.exitCode = 1;
}
