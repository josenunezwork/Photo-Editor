import { buildMaskSelection, type MaskSelectionRequest, type PreparedMaskSelection } from './maskSelection';

const WORKER_PIXEL_THRESHOLD = 1024 * 1024;
const COPY_CHUNK_FLOATS = 1024 * 1024;

export async function prepareMaskSelection(
  request: MaskSelectionRequest,
  signal: AbortSignal,
): Promise<PreparedMaskSelection | null> {
  if (signal.aborted) return null;
  const { width, height, pixels, mode, current } = request;
  if (typeof Worker !== 'function' || Math.max(width * height, pixels.width * pixels.height) <= WORKER_PIXEL_THRESHOLD) {
    return buildMaskSelection(request);
  }

  const transfer = [pixels.data.buffer as ArrayBuffer];
  let currentForWorker = null;
  if (mode && mode !== 'replace' && current) {
    // History retains the original plane. Copy in bounded chunks and transfer only the worker's copy.
    const data = new Float32Array(current.data.length);
    for (let start = 0; start < data.length; start += COPY_CHUNK_FLOATS) {
      if (start > 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (signal.aborted) return null;
      data.set(current.data.subarray(start, start + COPY_CHUNK_FLOATS), start);
    }
    currentForWorker = { ...current, data };
    transfer.push(data.buffer);
  }

  const worker = new Worker(new URL('./maskSelection.worker.ts', import.meta.url), { type: 'module' });
  try {
    return await new Promise<PreparedMaskSelection | null>((resolve, reject) => {
      const abort = () => resolve(null);
      signal.addEventListener('abort', abort, { once: true });
      const settle = () => signal.removeEventListener('abort', abort);
      worker.onmessage = (event: MessageEvent<PreparedMaskSelection>) => {
        settle();
        resolve(event.data);
      };
      worker.onerror = (event) => {
        event.preventDefault();
        settle();
        resolve(null);
      };
      worker.onmessageerror = () => {
        settle();
        resolve(null);
      };
      try {
        worker.postMessage({ ...request, current: currentForWorker }, transfer);
      } catch (error) {
        settle();
        reject(error);
      }
    });
  } finally {
    worker.terminate();
  }
}
