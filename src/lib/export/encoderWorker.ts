import type { DeepEncodeOptions, EncodeOptions, PixelBuffer, PixelBuffer16 } from './encode';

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

let worker: Worker | null = null;
let nextId = 0;
const pending = new Map<number, { resolve: (blob: Blob) => void; reject: (error: Error) => void }>();

function encoderWorker(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = ({ data }: MessageEvent<EncoderResponse>) => {
    const request = pending.get(data.id);
    if (!request) return;
    pending.delete(data.id);
    if ('error' in data) request.reject(new Error(data.error));
    else request.resolve(data.blob);
  };
  worker.onerror = () => {
    for (const request of pending.values()) request.reject(new Error('The image could not be prepared. Try exporting again.'));
    pending.clear();
    worker?.terminate();
    worker = null;
  };
  return worker;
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

function send(request: Omit<EncoderRequest, 'id'>, transfer: Transferable[] = []): Promise<Blob> {
  const active = encoderWorker();
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    try { active.postMessage({ ...request, id }, transfer); }
    catch (error) { pending.delete(id); reject(error); }
  });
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
    const sample = 'visible' in input ? input : undefined;
    try { active.postMessage({ id: 1, options, ...(sample ? { sample } : { pixels: input as PixelBuffer, ...(onThumbnail ? { previewMaxEdge: Math.max(input.width, input.height) <= 2048 ? Math.max(input.width, input.height) : 960 } : {}) }) } satisfies EncoderRequest); }
    catch (error) { stop(); reject(error); }
  });
}

/** Delivery cancellation owns a worker, so Stop cannot terminate a different export. */
export function encodeCancelableInWorker(pixels: PixelBuffer, options: EncodeOptions, signal: AbortSignal, transfer = false): Promise<Blob> {
  return encodeCancelableRequest({ pixels, options }, signal, transfer ? [pixels.data.buffer as ArrayBuffer] : []);
}

function encodeCancelableRequest(request: Omit<EncoderRequest, 'id'>, signal: AbortSignal, transfers: Transferable[] = []): Promise<Blob> {
  if (signal.aborted) return Promise.reject(new Error('Export canceled.'));
  const active = new Worker(new URL('./exportEncode.worker.ts', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    const stop = () => { active.terminate(); signal.removeEventListener('abort', abort); };
    const abort = () => { stop(); reject(new Error('Export canceled.')); };
    signal.addEventListener('abort', abort, { once: true });
    active.onmessage = ({ data }: MessageEvent<EncoderResponse>) => {
      stop();
      if ('error' in data) reject(new Error(data.error)); else resolve(data.blob);
    };
    active.onerror = () => { stop(); reject(new Error('The image could not be encoded.')); };
    try { active.postMessage({ ...request, id: 1 } satisfies EncoderRequest, transfers); }
    catch (error) { stop(); reject(error); }
  });
}
