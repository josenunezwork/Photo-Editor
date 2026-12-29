import type { DeepEncodeOptions, EncodeOptions, PixelBuffer, PixelBuffer16 } from './exportFormats';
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
  /** Passport / ID crop and optional print sheet tiled inside the export worker so large photos stay responsive. */
  passport?: import('./passportRender').PassportRenderJob;
  /** Preview only: resample with `exportResamplePlan` and send the resampled pixels back with the file. */
  keepResampled?: boolean;
};
export type EncoderResponse = {
  id: number; blob: Blob; estimate?: number; thumbnail?: boolean; thumbnailPending?: boolean;
  /** The resampled pixels the file was encoded from, when the request asked to keep them and they differ from the input. */
  resampled?: PixelBuffer;
} | { id: number; error: string };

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
 * Encodes straight-alpha RGBA8 pixels to a lossless PNG off the main thread via the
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
      // Fall through to the inline encoder: other bytes, the same decoded pixels.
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

/** Makes `worker` the idle preview worker; it retires after EXPORT_SAMPLE_WORKER_IDLE_MS unless a preview claims it. */
function parkSampleWorker(worker: Worker): void {
  clearSampleWorkerIdleTimer();
  sampleWorker = worker;
  worker.onmessage = null;
  worker.onerror = () => {
    if (sampleWorker === worker) disposeWarmExportSampleEncoder();
  };
  syncSampleLifecycle();
  sampleWorkerIdleTimer = setTimeout(() => {
    sampleWorkerIdleTimer = null;
    if (sampleWorker === worker) disposeWarmExportSampleEncoder();
  }, EXPORT_SAMPLE_WORKER_IDLE_MS);
}

/** Starts the first preview's worker while the dialog opens; `encodePreviewInWorker` takes it over. */
export function warmExportSampleEncoder(): void {
  parkSampleWorker(sampleWorker ?? new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' }));
}

/** Takes the idle preview worker, or starts one; give it back with `releasePreviewWorker`. */
function claimPreviewWorker(): Worker {
  clearSampleWorkerIdleTimer();
  const worker = sampleWorker ?? new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' });
  sampleWorker = null;
  syncSampleLifecycle();
  return worker;
}

/** A finished encode parks its worker for the next preview; another idle worker wins (the dialog warmed one). */
function releasePreviewWorker(worker: Worker): void {
  if (sampleWorker) worker.terminate();
  else parkSampleWorker(worker);
}

/**
 * Encodes a preview from an encoded picture (the fallback when the canvas cannot read pixels) on the
 * preview worker: a Quality drag reuses one worker; a canceled, failed or crashed encode terminates it.
 */
export function encodeBlobInWorker(blob: Blob, options: EncodeOptions, signal?: AbortSignal): Promise<Blob> {
  if (signal?.aborted) return Promise.reject(new Error('Preview canceled.'));
  const previewWorker = claimPreviewWorker();
  previewRequestSeq += 1;
  const id = previewRequestSeq;
  return new Promise((resolve, reject) => {
    const detach = () => { previewWorker.onmessage = null; previewWorker.onerror = null; signal?.removeEventListener('abort', abort); };
    const stop = () => { detach(); previewWorker.terminate(); };
    const abort = () => { stop(); reject(new Error('Preview canceled.')); };
    signal?.addEventListener('abort', abort, { once: true });
    previewWorker.onmessage = ({ data }: MessageEvent<EncoderResponse>) => {
      if (data.id !== id) return;
      if ('error' in data) { stop(); reject(new Error(data.error)); return; }
      detach();
      releasePreviewWorker(previewWorker);
      resolve(data.blob);
    };
    previewWorker.onerror = () => { stop(); reject(new Error('The preview could not be prepared. Try another format.')); };
    try { previewWorker.postMessage({ id, blob, options } satisfies EncoderRequest); } catch (error) { stop(); reject(error); }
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

let previewRequestSeq = 0;

export type PreviewEncodeExtras = {
  /** Ask the worker to send back the pixels it resampled (see `exportResamplePlan`). */
  keepResampled?: boolean;
  /** The source's long edge, when `input` is already resampled: the overview size follows the source as before. */
  sourceLongEdge?: number;
  /** The file was measured but its overview could not be made: the caller must not keep an older picture. */
  onOverviewFailed?: () => void;
};

/**
 * One preview encode at a time per worker. A finished encode parks its worker as the idle preview worker
 * for the next one (a Quality drag reuses it); a canceled or failed one terminates it, so cancellation
 * stops CPU work as well as publication.
 */
export function encodePreviewInWorker(
  input: import('./previewEstimate').ExportPreviewSample | PixelBuffer,
  options: EncodeOptions, signal: AbortSignal, onThumbnail?: (blob: Blob) => void, extras: PreviewEncodeExtras = {},
): Promise<{ blob: Blob; estimate?: number; resampled?: PixelBuffer }> {
  if (signal.aborted) return Promise.reject(new Error('Preview canceled.'));
  const active = claimPreviewWorker();
  previewRequestSeq += 1;
  const id = previewRequestSeq;
  return new Promise((resolve, reject) => {
    const detach = () => { active.onmessage = null; active.onerror = null; signal.removeEventListener('abort', abort); };
    const stop = () => { detach(); active.terminate(); };
    const park = () => { detach(); releasePreviewWorker(active); };
    const abort = () => { stop(); reject(new Error('Preview canceled.')); };
    signal.addEventListener('abort', abort, { once: true });
    let measured = false;
    // After the size was published only the overview can fail; rejecting then would be lost.
    const fail = (message: string) => { stop(); if (measured) extras.onOverviewFailed?.(); else reject(new Error(message)); };
    active.onmessage = ({ data }: MessageEvent<EncoderResponse>) => {
      if (data.id !== id) return;
      if ('error' in data) fail(data.error);
      else if (data.thumbnail) { onThumbnail?.(data.blob); park(); }
      else { measured = true; if (!data.thumbnailPending) park(); resolve(data); }
    };
    active.onerror = () => fail('The preview could not be prepared.');
    const longEdge = extras.sourceLongEdge ?? Math.max(input.width, input.height);
    try {
      active.postMessage({ id, options, ...('data' in input ? {
        pixels: input, ...(extras.keepResampled ? { keepResampled: true } : {}),
        ...(onThumbnail ? { previewMaxEdge: longEdge <= 2048 ? longEdge : 960 } : {}),
      } : { sample: input }) } satisfies EncoderRequest);
    } catch (error) { stop(); reject(error); }
  });
}

/** A pooled worker runs one job at a time, so Stop terminates only this export's encode. */
export function encodeCancelableInWorker(pixels: PixelBuffer, options: EncodeOptions, signal: AbortSignal, transfer = false): Promise<Blob> {
  return encodeCancelableRequest({ pixels, options }, signal, transfer ? [pixels.data.buffer as ArrayBuffer] : []);
}

/** Runs linear-light passport crop, optional print sheet composition, and real-PPI encoding off the main thread. */
export function encodePassportInWorker(
  pixels: PixelBuffer,
  passport: import('./passportRender').PassportRenderJob,
  options: EncodeOptions,
  signal: AbortSignal,
  transfer = false,
): Promise<Blob> {
  return encodeCancelableRequest({ pixels, passport, options }, signal, transfer ? [pixels.data.buffer as ArrayBuffer] : []);
}

function encodeCancelableRequest(request: Omit<EncoderRequest, 'id'>, signal: AbortSignal, transfer: Transferable[] = []): Promise<Blob> {
  return exportEncodePool().run({ request, transfer, signal, bytes: requestBytes(request), ...megapixelsOf(request), crashMessage: 'The image could not be encoded. Try again, or close other photos first to free memory.' });
}
