import type { RasterTile, TileEncodeOutput } from './tileStore';

/** Raw tile bytes copied to workers per batch; bounds transient double memory. */
const DEFAULT_CHUNK_RAW_BYTES = 64 * 1024 * 1024;
const MAX_POOL_SIZE = 4;
/** Idle workers retire after 15 s so tile-save bursts do not retain worker heaps indefinitely. */
export const TILE_ENCODE_IDLE_MS = 15_000;

export interface TileEncodeWorkerLike {
  onmessage: ((event: MessageEvent<TileEncodeWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror?: ((event: MessageEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate?(): void;
}

export interface TileEncodeEnvironment {
  readonly hardwareConcurrency?: number;
  /** `navigator.deviceMemory` in GiB; Chromium only, rounded and capped at 8. */
  readonly deviceMemory?: number;
}

export interface TileEncodeClientTestOptions {
  factory?: (() => TileEncodeWorkerLike | Promise<TileEncodeWorkerLike>) | null;
  chunkRawBytes?: number;
  poolSize?: number;
  idleMs?: number;
}

type TileEncodeWorkerResponse =
  | { type: 'encoded'; requestId: number; results: TileEncodeOutput[] }
  | { type: 'error'; requestId: number; message: string };

interface TileEncodeRequestItem {
  column: number;
  row: number;
  width: number;
  height: number;
  data: Uint8Array;
  previousFingerprint: string | null;
}

interface PendingJob {
  readonly resolve: (results: TileEncodeOutput[]) => void;
  readonly reject: (error: Error) => void;
  readonly expectedCount: number;
}

interface WorkerSlot {
  readonly worker: TileEncodeWorkerLike;
  readonly pendingJobs: Map<number, PendingJob>;
  idleTimer: ReturnType<typeof setTimeout> | null;
  retired: boolean;
}

let customWorkerFactory = null as (() => TileEncodeWorkerLike | Promise<TileEncodeWorkerLike>) | null;
let chunkRawBytes = DEFAULT_CHUNK_RAW_BYTES;
let customPoolSize = null as number | null;
let idleRetirementMs = TILE_ENCODE_IDLE_MS;
let poolGeneration = 0;
let singletonFactoryDetected = false;
let pendingGrowth = null as Promise<void> | null;
let nextRequestId = 0;
const slots: WorkerSlot[] = [];

function tileEncodeEnvironment(): TileEncodeEnvironment {
  if (typeof navigator === 'undefined') return {};
  const { hardwareConcurrency } = navigator;
  const deviceMemory = (navigator as Navigator & { deviceMemory?: number }).deviceMemory;
  return {
    ...(typeof hardwareConcurrency === 'number' ? { hardwareConcurrency } : {}),
    ...(typeof deviceMemory === 'number' ? { deviceMemory } : {}),
  };
}

/**
 * Worker count: leave one core for the page, cap at four, and drop to one on
 * low-memory devices (`deviceMemory <= 2` GiB), matching `exportEncodePoolSize`.
 */
export function tileEncodePoolSize(env: TileEncodeEnvironment = tileEncodeEnvironment()): number {
  if (env.deviceMemory !== undefined && env.deviceMemory <= 2) return 1;
  const cores =
    env.hardwareConcurrency !== undefined &&
    Number.isFinite(env.hardwareConcurrency) &&
    env.hardwareConcurrency > 0
      ? env.hardwareConcurrency
      : 2;
  return Math.max(1, Math.min(MAX_POOL_SIZE, Math.floor(cores - 1)));
}

function effectivePoolSize(): number {
  return customPoolSize ?? tileEncodePoolSize();
}

/** Test hook: swap the worker factory, chunk size, pool size, or idle timeout; call with no argument to restore defaults. */
export function configureTileEncodeClientForTests(options: TileEncodeClientTestOptions = {}): void {
  poolGeneration += 1;
  tearDownPool(new Error('Tile encode client reconfigured.'));
  customWorkerFactory = options.factory ?? null;
  chunkRawBytes = options.chunkRawBytes ?? DEFAULT_CHUNK_RAW_BYTES;
  customPoolSize = options.poolSize !== undefined ? Math.max(1, Math.floor(options.poolSize)) : null;
  idleRetirementMs = options.idleMs !== undefined ? Math.max(0, options.idleMs) : TILE_ENCODE_IDLE_MS;
  singletonFactoryDetected = false;
  pendingGrowth = null;
}

function clearIdleTimer(slot: WorkerSlot): void {
  if (slot.idleTimer !== null) {
    clearTimeout(slot.idleTimer);
    slot.idleTimer = null;
  }
}

function retireSlot(slot: WorkerSlot, error: Error | null): void {
  if (slot.retired) return;
  slot.retired = true;
  clearIdleTimer(slot);
  slot.worker.onmessage = null;
  slot.worker.onerror = null;
  if ('onmessageerror' in slot.worker) slot.worker.onmessageerror = null;
  const index = slots.indexOf(slot);
  if (index >= 0) slots.splice(index, 1);
  if (slots.length === 0) singletonFactoryDetected = false;
  try {
    slot.worker.terminate?.();
  } catch {
    // Best-effort worker cleanup.
  }
  const jobs = [...slot.pendingJobs.values()];
  slot.pendingJobs.clear();
  if (error) {
    for (const job of jobs) job.reject(error);
  }
}

function tearDownPool(error: Error): void {
  for (const slot of [...slots]) {
    retireSlot(slot, error);
  }
}

function scheduleIdleTimer(slot: WorkerSlot): void {
  clearIdleTimer(slot);
  if (slot.retired || slot.pendingJobs.size > 0) return;
  slot.idleTimer = setTimeout(() => {
    slot.idleTimer = null;
    if (!slot.retired && slot.pendingJobs.size === 0) {
      retireSlot(slot, null);
    }
  }, idleRetirementMs);
}

function bindWorker(worker: TileEncodeWorkerLike): WorkerSlot {
  const slot: WorkerSlot = {
    worker,
    pendingJobs: new Map(),
    idleTimer: null,
    retired: false,
  };
  worker.onmessage = (event) => {
    const response = event.data;
    if (!response) return;
    const job = slot.pendingJobs.get(response.requestId);
    if (!job) return;
    if (response.type === 'error') {
      retireSlot(slot, new Error(response.message));
      return;
    }
    if (!Array.isArray(response.results) || response.results.length !== job.expectedCount) {
      retireSlot(slot, new Error('Tile encode worker returned an unexpected tile count.'));
      return;
    }
    slot.pendingJobs.delete(response.requestId);
    job.resolve(response.results);
    if (slot.pendingJobs.size === 0) scheduleIdleTimer(slot);
  };
  worker.onerror = (event) => {
    retireSlot(slot, new Error(event.message || 'Tile encode worker terminated unexpectedly.'));
  };
  worker.onmessageerror = () => {
    retireSlot(slot, new Error('Tile encode worker returned an unreadable message.'));
  };
  return slot;
}

async function createWorkerInstance(): Promise<TileEncodeWorkerLike> {
  if (customWorkerFactory) {
    return await customWorkerFactory();
  }
  const { createTileEncodeWorker } = await import('./tileEncodeWorkerFactory');
  return createTileEncodeWorker();
}

async function growPool(target: number, limit: number, generation: number): Promise<void> {
  while (slots.length < target && slots.length < limit && !singletonFactoryDetected) {
    if (generation !== poolGeneration) return;
    let worker: TileEncodeWorkerLike;
    try {
      worker = await createWorkerInstance();
    } catch {
      return;
    }
    if (generation !== poolGeneration) {
      try {
        worker.terminate?.();
      } catch {
        // Best-effort cleanup of a stale worker created across reconfiguration.
      }
      return;
    }
    if (slots.some((slot) => slot.worker === worker)) {
      // Legacy test factories may return one shared mock instance; avoid double-binding handlers.
      singletonFactoryDetected = true;
      return;
    }
    const slot = bindWorker(worker);
    slots.push(slot);
    scheduleIdleTimer(slot);
  }
}

function selectSlots(count: number): WorkerSlot[] {
  return [...slots]
    .sort((a, b) => a.pendingJobs.size - b.pendingJobs.size)
    .slice(0, count);
}

async function acquireWorkers(needed: number, generation: number): Promise<WorkerSlot[]> {
  if (!customWorkerFactory && typeof Worker === 'undefined') return [];
  const limit = effectivePoolSize();
  const target = Math.max(1, Math.min(limit, needed));

  while (slots.length < target && !singletonFactoryDetected) {
    if (generation !== poolGeneration) return [];
    if (pendingGrowth) {
      await pendingGrowth;
      continue;
    }
    const growth = growPool(target, limit, generation);
    pendingGrowth = growth;
    try {
      await growth;
    } finally {
      if (pendingGrowth === growth) pendingGrowth = null;
    }
    break;
  }

  if (generation !== poolGeneration || slots.length === 0) return [];
  return selectSlots(Math.min(target, slots.length));
}

function dispatch(
  slot: WorkerSlot,
  tiles: TileEncodeRequestItem[],
  transfer: Transferable[],
): Promise<TileEncodeOutput[]> {
  if (slot.retired) {
    return Promise.reject(new Error('Tile encode worker is no longer active.'));
  }
  clearIdleTimer(slot);
  nextRequestId += 1;
  const requestId = nextRequestId;
  const expectedCount = tiles.length;
  return new Promise<TileEncodeOutput[]>((resolve, reject) => {
    slot.pendingJobs.set(requestId, { resolve, reject, expectedCount });
    try {
      slot.worker.postMessage({ requestId, tiles }, transfer);
    } catch (error) {
      const failure =
        error instanceof Error ? error : new Error('Unable to post message to tile encode worker.');
      retireSlot(slot, failure);
    }
  });
}

/**
 * Fingerprints and encodes `tiles` off the calling thread across a lazy worker
 * pool. Resolves `null` when no worker is available (the caller encodes inline);
 * rejects when a worker fails (terminating the failed worker so the caller can
 * fall back inline). The caller keeps its tile buffers: workers receive sliced
 * copies. Batches stay bounded by `chunkRawBytes` so peak extra memory is capped.
 */
export async function encodeTilesInWorker(
  tiles: readonly RasterTile[],
  previousFingerprints: Readonly<Record<string, string>> | null,
): Promise<TileEncodeOutput[] | null> {
  if (!customWorkerFactory && typeof Worker === 'undefined') return null;
  if (tiles.length === 0) return [];

  const generation = poolGeneration;
  const results: TileEncodeOutput[] = [];
  let start = 0;

  while (start < tiles.length) {
    let end = start;
    let bytes = 0;
    while (end < tiles.length && (end === start || bytes + tiles[end]!.data.byteLength <= chunkRawBytes)) {
      bytes += tiles[end]!.data.byteLength;
      end += 1;
    }

    const batchCount = end - start;
    const workers = await acquireWorkers(batchCount, generation);
    if (workers.length === 0) {
      if (start === 0) return null;
      throw new Error('Tile encode worker pool became unavailable.');
    }

    const workerCount = workers.length;
    const payloads: TileEncodeRequestItem[][] = Array.from({ length: workerCount }, () => []);
    const transfers: Transferable[][] = Array.from({ length: workerCount }, () => []);

    for (let i = 0; i < batchCount; i += 1) {
      const tile = tiles[start + i]!;
      const data = tile.data.slice();
      const bucket = i % workerCount;
      transfers[bucket]!.push(data.buffer as ArrayBuffer);
      payloads[bucket]!.push({
        column: tile.column,
        row: tile.row,
        width: tile.width,
        height: tile.height,
        data,
        previousFingerprint: previousFingerprints?.[`${tile.column}:${tile.row}`] ?? null,
      });
    }

    const parts = await Promise.all(
      workers.map((slot, bucket) => dispatch(slot, payloads[bucket]!, transfers[bucket]!)),
    );

    const batchResults = new Array<TileEncodeOutput>(batchCount);
    for (let bucket = 0; bucket < workerCount; bucket += 1) {
      const part = parts[bucket]!;
      for (let j = 0; j < part.length; j += 1) {
        batchResults[bucket + j * workerCount] = part[j]!;
      }
    }
    results.push(...batchResults);
    start = end;
  }

  return results;
}
