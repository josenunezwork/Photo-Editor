import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { request as httpRequest } from 'node:http';
import { homedir } from 'node:os';
import { basename, isAbsolute, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { createGeneralImageWorkerDeliveryGate } from '@/automationRuntime/generalImage/generalImageWorkerDeliveryGate';
import {
  boundGeneralImageReferencePixels,
  GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
  imageServiceSupportsApprovedReferences,
} from '@/lib/automation/generalImage/approvedReferences';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import {
  GeneralImageImageServiceError,
  GeneralImageModelTurnError,
} from '@/lib/automation/generalImage/errors';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_LIMITS,
  type GeneralImageApprovedImageReferenceInput,
  type GeneralImageAsset,
  type GeneralImageUpstreamFailureReason,
  type GeneralImageWorkerPort,
  type GeneralImageWorkerStatus,
} from '@/lib/automation/generalImage/types';
import {
  compositeWholePhotoFullBuffer,
  downsampleWholePhotoRgba,
  planWholePhotoScale,
} from '@/lib/automation/generalImage/wholePhotoScale';
import { GEMINI_IMAGE_MIN_RESERVATION_MICROS } from '../generalImageWorker/geminiImageService';
import {
  GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC,
  GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC,
  GENERAL_IMAGE_PLANNER_PROVIDERS,
  type GeneralImagePlannerProvider,
} from '../generalImageWorker/launcherBackend';
import { createQualificationCanvasStub } from '../generalImageWorker/qualification/harness';
import {
  DEFAULT_EVAL_BUDGET_MICROS,
  EvalBudgetExceededError,
  EvalBudgetTracker,
  EvalTaskCallCapError,
} from './budget';
import {
  alpha8ToRgba,
  buildBoxMaskRgba,
  computeOutsideChangeReport,
  readImageRgba,
  writePngRgba,
  type RgbaImage,
} from './imageIo';
import { runMultimodalJudge } from './judge';
import { buildAllSheetsAndSummary } from './sheet';
import { loadEvalTasks, resolveEvalPhotoPath } from './tasks';
import type {
  EvalBox,
  EvalTaskDefinition,
  EvalTaskRunRecord,
  RecordedCandidate,
  RecordedDeliveryGateCall,
  RecordedExperimentCall,
  RecordedImageEditCall,
  RecordedImagePricingBasis,
  RecordedPlannerTurn,
  RecordedProviderUsageSummary,
  RecordedRegionCall,
  RecordedRegionItem,
} from './types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. CLI Defaults and Options              — Defaults, error formatting, disclosed references, pricing basis and argument parsing.
//   2. Managed Engine and Loopback Transport — Starting the worker, pairing, and the loopback fetch the controller uses.
//   3. Single Task Run                       — One bench task end to end: controller, budget, receipts, judge and records.
//   4. Entry Point                           — Task selection, repeats, ledger and report writing.
// Search for "── N." to jump.

// ── 1. CLI Defaults and Options ──────────────────────────────────────────────
const DEFAULT_WORKER_PORT = 48732;
const DEFAULT_ORIGIN = 'http://127.0.0.1:5173';
const DEFAULT_TASK_TIMEOUT_SEC = 300;
const DEFAULT_MAX_MODEL_COST_MICROS = 5_000_000;

/** Formats a model-turn error with its closed reason, refusal cause, and diagnostic detail so quota blocks remain visible. */
export function formatModelTurnError(error: unknown): string {
  if (error instanceof GeneralImageModelTurnError) {
    const tags = [error.reason, ...(error.refusalCause ? [error.refusalCause] : [])].join('/');
    return error.detail ? `${tags}: ${error.detail}` : tags;
  }
  return error instanceof Error ? error.message : String(error);
}

/** Returns a short quota-blocked reason when an Antigravity turn failed due to usage/allowance limits. */
export function detectAgyQuotaBlock(record: Pick<EvalTaskRunRecord, 'runKey' | 'plannerTurns'>): string | null {
  for (const turn of record.plannerTurns) {
    if (turn.provider !== 'agy-cli' || !turn.error) continue;
    if (/provider-rate-limited|allowance-exhausted|rate-limit|usage limit|quota/i.test(turn.error)) {
      return `quota-blocked (agy-cli ${turn.role} turn ${String(turn.turnIndex)} on ${record.runKey}: ${turn.error})`;
    }
  }
  return null;
}

/** Builds disclosed approvedImageReferences matching the app's Send card after the person ticks each reference (ADR 0164). */
export function buildDisclosedEvalReferences(
  referenceAssets: readonly GeneralImageAsset[],
  imageService: GeneralImageWorkerStatus['imageService'],
  dryRun: boolean,
): readonly GeneralImageApprovedImageReferenceInput[] {
  if (dryRun || !imageServiceSupportsApprovedReferences(imageService)) return [];
  return Object.freeze(
    referenceAssets
      .filter(asset => asset.role === 'reference')
      .map(asset => Object.freeze({
        assetId: asset.id,
        purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE,
        disclosed: true as const,
      })),
  );
}

/** Extracts the sanitized upstream failure reason attached to a not-billed image service receipt, if present. */
export function extractImageEditUpstreamFailure(error: unknown): GeneralImageUpstreamFailureReason | null {
  if (!(error instanceof GeneralImageImageServiceError)) return null;
  return error.receipt?.upstreamFailure ?? null;
}

/** Classifies how an image service call was priced from its receipt and dispatch state. */
export function classifyImagePricingBasis(
  receipt: Readonly<{ costStatus: string; usageStatus?: string }> | null | undefined,
  dispatch?: string | null,
): RecordedImagePricingBasis {
  if (dispatch === 'notSent') return 'not-sent';
  if (!receipt) return 'fail-closed';
  if (receipt.usageStatus === 'not-billed-provider-docs') return 'not-billed';
  if (receipt.costStatus === 'actual' || receipt.costStatus === 'reported') return 'reported';
  if (receipt.costStatus === 'upper-bound') return 'estimated';
  return 'fail-closed';
}

export interface CliOptions {
  readonly tasksPath: string;
  readonly outRoot: string;
  readonly only: readonly string[] | null;
  readonly runTag: string | null;
  readonly dryRun: boolean;
  readonly force: boolean;
  readonly skipJudge: boolean;
  readonly attachUri: string | null;
  readonly port: number;
  readonly budgetMicros: number;
  readonly budgetLedgerPath: string;
  readonly budgetScope: string | null;
  readonly imageCostMicros: number;
  readonly taskTimeoutSec: number;
  readonly plannerTurnTimeoutSec: number | null;
  readonly plannerProvider: GeneralImagePlannerProvider | null;
  readonly plannerModel: string | null;
  readonly plannerExecutable: string | null;
  readonly criticProvider: GeneralImagePlannerProvider | null;
  readonly criticModel: string | null;
  readonly criticExecutable: string | null;
  readonly modelServiceTier: 'default' | 'fast' | null;
}

export function parseCliArgs(args: readonly string[]): CliOptions {
  const val = (flag: string): string | null => {
    const i = args.indexOf(flag);
    return i >= 0 && args[i + 1] && !args[i + 1]!.startsWith('--') ? args[i + 1]! : null;
  };
  const outRoot = val('--out');
  if (!outRoot) {
    throw new Error(
      'Missing --out <dir>. Usage: VITE_AGENTIC_BUILD=true npx vite-node scripts/engine-eval/run.ts -- --out <dir> [--tasks <tasks.json>] [--only id1,id2] [--run-tag r2] [--dry-run] [--force] [--skip-judge] [--attach <pairUri>] [--port 48742] [--budget-micros 8000000] [--budget-ledger <path>] [--budget-scope <id>] [--image-cost-micros 1500000] [--task-timeout-sec 300] [--planner-turn-timeout-sec 300] [--planner-provider openai|gemini|claude-cli|codex-cli|agy-cli] [--planner-model <model>] [--planner-executable <abs-path>] [--critic-provider openai|gemini|claude-cli|codex-cli|agy-cli] [--critic-model <model>] [--critic-executable <abs-path>] [--model-service-tier default|fast]',
    );
  }
  const resolvedOutRoot = resolve(outRoot);
  const tasksPath = resolve(val('--tasks') ?? join(process.cwd(), 'scripts/engine-eval/tasks.json'));
  const onlyRaw: string[] = [];
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === '--only' && args[i + 1]) {
      for (const part of args[i + 1]!.split(',')) {
        const trimmed = part.trim();
        if (trimmed) onlyRaw.push(trimmed);
      }
    }
  }
  const port = Number(val('--port') ?? '48742');
  const budgetMicros = Number(val('--budget-micros') ?? String(DEFAULT_EVAL_BUDGET_MICROS));
  const rawBudgetLedger = val('--budget-ledger');
  const budgetLedgerPath = rawBudgetLedger ? resolve(rawBudgetLedger) : join(resolvedOutRoot, 'budget-ledger.json');
  const budgetScope = val('--budget-scope');
  const imageCostMicros = Number(val('--image-cost-micros') ?? String(GEMINI_IMAGE_MIN_RESERVATION_MICROS));
  const taskTimeoutSec = Number(val('--task-timeout-sec') ?? String(DEFAULT_TASK_TIMEOUT_SEC));
  const rawPlannerTurnTimeoutSec = val('--planner-turn-timeout-sec');
  const plannerTurnTimeoutSec = rawPlannerTurnTimeoutSec === null ? null : Number(rawPlannerTurnTimeoutSec);
  const rawPlannerProvider = val('--planner-provider');
  if (rawPlannerProvider !== null && !(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(rawPlannerProvider)) {
    throw new Error(`Invalid --planner-provider value; select ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`);
  }
  const plannerModel = val('--planner-model');
  const plannerExecutable = val('--planner-executable');
  if (plannerExecutable !== null && !isAbsolute(plannerExecutable)) {
    throw new Error('Invalid --planner-executable value; path must be absolute.');
  }
  const rawCriticProvider = val('--critic-provider');
  if (rawCriticProvider !== null && !(GENERAL_IMAGE_PLANNER_PROVIDERS as readonly string[]).includes(rawCriticProvider)) {
    throw new Error(`Invalid --critic-provider value; select ${GENERAL_IMAGE_PLANNER_PROVIDERS.join(', ')}.`);
  }
  const criticModel = val('--critic-model');
  const criticExecutable = val('--critic-executable');
  if (criticExecutable !== null && !isAbsolute(criticExecutable)) {
    throw new Error('Invalid --critic-executable value; path must be absolute.');
  }
  const rawServiceTier = val('--model-service-tier');
  if (rawServiceTier !== null && rawServiceTier !== 'default' && rawServiceTier !== 'fast') {
    throw new Error('Invalid --model-service-tier value; select default or fast.');
  }
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid --port value.');
  if (!Number.isSafeInteger(budgetMicros) || budgetMicros < 0) throw new Error('Invalid --budget-micros value.');
  if (!Number.isSafeInteger(imageCostMicros) || imageCostMicros < 1) throw new Error('Invalid --image-cost-micros value.');
  if (!Number.isSafeInteger(taskTimeoutSec) || taskTimeoutSec < 10 || taskTimeoutSec > 7200) throw new Error('Invalid --task-timeout-sec value.');
  if (
    plannerTurnTimeoutSec !== null
    && (!Number.isSafeInteger(plannerTurnTimeoutSec)
      || plannerTurnTimeoutSec < GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC
      || plannerTurnTimeoutSec > GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)
  ) {
    throw new Error(
      `Invalid --planner-turn-timeout-sec value; integer ${String(GENERAL_IMAGE_MIN_PLANNER_TURN_TIMEOUT_SEC)}..${String(GENERAL_IMAGE_MAX_PLANNER_TURN_TIMEOUT_SEC)} expected.`,
    );
  }

  return Object.freeze({
    tasksPath,
    outRoot: resolvedOutRoot,
    only: onlyRaw.length > 0 ? Object.freeze(onlyRaw) : null,
    runTag: val('--run-tag'),
    dryRun: args.includes('--dry-run'),
    force: args.includes('--force'),
    skipJudge: args.includes('--skip-judge'),
    attachUri: val('--attach'),
    port,
    budgetMicros,
    budgetLedgerPath,
    budgetScope,
    imageCostMicros,
    taskTimeoutSec,
    plannerTurnTimeoutSec,
    plannerProvider: rawPlannerProvider as GeneralImagePlannerProvider | null,
    plannerModel,
    plannerExecutable,
    criticProvider: rawCriticProvider as GeneralImagePlannerProvider | null,
    criticModel,
    criticExecutable,
    modelServiceTier: rawServiceTier,
  });
}

// ── 2. Managed Engine and Loopback Transport ─────────────────────────────────
const runExecFile = promisify(execFile);

async function resolveClaudeExecutableFallback(): Promise<string | null> {
  const candidates = [join(homedir(), '.local', 'bin', 'claude')];
  for (const candidate of candidates) {
    if (await fileExists(candidate)) return candidate;
  }
  try {
    const { stdout } = await runExecFile('which', ['claude'], { timeout: 5_000 });
    const found = stdout.trim().split('\n')[0]?.trim() ?? '';
    return found && isAbsolute(found) ? found : null;
  } catch {
    return null;
  }
}

export function buildManagedEngineArgs(options: {
  readonly port: number;
  readonly dryRun: boolean;
  readonly imageCostMicros: number;
  readonly plannerProvider: GeneralImagePlannerProvider | null;
  readonly plannerModel: string | null;
  readonly plannerExecutable: string | null;
  readonly criticProvider?: GeneralImagePlannerProvider | null;
  readonly criticModel?: string | null;
  readonly criticExecutable?: string | null;
  readonly modelServiceTier: 'default' | 'fast' | null;
  readonly plannerTurnTimeoutSec?: number | null;
  readonly taskTimeoutSec?: number | null;
}): string[] {
  const extendWorkerTaskTimeout = options.taskTimeoutSec !== undefined
    && options.taskTimeoutSec !== null
    && options.taskTimeoutSec * 1000 > GENERAL_IMAGE_LIMITS.taskTimeoutMs;
  return [
    'vite-node',
    'scripts/generalImageWorker/engine.ts',
    '--',
    '--port',
    String(options.port),
    '--origin',
    DEFAULT_ORIGIN,
    ...(options.plannerProvider ? ['--planner-provider', options.plannerProvider] : []),
    ...(options.plannerModel ? ['--planner-model', options.plannerModel] : []),
    ...(options.plannerExecutable ? ['--planner-executable', options.plannerExecutable] : []),
    ...(options.criticProvider ? ['--critic-provider', options.criticProvider] : []),
    ...(options.criticModel ? ['--critic-model', options.criticModel] : []),
    ...(options.criticExecutable ? ['--critic-executable', options.criticExecutable] : []),
    ...(options.modelServiceTier ? ['--model-service-tier', options.modelServiceTier] : []),
    ...(options.plannerTurnTimeoutSec ? ['--planner-turn-timeout-sec', String(options.plannerTurnTimeoutSec)] : []),
    ...(extendWorkerTaskTimeout ? ['--task-timeout-sec', String(options.taskTimeoutSec)] : []),
    ...(options.dryRun ? [] : ['--image-provider', 'gemini', '--image-cost-micros', String(options.imageCostMicros)]),
  ];
}

function redactPairLine(text: string): string {
  return text
    .replace(/#[a-f0-9]{64}/gi, '#••••')
    .replace(/#engine=[a-f0-9]{64}/gi, '#engine=••••')
    .replace(/AIza[0-9A-Za-z_-]{20,}/g, '••••')
    .replace(/sk-[0-9A-Za-z_-]{16,}/g, '••••');
}

interface ManagedEngine {
  readonly pairUri: string;
  readonly workerPort: number;
  readonly close: () => Promise<void>;
}

async function startManagedEngine(options: {
  readonly port: number;
  readonly dryRun: boolean;
  readonly imageCostMicros: number;
  readonly plannerProvider: GeneralImagePlannerProvider | null;
  readonly plannerModel: string | null;
  readonly plannerExecutable: string | null;
  readonly criticProvider: GeneralImagePlannerProvider | null;
  readonly criticModel: string | null;
  readonly criticExecutable: string | null;
  readonly modelServiceTier: 'default' | 'fast' | null;
  readonly plannerTurnTimeoutSec: number | null;
  readonly taskTimeoutSec: number;
}): Promise<ManagedEngine> {
  const plannerExecutable = options.plannerExecutable
    ?? (options.plannerProvider === 'claude-cli' ? await resolveClaudeExecutableFallback() : null);
  const criticExecutable = options.criticExecutable
    ?? (options.criticProvider === 'claude-cli' ? await resolveClaudeExecutableFallback() : null);
  const args = buildManagedEngineArgs({ ...options, plannerExecutable, criticExecutable });

  const child: ChildProcess = spawn('npx', args, {
    cwd: process.cwd(),
    env: process.env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const pairUri = await new Promise<string>((resolvePair, rejectPair) => {
    let buffer = '';
    let settled = false;
    const timeout = setTimeout(() => {
      if (!settled) {
        settled = true;
        rejectPair(new Error('Timed out waiting for image engine to print pairing URI.'));
      }
    }, 120_000);

    const handleChunk = (chunk: Buffer, stream: 'stdout' | 'stderr') => {
      const text = chunk.toString('utf8');
      buffer += text;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        const match = /General Image worker paired at (http:\/\/127\.0\.0\.1:(\d+)#[a-f0-9]{64})/.exec(line);
        if (match && !settled) {
          settled = true;
          clearTimeout(timeout);
          process.stdout.write(`[engine] ${redactPairLine(line)}\n`);
          resolvePair(match[1]!);
          continue;
        }
        if (stream === 'stderr' || line.startsWith('ok') || line.startsWith('fail') || line.startsWith('PROBLEM') || line.startsWith('         Fix:') || line.startsWith('Using ') || line.startsWith('Named ')) {
          process.stdout.write(`[engine:${stream}] ${redactPairLine(line)}\n`);
        }
      }
    };

    child.stdout?.on('data', chunk => handleChunk(chunk as Buffer, 'stdout'));
    child.stderr?.on('data', chunk => handleChunk(chunk as Buffer, 'stderr'));
    child.once('exit', (code, signal) => {
      if (!settled) {
        settled = true;
        clearTimeout(timeout);
        rejectPair(new Error(`Engine exited before pairing (code=${String(code)}, signal=${String(signal)}).`));
      }
    });
  });

  const close = async (): Promise<void> => {
    if (child.exitCode !== null || child.killed) return;
    await new Promise<void>(resolveExit => {
      const killTimer = setTimeout(() => {
        try {
          child.kill('SIGKILL');
        } catch {
          // Already exited.
        }
      }, 10_000);
      child.once('exit', () => {
        clearTimeout(killTimer);
        resolveExit();
      });
      try {
        child.kill('SIGTERM');
      } catch {
        clearTimeout(killTimer);
        resolveExit();
      }
    });
  };

  return { pairUri, workerPort: options.port, close };
}

async function bodyToBuffer(body: BodyInit | null | undefined): Promise<Buffer | null> {
  if (body === null || body === undefined) return null;
  if (typeof body === 'string') return Buffer.from(body, 'utf8');
  if (body instanceof Uint8Array) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof ArrayBuffer) return Buffer.from(body);
  if (ArrayBuffer.isView(body)) return Buffer.from(body.buffer, body.byteOffset, body.byteLength);
  if (body instanceof Blob) return Buffer.from(await body.arrayBuffer());
  throw new Error('Unsupported loopback request body type.');
}

/**
 * Sends a loopback HTTP request to the local worker via `node:http` instead of Node's built-in undici `fetch`,
 * whose hardcoded 300 s `headersTimeout` would otherwise abort slow planner/critic turns before their configured
 * turn timeout (e.g. 600 s). Respects `init.signal` end-to-end.
 */
export async function loopbackHttpFetch(url: string, init?: RequestInit): Promise<Response> {
  const signal = init?.signal ?? undefined;
  if (signal?.aborted) throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  const parsed = new URL(url);
  const method = (init?.method ?? 'GET').toUpperCase();
  const headersObj: Record<string, string> = {};
  if (init?.headers) {
    new Headers(init.headers).forEach((value, key) => {
      headersObj[key] = value;
    });
  }
  const payload = await bodyToBuffer(init?.body);
  if (signal?.aborted) throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
  if (payload !== null && !Object.keys(headersObj).some(k => k.toLowerCase() === 'content-length')) {
    headersObj['content-length'] = String(payload.byteLength);
  }

  return await new Promise<Response>((resolveResponse, rejectResponse) => {
    let settled = false;
    const req = httpRequest(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port ? Number(parsed.port) : 80,
        path: `${parsed.pathname}${parsed.search}`,
        method,
        headers: headersObj,
        timeout: 0,
      },
      res => {
        if (settled) {
          res.resume();
          return;
        }
        settled = true;
        const responseHeaders = new Headers();
        for (const [key, value] of Object.entries(res.headers)) {
          if (Array.isArray(value)) {
            for (const entry of value) responseHeaders.append(key, entry);
          } else if (value !== undefined) {
            responseHeaders.set(key, value);
          }
        }
        const stream = new ReadableStream<Uint8Array>({
          start(streamController) {
            const onAbortBody = () => {
              const err = signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError');
              res.destroy();
              try {
                streamController.error(err);
              } catch {
                // Already closed or errored.
              }
            };
            signal?.addEventListener('abort', onAbortBody, { once: true });
            res.on('data', (chunk: Buffer) => {
              try {
                streamController.enqueue(new Uint8Array(chunk.buffer, chunk.byteOffset, chunk.byteLength));
              } catch {
                res.destroy();
              }
            });
            res.once('end', () => {
              signal?.removeEventListener('abort', onAbortBody);
              try {
                streamController.close();
              } catch {
                // Already closed.
              }
            });
            res.once('error', err => {
              signal?.removeEventListener('abort', onAbortBody);
              try {
                streamController.error(err);
              } catch {
                // Already errored.
              }
            });
          },
          cancel() {
            res.destroy();
          },
        });
        signal?.removeEventListener('abort', onAbortBeforeHeaders);
        resolveResponse(new Response(stream, {
          status: res.statusCode ?? 500,
          statusText: res.statusMessage ?? '',
          headers: responseHeaders,
        }));
      },
    );

    const onAbortBeforeHeaders = () => {
      if (settled) return;
      settled = true;
      req.destroy();
      rejectResponse(signal?.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbortBeforeHeaders, { once: true });
    req.once('error', err => {
      signal?.removeEventListener('abort', onAbortBeforeHeaders);
      if (settled) return;
      settled = true;
      rejectResponse(err);
    });
    if (payload !== null) req.end(payload);
    else req.end();
  });
}

function installLoopbackRedirect(targetPort: number): () => void {
  const original = globalThis.fetch;
  const canonicalOrigin = `http://127.0.0.1:${DEFAULT_WORKER_PORT}`;
  const targetOrigin = `http://127.0.0.1:${targetPort}`;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let url = String(input instanceof Request ? input.url : input);
    const isWorker = url.startsWith('http://127.0.0.1');
    if (isWorker && targetPort !== DEFAULT_WORKER_PORT && url.startsWith(canonicalOrigin)) {
      url = targetOrigin + url.slice(canonicalOrigin.length);
    }
    const headers = new Headers(init?.headers);
    if (isWorker) {
      headers.set('Origin', DEFAULT_ORIGIN);
      return loopbackHttpFetch(url, { ...init, headers });
    }
    return original(url, { ...init, headers });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

function canonicalPairUri(pairUri: string): { readonly canonical: string; readonly port: number } {
  const parsed = new URL(pairUri.trim());
  const port = parsed.port ? Number(parsed.port) : DEFAULT_WORKER_PORT;
  return { canonical: `http://127.0.0.1:${DEFAULT_WORKER_PORT}${parsed.hash}`, port };
}

async function waitForEngineReady(worker: GeneralImageWorkerPort): Promise<GeneralImageWorkerStatus> {
  const deadline = Date.now() + 180_000;
  let lastStatus: GeneralImageWorkerStatus | null = null;
  while (Date.now() < deadline) {
    const status = await worker.status(AbortSignal.timeout(15_000));
    lastStatus = status;
    const samReady = (status.regionCapabilities?.length ?? 0) > 0;
    const gate = await worker.deliveryGateStatus?.(AbortSignal.timeout(15_000)).catch(() => null);
    if (status.runtime === 'ready' && samReady && (!gate || gate.ready)) {
      return status;
    }
    await new Promise(resolveWait => setTimeout(resolveWait, 1000));
  }
  if (lastStatus && lastStatus.runtime === 'ready') return lastStatus;
  throw new Error('Timed out waiting for image engine runtime and SAM 3.1 readiness.');
}

// ── 3. Single Task Run ───────────────────────────────────────────────────────
async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

function scaleBoxes(boxes: readonly EvalBox[], srcW: number, srcH: number, dstW: number, dstH: number): readonly EvalBox[] {
  if (srcW === dstW && srcH === dstH) return boxes;
  const sx = dstW / srcW;
  const sy = dstH / srcH;
  return boxes.map(box => ({
    x: Math.max(0, Math.floor(box.x * sx)),
    y: Math.max(0, Math.floor(box.y * sy)),
    width: Math.max(1, Math.min(dstW, Math.ceil(box.width * sx))),
    height: Math.max(1, Math.min(dstH, Math.ceil(box.height * sy))),
  }));
}

async function runSingleTask(input: {
  readonly task: EvalTaskDefinition;
  readonly photoRoot: string;
  readonly runKey: string;
  readonly runTag: string | null;
  readonly outRoot: string;
  readonly baseWorker: GeneralImageWorkerPort;
  readonly status: GeneralImageWorkerStatus;
  readonly budget: EvalBudgetTracker;
  readonly dryRun: boolean;
  readonly skipJudge: boolean;
  readonly imageCostMicros: number;
  readonly taskTimeoutSec: number;
  readonly plannerTurnTimeoutSec: number | null;
  readonly modelServiceTier: 'default' | 'fast' | null;
  readonly budgetScope: string | null;
}): Promise<EvalTaskRunRecord> {
  const { task, runKey, outRoot, baseWorker, status, budget, dryRun } = input;
  const budgetTaskKey = input.budgetScope ? `${input.budgetScope}/${runKey}` : runKey;
  const runDir = join(outRoot, 'runs', runKey);
  const masksDir = join(runDir, 'masks');
  const candidatesDir = join(runDir, 'candidates');
  await mkdir(masksDir, { recursive: true });
  await mkdir(candidatesDir, { recursive: true });

  const startedIso = new Date().toISOString();
  const startedMs = Date.now();
  const relMs = (): number => Date.now() - startedMs;

  const sourcePhotoPath = resolveEvalPhotoPath(task.photoPaths[0]!, input.photoRoot);
  const nativeSource = await readImageRgba(sourcePhotoPath);
  const sourceRelFile = `runs/${runKey}/source.png`;
  await writePngRgba(join(outRoot, sourceRelFile), nativeSource);

  const hasApprovedBoxes = task.approvedArea !== 'engine-finds-it';
  const providerTarget = !dryRun && status.imageService
    ? { ...status.imageService, candidateCount: 1 as const }
    : { provider: 'python' as const, candidateCount: 1 as const };
  const scalePlan = planWholePhotoScale(nativeSource.width, nativeSource.height, {
    providerTarget,
    hasSelectionMask: hasApprovedBoxes,
  });
  const workingWidth = scalePlan ? scalePlan.requestWidth : nativeSource.width;
  const workingHeight = scalePlan ? scalePlan.requestHeight : nativeSource.height;
  const workingRgba = scalePlan && scalePlan.downscaled
    ? downsampleWholePhotoRgba(nativeSource.data, nativeSource.width, nativeSource.height, workingWidth, workingHeight)
    : nativeSource.data;

  if (workingWidth * workingHeight > GENERAL_IMAGE_LIMITS.maxPixels) {
    throw new Error(`Source image ${sourcePhotoPath} exceeds worker pixel limit.`);
  }
  const encodedSource = encodeGeneralImagePixels(workingWidth, workingHeight, workingRgba);
  if (!encodedSource) throw new Error(`Failed to encode source pixels for ${task.id}.`);
  const sourceAsset: GeneralImageAsset = {
    id: 'source',
    name: `${task.id}.png`,
    role: 'source',
    ...encodedSource,
  };

  let maskAsset: GeneralImageAsset | null = null;
  let effectiveMaskFile: string | null = null;
  if (task.approvedArea !== 'engine-finds-it') {
    const scaledBoxes = scaleBoxes(task.approvedArea.boxes, nativeSource.width, nativeSource.height, workingWidth, workingHeight);
    const maskImg = buildBoxMaskRgba(workingWidth, workingHeight, scaledBoxes);
    const encodedMask = encodeGeneralImagePixels(maskImg.width, maskImg.height, maskImg.data);
    if (!encodedMask) throw new Error(`Failed to encode mask for ${task.id}.`);
    maskAsset = { id: 'mask', name: `${task.id}-mask.png`, role: 'mask', ...encodedMask };
    effectiveMaskFile = `runs/${runKey}/effective-mask.png`;
    await writePngRgba(join(outRoot, effectiveMaskFile), buildBoxMaskRgba(nativeSource.width, nativeSource.height, task.approvedArea.boxes));
  }

  const referenceAssets: GeneralImageAsset[] = [];
  const resolvedReferencePaths: string[] = [];
  for (let index = 0; index < (task.referencePhotoPaths?.length ?? 0); index += 1) {
    const refPath = resolveEvalPhotoPath(task.referencePhotoPaths![index]!, input.photoRoot);
    const refImg = await readImageRgba(refPath);
    const boundedRef = boundGeneralImageReferencePixels(refImg.width, refImg.height, refImg.data);
    if (!boundedRef) throw new Error(`Failed to bound reference photo ${refPath} for ${task.id}.`);
    referenceAssets.push({
      id: `reference-${String(index + 1)}`,
      name: basename(refPath),
      role: 'reference',
      ...boundedRef,
    });
    resolvedReferencePaths.push(refPath);
  }
  const approvedImageReferences = buildDisclosedEvalReferences(referenceAssets, status.imageService, dryRun);

  const plannerTurns: RecordedPlannerTurn[] = [];
  const regions: RecordedRegionCall[] = [];
  const experiments: RecordedExperimentCall[] = [];
  const imageEdits: RecordedImageEditCall[] = [];
  const deliveryGateResults: RecordedDeliveryGateCall[] = [];
  const wholePhotoPauses: Array<{ atMs: number; turnCount: number; text: string }> = [];
  const autonomousAnswers: Array<{ atMs: number; question: string; answer: string }> = [];
  const engineRegionMasks = new Map<string, { width: number; height: number; alpha8: Uint8Array }>();

  let cappedReason: string | null = null;
  let paidImageCalls = 0;
  let settledImageMicros = 0;
  let heldImageMicros = 0;

  const saveRegionMasks = async (items: readonly { id: string; width: number; height: number; coverage: number; score: number | null; scoreKind: string | null; bounds: EvalBox; alpha8Base64: string }[]): Promise<RecordedRegionItem[]> => {
    const saved: RecordedRegionItem[] = [];
    for (const region of items) {
      let maskFile: string | null = null;
      try {
        const raw = new Uint8Array(Buffer.from(region.alpha8Base64, 'base64'));
        if (raw.length === region.width * region.height) {
          engineRegionMasks.set(region.id, { width: region.width, height: region.height, alpha8: raw });
          maskFile = `runs/${runKey}/masks/${region.id}.png`;
          await writePngRgba(join(outRoot, maskFile), alpha8ToRgba(region.width, region.height, raw));
        }
      } catch {
        maskFile = null;
      }
      saved.push({
        id: region.id,
        coverage: region.coverage,
        score: region.score,
        scoreKind: region.scoreKind,
        bounds: region.bounds,
        maskFile,
      });
    }
    return saved;
  };

  const wrappedWorker = new Proxy(baseWorker, {
    get(target, prop, receiver) {
      if (prop === 'propose') {
        return async (...callArgs: Parameters<GeneralImageWorkerPort['propose']>) => {
          const [request] = callArgs;
          const turnIndex = plannerTurns.length + 1;
          const t0 = relMs();
          try {
            const turn = await target.propose(...callArgs);
            const p = turn.proposal;
            const routeProvider = turn.receipt.provider
              ?? status.modelRouting[request.routing.route].provider
              ?? status.provider;
            plannerTurns.push({
              turnIndex,
              role: request.role,
              route: request.routing.route,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              provider: routeProvider,
              model: turn.receipt.model ?? null,
              usage: turn.receipt.usage ? { ...turn.receipt.usage } : null,
              proposalKind: p.kind,
              explanation: 'explanation' in p && typeof p.explanation === 'string' ? p.explanation : null,
              summary: 'summary' in p && typeof p.summary === 'string' ? p.summary : null,
              prompt: 'prompt' in p && typeof p.prompt === 'string' ? p.prompt : null,
              program: 'program' in p && typeof p.program === 'string' ? p.program : null,
              verdict: p.kind === 'critique' ? p.verdict : null,
              issues: p.kind === 'critique' ? [...p.issues] : [],
              metRequirementIds: p.kind === 'critique' ? [...(p.metRequirementIds ?? [])] : [],
              unmetRequirementIds: p.kind === 'critique' ? [...(p.unmetRequirementIds ?? [])] : [],
              targetRegionId: 'targetRegionId' in p && typeof p.targetRegionId === 'string' ? p.targetRegionId : null,
              maskAssetId: 'maskAssetId' in p && typeof p.maskAssetId === 'string' ? p.maskAssetId : null,
              inspectViewsCount: p.kind === 'inspect' ? p.views.length : 0,
              error: null,
            });
            return turn;
          } catch (error) {
            plannerTurns.push({
              turnIndex,
              role: request.role,
              route: request.routing.route,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              provider: status.modelRouting[request.routing.route].provider ?? status.provider,
              model: null,
              usage: null,
              proposalKind: null,
              explanation: null,
              summary: null,
              prompt: null,
              program: null,
              verdict: null,
              issues: [],
              metRequirementIds: [],
              unmetRequirementIds: [],
              targetRegionId: null,
              maskAssetId: null,
              inspectViewsCount: 0,
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      if (prop === 'region' && typeof target.region === 'function') {
        const origRegion = target.region.bind(target);
        return async (...callArgs: Parameters<NonNullable<GeneralImageWorkerPort['region']>>) => {
          const [request] = callArgs;
          const callIndex = regions.length + 1;
          const t0 = relMs();
          try {
            const res = await origRegion(...callArgs);
            const saved = await saveRegionMasks(res.regions);
            regions.push({
              callIndex,
              kind: 'region',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              operation: request.operation,
              outcome: res.outcome,
              regions: saved,
              error: null,
            });
            return res;
          } catch (error) {
            regions.push({
              callIndex,
              kind: 'region',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              operation: request.operation,
              outcome: null,
              regions: [],
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      if (prop === 'regionChain' && typeof target.regionChain === 'function') {
        const origChain = target.regionChain.bind(target);
        return async (...callArgs: Parameters<NonNullable<GeneralImageWorkerPort['regionChain']>>) => {
          const [request] = callArgs;
          const callIndex = regions.length + 1;
          const t0 = relMs();
          try {
            const res = await origChain(...callArgs);
            const saved = await saveRegionMasks(res.regions);
            regions.push({
              callIndex,
              kind: 'region-chain',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              operation: { taskId: request.taskId, intentEpoch: request.intentEpoch, assetCount: request.assets.length },
              outcome: { attemptedSteps: res.attemptedSteps, targetRegionId: res.targetRegionId, feedback: res.feedback },
              regions: saved,
              error: null,
            });
            return res;
          } catch (error) {
            regions.push({
              callIndex,
              kind: 'region-chain',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              operation: { taskId: request.taskId, intentEpoch: request.intentEpoch, assetCount: request.assets.length },
              outcome: null,
              regions: [],
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      if (prop === 'experiment') {
        return async (...callArgs: Parameters<GeneralImageWorkerPort['experiment']>) => {
          const [request] = callArgs;
          const callIndex = experiments.length + 1;
          const t0 = relMs();
          try {
            const outcome = await target.experiment(...callArgs);
            experiments.push({
              callIndex,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              targetRegionId: request.targetRegionId ?? null,
              maskRegionIds: request.maskRegionIds ? [...request.maskRegionIds] : [],
              program: request.program,
              outcomeKind: outcome.kind,
              summary: outcome.kind === 'refused'
                ? `${outcome.diagnostic.stage}:${outcome.diagnostic.code}${outcome.diagnostic.exceptionClass ? `(${outcome.diagnostic.exceptionClass})` : ''}`
                : outcome.report.summary,
              measurements: outcome.kind === 'refused' ? null : outcome.report.measurements,
              error: null,
            });
            return outcome;
          } catch (error) {
            experiments.push({
              callIndex,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              targetRegionId: request.targetRegionId ?? null,
              maskRegionIds: request.maskRegionIds ? [...request.maskRegionIds] : [],
              program: request.program,
              outcomeKind: null,
              summary: null,
              measurements: null,
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      if (prop === 'imageEdit') {
        return async (...callArgs: Parameters<GeneralImageWorkerPort['imageEdit']>) => {
          const [request] = callArgs;
          const callIndex = imageEdits.length + 1;
          const t0 = relMs();
          let budgetCallId: string | null = null;
          try {
            budgetCallId = budget.reserve({
              taskRunId: budgetTaskKey,
              kind: 'image-edit',
              holdMicros: request.maxCostMicros,
              taskImageCap: task.paidCallCap,
              note: `${budgetTaskKey} call #${callIndex}`,
            });
            await budget.persist();
          } catch (error) {
            const reason = error instanceof EvalBudgetExceededError
              ? `budget-exceeded: ${error.message}`
              : error instanceof EvalTaskCallCapError
                ? `task-call-cap: ${error.message}`
                : String(error);
            cappedReason = reason;
            imageEdits.push({
              callIndex,
              kind: 'image-edit',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              prompt: request.prompt,
              hasMask: request.mask !== null,
              maskOrigin: request.maskOrigin ?? null,
              targetRegionId: request.targetRegionId ?? null,
              targetRects: request.targetRects ? [...request.targetRects] : null,
              hasReference: request.reference !== undefined || request.approvedReference !== undefined || (request.approvedReferences?.length ?? 0) > 0,
              approvedReferenceDigests: request.approvedReferenceDigests ? [...request.approvedReferenceDigests] : null,
              hasWorkingInput: request.workingInput !== undefined,
              hasRepairInput: request.repairInput !== undefined,
              reservedMicros: request.maxCostMicros,
              chargedMicros: 0,
              costStatus: 'not-sent',
              usageStatus: null,
              pricingBasis: 'not-sent',
              usage: null,
              summary: null,
              measurements: null,
              localCritic: null,
              blockedByBench: reason,
              error: null,
            });
            throw new GeneralImageImageServiceError('billing', 'notSent', undefined, undefined, undefined);
          }

          paidImageCalls += 1;
          try {
            const res = await target.imageEdit(...callArgs);
            const pricingBasis = classifyImagePricingBasis(res);
            if (res.costStatus === 'actual' || res.costStatus === 'reported' || res.costStatus === 'upper-bound') {
              const statusNote = res.usageStatus ? `${res.costStatus}/${res.usageStatus}` : res.costStatus;
              budget.settle(budgetCallId, res.chargedMicros, `${task.id} call #${callIndex} (${statusNote}, ${pricingBasis})`);
              settledImageMicros += res.chargedMicros;
            } else {
              budget.settleFailClosed(budgetCallId, `${task.id} call #${callIndex} unknown costStatus`);
              heldImageMicros += request.maxCostMicros;
            }
            await budget.persist();
            imageEdits.push({
              callIndex,
              kind: 'image-edit',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              prompt: request.prompt,
              hasMask: request.mask !== null,
              maskOrigin: request.maskOrigin ?? null,
              targetRegionId: request.targetRegionId ?? null,
              targetRects: request.targetRects ? [...request.targetRects] : null,
              hasReference: request.reference !== undefined || request.approvedReference !== undefined || (request.approvedReferences?.length ?? 0) > 0,
              approvedReferenceDigests: request.approvedReferenceDigests ? [...request.approvedReferenceDigests] : null,
              hasWorkingInput: request.workingInput !== undefined,
              hasRepairInput: request.repairInput !== undefined,
              reservedMicros: request.maxCostMicros,
              chargedMicros: res.chargedMicros,
              costStatus: res.costStatus,
              usageStatus: res.usageStatus ?? null,
              pricingBasis,
              usage: res.usage ?? null,
              summary: res.summary,
              measurements: res.measurements,
              localCritic: res.localCritic ?? null,
              blockedByBench: null,
              error: null,
            });
            return res;
          } catch (error) {
            const classified = error instanceof GeneralImageImageServiceError ? error : null;
            const upstreamFailure = extractImageEditUpstreamFailure(error);
            const pricingBasis = classifyImagePricingBasis(classified?.receipt, classified?.dispatch);
            if (classified?.dispatch === 'notSent') {
              budget.releaseUnsent(budgetCallId, `${task.id} call #${callIndex} notSent`);
              paidImageCalls -= 1;
            } else if (classified?.receipt) {
              const statusNote = classified.receipt.usageStatus
                ? `${classified.receipt.costStatus}/${classified.receipt.usageStatus}`
                : classified.receipt.costStatus;
              budget.settle(budgetCallId, classified.receipt.chargedMicros, `${task.id} call #${callIndex} error receipt (${statusNote}, ${pricingBasis})`);
              settledImageMicros += classified.receipt.chargedMicros;
            } else {
              budget.settleFailClosed(budgetCallId, `${task.id} call #${callIndex} error fail-closed`);
              heldImageMicros += request.maxCostMicros;
            }
            await budget.persist();
            imageEdits.push({
              callIndex,
              kind: 'image-edit',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              prompt: request.prompt,
              hasMask: request.mask !== null,
              maskOrigin: request.maskOrigin ?? null,
              targetRegionId: request.targetRegionId ?? null,
              targetRects: request.targetRects ? [...request.targetRects] : null,
              hasReference: request.reference !== undefined || request.approvedReference !== undefined || (request.approvedReferences?.length ?? 0) > 0,
              approvedReferenceDigests: request.approvedReferenceDigests ? [...request.approvedReferenceDigests] : null,
              hasWorkingInput: request.workingInput !== undefined,
              hasRepairInput: request.repairInput !== undefined,
              reservedMicros: request.maxCostMicros,
              chargedMicros: classified?.receipt?.chargedMicros ?? null,
              costStatus: classified?.dispatch === 'notSent'
                ? 'not-sent'
                : (classified?.receipt?.costStatus ?? 'failed'),
              usageStatus: classified?.receipt?.usageStatus ?? null,
              pricingBasis,
              usage: classified?.receipt?.usage ?? null,
              summary: null,
              measurements: null,
              localCritic: null,
              blockedByBench: null,
              ...(upstreamFailure ? { upstreamFailure } : {}),
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      if (prop === 'imageVariants' && typeof target.imageVariants === 'function') {
        const origVariants = target.imageVariants.bind(target);
        return async (...callArgs: Parameters<NonNullable<GeneralImageWorkerPort['imageVariants']>>) => {
          const [request] = callArgs;
          const callIndex = imageEdits.length + 1;
          const t0 = relMs();
          const count = Math.max(1, request.variants.length);
          const hold = request.maxCostMicrosPerCall * count;
          let budgetCallId: string | null = null;
          try {
            budgetCallId = budget.reserve({
              taskRunId: budgetTaskKey,
              kind: 'image-variants',
              holdMicros: hold,
              taskImageCap: task.paidCallCap,
              callWeight: count,
              note: `${budgetTaskKey} variants #${callIndex}`,
            });
            await budget.persist();
          } catch (error) {
            const reason = error instanceof Error ? error.message : String(error);
            cappedReason = reason;
            throw new GeneralImageImageServiceError('billing', 'notSent', undefined, undefined, undefined);
          }
          paidImageCalls += count;
          try {
            const res = await origVariants(...callArgs);
            const settled = res.outcomes.reduce(
              (sum, outcome) => sum + (outcome.receipt.actual?.chargedMicros ?? outcome.receipt.retainedMicros),
              0,
            );
            budget.settle(budgetCallId, settled, `${task.id} variants #${callIndex}`);
            settledImageMicros += settled;
            await budget.persist();
            imageEdits.push({
              callIndex,
              kind: 'image-variants',
              startedAtMs: t0,
              durationMs: relMs() - t0,
              prompt: request.variants.map(v => v.prompt).join(' || '),
              hasMask: request.mask !== null,
              maskOrigin: request.maskOrigin ?? null,
              targetRegionId: null,
              targetRects: null,
              hasReference: false,
              hasWorkingInput: false,
              hasRepairInput: false,
              reservedMicros: hold,
              chargedMicros: settled,
              costStatus: 'actual',
              usage: res.outcomes.map(o => o.receipt.actual?.usage ?? null),
              summary: `${res.outcomes.length} variant outcome(s)`,
              measurements: null,
              localCritic: null,
              blockedByBench: null,
              error: null,
            });
            return res;
          } catch (error) {
            budget.settleFailClosed(budgetCallId, `${task.id} variants error`);
            heldImageMicros += hold;
            await budget.persist();
            throw error;
          }
        };
      }

      if (prop === 'evaluateDeliveryGate' && typeof target.evaluateDeliveryGate === 'function') {
        const origGate = target.evaluateDeliveryGate.bind(target);
        return async (...callArgs: Parameters<NonNullable<GeneralImageWorkerPort['evaluateDeliveryGate']>>) => {
          const callIndex = deliveryGateResults.length + 1;
          const t0 = relMs();
          try {
            const res = await origGate(...callArgs);
            deliveryGateResults.push({
              callIndex,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              pass: res.pass,
              failures: [...res.failures],
              notes: [...(res.notes ?? []), ...(res.failureReasons ?? [])],
              metrics: { measured: res.measured, unmeasured: res.unmeasured, products: res.products, people: res.people },
              error: null,
            });
            return res;
          } catch (error) {
            deliveryGateResults.push({
              callIndex,
              startedAtMs: t0,
              durationMs: relMs() - t0,
              pass: null,
              failures: [],
              notes: [],
              metrics: null,
              error: formatModelTurnError(error),
            });
            throw error;
          }
        };
      }

      const value = Reflect.get(target, prop, receiver) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });

  const gateStatus = await baseWorker.deliveryGateStatus?.(AbortSignal.timeout(15_000)).catch(() => null);
  const deliveryPolicy = gateStatus?.ready === true
    ? { gate: createGeneralImageWorkerDeliveryGate(wrappedWorker), gateVetoesAccept: true, relaxedAccept: true }
    : undefined;

  const canvasStub = createQualificationCanvasStub(sourceAsset);
  const controllerTaskTimeoutMs = Math.max(GENERAL_IMAGE_LIMITS.taskTimeoutMs, input.taskTimeoutSec * 1000);
  const controller = createGeneralImageTaskController(wrappedWorker, canvasStub.port, {
    createTaskId: () => `eval-${runKey}-${Date.now()}`,
    taskTimeoutMs: controllerTaskTimeoutMs,
    ...(deliveryPolicy ? { deliveryPolicy } : {}),
  });

  let firstResultMs: number | null = null;
  const unsub = controller.subscribe(() => {
    if (firstResultMs === null && controller.getSnapshot().candidates.length > 0) {
      firstResultMs = relMs();
    }
  });

  const timeoutTimer = setTimeout(() => {
    cappedReason ??= `task-timeout-${input.taskTimeoutSec}s`;
    void controller.stop();
  }, input.taskTimeoutSec * 1000);

  let runError: string | null = null;
  try {
    const allowedImageMicros = dryRun
      ? 0
      : Math.min(task.paidCallCap * input.imageCostMicros, budget.remainingMicros());
    if (!dryRun && status.imageService && allowedImageMicros < input.imageCostMicros) {
      throw new EvalBudgetExceededError(budget.settledMicros(), budget.heldMicros(), input.imageCostMicros, budget.capMicros);
    }
    const taskAssets: GeneralImageAsset[] = [
      sourceAsset,
      ...(maskAsset ? [maskAsset] : []),
      ...referenceAssets,
    ];
    await controller.start({
      goal: task.prompt,
      assets: taskAssets,
      ...(approvedImageReferences.length > 0 ? { approvedImageReferences } : {}),
      binding: { documentId: `eval-${runKey}`, revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: allowedImageMicros,
      maxModelCostMicros: DEFAULT_MAX_MODEL_COST_MICROS,
      ...(maskAsset ? { areaEdit: true, areaOrigin: 'person' as const } : {}),
    });

    for (let guard = 0; guard < 8; guard += 1) {
      const snap = controller.getSnapshot();
      if (snap.phase !== 'needs-input') break;
      if (snap.question?.canAuthorizeWholePhoto) {
        wholePhotoPauses.push({ atMs: relMs(), turnCount: plannerTurns.length, text: snap.question.text });
        await controller.authorizeWholePhoto?.();
      } else if (autonomousAnswers.length < 1 && snap.question) {
        const answer = 'Proceed using your best judgment to complete the request directly without asking further questions.';
        autonomousAnswers.push({ atMs: relMs(), question: snap.question.text, answer });
        await controller.answer(answer);
      } else {
        break;
      }
    }
  } catch (error) {
    runError = error instanceof Error ? error.message : String(error);
  } finally {
    clearTimeout(timeoutTimer);
    unsub();
  }

  const totalMs = relMs();
  const view = controller.getSnapshot();

  // Save all candidates and reconstruct full-size result if whole-photo scaling applied.
  const recordedCandidates: RecordedCandidate[] = [];
  let resultFile: string | null = null;
  let resultImage: RgbaImage | null = null;

  // Respect the controller's terminal selection strictly: never resurrect an unselected or gate-failed candidate.
  const selected = view.selectedCandidateId === null
    ? null
    : view.candidates.find(c => c.id === view.selectedCandidateId) ?? null;

  for (const candidate of view.candidates) {
    const decoded = decodeGeneralImagePixels(candidate.pixels);
    const candFile = `runs/${runKey}/candidates/${candidate.id}.png`;
    if (decoded) {
      await writePngRgba(join(outRoot, candFile), {
        width: candidate.pixels.width,
        height: candidate.pixels.height,
        data: decoded,
      });
    }
    recordedCandidates.push({
      id: candidate.id,
      file: candFile,
      width: candidate.pixels.width,
      height: candidate.pixels.height,
      hardChecks: candidate.hardChecks,
      review: candidate.review,
      reviewSummary: candidate.reviewSummary ?? null,
      deliveryGateNotes: candidate.deliveryGateNotes ? [...candidate.deliveryGateNotes] : [],
      measurement: candidate.measurement ?? null,
      verifiedFacts: candidate.verifiedFacts ?? null,
    });
  }

  if (selected) {
    const decoded = decodeGeneralImagePixels(selected.pixels);
    if (decoded) {
      if (scalePlan && scalePlan.downscaled && selected.pixels.width === workingWidth && selected.pixels.height === workingHeight) {
        const composited = compositeWholePhotoFullBuffer(
          nativeSource.data,
          workingRgba,
          decoded,
          nativeSource.width,
          nativeSource.height,
          workingWidth,
          workingHeight,
        );
        if (!composited) {
          resultImage = { width: nativeSource.width, height: nativeSource.height, data: nativeSource.data.slice() };
        } else if (composited.form === 'replacement') {
          resultImage = { width: nativeSource.width, height: nativeSource.height, data: composited.rgba };
        } else {
          const full = nativeSource.data.slice();
          const { x, y, width: bw, height: bh } = composited.bounds;
          for (let row = 0; row < bh; row += 1) {
            for (let col = 0; col < bw; col += 1) {
              const so = (row * bw + col) * 4;
              const a = composited.rgba[so + 3]! / 255;
              if (a <= 0) continue;
              const doff = ((y + row) * nativeSource.width + (x + col)) * 4;
              if (a >= 1) {
                full[doff] = composited.rgba[so]!;
                full[doff + 1] = composited.rgba[so + 1]!;
                full[doff + 2] = composited.rgba[so + 2]!;
              } else {
                full[doff] = Math.round(full[doff]! * (1 - a) + composited.rgba[so]! * a);
                full[doff + 1] = Math.round(full[doff + 1]! * (1 - a) + composited.rgba[so + 1]! * a);
                full[doff + 2] = Math.round(full[doff + 2]! * (1 - a) + composited.rgba[so + 2]! * a);
              }
            }
          }
          resultImage = { width: nativeSource.width, height: nativeSource.height, data: full };
        }
      } else {
        resultImage = { width: selected.pixels.width, height: selected.pixels.height, data: decoded };
      }
      resultFile = `runs/${runKey}/result.png`;
      await writePngRgba(join(outRoot, resultFile), resultImage);
    }
  }

  // Build union of any engine-segmented region masks for diff metrics and sheet overlay.
  let engineMaskUnion: Uint8Array | null = null;
  if (engineRegionMasks.size > 0) {
    const union = new Uint8Array(workingWidth * workingHeight);
    for (const mask of engineRegionMasks.values()) {
      if (mask.width === workingWidth && mask.height === workingHeight) {
        for (let i = 0; i < union.length; i += 1) {
          if (mask.alpha8[i]! > union[i]!) union[i] = mask.alpha8[i]!;
        }
      }
    }
    if (workingWidth === nativeSource.width && workingHeight === nativeSource.height) {
      engineMaskUnion = union;
    }
    if (!effectiveMaskFile) {
      effectiveMaskFile = `runs/${runKey}/effective-mask.png`;
      await writePngRgba(join(outRoot, effectiveMaskFile), alpha8ToRgba(workingWidth, workingHeight, union));
    }
  }

  const outsideChange = resultImage
    ? computeOutsideChangeReport(nativeSource, resultImage, {
        approvedBoxes: task.approvedArea === 'engine-finds-it' ? null : task.approvedArea.boxes,
        evaluationTargetBoxes: task.evaluationTargetBoxes ?? null,
        engineMaskAlpha8: engineMaskUnion,
      })
    : null;

  let judgeResult = null;
  if (!dryRun && !input.skipJudge && resultImage) {
    const apiKey = (process.env.GEMINI_API_KEY ?? process.env.GOOGLE_API_KEY ?? '').trim();
    if (apiKey) {
      try {
        judgeResult = await runMultimodalJudge({
          task,
          runKey,
          budgetTaskRunId: budgetTaskKey,
          source: nativeSource,
          result: resultImage,
          budget,
          apiKey,
        });
      } catch (error) {
        if (error instanceof EvalBudgetExceededError) {
          cappedReason ??= `judge-budget-exceeded: ${error.message}`;
        }
      }
    }
  }

  controller.dispose();

  const usageByProvider: Record<string, {
    turns: number;
    inputTokens: number;
    outputTokens: number;
    cachedInputTokens: number;
    cacheWriteTokens: number;
    estimatedCostMicros: number;
  }> = {};
  for (const turn of plannerTurns) {
    const providerKey = turn.provider ?? status.provider;
    const bucket = (usageByProvider[providerKey] ??= {
      turns: 0,
      inputTokens: 0,
      outputTokens: 0,
      cachedInputTokens: 0,
      cacheWriteTokens: 0,
      estimatedCostMicros: 0,
    });
    bucket.turns += 1;
    if (turn.usage) {
      bucket.inputTokens += turn.usage.inputTokens;
      bucket.outputTokens += turn.usage.outputTokens;
      bucket.cachedInputTokens += turn.usage.cachedInputTokens;
      bucket.cacheWriteTokens += turn.usage.cacheWriteTokens;
      bucket.estimatedCostMicros += turn.usage.estimatedCostMicros;
    }
  }
  const modelUsageByProvider: Readonly<Record<string, RecordedProviderUsageSummary>> = Object.freeze(
    Object.fromEntries(Object.entries(usageByProvider).map(([providerKey, summary]) => [providerKey, Object.freeze({ ...summary })])),
  );

  const record: EvalTaskRunRecord = {
    schemaVersion: 1,
    runKey,
    taskId: task.id,
    runTag: input.runTag,
    category: task.category,
    dryRun,
    startedAt: startedIso,
    finishedAt: new Date().toISOString(),
    sourcePhoto: sourcePhotoPath,
    ...(resolvedReferencePaths.length > 0 ? { referencePhotos: resolvedReferencePaths } : {}),
    ...(view.sentApprovedReferenceDigests && view.sentApprovedReferenceDigests.length > 0
      ? { sentApprovedReferenceDigests: [...view.sentApprovedReferenceDigests] }
      : {}),
    sourceWidth: nativeSource.width,
    sourceHeight: nativeSource.height,
    workingWidth,
    workingHeight,
    prompt: task.prompt,
    approvedArea: task.approvedArea,
    paidCallCap: task.paidCallCap,
    imageHoldMicrosPerCall: input.imageCostMicros,
    plannerProvider: status.provider,
    plannerModel: status.model,
    criticProvider: status.modelRouting.critic.provider ?? status.provider,
    criticModel: status.modelRouting.critic.model,
    modelUsageByProvider,
    modelServiceTier: input.modelServiceTier,
    plannerTurnTimeoutSec: input.plannerTurnTimeoutSec,
    imageProvider: status.imageService?.provider ?? null,
    imageModel: status.imageService?.model ?? null,
    finalPhase: view.phase,
    terminalReason: view.terminalReason ?? null,
    finalSummary: view.summary ?? null,
    deliveryBasis: view.delivery?.basis ?? null,
    selectedCandidateId: selected?.id ?? null,
    resultFile,
    resultWidth: resultImage?.width ?? null,
    resultHeight: resultImage?.height ?? null,
    sourceFile: sourceRelFile,
    effectiveMaskFile,
    firstResultMs,
    totalMs,
    paidImageCalls,
    settledImageMicros,
    heldImageMicros,
    modelCalls: view.modelCalls,
    experimentsCount: experiments.length,
    regionCallsCount: regions.length,
    wholePhotoPauses,
    autonomousAnswers,
    cappedReason,
    plannerTurns,
    regions,
    experiments,
    imageEdits,
    deliveryGateResults,
    candidates: recordedCandidates,
    outsideChange,
    judge: judgeResult,
    error: runError,
  };

  await writeFile(join(outRoot, 'runs', `${runKey}.json`), JSON.stringify(record, null, 2) + '\n', 'utf8');
  return record;
}

// ── 4. Entry Point ───────────────────────────────────────────────────────────
async function main(): Promise<void> {
  const options = parseCliArgs(process.argv.slice(2));
  const taskFile = await loadEvalTasks(options.tasksPath);
  await mkdir(join(options.outRoot, 'runs'), { recursive: true });
  await mkdir(join(options.outRoot, 'sheets'), { recursive: true });

  const selectedTasks = options.only
    ? taskFile.tasks.filter(t => options.only!.includes(t.id))
    : taskFile.tasks;
  if (selectedTasks.length === 0) {
    throw new Error(`No tasks matched --only ${options.only?.join(', ') ?? ''}.`);
  }

  const budget = await EvalBudgetTracker.open(options.budgetLedgerPath, options.budgetMicros);
  process.stdout.write(
    `[eval] Loaded ${selectedTasks.length} task(s). Mode: ${options.dryRun ? 'DRY-RUN (on-device only)' : 'LIVE PAID'}. Budget: $${(budget.settledMicros() / 1_000_000).toFixed(4)} settled + $${(budget.heldMicros() / 1_000_000).toFixed(4)} held / $${(budget.capMicros / 1_000_000).toFixed(2)} cap.\n`,
  );

  // Check if all selected tasks are already completed before starting the engine.
  const pendingTasks: Array<{ task: EvalTaskDefinition; runKey: string }> = [];
  for (const task of selectedTasks) {
    const runKey = options.runTag ? `${task.id}__${options.runTag}` : task.id;
    const recordPath = join(options.outRoot, 'runs', `${runKey}.json`);
    if (!options.force && await fileExists(recordPath)) {
      process.stdout.write(`[eval] Skipping already-completed ${runKey} (use --force to re-run).\n`);
      continue;
    }
    pendingTasks.push({ task, runKey });
  }

  let managed: ManagedEngine | null = null;
  let restoreFetch: (() => void) | null = null;

  try {
    if (pendingTasks.length > 0) {
      let rawPairUri = options.attachUri;
      if (!rawPairUri) {
        managed = await startManagedEngine({
          port: options.port,
          dryRun: options.dryRun,
          imageCostMicros: options.imageCostMicros,
          plannerProvider: options.plannerProvider,
          plannerModel: options.plannerModel,
          plannerExecutable: options.plannerExecutable,
          criticProvider: options.criticProvider,
          criticModel: options.criticModel,
          criticExecutable: options.criticExecutable,
          modelServiceTier: options.modelServiceTier,
          plannerTurnTimeoutSec: options.plannerTurnTimeoutSec,
          taskTimeoutSec: options.taskTimeoutSec,
        });
        rawPairUri = managed.pairUri;
      }
      const { canonical, port } = canonicalPairUri(rawPairUri);
      restoreFetch = installLoopbackRedirect(port);
      const baseWorker = createGeneralImageWorkerClient(canonical);
      process.stdout.write('[eval] Waiting for image engine and SAM 3.1 readiness...\n');
      const status = await waitForEngineReady(baseWorker);
      const criticProvider = status.modelRouting.critic.provider ?? status.provider;
      const criticModel = status.modelRouting.critic.model;
      const criticSummary = criticProvider !== status.provider || criticModel !== status.model
        ? ` critic=${criticProvider}/${criticModel}`
        : '';
      process.stdout.write(
        `[eval] Engine ready: planner=${status.provider}/${status.model}${criticSummary} imageService=${status.imageService ? `${status.imageService.provider}/${status.imageService.model}` : 'off'} sam=${status.regionCapabilities?.length ?? 0}\n`,
      );

      for (const { task, runKey } of pendingTasks) {
        if (!options.dryRun && !budget.canReserve(options.imageCostMicros)) {
          process.stdout.write(
            `[eval] HARD BUDGET STOP before ${runKey}: settled=$${(budget.settledMicros() / 1_000_000).toFixed(4)} held=$${(budget.heldMicros() / 1_000_000).toFixed(4)} remaining=$${(budget.remainingMicros() / 1_000_000).toFixed(4)} < hold $${(options.imageCostMicros / 1_000_000).toFixed(2)}.\n`,
          );
          break;
        }
        process.stdout.write(`[eval] >>> Starting ${runKey} (${task.category}): "${task.prompt}"\n`);
        const record = await runSingleTask({
          task,
          photoRoot: taskFile.defaultPhotoRoot,
          runKey,
          runTag: options.runTag,
          outRoot: options.outRoot,
          baseWorker,
          status,
          budget,
          dryRun: options.dryRun,
          skipJudge: options.skipJudge,
          imageCostMicros: options.imageCostMicros,
          taskTimeoutSec: options.taskTimeoutSec,
          plannerTurnTimeoutSec: options.plannerTurnTimeoutSec,
          modelServiceTier: options.modelServiceTier,
          budgetScope: options.budgetScope,
        });
        const imgUsd = (record.settledImageMicros / 1_000_000).toFixed(4);
        const judgeUsd = ((record.judge?.settledMicros ?? 0) / 1_000_000).toFixed(4);
        const judgeLabel = record.judge ? `${record.judge.overallPass ? 'PASS' : 'FAIL'} (${record.judge.checks.filter(c => c.pass).length}/${record.judge.checks.length})` : 'none';
        process.stdout.write(
          `[eval] <<< Finished ${runKey}: phase=${record.finalPhase} time=${(record.totalMs / 1000).toFixed(1)}s calls=${record.paidImageCalls} spend=$${imgUsd}+judge$${judgeUsd} judge=${judgeLabel} cumulative=$${(budget.settledMicros() / 1_000_000).toFixed(4)}/$${(budget.capMicros / 1_000_000).toFixed(2)}\n`,
        );
        const quotaBlock = detectAgyQuotaBlock(record);
        if (quotaBlock) {
          await writeFile(
            join(options.outRoot, 'quota-blocked.json'),
            JSON.stringify({ runKey, reason: quotaBlock, recordedAt: new Date().toISOString() }, null, 2) + '\n',
            'utf8',
          );
          process.stdout.write(`[eval] QUOTA-BLOCKED STOP after ${runKey}: ${quotaBlock}\n`);
          process.exitCode = 2;
          break;
        }
      }
    }

    const rows = await buildAllSheetsAndSummary({ outRoot: options.outRoot, tasksPath: options.tasksPath });
    process.stdout.write(
      `[eval] Generated ${rows.length} contact sheet(s) and summary table under ${join(options.outRoot, 'sheets')}.\n`,
    );
  } finally {
    restoreFetch?.();
    if (managed) {
      process.stdout.write('[eval] Stopping managed image engine...\n');
      await managed.close();
    }
  }
}

if (!process.env.VITEST) {
  void main().catch(error => {
    process.stderr.write(`[eval] Fatal error: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
