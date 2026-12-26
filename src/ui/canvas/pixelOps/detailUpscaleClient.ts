import { writeFloat32AsHalfBits } from '@/engine/gl/rawTextureSnapshot';
import { detailSourceRows, enlargeBand, type DetailBand } from '@/lib/detailUpscale';
import { getRecoveryResourcePoolSize } from '@/lib/platform/recoveryResourcePoolSize';
import type { DetailUpscaleWorkerReply } from './detailUpscale.worker';
import { createDetailUpscaleWorker } from './detailUpscaleWorkerFactory';

const BAND_ROWS = 512;
/** A band of a very wide picture has fewer rows, so that the few in work at a time stay small. */
const BAND_BYTES = 32 * 1024 * 1024;

type Band = Omit<DetailBand, 'pixels'> & { readonly pixels: Uint16Array<ArrayBuffer> };

export interface DetailEnlargement extends Omit<DetailBand, 'bottom' | 'top'> {
  readonly signal: AbortSignal;
  /** Takes each band as soon as it is made, in any order; its rows run bottom up. The next one waits until this is done. */
  readonly onBand: (band: { readonly top: number; readonly height: number; readonly pixels: Uint16Array<ArrayBuffer> }) => Promise<void>;
  readonly onProgress?: (share: number) => void;
  readonly createWorker?: () => Worker;
}

/** A worker that has started, or null where this browser starts none. */
function startWorker(createWorker: () => Worker, workers: Worker[]): Promise<Worker | null> {
  return new Promise((resolve) => {
    try {
      const worker = createWorker();
      workers.push(worker);
      worker.onmessage = () => { resolve(worker); };
      worker.onerror = () => { resolve(null); };
    } catch {
      resolve(null);
    }
  });
}

function makeInWorker(worker: Worker, band: Band): Promise<Uint16Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    const fail = () => { reject(new Error('Detail stopped before the band was done.')); };
    worker.onmessage = ({ data }: MessageEvent<DetailUpscaleWorkerReply>) => { if (typeof data === 'string') fail(); else resolve(data); };
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.postMessage(band, [band.pixels.buffer]);
  });
}

/** For a browser that starts no worker: one tile at a time, so the window still answers. */
async function makeOnPage(band: Band, signal: AbortSignal): Promise<Uint16Array<ArrayBuffer>> {
  const tiles = enlargeBand(band, writeFloat32AsHalfBits);
  for (;;) {
    const tile = tiles.next();
    if (tile.done) return tile.value;
    await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
    signal.throwIfAborted();
  }
}

/** Runs Image Size's Detail over a whole layer, band by band, in a few workers. Cancel ends them at once. */
export async function enlargeWithDetail({ signal, onBand, onProgress, createWorker = createDetailUpscaleWorker, pixels, ...picture }: DetailEnlargement): Promise<void> {
  signal.throwIfAborted();
  const { width, targetWidth, targetHeight } = picture;
  const bandRows = Math.max(1, Math.min(BAND_ROWS, Math.floor(BAND_BYTES / (targetWidth * 8))));
  const count = Math.ceil(targetHeight / bandRows);
  const workers: Worker[] = [];
  let next = 0;
  let made = 0;
  const makeBands = async (worker: Worker | null) => {
    while (next < count) {
      const top = bandRows * next;
      next += 1;
      const rows = { ...picture, top, bottom: Math.min(targetHeight, top + bandRows) };
      const [first, end] = detailSourceRows(rows);
      const band: Band = { ...rows, pixels: pixels.slice(first * width * 4, end * width * 4) };
      await onBand({ top, height: rows.bottom - top, pixels: worker ? await makeInWorker(worker, band) : await makeOnPage(band, signal) });
      made += 1;
      onProgress?.(made / count);
    }
  };
  const makeAll = async () => {
    const started = await Promise.all(Array.from({ length: Math.min(count, getRecoveryResourcePoolSize()) }, () => startWorker(createWorker, workers)));
    const running = started.filter((worker) => worker !== null);
    await Promise.all((running.length > 0 ? running : [null]).map(makeBands));
  };
  const canceled = new Promise<never>((_, reject) => {
    signal.addEventListener('abort', () => { reject(signal.reason as Error); }, { once: true });
  });
  try {
    await Promise.race([makeAll(), canceled]);
  } finally {
    for (const worker of workers) worker.terminate();
  }
}
