import { writePsdUint8Array, type Layer, type Psd, type WriteOptions } from 'ag-psd';

export interface PhotoshopWriteRequest { readonly psd: Psd; readonly options: WriteOptions }
export type PhotoshopWriteReply = { readonly ready: true } | { readonly data: Uint8Array } | { readonly error: string };
export type PhotoshopWriteWorker = Pick<Worker, 'postMessage' | 'terminate' | 'onmessage' | 'onerror'>;

/** Every pixel buffer of the file, each once: the same pixels may stand in two layers. */
function pixelBuffers(psd: Psd): ArrayBuffer[] {
  const found = new Set<ArrayBuffer>();
  const add = (pixels: { readonly data: ArrayBufferView } | undefined) => { if (pixels?.data.buffer instanceof ArrayBuffer) found.add(pixels.data.buffer); };
  const walk = (layers: readonly Layer[] | undefined) => {
    for (const layer of layers ?? []) { add(layer.imageData); add(layer.mask?.imageData); add(layer.realMask?.imageData); walk(layer.children); }
  };
  add(psd.imageData);
  walk(psd.children);
  return [...found];
}

/**
 * Writes a Photoshop file in a worker, so that the window goes on. The pixels move over instead of being copied: the
 * caller must be done with them. Where no worker starts, the file is written here, and stopping ends the worker at once.
 */
export function writePhotoshopApart(
  psd: Psd,
  options: WriteOptions,
  signal?: AbortSignal,
  start: () => PhotoshopWriteWorker = () => new Worker(new URL('./photoshopWrite.worker.ts', import.meta.url), { type: 'module' }),
): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const stopped = () => signal?.reason ?? new DOMException('Stopped.', 'AbortError');
    if (signal?.aborted) { reject(stopped()); return; }
    let worker: PhotoshopWriteWorker | null = null, moved = false;
    const stop = () => { end(() => reject(stopped())); };
    const end = (settle: () => void) => { signal?.removeEventListener('abort', stop); worker?.terminate(); worker = null; settle(); };
    const writeHere = () => end(() => { try { resolve(writePsdUint8Array(psd, options)); } catch (error) { reject(error); } });
    try { worker = start(); } catch { writeHere(); return; }
    signal?.addEventListener('abort', stop, { once: true });
    worker.onerror = () => { if (moved) end(() => reject(new Error('The Photoshop file could not be written.'))); else writeHere(); };
    worker.onmessage = ({ data: reply }: MessageEvent<PhotoshopWriteReply>) => {
      if ('ready' in reply) {
        const request: PhotoshopWriteRequest = { psd, options };
        try { worker?.postMessage(request, pixelBuffers(psd)); moved = true; } catch { writeHere(); }
      } else if ('data' in reply) end(() => resolve(reply.data));
      else end(() => reject(new Error(reply.error)));
    };
  });
}
