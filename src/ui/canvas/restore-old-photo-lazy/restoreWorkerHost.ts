import type { OldPhoto } from '@/lib/restoreOldPhoto/restoreTypes';

import RestoreOldPhotoWorker from './restoreOldPhoto.worker?worker';
import type { RestoreWorkerRequest, RestoreWorkerResponse } from './restoreWorkerProtocol';

/** Reads the photo in a worker of its own; ending the worker stops it. Null when stopped, and it rejects when the work failed. */
export function readOldPhotoInWorker(request: RestoreWorkerRequest, signal: AbortSignal, onProgress: (share: number) => void): Promise<OldPhoto | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const worker = new RestoreOldPhotoWorker();
    const settle = (finish: () => void) => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      finish();
    };
    const stop = () => settle(() => resolve(null));
    const fail = () => settle(() => reject(new Error('The photo was not read.')));
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<RestoreWorkerResponse>) => {
      if (data.kind === 'progress') onProgress(data.share);
      else if (data.kind === 'read') settle(() => resolve(data.old));
      else fail();
    };
    worker.postMessage(request, [request.pixels]);
  });
}
