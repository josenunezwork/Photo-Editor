import type { RasterTile, TileEncodeOutput } from './tileStore';

/** Raw tile bytes copied to the worker per request; bounds the transient double memory. */
const DEFAULT_CHUNK_RAW_BYTES = 64 * 1024 * 1024;

export interface TileEncodeWorkerLike {
  onmessage: ((event: MessageEvent<TileEncodeWorkerResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  postMessage(message: unknown, transfer?: Transferable[]): void;
  terminate?(): void;
}

type TileEncodeWorkerResponse =
  | { type: 'encoded'; requestId: number; results: TileEncodeOutput[] }
  | { type: 'error'; requestId: number; message: string };

interface PendingJob {
  resolve: (results: TileEncodeOutput[]) => void;
  reject: (error: Error) => void;
}

let customWorkerFactory = null as (() => TileEncodeWorkerLike | Promise<TileEncodeWorkerLike>) | null;
let chunkRawBytes = DEFAULT_CHUNK_RAW_BYTES;
let activeWorker = null as TileEncodeWorkerLike | null;
let pendingWorkerPromise = null as Promise<TileEncodeWorkerLike | null> | null;
let nextRequestId = 0;
const pendingJobs = new Map<number, PendingJob>();

/** Test hook: swap the worker factory and chunk size; call with no argument to restore defaults. */
export function configureTileEncodeClientForTests(options: {
  factory?: (() => TileEncodeWorkerLike | Promise<TileEncodeWorkerLike>) | null;
  chunkRawBytes?: number;
} = {}): void {
  tearDownWorker(new Error('Tile encode client reconfigured.'));
  customWorkerFactory = options.factory ?? null;
  chunkRawBytes = options.chunkRawBytes ?? DEFAULT_CHUNK_RAW_BYTES;
}

function tearDownWorker(error: Error): void {
  const worker = activeWorker;
  activeWorker = null;
  pendingWorkerPromise = null;
  worker?.terminate?.();
  const jobs = [...pendingJobs.values()];
  pendingJobs.clear();
  for (const job of jobs) job.reject(error);
}

function bindWorker(worker: TileEncodeWorkerLike): TileEncodeWorkerLike {
  worker.onmessage = (event) => {
    const response = event.data;
    const job = pendingJobs.get(response.requestId);
    if (!job) return;
    pendingJobs.delete(response.requestId);
    if (response.type === 'error') job.reject(new Error(response.message));
    else job.resolve(response.results);
  };
  worker.onerror = (event) => {
    tearDownWorker(new Error(event.message || 'Tile encode worker terminated unexpectedly.'));
  };
  return worker;
}

async function acquireWorker(): Promise<TileEncodeWorkerLike | null> {
  if (activeWorker) return activeWorker;
  if (pendingWorkerPromise) return pendingWorkerPromise;
  if (!customWorkerFactory && typeof Worker === 'undefined') return null;

  pendingWorkerPromise = (async () => {
    try {
      const worker = customWorkerFactory
        ? await customWorkerFactory()
        : (await import('./tileEncodeWorkerFactory')).createTileEncodeWorker();
      activeWorker = bindWorker(worker);
      return activeWorker;
    } catch {
      return null;
    } finally {
      pendingWorkerPromise = null;
    }
  })();
  return pendingWorkerPromise;
}

function dispatch(worker: TileEncodeWorkerLike, tiles: unknown[], transfer: Transferable[]): Promise<TileEncodeOutput[]> {
  nextRequestId += 1;
  const requestId = nextRequestId;
  return new Promise<TileEncodeOutput[]>((resolve, reject) => {
    pendingJobs.set(requestId, { resolve, reject });
    try {
      worker.postMessage({ requestId, tiles }, transfer);
    } catch (error) {
      pendingJobs.delete(requestId);
      reject(error instanceof Error ? error : new Error('Unable to post message to tile encode worker.'));
    }
  });
}

/**
 * Fingerprints and encodes `tiles` off the calling thread. Resolves `null`
 * when no worker is available (the caller encodes inline); rejects when the
 * worker fails. The caller keeps its tile buffers: the worker gets copies.
 * Chunks go one at a time so peak extra memory stays near `chunkRawBytes`.
 */
export async function encodeTilesInWorker(
  tiles: readonly RasterTile[],
  previousFingerprints: Readonly<Record<string, string>> | null,
): Promise<TileEncodeOutput[] | null> {
  const worker = await acquireWorker();
  if (!worker) return null;

  const results: TileEncodeOutput[] = [];
  let start = 0;
  while (start < tiles.length) {
    let end = start;
    let bytes = 0;
    while (end < tiles.length && (end === start || bytes + tiles[end]!.data.byteLength <= chunkRawBytes)) {
      bytes += tiles[end]!.data.byteLength;
      end += 1;
    }
    const transfer: Transferable[] = [];
    const payload = tiles.slice(start, end).map((tile) => {
      const data = tile.data.slice();
      transfer.push(data.buffer as ArrayBuffer);
      return {
        column: tile.column,
        row: tile.row,
        width: tile.width,
        height: tile.height,
        data,
        previousFingerprint: previousFingerprints?.[`${tile.column}:${tile.row}`] ?? null,
      };
    });
    results.push(...await dispatch(worker, payload, transfer));
    start = end;
  }
  return results;
}
