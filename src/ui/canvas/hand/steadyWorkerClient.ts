/**
 * Main-thread client for `steady.worker.ts`: transfers pixel buffers off the main thread so 24 MP Steady Lasso
 * snapping and Edge-Keep full-size tile refinement never stall the UI, terminates immediately on AbortSignal
 * cancellation, and falls back synchronously when `Worker` is absent (unit tests).
 */
import type { HandPhoto, HandPoint } from '@/lib/hand/snapPath';
import { refineEdgeKeepTile, type RefineEdgeKeepTileJob } from './steadyEdgeKeepMath';
import { snapClosedLasso, type SnapClosedLassoOptions, type SteadyLassoResult } from './steadyLassoMath';
import type { SteadyWorkerJob, SteadyWorkerReply } from './steady.worker';

export interface SteadyWorkerLike {
  postMessage(message: unknown, transfer: Transferable[]): void;
  onmessage: ((event: MessageEvent<SteadyWorkerReply>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  terminate(): void;
}

const WORKER_IDLE_MS = 5_000;

const defaultFactory = (): SteadyWorkerLike | null =>
  typeof Worker === 'function'
    ? new Worker(new URL('./steady.worker.ts', import.meta.url), { type: 'module' }) as unknown as SteadyWorkerLike
    : null;

let factory: () => SteadyWorkerLike | null = defaultFactory;
let worker: SteadyWorkerLike | null = null;
let unavailable = false;
let sequence = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
const pending = new Map<number, (reply: SteadyWorkerReply | null) => void>();

/** Test seam for injecting a fake worker or forcing synchronous fallback. */
export function setSteadyWorkerFactoryForTests(next: (() => SteadyWorkerLike | null) | null): void {
  retireWorker();
  unavailable = false;
  factory = next ?? defaultFactory;
}

function retireWorker(): void {
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  worker?.terminate();
  worker = null;
  for (const resolve of pending.values()) resolve(null);
  pending.clear();
}

function ensureWorker(): SteadyWorkerLike | null {
  if (worker) return worker;
  if (unavailable) return null;
  try {
    worker = factory();
  } catch {
    worker = null;
  }
  if (!worker) {
    unavailable = true;
    return null;
  }
  worker.onmessage = (event: MessageEvent<SteadyWorkerReply>) => {
    const resolve = pending.get(event.data.id);
    if (!resolve) return;
    pending.delete(event.data.id);
    resolve(event.data);
    if (pending.size === 0) {
      idleTimer = setTimeout(retireWorker, WORKER_IDLE_MS);
    }
  };
  worker.onerror = () => {
    unavailable = true;
    retireWorker();
  };
  return worker;
}

function ownedBuffer(view: Uint8Array | Uint8ClampedArray | Float32Array): Transferable[] {
  return view.byteOffset === 0 && view.byteLength === view.buffer.byteLength
    ? [view.buffer as ArrayBuffer]
    : [];
}

async function runJob(
  work: SteadyWorkerJob,
  transfer: Transferable[],
  signal?: AbortSignal,
): Promise<SteadyWorkerReply | null> {
  if (signal?.aborted) return null;
  const active = ensureWorker();
  if (!active) return null;
  if (idleTimer !== null) {
    clearTimeout(idleTimer);
    idleTimer = null;
  }
  const id = ++sequence;
  return new Promise<SteadyWorkerReply | null>((resolve) => {
    const onAbort = () => {
      pending.delete(id);
      // Terminate immediately so a long 24 MP worker computation stops CPU work right away.
      retireWorker();
      resolve(null);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    pending.set(id, (reply) => {
      signal?.removeEventListener('abort', onAbort);
      resolve(reply);
    });
    try {
      active.postMessage({ id, work }, transfer);
    } catch {
      signal?.removeEventListener('abort', onAbort);
      pending.delete(id);
      resolve(null);
    }
  });
}

/**
 * Runs `snapClosedLasso` inside `steady.worker.ts` (transferring `photo.data` when owned), or falls back
 * synchronously when `Worker` is unavailable. Returns `undefined` when aborted.
 */
export async function snapClosedLassoOffMain(
  photo: HandPhoto,
  rough: readonly HandPoint[],
  options: SnapClosedLassoOptions,
  signal?: AbortSignal,
): Promise<SteadyLassoResult | null | undefined> {
  if (signal?.aborted) return undefined;
  const transfer = ownedBuffer(photo.data);
  const reply = await runJob({ kind: 'lasso', photo, rough, options }, transfer, signal);
  if (signal?.aborted) return undefined;
  if (reply?.done && reply.kind === 'lasso') return reply.result;
  // Only fall back synchronously when no worker can run (e.g. jsdom tests), never when aborted or buffer detached.
  if (photo.data.byteLength === 0) return null;
  return snapClosedLasso(photo, rough, options);
}

/**
 * Runs `refineEdgeKeepTile` inside `steady.worker.ts`, or synchronously when `Worker` is unavailable.
 * Returns `undefined` when aborted.
 */
export async function refineEdgeKeepTileOffMain(
  job: RefineEdgeKeepTileJob,
  signal?: AbortSignal,
): Promise<Float32Array | null | undefined> {
  if (signal?.aborted) return undefined;
  const transfer = [...ownedBuffer(job.photo.data), ...ownedBuffer(job.coarseVals)];
  const reply = await runJob({ kind: 'edge-keep-tile', job }, transfer, signal);
  if (signal?.aborted) return undefined;
  if (reply?.done && reply.kind === 'edge-keep-tile') return reply.result;
  if (job.photo.data.byteLength === 0 || job.coarseVals.byteLength === 0) return null;
  return refineEdgeKeepTile(job);
}
