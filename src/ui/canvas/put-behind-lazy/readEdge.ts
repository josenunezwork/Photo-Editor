import { edgeFromPhoto } from './inFrontEdge';
import type { InFrontEdgeRequest } from './inFrontEdge.worker';
import InFrontEdgeWorker from './inFrontEdge.worker?worker';

/** `edgeFromPhoto` in a worker of its own, which ends with the answer or with `signal`. Takes the mask and the photo's pixels away from the caller. */
export async function readEdge(request: InFrontEdgeRequest, signal: AbortSignal): Promise<Float32Array> {
  signal.throwIfAborted();
  if (typeof Worker === 'undefined') return edgeFromPhoto(request.mask, request.photo, request.letters, signal);
  const worker = new InFrontEdgeWorker();
  try {
    return await new Promise<Float32Array>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
      worker.onmessage = ({ data }: MessageEvent<Float32Array>) => resolve(data);
      worker.onerror = () => reject(new Error('edge-unread'));
      worker.postMessage(request, [request.mask.buffer as ArrayBuffer, request.photo.data.buffer as ArrayBuffer]);
    });
  } finally { worker.terminate(); }
}
