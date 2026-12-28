import type { OtherPhotoAnswer, OtherPhotoRequest } from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker';
import OtherPhotoWorker from '@/ui/dialogs/add-from-photo-lazy/otherPhoto.worker?worker';

import { edgeFromPhoto, type EdgeToRead } from './inFrontEdge';

/** `edgeFromPhoto` in a worker of its own, which ends with the answer or with `signal`. Takes the mask and the photo's pixels away from the caller. */
export async function readEdge(edge: EdgeToRead, signal: AbortSignal): Promise<Float32Array> {
  signal.throwIfAborted();
  if (typeof Worker === 'undefined') return edgeFromPhoto(edge.mask, edge.photo, edge.letters, signal, edge.person);
  const worker = new OtherPhotoWorker();
  try {
    return await new Promise<Float32Array>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason as Error), { once: true });
      worker.onmessage = ({ data }: MessageEvent<OtherPhotoAnswer>) => ('value' in data && data.value instanceof Float32Array ? resolve(data.value) : reject(new Error('edge-unread')));
      worker.onerror = () => reject(new Error('edge-unread'));
      worker.postMessage({ ...edge, id: 0, kind: 'edge' } satisfies OtherPhotoRequest, [edge.mask.buffer as ArrayBuffer, edge.photo.data.buffer as ArrayBuffer]);
    });
  } finally { worker.terminate(); }
}
