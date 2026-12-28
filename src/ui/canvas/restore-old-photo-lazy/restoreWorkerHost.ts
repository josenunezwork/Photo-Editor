import type { OldPhoto } from '@/lib/restoreOldPhoto/restoreTypes';
import type { FoundFold } from '@/tools/paint/healAlong';

import RestoreOldPhotoWorker from './restoreOldPhoto.worker?worker';
import type { MendedFolds, RestoreFoldRequest, RestoreNamedFoldsRequest, RestoreWorkerRequest, RestoreWorkerResponse } from './restoreWorkerProtocol';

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

/** One question to a worker of its own, which ends with the answer; null when it was stopped or failed. */
function askOnce<T>(request: RestoreFoldRequest | RestoreNamedFoldsRequest, signal: AbortSignal, read: (answer: RestoreWorkerResponse) => T | null): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const worker = new RestoreOldPhotoWorker();
    let done = false;
    const finish = (answer: T | null) => {
      if (done) return;
      done = true;
      signal.removeEventListener('abort', onAbort);
      worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null;
      worker.terminate();
      resolve(answer);
    };
    const onAbort = () => finish(null);
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => finish(null);
    worker.onmessageerror = () => finish(null);
    worker.onmessage = ({ data }: MessageEvent<RestoreWorkerResponse>) => { if (data.kind !== 'progress') finish(read(data)); };
    try { worker.postMessage(request, [request.pixels]); } catch { finish(null); }
  });
}

/** Detects a paper fold or scratch along `way` via the lazy paint helper so `restoreOldPhoto.worker` stays slim. */
export async function findFoldInWorker(request: RestoreFoldRequest, signal: AbortSignal): Promise<FoundFold | null> {
  if (signal.aborted) return null;
  const { findFold } = await import('@/tools/paint/healShade');
  if (signal.aborted) return null;
  return findFold({ width: request.width, height: request.height, data: new Uint8Array(request.pixels) }, request.way, request.radius);
}

/** Mends the scratches and folds that lie in a box, and nothing else of the print. */
export const mendNamedFoldsInWorker = (request: RestoreNamedFoldsRequest, signal: AbortSignal): Promise<MendedFolds | null> =>
  askOnce(request, signal, (answer) => (answer.kind === 'mended' ? answer.mended : null));
