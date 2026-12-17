import type { EncoderRequest, EncoderResponse } from './encoderWorker';

/** The part of `Worker` the pool drives; tests pass fakes, the editor passes module workers. */
export interface ExportEncodeWorkerLike {
  onmessage: ((event: MessageEvent<EncoderResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  /** A reply the page cannot read; optional so older fakes keep working. */
  onmessageerror?: ((event: MessageEvent) => void) | null;
  postMessage(message: EncoderRequest, transfer: Transferable[]): void;
  terminate(): void;
}

export interface ExportEncodeJob {
  readonly request: Omit<EncoderRequest, 'id'>;
  readonly transfer?: Transferable[];
  /** Working memory the encode needs inside its worker, for the shared byte budget. */
  readonly bytes: number;
  readonly signal?: AbortSignal;
  /** Rejection text when the worker dies on the retry as well (or cannot be retried). */
  readonly crashMessage: string;
  /** Output size, for the silence allowed before the encode counts as stalled. Defaults from `bytes`. */
  readonly megapixels?: number;
}

/**
 * An encode worker that died without an error event (out of memory, killed by the browser)
 * never answers. This error settles that wait so the export's busy state clears; the next
 * encode starts a fresh worker, so trying again can succeed.
 */
export class ExportEncodeStalledError extends Error {
  readonly retryable = true;
  constructor(readonly waitedMs: number) {
    super('The export stopped responding.');
    this.name = 'ExportEncodeStalledError';
  }
}

/**
 * Silence allowed before an encode counts as stalled. Measured 2026-12-07 on an Apple-silicon
 * Mac: a 100 MP PNG and a 100 MP 16-bit TIFF each encode in about 3.5 s, so 60 s + 3 s per
 * megapixel (360 s at 100 MP) leaves about 100x for a slow machine; a 12 MP photo gets 96 s.
 */
export const ENCODE_STALL_BASE_MS = 60_000;
export const ENCODE_STALL_PER_MEGAPIXEL_MS = 3_000;
const ENCODE_STALL_MAX_MS = 15 * 60_000;

export function encodeStallTimeoutMs(megapixels: number): number {
  return Math.min(ENCODE_STALL_MAX_MS, ENCODE_STALL_BASE_MS + Math.ceil(Math.max(0, megapixels)) * ENCODE_STALL_PER_MEGAPIXEL_MS);
}

export interface ExportEncodePool {
  readonly size: number;
  run(job: ExportEncodeJob): Promise<Blob>;
  /** Live counts for tests and diagnostics. */
  state(): { readonly workers: number; readonly busy: number; readonly queued: number; readonly idleTimers: number; readonly bytesInFlight: number };
  dispose(): void;
}

export interface ExportEncodePoolOptions {
  readonly createWorker: () => ExportEncodeWorkerLike;
  readonly size: number;
  readonly byteBudget: number;
  readonly idleMs?: number;
}

export interface ExportEncodeEnvironment {
  readonly hardwareConcurrency?: number;
  /** `navigator.deviceMemory` in GiB; Chromium only, rounded and capped at 8. */
  readonly deviceMemory?: number;
}

const GiB = 1024 * 1024 * 1024;
/** The cap before pools scaled with cores; kept as the floor so small machines never lose workers. */
const LEGACY_POOL_SIZE = 4;
/** Hard ceiling for any worker pool, however many cores the machine reports. */
const POOL_CEILING = 16;
/** Cores left to the page and the compositor. */
const UI_CORES = 2;
/** Safari and Firefox do not report memory; plan for a modest laptop. */
const UNKNOWN_DEVICE_MEMORY_GIB = 4;
/** A worker holds its copy of the pixels plus a resized or padded raster and the encoder's output. */
const WORKER_COPIES_PER_JOB = 3;
/** A 12 MP photo, the ordinary case the pool is sized for. */
const TYPICAL_JOB_BYTES = 12_000_000 * 4 * WORKER_COPIES_PER_JOB;
/**
 * A prepared photo at full size holds its decoded source on the page and a copy in its encoder.
 * Sources are unknown before decoding, so plan for a 48 MP camera frame.
 */
const FULL_SIZE_PREPARE_BYTES = 48_000_000 * 4 * WORKER_COPIES_PER_JOB;
/** The overlap batch export used before the pool existed. */
const BOUNDED_PREPARE_WINDOW = 3;
const BOUNDED_PREPARE_LONG_EDGE = 2048;
const DEFAULT_IDLE_MS = 15_000;
const CANCELED = 'Export canceled.';

export function exportEncodeEnvironment(): ExportEncodeEnvironment {
  if (typeof navigator === 'undefined') return {};
  const { hardwareConcurrency } = navigator;
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return {
    ...(typeof hardwareConcurrency === 'number' ? { hardwareConcurrency } : {}),
    ...(typeof deviceMemory === 'number' ? { deviceMemory } : {}),
  };
}

/** A quarter of device memory may be encoder working memory at once. */
export function exportEncodeByteBudget(env: ExportEncodeEnvironment = exportEncodeEnvironment()): number {
  const memory = env.deviceMemory !== undefined && env.deviceMemory > 0 ? env.deviceMemory : UNKNOWN_DEVICE_MEMORY_GIB;
  return Math.floor(memory * GiB / 4);
}

/** Worker count: two cores stay with the page, the budget must hold that many typical photos, at most sixteen. */
export function exportEncodePoolSize(env: ExportEncodeEnvironment = exportEncodeEnvironment()): number {
  if (env.deviceMemory !== undefined && env.deviceMemory <= 2) return 1;
  const cores = env.hardwareConcurrency !== undefined && env.hardwareConcurrency > 0 ? env.hardwareConcurrency : 2;
  const fit = Math.floor(exportEncodeByteBudget(env) / TYPICAL_JOB_BYTES);
  const cpuCap = Math.max(Math.min(LEGACY_POOL_SIZE, cores - 1), Math.min(POOL_CEILING, cores - UI_CORES));
  return Math.max(1, Math.min(cpuCap, fit));
}

export function exportEncodeJobBytes(width: number, height: number, bytesPerPixel = 4): number {
  return width * height * bytesPerPixel * WORKER_COPIES_PER_JOB;
}

/**
 * How many batch photos may be prepared ahead of the ordered writes; 0 turns preparing ahead off.
 * Small outputs keep the overlap they always had. Full-size and large outputs overlap only when the
 * memory budget holds at least two full-size photos at once.
 */
export function batchExportPrepareWindow(longEdge: number | null, env: ExportEncodeEnvironment = exportEncodeEnvironment()): number {
  const base = Math.max(BOUNDED_PREPARE_WINDOW, exportEncodePoolSize(env));
  if (longEdge !== null && longEdge <= BOUNDED_PREPARE_LONG_EDGE) return base;
  const fit = Math.floor(exportEncodeByteBudget(env) / FULL_SIZE_PREPARE_BYTES);
  return fit >= 2 ? Math.min(base, fit) : 0;
}

interface QueuedJob {
  readonly job: ExportEncodeJob;
  readonly resolve: (blob: Blob) => void;
  readonly reject: (error: Error) => void;
  readonly detach: () => void;
  attempts: number;
  id: number;
  slot: Slot | null;
  watchdog: ReturnType<typeof setTimeout> | null;
}

interface Slot {
  readonly worker: ExportEncodeWorkerLike;
  job: QueuedJob | null;
  idleTimer: ReturnType<typeof setTimeout> | null;
}

/**
 * Several encoder workers behind one FIFO queue. Each worker runs one job at a time, so ending a
 * job (Stop, or a crash) ends only that job. Results reach each caller's own promise, so callers
 * that need submission order (batch writes) keep it themselves.
 */
export function createExportEncodePool(options: ExportEncodePoolOptions): ExportEncodePool {
  const size = Math.max(1, Math.floor(options.size));
  const idleMs = options.idleMs ?? DEFAULT_IDLE_MS;
  const slots: Slot[] = [];
  const queue: QueuedJob[] = [];
  let bytesInFlight = 0;
  let nextId = 0;
  let disposed = false;

  const clearIdle = (slot: Slot) => {
    if (slot.idleTimer !== null) clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
  };
  const retire = (slot: Slot) => {
    clearIdle(slot);
    slot.worker.onmessage = null;
    slot.worker.onerror = null;
    slot.worker.onmessageerror = null;
    slot.worker.terminate();
    const index = slots.indexOf(slot);
    if (index >= 0) slots.splice(index, 1);
  };
  const release = (entry: QueuedJob) => {
    const slot = entry.slot;
    entry.slot = null;
    if (entry.watchdog !== null) clearTimeout(entry.watchdog);
    entry.watchdog = null;
    if (slot) {
      bytesInFlight -= entry.job.bytes;
      slot.job = null;
    }
    return slot;
  };
  const park = (slot: Slot) => {
    clearIdle(slot);
    if (disposed) return;
    slot.idleTimer = setTimeout(() => { slot.idleTimer = null; if (!slot.job) retire(slot); }, idleMs);
  };

  const spawn = (): Slot => {
    const slot: Slot = { worker: options.createWorker(), job: null, idleTimer: null };
    slot.worker.onmessage = ({ data }) => {
      const entry = slot.job;
      if (!entry || data.id !== entry.id) return;
      release(entry);
      entry.detach();
      if ('error' in data) entry.reject(new Error(data.error));
      else entry.resolve(data.blob);
      park(slot);
      pump();
    };
    const crashed = () => {
      const entry = slot.job;
      retire(slot);
      if (entry) {
        release(entry);
        // A transferred buffer is detached on the page, so only a borrowed payload can be sent again.
        const resendable = !entry.job.transfer?.length;
        if (resendable && entry.attempts < 2 && !entry.job.signal?.aborted) queue.unshift(entry);
        else { entry.detach(); entry.reject(new Error(entry.job.crashMessage)); }
      }
      pump();
    };
    slot.worker.onerror = crashed;
    slot.worker.onmessageerror = crashed;
    slots.push(slot);
    return slot;
  };

  const start = (slot: Slot, entry: QueuedJob) => {
    clearIdle(slot);
    entry.attempts += 1;
    entry.id = ++nextId;
    entry.slot = slot;
    slot.job = entry;
    bytesInFlight += entry.job.bytes;
    const stallMs = encodeStallTimeoutMs(entry.job.megapixels ?? entry.job.bytes / (4 * WORKER_COPIES_PER_JOB) / 1e6);
    entry.watchdog = setTimeout(() => {
      entry.watchdog = null;
      // Terminated, not reused: a silent worker may still be holding this photo.
      release(entry);
      retire(slot);
      entry.detach();
      entry.reject(new ExportEncodeStalledError(stallMs));
      pump();
    }, stallMs);
    try {
      slot.worker.postMessage({ ...entry.job.request, id: entry.id }, entry.job.transfer ?? []);
    } catch (error) {
      release(entry);
      entry.detach();
      park(slot);
      entry.reject(error instanceof Error ? error : new Error(entry.job.crashMessage));
    }
  };

  function pump(): void {
    while (!disposed && queue.length > 0) {
      const head = queue[0]!;
      // Its abort listener has not run yet (listeners fire in order); it settles the job.
      if (head.job.signal?.aborted) { queue.shift(); continue; }
      // FIFO: a large job waits for room rather than letting later jobs pass it. Alone, it always runs.
      if (bytesInFlight > 0 && bytesInFlight + head.job.bytes > options.byteBudget) return;
      const slot = slots.find(candidate => !candidate.job) ?? (slots.length < size ? spawn() : null);
      if (!slot) return;
      queue.shift();
      start(slot, head);
    }
  }

  return {
    size,
    run(job) {
      if (disposed) return Promise.reject(new Error(job.crashMessage));
      if (job.signal?.aborted) return Promise.reject(new Error(CANCELED));
      return new Promise<Blob>((resolve, reject) => {
        const signal = job.signal;
        const abort = () => {
          const queued = queue.indexOf(entry);
          if (queued >= 0) queue.splice(queued, 1);
          else {
            const slot = release(entry);
            // Terminating stops the CPU work; the worker held only this job.
            if (slot) retire(slot);
          }
          reject(new Error(CANCELED));
          pump();
        };
        const entry: QueuedJob = {
          job, attempts: 0, id: 0, slot: null, watchdog: null,
          resolve, reject,
          detach: () => signal?.removeEventListener('abort', abort),
        };
        signal?.addEventListener('abort', abort, { once: true });
        queue.push(entry);
        pump();
      });
    },
    state: () => ({
      workers: slots.length,
      busy: slots.filter(slot => slot.job).length,
      queued: queue.length,
      idleTimers: slots.filter(slot => slot.idleTimer !== null).length,
      bytesInFlight,
    }),
    dispose() {
      disposed = true;
      for (const entry of queue.splice(0)) { entry.detach(); entry.reject(new Error(CANCELED)); }
      for (const slot of [...slots]) {
        const entry = slot.job;
        if (entry) { release(entry); entry.detach(); entry.reject(new Error(CANCELED)); }
        retire(slot);
      }
    },
  };
}
