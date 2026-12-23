import type { MethodSamPort } from '@/lib/automation/generalImage/methodLocalSam';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import type { ProjectPhotoPrepLocator } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { BrandMarkPhotoSummary } from '@/lib/marketplace/brandMarks';
import type { ObjectSegmentationConnection, OpenObjectSegmentation } from '@/lib/segmentation/objectSegmentationPort';
import type {
  ProjectMethodWorkerCall, ProjectMethodWorkerConfig, ProjectMethodWorkerOutcome, ProjectMethodWorkerRequest,
  ProjectMethodWorkerCallValue, ProjectMethodWorkerResponse, ProjectMethodWorkerResult, ProjectMethodWorkerTask,
} from './projectMethodBatchProtocol';
import { projectMethodCandidateTransfers } from './projectMethodBatchProtocol';
import { hostProjectWorkBudget, PROJECT_WORK_SLACK_BYTES, type ProjectWorkBudget } from './projectMethodMemoryBudget';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';
import type { AutomationJobPlan } from './types';
import { projectMethodSourceInput, type ProjectMethodReadPermission, type ProjectMethodSourceInput } from './projectMethodSourceReader';

const MIB = 1024 ** 2;
const GIB = 1024 ** 3;
const WITNESS_CACHE_BYTES = 128 * MIB;
/** What a finished witness (about 300 bytes of JSON) and a brand summary (about 2 KB) hold in the commit window. */
const WITNESS_RESULT_BYTES = 4096;
const BRAND_SUMMARY_RESULT_BYTES = 8192;
/** Pool ceiling where the browser does not report 8 GiB of device memory (under 8, unknown, or heap limit only). */
const BASE_POOL_CEILING_BYTES = 768 * MIB;
/**
 * Pool ceiling where the browser reports 8 GiB (Chrome's top value). Half the largest total that held in every
 * run of scripts/bench/poolMemory/measure.ts (3 GiB of worker buffers, no failed allocation, no crash, p95 frame
 * gap under 50 ms, 2026-12-10): a headless tab with synthetic buffers is not the editor with a document open.
 */
const MEASURED_POOL_CEILING_BYTES = 1536 * MIB;

export interface BatchPoolSizingInput {
  readonly hardwareConcurrency: number;
  readonly deviceMemoryGiB: number | null;
  readonly jsHeapLimitBytes: number | null;
  readonly maxTargetPixels: number;
  readonly targetCount: number;
  /** The Mac app's one budget; absent in a browser, whose numbers it leaves as they are. */
  readonly shared?: ProjectWorkBudget | null;
}

/** Peak renderer memory of one worker preparing a photo of this many pixels. */
export function projectBatchWorkerPeakBytes(pixels: number): number {
  return 64 * MIB + 64 * pixels;
}

/**
 * The photo size the pool is sized for. The upper median keeps one camera file among shop photos from
 * narrowing the whole run to a single worker; the window's running-memory admission makes that file wait
 * until it can run alone.
 */
export function typicalProjectBatchPixels(pixels: readonly number[]): number {
  if (!pixels.length) return 0;
  const sorted = [...pixels].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)]!;
}

/**
 * How long a worker may stay silent on one photo. The clock runs only while the worker owes the page a
 * message, so time spent waiting for the page (a photo's turn at the shared services, a SAM reply) does
 * not count. Ordinary photos finish in seconds; the allowance covers a cold first model inference and a
 * busy page, because expiry costs the photo a retry and a lower value would retry healthy work.
 */
export function projectMethodWorkerDeadlineMs(pixels: number): number {
  return 120_000 + 20_000 * Math.ceil(pixels / 1_000_000);
}

export class ProjectMethodWorkerTimeoutError extends Error {
  override readonly name = 'ProjectMethodWorkerTimeoutError';

  constructor() { super('A local method worker took too long on one photo.'); }
}

export function computeProjectBatchPoolLimits(input: BatchPoolSizingInput) {
  const perWorkerPeakBytes = projectBatchWorkerPeakBytes(input.maxTargetPixels);
  const deviceBudget = input.deviceMemoryGiB !== null ? input.deviceMemoryGiB * GIB * 0.25
    : input.jsHeapLimitBytes !== null ? input.jsHeapLimitBytes * 0.45 : 768 * MIB;
  // Workers share renderer memory with the editor. Bitmap and canvas backing stores
  // escape V8's heap limit, and the candidate window has its own queued buffers.
  const ceiling = input.deviceMemoryGiB !== null && input.deviceMemoryGiB >= 8 ? MEASURED_POOL_CEILING_BYTES : BASE_POOL_CEILING_BYTES;
  const poolBudgetBytes = Math.min(ceiling, deviceBudget);
  // Two cores stay with the page; never fewer workers than the old half-the-cores rule gave.
  const cpuCap = Math.max(Math.min(9, Math.max(1, Math.floor(input.hardwareConcurrency / 2))),
    Math.min(16, input.hardwareConcurrency - 2));
  const workersWithin = (bytes: number) => Math.min(input.targetCount, cpuCap, Math.max(1, Math.floor(bytes / perWorkerPeakBytes)));
  const shared = input.shared ?? undefined;
  // Review prepares its photos beside a run, so its workers and its queue are not part of a run's shared budget.
  return { applyWorkers: workersWithin(shared?.byteLimit ?? poolBudgetBytes), keepWorkers: Math.min(4, workersWithin(poolBudgetBytes)),
    perWorkerPeakBytes, poolBudgetBytes, shared,
    // Queued results are not what the measured ceiling raised: they stay on the base budget.
    maxInFlightCandidateBytes: Math.floor(Math.min(BASE_POOL_CEILING_BYTES, deviceBudget) * 0.5) };
}

/** What a run's window may hold: the browser's two allowances, or the Mac app's one budget for both. */
export function projectBatchWindowLimits({ shared, maxInFlightCandidateBytes, poolBudgetBytes }:
Pick<ReturnType<typeof computeProjectBatchPoolLimits>, 'shared' | 'maxInFlightCandidateBytes' | 'poolBudgetBytes'>) {
  return shared ? { byteLimit: shared.byteLimit, runningByteLimit: shared.byteLimit, shared }
    : { byteLimit: maxInFlightCandidateBytes, runningByteLimit: poolBudgetBytes };
}

export function browserProjectBatchPoolLimits(maxTargetPixels: number, targetCount: number) {
  const device = navigator as Navigator & { deviceMemory?: number };
  const timing = performance as Performance & { memory?: { jsHeapSizeLimit?: number } };
  return computeProjectBatchPoolLimits({
    hardwareConcurrency: device.hardwareConcurrency || 4, deviceMemoryGiB: device.deviceMemory ?? null,
    jsHeapLimitBytes: timing.memory?.jsHeapSizeLimit ?? null, maxTargetPixels, targetCount, shared: hostProjectWorkBudget(),
  });
}

const SHORTAGE_LOOK_MS = 100;
/** The time a window may spend on waits for room and repeats of photos made alone; then each one's next answer stands. */
const ALONE_LIMIT_MS = 30_000;

type Settled<T> = { readonly value: T } | { readonly error: unknown };

function isAbortError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError';
}

/**
 * One consumer owns the commit boundary. Reserved bytes cover running and completed work alike; running
 * bytes cover only work still in a worker, and an ordinal that exceeds either allowance runs alone.
 * With `isolate`, a preparation that rejects for a reason other than an abort runs once more, and a second
 * rejection becomes that ordinal's own outcome instead of ending the window. `lookAhead` (default `workers`) is how
 * many ordinals may start beyond `workers` while earlier ones wait for their commit; 0 with one worker means ordinal
 * N+1 does not start before N's commit has returned. With `shared`, running work and reserved results are held to
 * one budget together, and a preparation that was not alone is made again with nothing beside it when the window was
 * short of space while it was made, or (with `isolate`) when it failed. The first case matters because a worker can
 * absorb a failed allocation and answer with a hold or a plainer outline. The attempt alone waits for room and is
 * repeated while the window runs short, both within `ALONE_LIMIT_MS`. `beforeAlone` must give up whatever the photo
 * holds that others wait for: the attempt alone starts only after those others have ended. `makeRoom` is called before
 * a photo starts alone in a short window; idle workers keep memory that a run with one worker would not have lost.
 */
export async function runOrderedProjectMethodWindow<T>(input: {
  readonly from: number;
  readonly end: number;
  readonly workers: number;
  readonly lookAhead?: number;
  readonly byteLimit: number;
  readonly estimateBytes: (ordinal: number) => number;
  readonly prepare: (ordinal: number) => Promise<T>;
  readonly commit: (ordinal: number, result: T) => boolean | Promise<boolean>;
  readonly runningByteLimit?: number;
  readonly estimateRunningBytes?: (ordinal: number) => number;
  readonly isolate?: (ordinal: number, error: unknown) => T;
  readonly shared?: ProjectWorkBudget;
  readonly beforeAlone?: (ordinal: number) => void;
  readonly makeRoom?: () => void;
  readonly signal?: AbortSignal;
}): Promise<void> {
  const { from, end, workers, lookAhead = workers, byteLimit, estimateBytes, prepare, commit, signal,
    runningByteLimit = Infinity, estimateRunningBytes, isolate, shared, beforeAlone, makeRoom } = input;
  const window = new Map<number, { bytes: number; result?: Settled<T> }>();
  let next = from;
  let active = 0;
  let reserved = 0;
  let running = 0;
  let wake: (() => void) | undefined;
  let stopped = false;
  const changed = () => { wake?.(); wake = undefined; };
  let starts = 0;
  // Counts the looks that found the window short. The clock sees a shortage that is over before a photo ends.
  let shortages = 0;
  const look = () => { if (active && !shared!.hasRoom(PROJECT_WORK_SLACK_BYTES)) shortages++; };
  const clock = shared && setInterval(look, SHORTAGE_LOOK_MS);
  // Attempts that wait for, or have, the window to themselves; none starts beside them, and they go one by one.
  let solos = 0;
  let soloTail: Promise<unknown> = Promise.resolve();
  let patience = ALONE_LIMIT_MS;
  let quiet: (() => void) | undefined;
  const checkQuiet = () => { if (active === solos) { quiet?.(); quiet = undefined; } };
  const assertOpen = () => { if (stopped || signal?.aborted) throw new DOMException(undefined, 'AbortError'); };
  const alone = (ordinal: number, attempt: () => Promise<T>, bytes: number): Promise<T> => {
    beforeAlone?.(ordinal);
    solos++;
    checkQuiet();
    const turn = soloTail.then(async () => {
      if (active > solos) await new Promise<void>(resolve => { quiet = resolve; });
      const until = Date.now() + patience;
      const roomy = () => shared!.hasRoom(bytes + PROJECT_WORK_SLACK_BYTES);
      for (;;) {
        assertOpen();
        if (!roomy()) makeRoom?.();
        while (Date.now() < until && !roomy()) {
          await new Promise(resolve => setTimeout(resolve, SHORTAGE_LOOK_MS));
          assertOpen();
        }
        const seen = shortages;
        const result = await attempt().then((value): Settled<T> => ({ value }), (error: unknown): Settled<T> => ({ error }));
        look();
        if (shortages !== seen && Date.now() < until && !('error' in result && isAbortError(result.error))) continue;
        patience = Math.max(0, until - Date.now());
        if ('error' in result) throw result.error;
        return result.value;
      }
    }).finally(() => { solos--; });
    soloTail = turn.catch(() => undefined);
    return turn;
  };
  const fill = () => {
    while (!stopped && !signal?.aborted && next < end && active < workers && window.size < workers + lookAhead) {
      const bytes = estimateBytes(next);
      // A single ordinary full-size target must be able to run even when it exceeds the queue allowance.
      if (window.size && reserved + bytes > byteLimit) return;
      const runningBytes = estimateRunningBytes?.(next) ?? 0;
      if (active && running + runningBytes > runningByteLimit) return;
      if (shared && window.size && (solos || reserved + bytes + running + runningBytes > shared.byteLimit
        || !shared.hasRoom(running + runningBytes + bytes + PROJECT_WORK_SLACK_BYTES))) return;
      const ordinal = next++;
      const slot: { bytes: number; result?: Settled<T> } = { bytes };
      window.set(ordinal, slot);
      reserved += bytes;
      running += runningBytes;
      const start = ++starts;
      const seen = shortages;
      const joined = active++ > 0;
      if (shared && !joined && !shared.hasRoom(bytes + runningBytes + PROJECT_WORK_SLACK_BYTES)) makeRoom?.();
      const settle = (result: Settled<T>) => {
        active--;
        running -= runningBytes;
        checkQuiet();
        if (stopped) return;
        slot.result = result;
        changed();
        fill();
      };
      const attempt = () => Promise.resolve().then(() => prepare(ordinal));
      const isolated = (last: boolean) => (error: unknown): T | Promise<T> => {
        // A stop is not a fault of this photo: it ends the window exactly as it does without isolation.
        if (!isolate || stopped || signal?.aborted || isAbortError(error)) throw error;
        return last ? isolate(ordinal, error) : (shared ? alone(ordinal, attempt, bytes + runningBytes) : attempt()).catch(isolated(true));
      };
      const first = () => attempt().then(value => {
        if (stopped || !joined && starts === start) return value;
        look();
        return shortages === seen ? value : alone(ordinal, attempt, bytes + runningBytes);
      });
      void (shared ? first() : attempt()).catch(isolated(false)).then(value => settle({ value }), error => settle({ error }));
    }
  };
  signal?.addEventListener('abort', changed);
  try {
    fill();
    for (let ordinal = from; ordinal < end; ordinal++) {
      signal?.throwIfAborted();
      let slot = window.get(ordinal);
      while (!slot?.result) {
        await new Promise<void>(resolve => { wake = resolve; });
        signal?.throwIfAborted();
        slot = window.get(ordinal);
      }
      if ('error' in slot.result) throw slot.result.error;
      if (!await commit(ordinal, slot.result.value)) return;
      reserved -= slot.bytes;
      window.delete(ordinal);
      fill();
    }
  } finally {
    stopped = true;
    clearInterval(clock);
    window.clear();
    signal?.removeEventListener('abort', changed);
  }
}

/**
 * Hands the shared model, SAM and capability services to one photo at a time. A photo's calls never start
 * before every earlier photo has finished its own: its worker says so when the preparation returns, before
 * the result is packed or stored, and a preparation that ends any other way gives its turn up as it ends.
 * A second attempt at a photo whose turn has passed waits until the services are free and takes them ahead
 * of the photos that have not started.
 */
class ProjectMethodPortTurns {
  private readonly finished = new Set<number>();
  private readonly waiting = new Map<number, { promise: Promise<boolean>; release: (held: boolean) => void }>();
  private holder = null as number | null;

  constructor(private next: number) {}

  /** Resolves true once `ordinal` holds the services, or false when it finished or the job ended first. */
  wait(ordinal: number): Promise<boolean> {
    if (this.holder === ordinal) return Promise.resolve(true);
    if (this.holder === null && ordinal <= this.next) {
      this.holder = ordinal;
      return Promise.resolve(true);
    }
    const waiting = this.waiting.get(ordinal);
    if (waiting) return waiting.promise;
    let release!: (held: boolean) => void;
    const promise = new Promise<boolean>(resolve => { release = resolve; });
    this.waiting.set(ordinal, { promise, release });
    return promise;
  }

  /** Safe to repeat: the worker's own notice, the end of its task and the commit may each report an ordinal. */
  finish(ordinal: number): void {
    if (this.holder === ordinal) this.holder = null;
    this.settle(ordinal, false);
    if (ordinal >= this.next) {
      this.finished.add(ordinal);
      while (this.finished.delete(this.next)) this.next++;
    }
    if (this.holder !== null) return;
    let first = this.next + 1;
    for (const waiter of this.waiting.keys()) first = Math.min(first, waiter);
    if (first > this.next) return;
    this.holder = first;
    this.settle(first, true);
  }

  dispose(): void {
    for (const ordinal of [...this.waiting.keys()]) this.settle(ordinal, false);
  }

  private settle(ordinal: number, held: boolean): void {
    this.waiting.get(ordinal)?.release(held);
    this.waiting.delete(ordinal);
  }
}

/** One photo a worker is making for a run in this tab, and when the page handed it over. */
export interface ProjectMethodPendingPhoto {
  readonly ordinal: number;
  readonly startedAt: number;
}

/** What a run's workers are doing in this tab: photos in a worker now, and photos that needed another worker. */
export interface ProjectMethodPoolProgress {
  readonly pending: readonly ProjectMethodPendingPhoto[];
  /** Photos a worker problem sent to a second worker; a pause and Resume in this tab keep the count. */
  readonly retried: number;
  /** The same photos by ordinal, so a reader can join them with the run's saved retry notes without counting one twice. */
  readonly retriedOrdinals: readonly number[];
}

const WORKER_RETRY_NOTE = /^Photo ([1-9]\d{0,8}) needed another worker\.$/;

/** The run's saved note that this photo (zero-based ordinal) needed another worker; Review counts these after a reload. */
export function projectMethodWorkerRetryNote(ordinal: number): string {
  return `Photo ${ordinal + 1} needed another worker.`;
}

/** The zero-based ordinal a worker retry note names, or null for any other message. */
export function projectMethodWorkerRetryOrdinal(message: string): number | null {
  const match = WORKER_RETRY_NOTE.exec(message);
  return match ? Number(match[1]) - 1 : null;
}

interface JobWorkerProgress {
  readonly pending: Map<number, ProjectMethodPendingPhoto>;
  /** Photos whose last attempt ended in a worker problem; the next attempt at one of them is a retry. */
  readonly failed: Set<number>;
  readonly retried: Set<number>;
  /** The pools of this job that are live in this tab; the retry count is this tab's only while one is. */
  readonly pools: Set<object>;
}

/** Memory only, by job id; a run's entry outlives its pool so a Resume in the same tab keeps counting. */
const workerProgressByJob = new Map<string, JobWorkerProgress>();
const WORKER_PROGRESS_JOBS = 8;

function jobWorkerProgress(jobId: string): JobWorkerProgress {
  let progress = workerProgressByJob.get(jobId);
  if (!progress) {
    progress = { pending: new Map(), failed: new Set(), retried: new Set(), pools: new Set() };
    workerProgressByJob.set(jobId, progress);
    for (const oldest of workerProgressByJob.keys()) {
      if (workerProgressByJob.size <= WORKER_PROGRESS_JOBS) break;
      workerProgressByJob.delete(oldest);
    }
  }
  return progress;
}

/** Absent when no run of this job has used a worker in this tab. */
export function projectMethodPoolProgress(jobId: string): ProjectMethodPoolProgress | null {
  const progress = workerProgressByJob.get(jobId);
  if (!progress) return null;
  const retriedOrdinals = progress.pools.size > 0 ? [...progress.retried] : [];
  return { pending: [...progress.pending.values()], retried: retriedOrdinals.length, retriedOrdinals };
}

type Post = (message: ProjectMethodWorkerRequest, transfer?: Transferable[]) => void;
type Service = (call: ProjectMethodWorkerCall, post: Post, id: number, signal: AbortSignal) => Promise<{ value: ProjectMethodWorkerCallValue; transfer?: Transferable[] }>;
interface WorkerSlot {
  readonly worker: Worker;
  failed?: boolean;
  pending?: { id: number; fail: (error: unknown) => void };
}

export class ProjectMethodBatchPool {
  private readonly slots: WorkerSlot[] = [];
  private readonly affinity = new Map<string, WorkerSlot>();
  private nextId = 0;
  private closed = false;
  private config?: ProjectMethodWorkerConfig;
  private turns?: ProjectMethodPortTurns;
  private onRetry?: (ordinal: number) => void;
  private readonly aborter = new AbortController();

  constructor(readonly width: number) {}

  /** `onRetry` hears each photo once, when its second attempt has reached a worker, so the run can save it. */
  configure(config: ProjectMethodWorkerConfig, startOrdinal: number, onRetry?: (ordinal: number) => void): void {
    this.config = config;
    this.onRetry = onRetry;
    if (!this.closed) jobWorkerProgress(config.jobId).pools.add(this);
    this.turns = new ProjectMethodPortTurns(startOrdinal);
    for (const { worker } of this.slots) worker.postMessage({ kind: 'configure', config } satisfies ProjectMethodWorkerRequest);
  }

  /** The photo's turn at the shared services is over, though it may still be made again. */
  releasePorts(ordinal: number): void { this.turns?.finish(ordinal); }

  /** Ends every idle worker but the one the next photo would get, and gives their memory back. */
  dropIdleWorkers(): void {
    const next = this.slots.find(slot => !slot.pending && !slot.failed);
    for (const slot of this.slots) {
      if (slot === next || slot.pending || slot.failed) continue;
      slot.worker.terminate();
      slot.failed = true;
    }
  }

  completePorts(ordinal: number): void {
    this.releasePorts(ordinal);
    // A closed pool leaves the shared record to the resumed pool of the same job.
    if (this.config && !this.closed) workerProgressByJob.get(this.config.jobId)?.failed.delete(ordinal);
  }

  private acquire(sourceId: string): WorkerSlot {
    const preferred = this.affinity.get(sourceId);
    if (preferred && !preferred.pending && !preferred.failed) return preferred;
    const idle = this.slots.find(slot => !slot.pending && !slot.failed);
    if (idle) return idle;
    const failed = this.slots.findIndex(slot => slot.failed);
    if (failed >= 0) this.slots.splice(failed, 1);
    if (this.slots.length >= this.width) throw new Error('The local method worker pool is at capacity.');
    const worker = new Worker(new URL('./projectMethodBatch.worker.ts', import.meta.url), { type: 'module' });
    const slot: WorkerSlot = { worker };
    this.slots.push(slot);
    if (this.config) worker.postMessage({ kind: 'configure', config: this.config } satisfies ProjectMethodWorkerRequest);
    return slot;
  }

  private send(task: ProjectMethodWorkerTask, options: {
    readonly service?: Service;
    readonly portsDone?: () => void;
    readonly signal?: AbortSignal;
    readonly deadlineMs?: number;
  } = {}): Promise<ProjectMethodWorkerResult> {
    if (this.closed) return Promise.reject(this.aborter.signal.reason);
    options.signal?.throwIfAborted();
    const slot = this.acquire(task.kind === 'materialize' ? task.record.id : task.source.id);
    if (task.kind === 'witness' || task.kind === 'brand-summary') this.affinity.set(task.source.id, slot);
    const id = ++this.nextId;
    const { worker } = slot;
    const post: Post = (message, transfer = []) => {
      if (slot.pending?.id === id) worker.postMessage(message, transfer);
    };
    return new Promise((resolve, reject) => {
      const calls = new Map<number, AbortController>();
      let watchdog = undefined as ReturnType<typeof setTimeout> | undefined;
      const disarm = () => {
        if (watchdog !== undefined) clearTimeout(watchdog);
        watchdog = undefined;
      };
      // The worker is on the clock only while no service call of its own is waiting on the page.
      const arm = () => {
        disarm();
        if (options.deadlineMs === undefined || calls.size || slot.pending?.id !== id) return;
        watchdog = setTimeout(() => {
          watchdog = undefined;
          worker.terminate();
          slot.failed = true;
          fail(new ProjectMethodWorkerTimeoutError());
        }, options.deadlineMs);
      };
      const finish = () => {
        disarm();
        options.signal?.removeEventListener('abort', cancel);
        for (const controller of calls.values()) controller.abort();
        calls.clear();
        slot.pending = undefined;
        worker.onmessage = worker.onerror = worker.onmessageerror = null;
        options.portsDone?.();
      };
      const fail = (error: unknown) => { finish(); reject(error); };
      const cancel = () => {
        worker.terminate();
        slot.failed = true;
        fail(options.signal?.reason);
      };
      slot.pending = { id, fail };
      options.signal?.addEventListener('abort', cancel, { once: true });
      const loseWorker = () => {
        worker.terminate();
        slot.failed = true;
        fail(new Error('A local method worker stopped responding.'));
      };
      worker.onerror = loseWorker;
      worker.onmessageerror = loseWorker;
      worker.onmessage = ({ data }: MessageEvent<ProjectMethodWorkerResponse>) => {
        if (data.id !== id) return;
        if (data.kind === 'ports-done') { options.portsDone?.(); return; }
        if (data.kind === 'result') { finish(); resolve(data.result); return; }
        if (data.kind === 'failed') {
          // A photo that failed in a worker gets its second attempt in a new one, with no state left by the first.
          if (task.kind === 'prepare') {
            worker.terminate();
            slot.failed = true;
          }
          fail(new Error(data.error));
          return;
        }
        if (data.kind === 'call-abort') { calls.get(data.callId)?.abort(); return; }
        const { call, callId } = data;
        const controller = new AbortController();
        calls.set(callId, controller);
        disarm();
        void Promise.resolve().then(() => {
          if (!options.service) throw new Error('This method worker task does not have a service port.');
          return options.service(call, post, id, controller.signal);
        }).then(
          response => post({ kind: 'reply', id, callId, value: response.value }, response.transfer),
          (error: unknown) => post({ kind: 'reply', id, callId, error: {
            message: error instanceof Error ? error.message : 'The local method service failed.',
            code: typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'string' ? error.code : undefined,
          } }),
        ).catch(fail).finally(() => {
          if (calls.delete(callId)) arm();
        });
      };
      try {
        post({ kind: 'task', id, task }, task.kind === 'materialize' ? projectMethodCandidateTransfers(task.record) : undefined);
        arm();
      }
      catch (error) {
        // The worker never received the task, so nothing will answer on it; a caller's retry needs another worker.
        worker.terminate();
        slot.failed = true;
        fail(error);
      }
    });
  }

  /** `pixels` sizes the worker's allowance; without it the request gets the allowance of the smallest photo. */
  async witness(source: ProjectMethodSourceInput, pixels = 0): Promise<MethodSampleWitness | null> {
    const result = await this.send({ kind: 'witness', source, cacheBytes: Math.floor(WITNESS_CACHE_BYTES / this.width) },
      { deadlineMs: projectMethodWorkerDeadlineMs(pixels) });
    if (result.kind !== 'witness') throw new Error('The method worker returned the wrong response.');
    return result.witness;
  }

  async brandSummary(source: Extract<ProjectMethodSourceInput, { kind: 'snapshot' }>, pixels = 0): Promise<BrandMarkPhotoSummary | null> {
    const result = await this.send({ kind: 'brand-summary', source, cacheBytes: Math.floor(WITNESS_CACHE_BYTES / this.width) },
      { deadlineMs: projectMethodWorkerDeadlineMs(pixels) });
    if (result.kind !== 'brand-summary') throw new Error('The method worker returned the wrong response.');
    return result.summary;
  }

  async prepare(ordinal: number, source: ProjectMethodSourceInput, sam: MethodSamPort | undefined,
    sessions: ReadonlyMap<string, LocalMethodCapabilitySessionHandle>, preparedPhoto?: ProjectPhotoPrepLocator,
    openModel?: OpenObjectSegmentation, deadlineMs?: number): Promise<ProjectMethodWorkerOutcome> {
    if (!this.turns) throw new Error('The method pool has no active job.');
    const turns = this.turns;
    const lifetime = this.aborter.signal;
    let connection: ObjectSegmentationConnection | undefined;
    // A closed pool never touches the shared record: a resumed pool of the same job owns it now.
    const progress = this.config && !this.closed ? jobWorkerProgress(this.config.jobId) : null;
    const sent = this.send({ kind: 'prepare', source, ordinal, usePairedSam: sam !== undefined, preparedPhoto }, {
      async service(call, post, id, callerSignal) {
        const signal = AbortSignal.any([lifetime, callerSignal]);
        const held = await turns.wait(ordinal);
        signal.throwIfAborted();
        if (!held) throw new Error('This photo has finished with the shared services.');
        if (call.service === 'model') {
          if (!openModel) throw new Error('Local object segmentation is unavailable.');
          const opened = await openModel(() => post({ kind: 'model-failed', id }), signal);
          if (signal.aborted) {
            opened.disconnect();
            signal.throwIfAborted();
          }
          connection = opened;
          return { value: connection.port, transfer: [connection.port] };
        }
        if (call.service === 'sam') {
          if (!sam) throw new Error('The local SAM session is unavailable.');
          return { value: await sam.segment(call.request, signal) };
        }
        const handle = sessions.get(call.capabilityId);
        if (!handle) throw new Error('The proven capability session is unavailable.');
        return { value: await handle.session.executePhoto(call.photo, handle.setSummary) };
      },
      // Runs on the worker's notice and again when its task ends, however it ends.
      portsDone() {
        connection?.disconnect();
        connection = undefined;
        turns.finish(ordinal);
      },
      deadlineMs,
    });
    // Registered once the worker has the task, so a pool that could not hand it over leaves nothing pending and
    // counts no retry: a refusal at capacity keeps the failed mark for the attempt that does reach a worker.
    if (progress?.failed.delete(ordinal) && !progress.retried.has(ordinal)) {
      progress.retried.add(ordinal);
      this.onRetry?.(ordinal);
    }
    const entry = { ordinal, startedAt: Date.now() };
    progress?.pending.set(ordinal, entry);
    // A disposed pool must not remove the entry a resumed run's pool set for the same photo.
    const clear = () => { if (progress?.pending.get(ordinal) === entry) progress.pending.delete(ordinal); };
    const result = await sent.then(value => {
      clear();
      return value;
    }, (error: unknown) => {
      clear();
      // A stop is not a worker problem: Resume prepares the photo again without counting a retry.
      if (progress && !this.closed && !isAbortError(error)) progress.failed.add(ordinal);
      throw error;
    });
    if (result.kind === 'witness' || result.kind === 'brand-summary' || result.kind === 'materialized') throw new Error('The method worker returned the wrong response.');
    return result;
  }

  async materialize(plan: AutomationJobPlan, record: ProjectMethodCandidateRecord, signal?: AbortSignal) {
    const { candidate } = record;
    const pixels = Math.max(candidate.source.width * candidate.source.height, candidate.width * candidate.height);
    const result = await this.send({ kind: 'materialize', plan, record }, { signal, deadlineMs: projectMethodWorkerDeadlineMs(pixels) });
    if (result.kind !== 'materialized') throw new Error('The method worker returned the wrong response.');
    return result.result;
  }

  dispose(reason?: unknown): void {
    if (this.closed) return;
    this.closed = true;
    if (this.config) workerProgressByJob.get(this.config.jobId)?.pools.delete(this);
    this.aborter.abort(reason);
    this.turns?.dispose();
    for (const slot of this.slots) {
      slot.pending?.fail(this.aborter.signal.reason);
      if (!slot.failed) slot.worker.terminate();
    }
    this.slots.length = 0;
    this.affinity.clear();
  }
}

let parked: { projectId: string; pool: ProjectMethodBatchPool; timeout: ReturnType<typeof setTimeout> } | null = null;

function parkProjectMethodBatchPool(projectId: string, pool: ProjectMethodBatchPool): void {
  if (parked) {
    clearTimeout(parked.timeout);
    parked.pool.dispose();
  }
  parked = { projectId, pool, timeout: setTimeout(() => { parked = null; pool.dispose(); }, 15_000) };
}

export function takeProjectMethodBatchPool(projectId: string, width: number): ProjectMethodBatchPool {
  if (!parked || parked.projectId !== projectId) return new ProjectMethodBatchPool(width);
  const { pool, timeout } = parked;
  parked = null;
  clearTimeout(timeout);
  if (pool.width === width) return pool;
  pool.dispose();
  return new ProjectMethodBatchPool(width);
}

export async function computeSnapshotBrandSummaries(
  projectId: string,
  docs: readonly LibraryDocumentRef[],
  signal?: AbortSignal,
): Promise<ReadonlyMap<LibraryDocumentRef, BrandMarkPhotoSummary | null>> {
  const snapshots = docs.flatMap(doc => doc.source.kind === 'snapshot' ? [{ doc, source: doc.source }] : []);
  const summaries = new Map<LibraryDocumentRef, BrandMarkPhotoSummary | null>();
  if (!snapshots.length) return summaries;
  const pixelsOf = (ordinal: number) => snapshots[ordinal]!.doc.width * snapshots[ordinal]!.doc.height;
  // A modern snapshot inflates its full-resolution composite in the worker before fitting it, so a photo costs its real pixels.
  const limits = browserProjectBatchPoolLimits(typicalProjectBatchPixels(snapshots.map((_, ordinal) => pixelsOf(ordinal))), snapshots.length);
  const pool = takeProjectMethodBatchPool(projectId, limits.applyWorkers);
  try {
    await runOrderedProjectMethodWindow({
      from: 0, end: snapshots.length, workers: limits.applyWorkers, ...projectBatchWindowLimits(limits),
      estimateBytes: () => BRAND_SUMMARY_RESULT_BYTES,
      estimateRunningBytes: ordinal => projectBatchWorkerPeakBytes(pixelsOf(ordinal)),
      prepare(ordinal) {
        const { doc, source } = snapshots[ordinal]!;
        return pool.brandSummary({ kind: 'snapshot', id: doc.id, tileDocumentId: source.tileDocumentId }, doc.width * doc.height);
      },
      commit(ordinal, summary) {
        summaries.set(snapshots[ordinal]!.doc, summary);
        return true;
      },
      signal,
    });
    parkProjectMethodBatchPool(projectId, pool);
    return summaries;
  } catch (error) {
    pool.dispose(error);
    throw error;
  }
}

/** Queues calls so one runs at a time, in call order; a rejected call does not stop the ones behind it. */
export function createIntakeGate(): <T>(task: () => Promise<T>) => Promise<T> {
  let tail: Promise<unknown> = Promise.resolve();
  return task => {
    const run = tail.then(task, task);
    tail = run.catch(() => undefined);
    return run;
  };
}

export async function computeTargetWitnessesParallel(project: LibraryProject, refIds: readonly string[],
  ensureReadPermission: ProjectMethodReadPermission, onProgress?: (done: number) => void, signal?: AbortSignal): Promise<readonly (MethodSampleWitness | null)[]> {
  const relevant = new Set(refIds);
  const docs = project.documents.filter(doc => relevant.has(doc.id));
  const pixelsById = new Map(docs.map(doc => [doc.id, doc.width * doc.height] as const));
  const maxPixels = docs.reduce((max, { width, height }) => Math.max(max, width * height), 0);
  const limits = browserProjectBatchPoolLimits(typicalProjectBatchPixels([...pixelsById.values()]), refIds.length);
  const width = limits.applyWorkers;
  if (!width) return [];
  const pool = takeProjectMethodBatchPool(project.id, width);
  const witnesses: (MethodSampleWitness | null)[] = [];
  // Only the read (a permission prompt, a linked file's current size) needs the foreground, one at a time and in order.
  const readOne = createIntakeGate();
  // Once the pass has stopped (abort, worker crash), reads still queued behind the gate must not prompt or read.
  let stopped = false;
  try {
    await runOrderedProjectMethodWindow({
      from: 0, end: refIds.length, workers: width, ...projectBatchWindowLimits(limits),
      estimateBytes: () => WITNESS_RESULT_BYTES,
      estimateRunningBytes: ordinal => projectBatchWorkerPeakBytes(pixelsById.get(refIds[ordinal]!) ?? 0),
      async prepare(ordinal) {
        const input = await readOne(async () => {
          if (stopped || signal?.aborted) return null;
          return projectMethodSourceInput(project, refIds[ordinal]!, ensureReadPermission);
        }).catch(() => null);
        // A linked file can have grown since it was listed, so every photo gets the allowance of the largest.
        return input ? pool.witness(input, maxPixels) : null;
      },
      commit(_ordinal, witness) {
        witnesses.push(witness);
        onProgress?.(witnesses.length);
        return true;
      },
      signal,
    });
    parkProjectMethodBatchPool(project.id, pool);
    return witnesses;
  } catch (error) {
    stopped = true;
    pool.dispose(error);
    throw error;
  }
}
