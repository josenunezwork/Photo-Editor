import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve, sep } from 'node:path';

import { runOpenAiAutomationEditPlan } from '../src/lib/automation/openaiEditPlan';
import type { AutomationRunOpenAiEditPayload } from '../src/lib/automation/commands';
import type { OpenAiAutomationImageContext } from '../src/lib/automation/openaiHarness';
import {
  openAiAutomationEditQueueFromUnknown,
  type OpenAiAutomationEditQueue,
  type OpenAiAutomationEditQueueJob,
} from '../src/lib/automation/openaiEditQueue';
import { mockOpenAiAutomationEditFetcher } from '../src/lib/automation/openaiSmoke';
import { imageContextFromPath } from './openai-automation-image';

interface ParsedArgs {
  browserCommandOutPath?: string;
  commandOutPath?: string;
  help: boolean;
  imagePath?: string;
  instruction?: string;
  instructionFilePath?: string;
  maxRounds?: number;
  mock: boolean;
  model?: string;
  outPath?: string;
  outDir?: string;
  queuePath?: string;
}

function usage(): string {
  return [
    'Usage:',
    '  npm run automation:openai-edit -- --mock --instruction "Denoise this image" --out ./mock-openai-edit-report.json',
    '  OPENAI_API_KEY=... npm run automation:openai-edit -- --instruction "Denoise this image"',
    '  OPENAI_API_KEY=... npm run automation:openai-edit -- --instruction-file ./edit-instructions.txt --image ./sample.png',
    '  OPENAI_API_KEY=... npm run automation:openai-edit -- --image ./sample.png --instruction "Denoise and add a handoff note" --out ./agent-command-report.json',
    '  OPENAI_API_KEY=... npm run automation:openai-edit -- --image ./sample.png --instruction "Denoise this image" --command-out ./agent-command.json',
    '  npm run automation:openai-edit -- --image ./sample.png --instruction "Denoise this image" --browser-command-out ./browser-openai-edit-command.json',
    '  npm run automation:openai-edit -- --mock --queue ./openai-edit-queue.json --out-dir ./openai-edit-runs',
    '',
    'Calls OpenAI with the GIMPshop automation tool manifest and prints validated Agent Command JSON.',
    '--mock uses a deterministic local Responses payload, chooses a photo action from instruction keywords, and does not require OPENAI_API_KEY.',
    'Use the returned agentCommandJsons in the visible Agent Command inbox or browser automation bridge.',
    '--command-out writes the first validated Agent Command JSON to a standalone file.',
    '--browser-command-out writes a browser-run command that embeds the image when provided, adds a blank document fallback when not, and calls OpenAI from the app session.',
    '--image attaches a local PNG, JPEG, or WebP file as Responses image context.',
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
  const parsed: ParsedArgs = { help: false, mock: false };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === '--help' || arg === '-h') {
      parsed.help = true;
    } else if (arg === '--mock') {
      parsed.mock = true;
    } else if (arg === '--instruction') {
      parsed.instruction = nextValue(argv, index, '--instruction');
      index += 1;
    } else if (arg === '--instruction-file') {
      parsed.instructionFilePath = nextValue(argv, index, '--instruction-file');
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
    } else if (arg === '--out-dir') {
      parsed.outDir = nextValue(argv, index, '--out-dir');
      index += 1;
    } else if (arg === '--command-out') {
      parsed.commandOutPath = nextValue(argv, index, '--command-out');
      index += 1;
    } else if (arg === '--browser-command-out') {
      parsed.browserCommandOutPath = nextValue(argv, index, '--browser-command-out');
      index += 1;
    } else if (arg === '--queue') {
      parsed.queuePath = nextValue(argv, index, '--queue');
      index += 1;
    } else {
      throw new Error('Unknown argument: ' + arg);
    }
  }

  return parsed;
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

function writeAgentCommand(commandJsons: string[], outPath: string | undefined): void {
  if (!outPath || commandJsons.length === 0) {
    return;
  }

  const resolvedPath = resolve(process.cwd(), outPath);

  mkdirSync(dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, commandJsons[0].trim() + '\n', 'utf8');
  console.log(JSON.stringify({ agentCommandPath: resolvedPath, ok: true }, null, 2));
}

function writeStandaloneText(text: string, outPath: string): string {
  const resolvedPath = resolve(process.cwd(), outPath);

  mkdirSync(dirname(resolvedPath), { recursive: true });
  writeFileSync(resolvedPath, text.trim() + '\n', 'utf8');

  return resolvedPath;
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

function queueJobImageContext(job: OpenAiAutomationEditQueueJob): OpenAiAutomationImageContext | null {
  return job.imagePath ? imageContextFromPath(job.imagePath) : null;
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
  const summaries: QueueJobSummary[] = [];

  mkdirSync(root, { recursive: true });

  for (const job of queue.jobs) {
    const instruction = queueJobInstruction(job);
    const imageContext = queueJobImageContext(job);
    const sourceImageName = job.imagePath ? basename(resolve(process.cwd(), job.imagePath)) : '';
    const report = await runOpenAiAutomationEditPlan({
      apiKey: useMock ? 'sk-openai-edit-queue-mock' : process.env.OPENAI_API_KEY,
      fetcher: useMock ? mockOpenAiAutomationEditFetcher(instruction) : undefined,
      imageContext,
      instruction,
      maxRounds: job.maxRounds ?? args.maxRounds ?? queue.maxRounds,
      model: job.model ?? args.model ?? queue.model,
      sourceImageName,
    });
    const jobRoot = resolveInside(root, job.id);
    const reportPath = resolveInside(jobRoot, 'report.json');
    const agentCommandPath = resolveInside(jobRoot, 'agent-command.json');

    mkdirSync(jobRoot, { recursive: true });
    writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n', 'utf8');

    if (report.agentCommandJsons.length > 0) {
      writeFileSync(agentCommandPath, report.agentCommandJsons[0].trim() + '\n', 'utf8');
    }

    summaries.push({
      agentCommandPath: report.agentCommandJsons.length > 0 ? agentCommandPath : '',
      appliedMutationCount: report.appliedMutationCount,
      id: job.id,
      imageContextIncluded: report.imageContextIncluded,
      ok: report.ok,
      reportPath,
      sourceImageName,
      toolCallCount: report.toolCallCount,
    });
  }

  const ok = summaries.every((summary) => summary.ok);
  const summaryPath = resolveInside(root, 'queue-summary.json');

  writeFileSync(summaryPath, JSON.stringify({
    jobCount: summaries.length,
    jobs: summaries,
    mode: useMock ? 'mock' : 'live',
    ok,
  }, null, 2) + '\n', 'utf8');
  console.log(JSON.stringify({
    directory: root,
    jobCount: summaries.length,
    ok,
    summaryPath,
  }, null, 2));

  return { exitCode: ok ? 0 : 1 };
}

function browserEditAgentCommandJson(args: ParsedArgs, imageContext: OpenAiAutomationImageContext | null, instruction: string): string {
  if (instruction.length === 0) {
    throw new Error('--instruction or --instruction-file is required.');
  }

  const payload: AutomationRunOpenAiEditPayload = {
    ...(imageContext
      ? {}
      : { document: { dpi: 72, height: 1080, name: 'OpenAI instructed edit', width: 1080 } }),
    includeImageContext: true,
    instruction,
    ...(args.maxRounds === undefined ? {} : { maxRounds: args.maxRounds }),
    ...(args.model === undefined ? {} : { model: args.model }),
    ...(imageContext
      ? {
        sourceImage: {
          dataUrl: imageContext.imageUrl,
          mode: 'open',
          name: args.imagePath ? basename(resolve(process.cwd(), args.imagePath)) : imageContext.label,
        },
      }
      : {}),
  };

  return JSON.stringify({
    command: 'run-openai-edit',
    payload,
  }, null, 2);
}

async function run(): Promise<{ exitCode: number }> {
  const args = parseArgs(process.argv.slice(2));

  if (args.help) {
    console.log(usage());
    return { exitCode: 0 };
  }

  if (args.queuePath) {
    if (args.instruction !== undefined
      || args.instructionFilePath !== undefined
      || args.imagePath !== undefined
      || args.outPath !== undefined
      || args.commandOutPath !== undefined
      || args.browserCommandOutPath !== undefined) {
      throw new Error('--queue cannot be combined with --instruction, --instruction-file, --image, --out, --command-out, or --browser-command-out.');
    }

    return runOpenAiEditQueue(args);
  }

  const imageContext = args.imagePath ? imageContextFromPath(args.imagePath) : null;
  const sourceImageName = args.imagePath ? basename(resolve(process.cwd(), args.imagePath)) : '';
  const instruction = instructionFromArgs(args);

  if (args.browserCommandOutPath) {
    const browserCommandPath = writeStandaloneText(
      browserEditAgentCommandJson(args, imageContext, instruction),
      args.browserCommandOutPath,
    );

    console.log(JSON.stringify({
      browserCommandPath,
      imageEmbedded: imageContext !== null,
      ok: true,
      requiresBrowserOpenAiApiKey: true,
    }, null, 2));

    if (!args.commandOutPath && !args.outPath) {
      return { exitCode: 0 };
    }
  }

  const report = await runOpenAiAutomationEditPlan({
    apiKey: args.mock ? 'sk-openai-edit-mock' : process.env.OPENAI_API_KEY,
    fetcher: args.mock ? mockOpenAiAutomationEditFetcher(instruction) : undefined,
    imageContext,
    instruction,
    maxRounds: args.maxRounds,
    model: args.model,
    sourceImageName,
  });

  writeAgentCommand(report.agentCommandJsons, args.commandOutPath);
  writeReport(JSON.stringify(report, null, 2), args.outPath);

  return { exitCode: report.ok ? 0 : 1 };
}

try {
  const result = await run();

  process.exitCode = result.exitCode;
} catch (error) {
  console.error(error instanceof Error ? error.message : 'OpenAI automation edit planning failed.');
  process.exitCode = 1;
}
