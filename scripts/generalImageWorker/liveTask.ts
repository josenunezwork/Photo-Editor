/**
 * One real image task from the command line: a PNG and a goal in, the delivered PNG and a receipt out.
 *
 * It runs the production controller against the production worker service in this process, with the planner the
 * launcher flags select (`--planner-provider codex-cli` costs nothing metered), the real sandbox, and optionally the real
 * segmentation runner. Nothing is published to an editor: the canvas is the qualification stub. It is the quick loop for
 * seeing what a planner actually does with a change to the harness.
 *
 *   npm run automation:image-worker:live-task -- --allow-live --image <photo.png> --goal "..." --out <directory> \
 *     --planner-provider codex-cli [--mask mask.png] [--reference graphic.png] [--toolkit-image <tag>] [--sam31-python ... --sam31-checkpoint ... --sam31-code-root ...]
 *     [--image-provider gemini --image-cost-micros <per call> --max-image-cost-micros <per task>]
 *     [--no-paid-graphic-print]   (with --reference and an image provider, a placed graphic is offered to the paid print: up to two calls)
 *     [--no-layer-source-standby] (run without the engine server's warm standby sandbox, for the off arm of an A/B)
 *     [--steer "<text>" ...]      (up to 3: after the first turn settles, each is sent as the panel's Send does, in order)
 *
 * The receipt retains reservations and actual image charges with their reported provider usage
 * and when each step happened, in seconds since the task started. `timeline.json` beside it times every model call
 * (role, route, model, tokens), provider request, worker route, segmentation call and Docker command, and the idle
 * gaps between them, in milliseconds since the task started. `paid-responses/` keeps each paid return's raw bytes, the
 * planes its checks read and every check's measurement (`checks-*.json`). `runs/live-task.json` with `runs/live-task/`
 * is the replay capture (turn programs, mattes, atlas metadata, rank picks, source and result): the same layout a
 * scored run leaves, so the frozen solver can replay the task later with no model call. Held-out paths get no capture.
 *
 * `--port <n>` serves this process's worker on another port, so a live task can run beside a running engine on 48732:
 * the editor's client only pairs with 48732, so the tool's own requests are redirected, and its containers carry their
 * own label so neither worker reconciles the other's away.
 */
import { createHash } from 'node:crypto';
import { homedir } from 'node:os';
import { execFile, spawn as nodeSpawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';

import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { boundGeneralImageReferencePixels, GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE } from '@/lib/automation/generalImage/approvedReferences';
import { describePendingPaidAction } from '@/lib/automation/generalImage/paidActionDisclosure';
import { declaredExtraPaidSlots, turnMaySendGraphicPrint } from '@/lib/automation/generalImage/paidTurnCalls';
import { createGeneralImageWorkerClient } from '@/lib/automation/generalImage/client';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImageAsset, type GeneralImageExperimentOutcome, type GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { encodeRgba8Png, encodeRgba8PngFastBytes, type Rgba8Pixels } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { isRecord } from '@/lib/guards';
import {
  assertCaptureDevelopmentPath, createFrozenReplayRecorder, engineRevisionStamp, layerProgramContractDigest,
  LIVE_TASK_CAPTURE_RUN_KEY, writeLiveTaskReplayCapture, type FrozenReplayRecorder,
} from '../engine-eval/frozenCapture';
import { captureCliModelTurns, createAgyDiagnosticInbox, type LiveModelOutput } from './liveTaskModelOutputs';
import { GeneralImageDockerRunner, type GeneralImageDockerRunnerOptions, type GeneralImageSpawn } from './dockerRunner';
import { createGeneralImageLauncherBackend, generalImageLauncherBackendConfiguration, generalImagePlannerUsesCli, type GeneralImageLauncherBackendConfiguration } from './launcherBackend';
import { GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION } from './pythonToolContext';
import { TOOLKIT_INSPECT_FORMAT, parseToolkitInspect } from './toolkitInspect';
import { createQualificationCanvasStub } from './qualification/harness';
import { Sam31Runner } from './sam31Runner';
import { LamaNativeRunner, lamaNativeConfiguration, type LamaNativeConfiguration } from './lamaNativeRunner';
import { createGeneralImageWorkerService } from './service';
import { machineSpendLogPath } from '../spendTotal/read';

const ORIGIN = 'http://127.0.0.1:5173';
const WORKER_PORT = 48732;
const DEFAULT_SOCKET = `${homedir()}/.colima/gimpshop-image-agent/docker.sock`;
const exec = promisify(execFile);

export interface LiveTaskOptions {
  readonly image: string; readonly mask: string | null; readonly goal: string; readonly out: string;
  /** A graphic the person attached and ticked for sending (a logo to place); null when the task has none. */
  readonly reference: string | null;
  /** The paid graphic print is on unless `--no-paid-graphic-print` is given; the older `--paid-graphic-print` is accepted and changes nothing. */
  readonly paidGraphicPrint: boolean;
  /** `--marked-area`: the mask is an area the person marked, as when the editor starts the task beside one. */
  readonly markedArea: boolean;
  readonly dockerSocket: string; readonly toolkitImage: string | null; readonly maxModelCostMicros: number;
  /** The task's image-service allowance; 0 (the default) means the task never asks the image service. */
  readonly maxImageCostMicros: number;
  readonly sam31: Readonly<{ python: string; checkpoint: string; codeRoot: string }> | null;
  /** The port this process's worker listens on; 48732 unless a running engine already holds it. */
  readonly port: number;
  readonly prewarmPhoto: boolean;
  /** Big LaMa on MPS for inpaint:lama tiles (`--lama-python`, `--lama-weights`); null runs every tile in the sandbox. */
  readonly lamaNative: LamaNativeConfiguration | null;
  /** The engine server's warm standby sandbox; on unless `--no-layer-source-standby` (the off arm of an A/B). */
  readonly layerSourceStandby: boolean;
  /** `--steer "<text>"` in the order given (at most LIVE_TASK_MAX_STEERS): goal text sent after the first turn settles. */
  readonly steers: readonly string[];
}

/** How many `--steer` texts one live task takes. */
export const LIVE_TASK_MAX_STEERS = 3;

/** Every `--steer` value in order. A steer is goal text, never a path: a bare absolute path is refused. */
export function liveTaskSteers(args: readonly string[]): readonly string[] {
  const steers: string[] = [];
  args.forEach((arg, at) => {
    if (arg !== '--steer') return;
    const text = args[at + 1];
    if (text === undefined || text.startsWith('--')) throw new Error('Invalid --steer value.');
    if (text.trim().length === 0 || text.length > 4000) throw new Error('--steer must be 1 to 4000 characters.');
    if (isAbsolute(text.trim()) && !/\s/.test(text.trim())) throw new Error('--steer is goal text, not a path.');
    steers.push(text);
  });
  if (steers.length > LIVE_TASK_MAX_STEERS) throw new Error(`At most ${String(LIVE_TASK_MAX_STEERS)} --steer values.`);
  return Object.freeze(steers);
}

/** Parses this tool's own flags; the launcher's planner and image flags are read from the same argument list separately. */
export function liveTaskOptions(args: readonly string[]): LiveTaskOptions {
  const value = (name: string): string | null => {
    const at = args.indexOf(name); if (at < 0) return null;
    const next = args[at + 1]; if (!next || next.startsWith('--')) throw new Error(`Invalid ${name} value.`); return next;
  };
  if (!args.includes('--allow-live')) throw new Error('A live task calls a real model: pass --allow-live.');
  const image = value('--image'), goal = value('--goal'), out = value('--out'), mask = value('--mask'), reference = value('--reference');
  if (!image || !goal || !out) throw new Error('A live task needs --image <png>, --goal <text> and --out <directory>.');
  for (const [name, path] of [['--image', image], ['--out', out], ['--mask', mask], ['--reference', reference]] as const) if (path !== null && !isAbsolute(path)) throw new Error(`${name} must be an absolute path.`);
  if (goal.trim().length === 0 || goal.length > 4000) throw new Error('--goal must be 1 to 4000 characters.');
  const cost = value('--max-model-cost-micros'), maxModelCostMicros = cost === null ? 1_260_000 : Number(cost);
  if (!Number.isSafeInteger(maxModelCostMicros) || maxModelCostMicros < 1000 || maxModelCostMicros > 20_000_000) throw new Error('Invalid --max-model-cost-micros value.');
  const imageCost = value('--max-image-cost-micros'), maxImageCostMicros = imageCost === null ? 0 : Number(imageCost);
  if (!Number.isSafeInteger(maxImageCostMicros) || maxImageCostMicros < 0 || maxImageCostMicros > 20_000_000) throw new Error('Invalid --max-image-cost-micros value.');
  const sam = [value('--sam31-python'), value('--sam31-checkpoint'), value('--sam31-code-root')];
  if (sam.some(Boolean) && !sam.every(Boolean)) throw new Error('Segmentation needs --sam31-python, --sam31-checkpoint and --sam31-code-root together.');
  const portValue = value('--port'), port = portValue === null ? WORKER_PORT : Number(portValue);
  if (!Number.isSafeInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid --port value.');
  return Object.freeze({
    image, mask, reference, paidGraphicPrint: !args.includes('--no-paid-graphic-print'), markedArea: args.includes('--marked-area'), goal, out, port, prewarmPhoto: args.includes('--prewarm-photo'), dockerSocket: value('--docker-socket') ?? DEFAULT_SOCKET, toolkitImage: value('--toolkit-image'), maxModelCostMicros, maxImageCostMicros,
    sam31: sam.every(Boolean) ? Object.freeze({ python: sam[0]!, checkpoint: sam[1]!, codeRoot: sam[2]! }) : null,
    lamaNative: lamaNativeConfiguration(value), layerSourceStandby: !args.includes('--no-layer-source-standby'), steers: liveTaskSteers(args),
  });
}

/** The engine server's standby settings (scripts/general-image-worker.ts): one warm sandbox and a 120 s parked window. */
export const LIVE_TASK_LAYER_SOURCE_IDLE_MS = 120_000;

/** The sandbox runner's options for this task: the engine server's standby values unless the off arm was asked for. */
export function liveTaskRunnerOptions(
  options: Pick<LiveTaskOptions, 'dockerSocket' | 'port' | 'layerSourceStandby'>,
  toolkit: Pick<GeneralImageDockerRunnerOptions, 'image' | 'pythonToolQualification'>,
  spawn: GeneralImageSpawn,
): GeneralImageDockerRunnerOptions {
  const namespace = liveTaskWorkerNamespace(options.port);
  return {
    dockerSocket: options.dockerSocket, ...toolkit, spawn, ...(namespace ? { namespace } : {}),
    ...(options.layerSourceStandby ? { layerSourceStandby: true, layerSourceIdleMs: LIVE_TASK_LAYER_SOURCE_IDLE_MS } : {}),
  };
}

/**
 * Tears a live task down. The runner is drained whatever else fails, so the standby (and any parked container) is
 * removed before the process exits; the first failure is rethrown afterwards.
 */
export async function closeLiveTask(parts: Readonly<{
  service: { close(): Promise<void> }; runner: { drain(): Promise<void> };
  sam31?: { close(): Promise<void> } | undefined; lamaNative?: { close(): Promise<void> } | undefined;
}>): Promise<void> {
  const failures: unknown[] = [];
  await parts.service.close().catch((error: unknown) => { failures.push(error); });
  await parts.runner.drain().catch((error: unknown) => { failures.push(error); });
  await parts.sam31?.close().catch(() => undefined); await parts.lamaNative?.close().catch(() => undefined);
  if (failures.length > 0) throw failures[0];
}

/** The live task runs with the near-miss second call on (its own slot, within --max-image-cost); the product UI leaves it off. */
export const LIVE_TASK_NEAR_MISS = 'auto' as const;

/**
 * What the paid control beside Start shows for this request, by the rule the panel uses, for the receipt: one image,
 * its tries and the most they hold. Null without an image allowance, and for a marked-area run: there the panel
 * shows the smaller regional hold of the worker's own service, which this tool does not read, so it records no line
 * instead of one the panel would not have shown.
 */
export function liveTaskPaidShownBeforeStart(
  options: Pick<LiveTaskOptions, 'maxImageCostMicros' | 'paidGraphicPrint' | 'markedArea'>,
  planner: Pick<GeneralImageLauncherBackendConfiguration, 'imageCost'>,
  startInput: Parameters<typeof turnMaySendGraphicPrint>[0],
  view: GeneralImageTaskView | null,
) {
  if (planner.imageCost === null || options.maxImageCostMicros <= 0 || options.markedArea) return null;
  return describePendingPaidAction({
    entry: 'start', allowImageServices: true, perImageMicros: planner.imageCost, maxCallHoldMicros: planner.imageCost, view, remainingAllowanceMicros: options.maxImageCostMicros,
    // The live task's controller declares the near-miss slot for its Start turn (LIVE_TASK_NEAR_MISS), so the line
    // recorded as shown includes it, as the turn it plans does.
    startExtraSlots: declaredExtraPaidSlots({ graphicPrintRetry: options.paidGraphicPrint && turnMaySendGraphicPrint(startInput),
      nearMissRefine: LIVE_TASK_NEAR_MISS === 'auto' }),
  });
}

/** An image allowance needs an image service to spend it on: the launcher's `--image-cost-micros` per-call ceiling. */
export function liveTaskImageServiceCheck(options: Pick<LiveTaskOptions, 'maxImageCostMicros'>, planner: Pick<GeneralImageLauncherBackendConfiguration, 'imageCost'>): void {
  if (options.maxImageCostMicros > 0 && planner.imageCost === null) throw new Error('--max-image-cost-micros needs an image service: pass --image-cost-micros (and --image-provider).');
  if (options.maxImageCostMicros > 0 && planner.imageCost !== null && options.maxImageCostMicros < planner.imageCost) throw new Error('--max-image-cost-micros must cover at least one image request (--image-cost-micros).');
}

/** The raw provider outputs of a live task live under its own receipt directory, never in the repository. */
export function liveTaskPaidArchive(out: string): string { return join(out, 'paid-responses'); }

/**
 * The recorder for this task's replay capture, or null with the reason when the photo or the receipt directory is
 * held-out data (by name or through a symlink): such a task runs as usual and leaves no capture.
 */
export async function liveTaskReplayRecorder(
  options: Pick<LiveTaskOptions, 'image' | 'out'>, source: Readonly<{ width: number; height: number; rgba: Uint8Array }>,
): Promise<Readonly<{ recorder: FrozenReplayRecorder; refused: null } | { recorder: null; refused: string }>> {
  try {
    await assertCaptureDevelopmentPath(options.image);
    await assertCaptureDevelopmentPath(options.out);
  } catch (error) { return { recorder: null, refused: error instanceof Error ? error.message : 'refused' }; }
  return {
    refused: null,
    recorder: createFrozenReplayRecorder({
      runKey: LIVE_TASK_CAPTURE_RUN_KEY, workingWidth: source.width, workingHeight: source.height,
      workingSourceSha256: createHash('sha256').update(source.rgba).digest('hex'),
    }),
  };
}

/** Private ports reconcile only their own containers; the default port retains the normal worker namespace. */
export function liveTaskWorkerNamespace(port: number): string | undefined { return port === WORKER_PORT ? undefined : `live-task-${String(port)}`; }

/** Seconds since the task started, to a tenth, for the receipt's steps; 0 before it starts. */
export function liveTaskSeconds(startedAt: number | null, now: number): number {
  return startedAt === null ? 0 : Math.max(0, Math.round((now - startedAt) / 100) / 10);
}

/** What the task reserved against each limit. Reservations are upper bounds; the provider decides the final charge. */
export function liveTaskSpend(view: Pick<GeneralImageTaskView, 'modelCostMicros' | 'imageCostMicros' | 'imageReceipts'>, options: Pick<LiveTaskOptions, 'maxModelCostMicros' | 'maxImageCostMicros'>) {
  return { modelCostMicros: view.modelCostMicros, maxModelCostMicros: options.maxModelCostMicros, imageCostMicros: view.imageCostMicros, maxImageCostMicros: options.maxImageCostMicros, imageReceipts: view.imageReceipts ?? [] };
}

/** What a refused request asked for, without its pixels or program text. */
export function refusedRequest(body: unknown): unknown {
  if (typeof body !== 'string') return null;
  try {
    const value = JSON.parse(body) as Record<string, unknown>;
    return Object.fromEntries(Object.entries(value).filter(([key]) => ['operation', 'targetRegionId', 'maskRegionIds', 'role', 'routing', 'intentEpoch'].includes(key)));
  } catch { return null; }
}

export interface LiveTimelineEvent { readonly kind: 'model-turn' | 'provider' | 'worker' | 'sam' | 'docker' | 'experiment' | 'lama-native' | 'steer'; readonly startMs: number; readonly endMs: number; readonly [detail: string]: unknown }

export function rebaseLiveTimelineEvent(event: LiveTimelineEvent, offsetMs: number): LiveTimelineEvent {
  return { ...event, startMs: event.startMs - offsetMs, endMs: event.endMs - offsetMs, ...(typeof event.headersMs === 'number' ? { headersMs: event.headersMs - offsetMs } : {}) };
}

/** Wall time not covered by any timed step, ranked: the gaps between steps, in milliseconds. */
export function liveTimelineGaps(events: readonly Pick<LiveTimelineEvent, 'startMs' | 'endMs'>[], endMs: number): { readonly coveredMs: number; readonly gaps: readonly { readonly startMs: number; readonly ms: number }[] } {
  const spans = events.map(event => [Math.max(0, event.startMs), Math.min(endMs, event.endMs)] as const).filter(([start, end]) => end > start).sort((a, b) => a[0] - b[0]);
  const gaps: { startMs: number; ms: number }[] = []; let cursor = 0, covered = 0;
  for (const [start, end] of spans) {
    if (start > cursor) gaps.push({ startMs: cursor, ms: start - cursor });
    if (end > cursor) { covered += end - Math.max(start, cursor); cursor = end; }
  }
  if (endMs > cursor) gaps.push({ startMs: cursor, ms: endMs - cursor });
  return { coveredMs: covered, gaps: gaps.sort((a, b) => b.ms - a.ms) };
}

/** Token counts from a Responses body, or null; never its text. */
export function providerUsage(text: string): Record<string, number | string> | null {
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    const usage = value.usage as Record<string, unknown> | undefined;
    const out: Record<string, number | string> = {};
    if (typeof value.model === 'string') out.model = value.model;
    if (isRecord(value.reasoning) && typeof value.reasoning.effort === 'string') out.reasoningEffort = value.reasoning.effort;
    if (typeof value.input_tokens === 'number') out.inputTokens = value.input_tokens;
    if (usage && typeof usage.input_tokens === 'number') out.inputTokens = usage.input_tokens;
    if (usage && typeof usage.output_tokens === 'number') out.outputTokens = usage.output_tokens;
    const cached = (usage?.input_tokens_details as Record<string, unknown> | undefined)?.cached_tokens, reasoning = (usage?.output_tokens_details as Record<string, unknown> | undefined)?.reasoning_tokens;
    if (typeof cached === 'number') out.cachedTokens = cached;
    if (typeof reasoning === 'number') out.reasoningTokens = reasoning;
    return Object.keys(out).length ? out : null;
  } catch { return null; }
}

/** The layers of a held program as programs.json records them (no pixels, no program text). */
export function liveTaskProgramLayers(program: NonNullable<GeneralImageTaskView['layerProgram']>): unknown[] {
  return [...program.pre, ...program.post].map(layer => layer.kind === 'patch'
    ? { id: layer.id, kind: layer.kind, where: layer.where, source: layer.source, ...(layer.over ? { over: layer.over } : {}), detail: layer.detail, ...(layer.blend ? { blend: layer.blend } : {}) }
    : { id: layer.id, kind: layer.kind });
}

/** One steered turn as receipt.json records it. */
export interface LiveTaskSteerRecord {
  readonly index: number; readonly text: string;
  /** What controller.steer answered; a 'refused' steer is recorded and never retried. */
  readonly outcome: 'queued' | 'replaced' | 'started' | 'refused';
  /** Seconds since the task started when the steer was sent, and how long its turn took to settle. */
  readonly atSeconds: number; readonly seconds: number;
  /** False when the turn did not settle within the wait; the rest of the record is the state at the timeout. */
  readonly settled: boolean;
  /** Model calls the steered turn made (the task's count after it, less the count before). */
  readonly modelCalls: number;
  readonly phase: GeneralImageTaskView['phase']; readonly terminalReason: GeneralImageTaskView['terminalReason'] | null; readonly summary: string;
  readonly selectedCandidateId: string | null; readonly candidates: number;
  /** The program the steered turn held when it settled: its layers, queries and attempt count; null without one. */
  readonly program: Readonly<{ steerEpoch: number | null; layers: unknown[]; queries: unknown; attempts: number }> | null;
}

/** The default wait for one steered turn to settle; the task's own deadline still ends it sooner. */
export const LIVE_TASK_STEER_WAIT_MS = 20 * 60_000;
const SETTLED_PHASES: readonly GeneralImageTaskView['phase'][] = ['ready', 'partial', 'unsupported', 'needs-input', 'failed', 'stopped', 'expired', 'published'];

type LiveTaskSteerController = Pick<ReturnType<typeof createGeneralImageTaskController>, 'steer' | 'getSnapshot' | 'subscribe'>;

/**
 * Sends each `--steer` text with controller.steer (the call the panel's Send makes) once the previous turn settled,
 * waits for the steered turn to settle, and records it. A steered turn counts as settled once a busy phase was seen
 * after the steer and the phase is settled again; a steer that left the intent unchanged settles at once. With no
 * steers it touches nothing.
 */
export async function runLiveTaskSteers(
  controller: LiveTaskSteerController, steers: readonly string[],
  clock: Readonly<{ at: () => number; ms: () => number; timeline: LiveTimelineEvent[]; waitMs?: number; afterSettle?: () => Promise<void> }>,
): Promise<LiveTaskSteerRecord[]> {
  const records: LiveTaskSteerRecord[] = [];
  for (const [index, text] of steers.entries()) {
    const before = controller.getSnapshot(), atSeconds = clock.at(), startMs = clock.ms(), started = Date.now();
    let busySeen = false;
    const settledNow = (): boolean => {
      const view = controller.getSnapshot();
      if (!SETTLED_PHASES.includes(view.phase)) busySeen = true;
      return busySeen && SETTLED_PHASES.includes(view.phase);
    };
    let settled = true;
    // Subscribed before the steer, so a busy phase set synchronously by it is seen.
    let wake = (): void => undefined;
    const unsubscribe = controller.subscribe(() => { if (settledNow()) wake(); });
    const outcome = controller.steer(text);
    try {
      if (outcome === 'queued' || outcome === 'replaced' || (outcome === 'started' && controller.getSnapshot().intentRevision !== before.intentRevision)) {
        settled = await new Promise<boolean>(resolve => {
          const timer = setTimeout(() => resolve(false), clock.waitMs ?? LIVE_TASK_STEER_WAIT_MS);
          wake = () => { clearTimeout(timer); resolve(true); };
          if (settledNow()) wake();
        });
        if (settled) await clock.afterSettle?.();
      }
    } finally { unsubscribe(); }
    const view = controller.getSnapshot(), program = view.layerProgram ?? null;
    const record: LiveTaskSteerRecord = {
      index, text, outcome, atSeconds, seconds: Math.round((Date.now() - started) / 100) / 10, settled,
      modelCalls: view.modelCalls - before.modelCalls, phase: view.phase, terminalReason: view.terminalReason ?? null, summary: view.summary,
      selectedCandidateId: view.selectedCandidateId ?? null, candidates: view.candidates.length,
      program: program ? { steerEpoch: view.steerEpoch ?? null, layers: liveTaskProgramLayers(program), queries: program.queries, attempts: program.attempts.length } : null,
    };
    records.push(record);
    clock.timeline.push({ kind: 'steer', index, outcome, settled, startMs, endMs: clock.ms(), modelCalls: record.modelCalls, phase: record.phase });
  }
  return records;
}

/** The receipt with the steered turns appended after every existing key; without steers it is the receipt unchanged. */
export function liveTaskReceiptWithSteers<T extends object>(receipt: T, steers: readonly LiveTaskSteerRecord[]): T | (T & { steers: readonly LiveTaskSteerRecord[] }) {
  return steers.length === 0 ? receipt : { ...receipt, steers };
}

/** The preview metadata lines a provider request carried (their text only, never the images). */
function previewMetadata(body: unknown): string[] {
  try {
    const value = JSON.parse(String(body)) as { input?: { content?: { type?: string; text?: string }[] }[] };
    return (value.input ?? []).flatMap(item => item.content ?? []).flatMap(part => part.type === 'input_text' && part.text?.startsWith('{"assetId"') ? [part.text] : []);
  } catch { return []; }
}

async function pngAsset(path: string, id: 'source' | 'mask'): Promise<GeneralImageAsset> {
  const pixels = await decodePngPixels(new Uint8Array(await readFile(path)));
  if (pixels.width * pixels.height > GENERAL_IMAGE_LIMITS.maxPixels) throw new Error(`${path} is larger than ${GENERAL_IMAGE_LIMITS.maxPixels} pixels.`);
  const encoded = encodeGeneralImagePixels(pixels.width, pixels.height, pixels.data);
  if (!encoded) throw new Error(`${path} could not be read as RGBA pixels.`);
  return { id, name: id === 'source' ? 'Photo' : 'Mask', role: id, ...encoded };
}

/** The attached graphic as the app would hold it: bounded to the reference limits, alpha kept. */
async function referenceAsset(path: string): Promise<GeneralImageAsset> {
  const pixels = await decodePngPixels(new Uint8Array(await readFile(path)));
  const bounded = boundGeneralImageReferencePixels(pixels.width, pixels.height, pixels.data);
  if (!bounded) throw new Error(`${path} could not be read as a reference image.`);
  return { id: 'reference-1', name: basename(path), role: 'reference', ...bounded };
}

const POINT_LIMIT = 8;
const boundedPoints = (value: unknown): [number, number][] => Array.isArray(value)
  ? value.slice(0, POINT_LIMIT).flatMap(point => Array.isArray(point) && typeof point[0] === 'number' && typeof point[1] === 'number' ? [[point[0], point[1]] as [number, number]] : [])
  : [];
function boundedPointPrompt(prompt: Record<string, unknown>): { foreground: [number, number][]; background: [number, number][]; box: Record<string, number> | null } {
  const box = isRecord(prompt.box) ? Object.fromEntries(['left', 'top', 'right', 'bottom'].flatMap(key => typeof prompt.box![key as never] === 'number' ? [[key, prompt.box![key as never] as number]] : [])) : null;
  return { foreground: boundedPoints(prompt.foreground), background: boundedPoints(prompt.background), box };
}

/** A SAM mask as the grey RGBA the evidence PNG shows: the mask value in R, G and B, opaque. */
export function maskRgba(alpha: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(alpha.length * 4);
  for (let i = 0; i < alpha.length; i++) { const value = alpha[i]!; rgba[i * 4] = value; rgba[i * 4 + 1] = value; rgba[i * 4 + 2] = value; rgba[i * 4 + 3] = 255; }
  return rgba;
}

/** Mask bytes (1 per pixel) the live task holds to write after `wallMs`; past this a mask is written in-task, fast. */
export const LIVE_TASK_DEFERRED_PNG_BYTES = 64 * 1024 * 1024;

/** PNG writing on the task clock, kept outside `events` in timeline.json so gap attribution can see it. */
export interface LiveTaskPngWriteEvent { readonly kind: 'png-write'; readonly phase: 'in-task' | 'after-wall'; readonly startMs: number; readonly endMs: number; readonly files: number; readonly bytes: number }

export interface LiveTaskPngEncoders { readonly encode: (pixels: Rgba8Pixels) => Uint8Array; readonly fastEncode: (pixels: Rgba8Pixels) => Uint8Array }

export interface LiveTaskPngWriter {
  /** A SAM evidence mask: held until `flush` while under the byte cap, otherwise written now with the fast encoder. */
  mask(file: string, width: number, height: number, alpha: Uint8Array): Promise<void>;
  /** A file whose pixels the caller already holds (a candidate, the result): decoded and written at `flush`. */
  later(file: string, width: number, height: number, rgba: () => Uint8Array | null): void;
  /** Writes everything held, at the default level, as one after-wall event. Call it after `wallMs` is taken. */
  flush(): Promise<void>;
  readonly events: readonly LiveTaskPngWriteEvent[];
  /** The most mask bytes held at once. */
  peakHeldBytes(): number;
}

/**
 * Receipt PNGs (SAM evidence, candidates, result) are written after the timed task, so speed baselines no longer
 * charge the engine for receipt encoding that Ask never does. Pixels are unchanged; only when bytes are encoded moves.
 */
export function createLiveTaskPngWriter(
  out: string, ms: () => number,
  options: Readonly<{ encoders?: LiveTaskPngEncoders; deferredBytes?: number; write?: (path: string, bytes: Uint8Array) => Promise<void> }> = {},
): LiveTaskPngWriter {
  const encoders = options.encoders ?? { encode: pixels => encodeRgba8Png(pixels), fastEncode: encodeRgba8PngFastBytes };
  const cap = options.deferredBytes ?? LIVE_TASK_DEFERRED_PNG_BYTES;
  const write = options.write ?? ((path: string, bytes: Uint8Array) => writeFile(path, bytes));
  const pending: { file: string; width: number; height: number; rgba: () => Uint8Array | null; held: number }[] = [];
  const events: LiveTaskPngWriteEvent[] = [];
  let held = 0, peak = 0;
  return {
    async mask(file, width, height, alpha) {
      if (held + alpha.length <= cap) {
        pending.push({ file, width, height, rgba: () => maskRgba(alpha), held: alpha.length });
        held += alpha.length; peak = Math.max(peak, held);
        return;
      }
      const startMs = ms(), bytes = encoders.fastEncode({ width, height, data: maskRgba(alpha) });
      await write(join(out, file), bytes);
      events.push({ kind: 'png-write', phase: 'in-task', startMs, endMs: ms(), files: 1, bytes: bytes.length });
    },
    later(file, width, height, rgba) { pending.push({ file, width, height, rgba, held: 0 }); },
    async flush() {
      if (pending.length === 0) return;
      const startMs = ms();
      let files = 0, bytes = 0;
      for (const item of pending.splice(0)) {
        const data = item.rgba();
        held -= item.held;
        if (!data) continue;
        const png = encoders.encode({ width: item.width, height: item.height, data });
        await write(join(out, item.file), png);
        files++; bytes += png.length;
      }
      events.push({ kind: 'png-write', phase: 'after-wall', startMs, endMs: ms(), files, bytes });
    },
    events,
    peakHeldBytes: () => peak,
  };
}

/**
 * What grounding saw, kept beside the receipt: each scene text query with its masks (PNG per mask, box and score),
 * and each image the paid provider returned. A missed target otherwise leaves no trace of which step dropped it.
 */
export async function keepGroundingEvidence(
  out: string, route: string, body: unknown, text: string, diagnostics: { evidence: unknown[]; images: number },
  pngs?: Pick<LiveTaskPngWriter, 'mask'>,
): Promise<void> {
  try {
    if (route === 'sam/scene-query' && typeof body === 'string') {
      const asked = JSON.parse(body) as Record<string, unknown>;
      const reply = JSON.parse(text) as { masks?: { alpha8Base64?: string; width?: number; height?: number; score?: number; label?: string; unreliable?: true }[] };
      const index = diagnostics.evidence.length;
      const masks = [];
      for (const [maskIndex, mask] of (reply.masks ?? []).entries()) {
        const { width = 0, height = 0 } = mask;
        const alpha = typeof mask.alpha8Base64 === 'string' ? Buffer.from(mask.alpha8Base64, 'base64') : null;
        if (!alpha || alpha.length !== width * height) continue;
        let left = width, top = height, right = -1, bottom = -1, area = 0;
        for (let i = 0; i < alpha.length; i++) {
          const value = alpha[i]!;
          if (value < 128) continue;
          area++;
          const x = i % width, y = (i - x) / width;
          left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
        }
        const file = `sam-${String(index)}-${String(maskIndex)}.png`;
        if (pngs) await pngs.mask(file, width, height, alpha);
        else await writeFile(join(out, file), encodeRgba8Png({ width, height, data: maskRgba(alpha) }));
        masks.push({ file, score: mask.score, label: mask.label ?? null, unreliable: mask.unreliable === true, area, box: area ? { left, top, right, bottom } : null });
      }
      // A points query is kept with its clicks and label (numbers and a short label only), so a miss can be read against what was aimed at.
      const clicks = asked.kind === 'segment-points' && isRecord(asked.prompt) ? { prompt: boundedPointPrompt(asked.prompt), label: typeof asked.label === 'string' ? asked.label.slice(0, 160) : null } : {};
      diagnostics.evidence.push({ index, kind: asked.kind, text: asked.text ?? null, box: asked.box ?? null, ...clicks, masks });
      return;
    }
    if (!route.startsWith('/v1beta/') || !text.includes('"data"')) return;
    // Image providers answer with base64 under `data` (generateContent parts, interactions outputs); the request's
    // `text` entries are the compiled prompt the provider saw.
    const walk = (value: unknown, visit: (record: Record<string, unknown>) => void): void => {
      if (Array.isArray(value)) for (const item of value) walk(item, visit);
      else if (isRecord(value)) { visit(value); for (const item of Object.values(value)) walk(item, visit); }
    };
    const prompts: string[] = [];
    if (typeof body === 'string') walk(JSON.parse(body), record => { if (typeof record.text === 'string') prompts.push(record.text); });
    const images: { data: string; mime: string }[] = [];
    walk(JSON.parse(text), record => {
      const mime = [record.mimeType, record.mime_type].find(value => typeof value === 'string') as string | undefined;
      if (typeof record.data === 'string' && record.data.length > 1000) images.push({ data: record.data, mime: mime ?? '' });
    });
    const files = [];
    for (const image of images) {
      diagnostics.images++;
      const file = `provider-image-${String(diagnostics.images)}.${image.mime.includes('jpeg') ? 'jpg' : 'png'}`;
      await writeFile(join(out, file), Buffer.from(image.data, 'base64'));
      files.push(file);
    }
    diagnostics.evidence.push({ provider: route, prompts, files });
  } catch { /* diagnostics never stop a task */ }
}

async function runLiveTask(args: readonly string[]): Promise<void> {
  const options = liveTaskOptions(args), planner = generalImageLauncherBackendConfiguration(args);
  liveTaskImageServiceCheck(options, planner);
  if (!generalImagePlannerUsesCli(planner.plannerProvider) && !process.env.OPENAI_API_KEY && !process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) throw new Error('An API planner needs its key in the environment; a CLI planner needs none.');
  await mkdir(options.out, { recursive: true });
  // The timeline clock starts now; steps before the task (status, warmup) have negative times.
  const timeline: LiveTimelineEvent[] = [], providerOutputs: (LiveModelOutput | { startMs: number; previews: string[]; text: string })[] = [];
  const diagnostics = { evidence: [] as unknown[], images: 0 };
  let timelineZero = Date.now();
  const ms = (): number => Date.now() - timelineZero;
  const pngs = createLiveTaskPngWriter(options.out, ms);
  const original = globalThis.fetch;
  const workerOrigin = `http://127.0.0.1:${String(WORKER_PORT)}`;
  // Installed before the backend exists, because the provider keeps the fetch it was created with.
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    let url = String(input instanceof Request ? input.url : input);
    const worker = url.startsWith('http://127.0.0.1');
    if (worker && options.port !== WORKER_PORT && url.startsWith(workerOrigin)) url = `http://127.0.0.1:${String(options.port)}` + url.slice(workerOrigin.length);
    const headers = new Headers(init?.headers); if (worker) headers.set('Origin', ORIGIN);
    const startMs = ms(), requestBytes = typeof init?.body === 'string' ? Buffer.byteLength(init.body) : 0;
    let asked: Record<string, unknown> = {};
    if (worker && typeof init?.body === 'string') { try { const body = JSON.parse(init.body) as Record<string, unknown>; asked = Object.fromEntries(Object.entries(body).filter(([key]) => ['role', 'operation', 'kind'].includes(key))); if (isRecord(body.routing)) asked.route = body.routing.route; } catch { /* not JSON */ } }
    const response = await original(url, { ...init, headers });
    const headersMs = ms();
    const text = await response.clone().text().catch(() => '');
    const route = worker ? (url.split('/v1/')[1] ?? url).split('?')[0] : new URL(url).pathname;
    timeline.push({ kind: worker ? 'worker' : 'provider', route, startMs, headersMs, endMs: ms(), status: response.status, requestBytes, responseBytes: Buffer.byteLength(text), ...asked, ...(worker ? {} : providerUsage(text) ?? {}) });
    // What the model answered, kept beside the timeline: a refused proposal otherwise shows only as a failed turn.
    if (!worker && route === '/v1/responses') { try { const output = (JSON.parse(text) as { output_text?: unknown; output?: { content?: { type?: string; text?: string }[] }[] }); providerOutputs.push({ startMs, previews: previewMetadata(init?.body), text: typeof output.output_text === 'string' ? output.output_text : (output.output ?? []).flatMap(item => item.content ?? []).filter(part => part.type === 'output_text').map(part => part.text).join('') }); } catch { /* not JSON */ } }
    await keepGroundingEvidence(options.out, route, init?.body, text, diagnostics, pngs);
    if (worker && response.status !== 200 && !url.endsWith('/cancel')) steps.push({ kind: 'refused', seconds: at(), route, status: response.status, body: text.slice(0, 4000), asked: refusedRequest(init?.body) });
    return response;
  }) as typeof fetch;
  const source = await pngAsset(options.image, 'source'), mask = options.mask ? await pngAsset(options.mask, 'mask') : null;
  if (mask && (mask.width !== source.width || mask.height !== source.height)) throw new Error('--mask must have the image dimensions.');
  // The named helpers are advertised only for the toolkit image, identified by the id Docker reports for the tag.
  const toolkit = options.toolkitImage
    ? await (async () => { const { imageId, inpaintRegion } = parseToolkitInspect((await exec('docker', ['--host', `unix://${options.dockerSocket}`, 'image', 'inspect', '--format', TOOLKIT_INSPECT_FORMAT, options.toolkitImage!])).stdout); return { image: options.toolkitImage!, pythonToolQualification: { imageId, revision: GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION, ...(inpaintRegion ? { inpaintRegion } : {}) } }; })()
    : {};
  const spawnDocker: GeneralImageSpawn = (command, args) => {
    const startMs = ms(), child = nodeSpawn(command, [...args], { stdio: 'pipe', env: { PATH: process.env.PATH, HOME: process.env.HOME, DOCKER_CONFIG: '/dev/null', LANG: 'C' } });
    child.once('close', code => { timeline.push({ kind: 'docker', command: args.slice(2, args[2] === 'container' || args[2] === 'image' ? 4 : 3).join(' '), startMs, endMs: ms(), code }); });
    return child;
  };
  const runner = new GeneralImageDockerRunner(liveTaskRunnerOptions(options, toolkit, spawnDocker));
  if (!await runner.available()) throw new Error('The sandbox is unavailable: start the container runtime and check --docker-socket and --toolkit-image.');
  const steps: unknown[] = [];
  // Set just before the task starts; each step carries its seconds since then.
  let taskStartedAt: number | null = null;
  const at = (): number => liveTaskSeconds(taskStartedAt, Date.now());
  const experiment = runner.experiment.bind(runner);
  runner.experiment = async (request, signal): Promise<GeneralImageExperimentOutcome> => {
    const startMs = ms();
    const outcome = await experiment(request, signal);
    timeline.push({ kind: 'experiment', startMs, endMs: ms(), outcome: outcome.kind, assets: request.assets.length });
    steps.push({ kind: 'experiment', seconds: at(), assets: request.assets.map(asset => `${asset.id}:${asset.role}`), program: request.program.split('\n').filter(line => !line.startsWith('import zlib as _gp_z')).join('\n'), outcome: outcome.kind === 'candidate' ? outcome.report : outcome });
    return outcome;
  };
  const sam31 = options.sam31 ? new Sam31Runner(options.sam31) : undefined;
  if (sam31) {
    const segment = sam31.segment.bind(sam31);
    sam31.segment = async (request, signal) => {
      const startMs = ms(), value = await segment(request, signal);
      timeline.push({ kind: 'sam', startMs, endMs: ms(), prompt: isRecord(request) ? Object.keys(request).filter(key => !['image', 'rgbaBase64', 'pixels'].includes(key)).join(',') : null, masks: isRecord(value) && Array.isArray(value.masks) ? value.masks.length : null, elapsedMs: isRecord(value) && isRecord(value.elapsedMs) ? value.elapsedMs : null });
      return value;
    };
  }
  const lamaNative = options.lamaNative ? new LamaNativeRunner(options.lamaNative) : undefined;
  if (lamaNative) {
    const inpaintTile = lamaNative.inpaintTile.bind(lamaNative);
    lamaNative.inpaintTile = async (rgba, mask, width, height, signal) => {
      const startMs = ms(), value = await inpaintTile(rgba, mask, width, height, signal);
      timeline.push({ kind: 'lama-native', startMs, endMs: ms(), width, height, outcome: value.kind, ...(value.kind === 'pixels' ? { elapsedMs: Math.round(value.elapsedMs) } : { reason: value.reason }) });
      return value;
    };
  }
  // Every paid return is kept beside the receipt with the planes and per-check measurements its composition read
  // (`paid-responses/call-*/`), so a refused patch can be replayed at $0. The archive refuses held-out paths.
  const agyInbox = createAgyDiagnosticInbox();
  const backend = createGeneralImageLauncherBackend(planner, { ...process.env, GENERAL_IMAGE_EVAL_PAID_ARCHIVE: liveTaskPaidArchive(options.out) }, 'live-task', undefined, { onAgyDiagnostic: agyInbox.push });
  const propose = backend.propose.bind(backend);
  let plannerModel: string | null = null;
  backend.propose = async (request, signal, deadlineAt) => {
    const startMs = ms();
    try {
      const result = await propose(request, signal, deadlineAt);
      if (request.role === 'planner') plannerModel ??= result.receipt.model;
      timeline.push({ kind: 'model-turn', role: request.role, route: request.routing.route, startMs, endMs: ms(), model: result.receipt.model, reservedMicros: result.receipt.reservedMicros, usage: result.receipt.usage, decision: result.proposal.kind });
      return result;
    } catch (error) { timeline.push({ kind: 'model-turn', role: request.role, route: request.routing.route, startMs, endMs: ms(), error: error instanceof Error ? error.name : 'other' }); throw error; }
  };
  // A CLI planner or critic makes no HTTP call to read, so its turns are captured at the backend boundary.
  captureCliModelTurns(backend, planner, ms, providerOutputs as LiveModelOutput[], agyInbox);
  // The launcher prints why a CLI planner is unavailable (not signed in, usage limit, unapproved build) on stderr.
  const token = 'd'.repeat(64);
  const service = createGeneralImageWorkerService({ backend, runner, ...(sam31 ? { sam31 } : {}), ...(lamaNative ? { lamaNative } : {}), origin: ORIGIN, token, workerId: 'live-task', port: options.port,
    // Counted, not capped: the caps of this one-run engine still end with the process.
    uncappedSpendLogPath: machineSpendLogPath() ?? undefined });
  try {
    await service.listen();
    // Segmentation loads in the background after listen; a task started before it is ready is never offered regions.
    if (sam31) { const from = Date.now(); while (sam31.snapshot().state !== 'ready' && Date.now() - from < 180_000) await new Promise(resolve => setTimeout(resolve, 500)); if (sam31.snapshot().state !== 'ready') throw new Error('Segmentation did not become ready.'); }
    // The client pairs only with 48732; the fetch above carries its requests to this worker's own port.
    // The capture only observes: model turns at the client port, mattes through the production resolver.
    const sourceRgba = decodeGeneralImagePixels(source);
    const capture = sourceRgba ? await liveTaskReplayRecorder(options, { width: source.width, height: source.height, rgba: sourceRgba }) : { recorder: null, refused: 'source pixels unreadable' };
    const recorder = capture.recorder;
    const client = createGeneralImageWorkerClient(`${workerOrigin}#${token}`);
    const controller = createGeneralImageTaskController(recorder ? recorder.observeWorker(client) : client, createQualificationCanvasStub().port, {
      createTaskId: () => 'live-task',
      ...(options.paidGraphicPrint ? {} : { paidGraphicPrint: false }),
      nearMissSecondPaid: LIVE_TASK_NEAR_MISS,
      ...(recorder ? { onRetainedFrame: recorder.onRetainedFrame, layerProgramHooks: { resolveMatte: recorder.resolveMatte } } : {}),
    });
    let firstCandidateSeconds: number | null = null;
    // Each distinct program the task held, with the candidate it showed: which layer source made which draft.
    const programs: unknown[] = []; let lastProgramKey = '';
    const watch = controller.subscribe(() => {
      const snapshot = controller.getSnapshot();
      if (firstCandidateSeconds === null && snapshot.candidates.length > 0) firstCandidateSeconds = at();
      recorder?.observeView(snapshot);
      const program = snapshot.layerProgram;
      if (!program) return;
      const layers = liveTaskProgramLayers(program);
      const key = JSON.stringify([layers, program.attempts.length, snapshot.selectedCandidateId, snapshot.candidates.length]);
      if (key === lastProgramKey) return;
      lastProgramKey = key;
      programs.push({ seconds: at(), selectedCandidateId: snapshot.selectedCandidateId ?? null, candidates: snapshot.candidates.length, layers, queries: program.queries, attempts: program.attempts.length });
    });
    if (options.prewarmPhoto && !await controller.prewarmPhoto?.(source, new AbortController().signal)) throw new Error('Photo warmup did not complete.');
    const started = Date.now(); taskStartedAt = started;
    for (const event of timeline) Object.assign(event, rebaseLiveTimelineEvent(event, started - timelineZero));
    timelineZero = started;
    const reference = options.reference ? await referenceAsset(options.reference) : null;
    const startInput: Parameters<typeof controller.start>[0] = { goal: options.goal, assets: [source, ...(mask ? [mask] : []), ...(reference ? [reference] : [])], ...(mask && options.markedArea ? { areaEdit: true, areaOrigin: 'person' as const } : {}),
      ...(reference ? { approvedImageReferences: [{ assetId: reference.id, purpose: GENERAL_IMAGE_DEFAULT_APPROVED_REFERENCE_PURPOSE, disclosed: true as const }] } : {}), binding: { documentId: 'live-task', revision: 1, generation: 1 }, sourceKey: null, sharePreviews: true, maxImageCostMicros: options.maxImageCostMicros, maxModelCostMicros: options.maxModelCostMicros };
    const paidShownBeforeStart = liveTaskPaidShownBeforeStart(options, planner, startInput, controller.getSnapshot());
    if (paidShownBeforeStart) console.log(`[live-task] shown before start: ${JSON.stringify(paidShownBeforeStart)}`);
    await controller.start(startInput);
    // A marked-area run whose edit must send the whole photo stops to ask under the larger hold. Here the hold the
    // operator agreed to is --image-cost-micros on the command line, so the run records the stop and answers yes.
    // It can only happen with --marked-area.
    const answerWholePhotoHold = async (): Promise<void> => {
      const paused = controller.getSnapshot();
      if (paused.phase === 'needs-input' && paused.question?.text === PIXEL_LOCK_COPY.wholePhotoHoldHeadline) {
        console.log(`[live-task] ${PIXEL_LOCK_COPY.wholePhotoHoldHeadline}: answering "${PIXEL_LOCK_COPY.wholePhotoHoldOption}" (held ${String(paused.imageHeldMicros)}, sent 0 so far)`);
        await controller.answer(PIXEL_LOCK_COPY.wholePhotoHoldOption);
      }
    };
    await answerWholePhotoHold();
    // Each --steer is sent once the turn before it settled, under the same allowances; the receipt describes the end state.
    const steers = await runLiveTaskSteers(controller, options.steers, { at, ms, timeline, afterSettle: answerWholePhotoHold });
    watch();
    const view = controller.getSnapshot();
    const delivered = view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null;
    // Every candidate is kept, not only the delivered one: a result the task declined to deliver is often the one to look at.
    // They are encoded after `wallMs`: the view already holds their pixels, so deferring holds nothing extra.
    for (const candidate of view.candidates) pngs.later(`${candidate.id}.png`, candidate.pixels.width, candidate.pixels.height, () => decodeGeneralImagePixels(candidate.pixels));
    const bytes = delivered ? decodeGeneralImagePixels(delivered.pixels) : null;
    if (delivered && bytes) pngs.later('result.png', delivered.pixels.width, delivered.pixels.height, () => bytes);
    // The task's wall time ends here: the replay capture, the receipt and the PNGs above are writing, not product time.
    const wallMs = Date.now() - started, inTask = timeline.filter(event => event.endMs > 0).sort((a, b) => a.startMs - b.startMs);
    // A capture fault never fails the task: the receipt says why there is none.
    let replayCapture: string | null = null, replayCaptureSkipped: string | null = capture.refused;
    if (recorder && sourceRgba) {
      try {
        replayCapture = await writeLiveTaskReplayCapture({
          out: options.out, recorder, view, goal: options.goal, deliveredPixels: delivered?.pixels ?? null,
          source: { width: source.width, height: source.height, data: sourceRgba },
          result: delivered && bytes ? { width: delivered.pixels.width, height: delivered.pixels.height, data: bytes } : null,
          plannerProvider: planner.plannerProvider, plannerModel, engineRevision: await engineRevisionStamp(),
          contractDigest: layerProgramContractDigest(GENERAL_IMAGE_PYTHON_TOOLKIT_REVISION), capturedAt: new Date().toISOString(),
        });
        if (!replayCapture) replayCaptureSkipped = 'the task held no LayerProgram';
      } catch (error) { replayCaptureSkipped = error instanceof Error ? error.message : 'capture failed'; }
    }
    const receipt = liveTaskReceiptWithSteers({
      replayCapture, replayCaptureSkipped,
      // Which runner made LaMa tiles: native (MPS child, with its tile counts and peak memory) or the sandbox.
      lamaRunner: lamaNative ? { mode: 'native', ...lamaNative.stats() } : { mode: 'docker' },
      // The warm standby sandbox (on unless --no-layer-source-standby), and how often a first frame leased it.
      layerSourceStandby: { enabled: options.layerSourceStandby, ...runner.standbyStats() },
      plannerProvider: planner.plannerProvider, goal: options.goal, seconds: Math.round((Date.now() - started) / 1000), phase: view.phase, terminalReason: view.terminalReason ?? null, summary: view.summary, goalCoverage: view.goalCoverage ?? null,
      modelCalls: view.modelCalls, ...liveTaskSpend(view, options), paidShownBeforeStart, journal: view.journal.map(entry => ({ stage: entry.stage, summary: entry.summary })), firstCandidateSeconds, delivered: delivered ? { candidateId: delivered.id, basis: view.delivery?.basis ?? null, file: 'result.png' } : null,
      candidates: view.candidates.map(candidate => ({ id: candidate.id, file: `${candidate.id}.png`, review: candidate.review, hardChecks: candidate.hardChecks, reviewSummary: candidate.reviewSummary })),
      regions: (view.regions ?? []).map(region => ({ id: region.id, coverage: region.coverage, bounds: region.bounds })), steps,
      diagnostics: { regionalRepairTrace: view.regionalRepairTrace ?? null, programAttempts: view.layerProgram?.attempts ?? null, workerSourceOutcomes: view.workerSourceOutcomes ?? null, fringeGrowth: view.fringeGrowth ?? null, failureCause: (view as { failureCause?: unknown }).failureCause ?? null, imageRouteAvailable: controller.imageRouteAvailable?.() ?? null },
    }, steers);
    await writeFile(join(options.out, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
    await pngs.flush();
    await writeFile(join(options.out, 'model-outputs.json'), JSON.stringify(providerOutputs, null, 2) + '\n');
    await writeFile(join(options.out, 'programs.json'), JSON.stringify(programs, null, 2) + '\n');
    await writeFile(join(options.out, 'grounding-evidence.json'), JSON.stringify(diagnostics.evidence, null, 2) + '\n');
    await writeFile(join(options.out, 'timeline.json'), JSON.stringify({ wallMs, ...liveTimelineGaps(inTask, wallMs), events: inTask, setupEvents: timeline.filter(event => event.endMs <= 0), pngWrites: pngs.events }, null, 2) + '\n');
    process.stdout.write(JSON.stringify({ ...receipt, steps: steps.length }) + '\n');
    controller.dispose();
  } finally {
    globalThis.fetch = original;
    // A task that failed still leaves the evidence masks it gathered, as before; a write fault never hides the error.
    await pngs.flush().catch(() => undefined);
    await closeLiveTask({ service, runner, sam31, lamaNative });
  }
}

// This file is a CLI entry point; Vitest imports the option parser without starting a task.
if (!process.env.VITEST) await runLiveTask(process.argv.slice(2));
