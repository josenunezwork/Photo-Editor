import type { DeepEncodeOptions, EncodeOptions, PixelBuffer, PixelBuffer16 } from './encode';
import { createExportEncodePool, exportEncodeByteBudget, exportEncodeJobBytes, exportEncodePoolSize, type ExportEncodePool } from './exportEncodePool';

export type EncoderRequest = {
  id: number;
  pixels?: PixelBuffer;
  blob?: Blob;
  options: EncodeOptions;
  exactPng?: boolean;
  previewMaxEdge?: number;
  sample?: import('./previewEstimate').ExportPreviewSample;
  deep?: { pixels: PixelBuffer16; options: DeepEncodeOptions };
};
export type EncoderResponse = { id: number; blob: Blob; estimate?: number; thumbnail?: boolean; thumbnailPending?: boolean } | { id: number; error: string };

let pool: ExportEncodePool | null = null;

/** Single exports and batch delivery share one pool; a caller with one job sees a pool of one job. */
export function exportEncodePool(): ExportEncodePool {
  pool ??= createExportEncodePool({
    createWorker: () => new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' }),
    size: exportEncodePoolSize(),
    byteBudget: exportEncodeByteBudget(),
  });
  return pool;
}

export function encodeInWorker(pixels: PixelBuffer, options: EncodeOptions, transfer = false): Promise<Blob> {
  return send({ pixels, options }, transfer ? [pixels.data.buffer as ArrayBuffer] : []);
}

/**
 * Encodes exact straight-alpha RGBA8 PNG bytes (`encodeRgba8Png`) off the main thread via the
 * bounded export worker pool, falling back inline when `Worker` is unavailable (e.g. Node tests)
 * or the worker fails, so a save that worked inline before never fails because of the worker.
 * Caller buffers are never transferred so shared/retained readbacks stay intact.
 */
export async function encodeExactPngInWorker(pixels: PixelBuffer): Promise<Uint8Array> {
  if (typeof Worker !== 'undefined') {
    try {
      const blob = await send({ pixels, options: { format: 'png' }, exactPng: true });
      return new Uint8Array(await blob.arrayBuffer());
    } catch {
      // Fall through to the inline encoder, which produces the same bytes.
    }
  }
  const { encodeRgba8Png } = await import('./pngWriter');
  return encodeRgba8Png(pixels);
}

/**
 * Encodes a batch of exact straight-alpha RGBA8 PNGs in parallel through the bounded export pool
 * (respecting pool concurrency and byte budget). If any worker encode fails, sibling jobs are
 * canceled and the whole batch is encoded inline instead.
 */
export async function encodeExactPngsInWorker(items: readonly PixelBuffer[]): Promise<Uint8Array[]> {
  if (items.length === 0) return [];
  if (items.length === 1) return [await encodeExactPngInWorker(items[0]!)];
  if (typeof Worker !== 'undefined') {
    const controller = new AbortController();
    try {
      return await Promise.all(
        items.map(async (pixels) => {
          const blob = await encodeCancelableRequest({ pixels, options: { format: 'png' }, exactPng: true }, controller.signal);
          return new Uint8Array(await blob.arrayBuffer());
        }),
      );
    } catch {
      controller.abort();
    }
  }
  const { encodeRgba8Png } = await import('./pngWriter');
  return items.map((pixels) => encodeRgba8Png(pixels));
}

export function encodeDeepInWorker(pixels: PixelBuffer16, options: DeepEncodeOptions, signal?: AbortSignal): Promise<Blob> {
  const request = { options: { format: 'tiff' as const }, deep: { pixels, options } };
  return signal ? encodeCancelableRequest(request, signal) : send(request);
}

export const EXPORT_SAMPLE_WORKER_IDLE_MS = 15_000;

let sampleWorker: Worker | null = null;
let sampleWorkerIdleTimer: ReturnType<typeof setTimeout> | null = null;
let sampleLifecycleAttached = false;

function clearSampleWorkerIdleTimer(): void {
  if (sampleWorkerIdleTimer !== null) {
    clearTimeout(sampleWorkerIdleTimer);
    sampleWorkerIdleTimer = null;
  }
}

function onSamplePageHide(): void {
  disposeWarmExportSampleEncoder();
}

function syncSampleLifecycle(): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
  if (sampleWorker && !sampleLifecycleAttached) {
    sampleLifecycleAttached = true;
    window.addEventListener('pagehide', onSamplePageHide);
  } else if (!sampleWorker && sampleLifecycleAttached) {
    sampleLifecycleAttached = false;
    window.removeEventListener('pagehide', onSamplePageHide);
  }
}

/** Terminates an unclaimed warmed preview worker if one is still idle. */
export function disposeWarmExportSampleEncoder(): void {
  clearSampleWorkerIdleTimer();
  const worker = sampleWorker;
  sampleWorker = null;
  syncSampleLifecycle();
  if (!worker) return;
  worker.onmessage = null;
  worker.onerror = null;
  worker.terminate();
}

/** Starts the first preview's worker while the dialog opens; `encodePreviewInWorker` takes it over. */
export function warmExportSampleEncoder(): void {
  if (sampleWorker) {
    clearSampleWorkerIdleTimer();
  } else {
    const created = new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' });
    sampleWorker = created;
    created.onerror = () => {
      if (sampleWorker === created) disposeWarmExportSampleEncoder();
    };
    syncSampleLifecycle();
  }
  const target = sampleWorker;
  sampleWorkerIdleTimer = setTimeout(() => {
    sampleWorkerIdleTimer = null;
    if (sampleWorker === target) disposeWarmExportSampleEncoder();
  }, EXPORT_SAMPLE_WORKER_IDLE_MS);
}

export function encodeBlobInWorker(blob: Blob, options: EncodeOptions, signal?: AbortSignal): Promise<Blob> {
  if (signal?.aborted) return Promise.reject(new Error('Preview canceled.'));
  const previewWorker = new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const stop = () => { previewWorker.terminate(); signal?.removeEventListener('abort', abort); };
    const abort = () => { stop(); reject(new Error('Preview canceled.')); };
    signal?.addEventListener('abort', abort, { once: true });
    previewWorker.onmessage = ({ data }: MessageEvent<EncoderResponse>) => {
      stop();
      if ('error' in data) reject(new Error(data.error));
      else resolve(data.blob);
    };
    previewWorker.onerror = () => { stop(); reject(new Error('The preview could not be prepared. Try another format.')); };
    previewWorker.postMessage({ id: 1, blob, options } satisfies EncoderRequest);
  });
}

const PREPARE_FAILED = 'The image could not be prepared. Try exporting again.';

function requestMegapixels(request: Omit<EncoderRequest, 'id'>): number | undefined {
  const size = request.deep?.pixels ?? request.pixels;
  return size ? size.width * size.height / 1e6 : undefined;
}

function megapixelsOf(request: Omit<EncoderRequest, 'id'>): { megapixels?: number } {
  const megapixels = requestMegapixels(request);
  return megapixels === undefined ? {} : { megapixels };
}

function requestBytes(request: Omit<EncoderRequest, 'id'>): number {
  if (request.deep) return exportEncodeJobBytes(request.deep.pixels.width, request.deep.pixels.height, 8);
  return request.pixels ? exportEncodeJobBytes(request.pixels.width, request.pixels.height) : 0;
}

function send(request: Omit<EncoderRequest, 'id'>, transfer: Transferable[] = []): Promise<Blob> {
  return exportEncodePool().run({ request, transfer, bytes: requestBytes(request), ...megapixelsOf(request), crashMessage: PREPARE_FAILED });
}

/** Each preview owns its encoder so cancellation stops CPU work as well as publication. */
export function encodePreviewInWorker(
  input: import('./previewEstimate').ExportPreviewSample | PixelBuffer,
  options: EncodeOptions, signal: AbortSignal, onThumbnail?: (blob: Blob) => void,
): Promise<{ blob: Blob; estimate?: number }> {
  if (signal.aborted) return Promise.reject(new Error('Preview canceled.'));
  clearSampleWorkerIdleTimer();
  const active = sampleWorker ?? new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' });
  sampleWorker = null;
  syncSampleLifecycle();
  return new Promise((resolve, reject) => {
    const stop = () => { active.onmessage = null; active.onerror = null; active.terminate(); signal.removeEventListener('abort', abort); };
    const abort = () => { stop(); reject(new Error('Preview canceled.')); };
    signal.addEventListener('abort', abort, { once: true });
    active.onmessage = ({ data }: MessageEvent<EncoderResponse>) => {
      if ('error' in data) { stop(); reject(new Error(data.error)); }
      else if (data.thumbnail) { onThumbnail?.(data.blob); stop(); }
      else { if (!data.thumbnailPending) stop(); resolve(data); }
    };
    active.onerror = () => { stop(); reject(new Error('The preview could not be prepared.')); };
    const longEdge = Math.max(input.width, input.height);
    try { active.postMessage({ id: 1, options, ...('visible' in input ? { sample: input } : { pixels: input, ...(onThumbnail ? { previewMaxEdge: longEdge <= 2048 ? longEdge : 960 } : {}) }) } satisfies EncoderRequest); }
    catch (error) { stop(); reject(error); }
  });
}

/** A pooled worker runs one job at a time, so Stop terminates only this export's encode. */
export function encodeCancelableInWorker(pixels: PixelBuffer, options: EncodeOptions, signal: AbortSignal, transfer = false): Promise<Blob> {
  return encodeCancelableRequest({ pixels, options }, signal, transfer ? [pixels.data.buffer as ArrayBuffer] : []);
}

function encodeCancelableRequest(request: Omit<EncoderRequest, 'id'>, signal: AbortSignal, transfer: Transferable[] = []): Promise<Blob> {
  return exportEncodePool().run({ request, transfer, signal, bytes: requestBytes(request), ...megapixelsOf(request), crashMessage: 'The image could not be encoded.' });
}
