import type { DeepEncodeOptions, EncodeOptions, PixelBuffer, PixelBuffer16 } from './encode';
import { createExportEncodePool, exportEncodeByteBudget, exportEncodeJobBytes, exportEncodePoolSize, type ExportEncodePool } from './exportEncodePool';

export type EncoderRequest = {
  id: number;
  pixels?: PixelBuffer;
  blob?: Blob;
  options: EncodeOptions;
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

export function encodeDeepInWorker(pixels: PixelBuffer16, options: DeepEncodeOptions, signal?: AbortSignal): Promise<Blob> {
  const request = { options: { format: 'tiff' as const }, deep: { pixels, options } };
  return signal ? encodeCancelableRequest(request, signal) : send(request);
}

let sampleWorker: Worker | null = null;
let sampleId = 0;
const samples = new Map<number, { resolve: (blob: Blob) => void; reject: (error: Error) => void }>();
export function warmExportSampleEncoder(): void {
  if (sampleWorker) return;
  sampleWorker = new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' });
  sampleWorker.onmessage = ({ data }: MessageEvent<EncoderResponse>) => {
    const sample = samples.get(data.id);
    if (!sample) return;
    samples.delete(data.id);
    if ('error' in data) sample.reject(new Error(data.error)); else sample.resolve(data.blob);
  };
  sampleWorker.onerror = () => {
    for (const sample of samples.values()) sample.reject(new Error('The size estimate is unavailable.'));
    samples.clear(); sampleWorker?.terminate(); sampleWorker = null;
  };
}

export function encodeSampleInWorker(blob: Blob, options: EncodeOptions, signal: AbortSignal): Promise<Blob> {
  if (signal.aborted) return Promise.reject(new Error('Preview canceled.'));
  warmExportSampleEncoder();
  const id = ++sampleId;
  return new Promise((resolve, reject) => {
    const abort = () => { samples.delete(id); reject(new Error('Preview canceled.')); };
    const finish = () => signal.removeEventListener('abort', abort);
    samples.set(id, { resolve: (result) => { finish(); resolve(result); }, reject: (error) => { finish(); reject(error); } });
    signal.addEventListener('abort', abort, { once: true });
    sampleWorker!.postMessage({ id, blob, options } satisfies EncoderRequest);
  });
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
  const active = sampleWorker && samples.size === 0 ? sampleWorker
    : new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' });
  if (active === sampleWorker) sampleWorker = null;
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
