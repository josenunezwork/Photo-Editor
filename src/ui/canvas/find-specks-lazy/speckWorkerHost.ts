import type { SpeckMask } from '@/lib/specks/speckPatches';

import FindSpecksWorker from './findSpecks.worker?worker';
import type { SpeckPatchJob, SpeckWorkerRequest, SpeckWorkerResponse } from './speckWorkerProtocol';

type Reply<K extends SpeckWorkerResponse['kind']> = Extract<SpeckWorkerResponse, { kind: K }>;

/**
 * One question to a worker of its own. Neither the search nor the fill ever yields, so stopping one means ending its
 * worker; it also gives back the photo's bytes. Resolves null when stopped, and rejects when the work failed.
 */
function askSpeckWorker<K extends 'found' | 'cleaned'>(
  request: SpeckWorkerRequest, answer: K, signal: AbortSignal, onProgress?: (fraction: number) => void,
): Promise<Reply<K> | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const worker = new FindSpecksWorker();
    const settle = (finish: () => void) => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      finish();
    };
    const stop = () => settle(() => resolve(null));
    const fail = () => settle(() => reject(new Error('The speck worker did not finish.')));
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = (event: MessageEvent<SpeckWorkerResponse>) => {
      const reply = event.data;
      if (reply.kind === 'progress') onProgress?.(reply.fraction);
      else if (reply.kind === answer) settle(() => resolve(reply as Reply<K>));
      else fail();
    };
    worker.postMessage(request, request.kind === 'find' ? [request.pixels] : []);
  });
}

export const searchForSpecks = async (width: number, height: number, pixels: ArrayBuffer, signal: AbortSignal) => (
  (await askSpeckWorker({ kind: 'find', width, height, pixels }, 'found', signal))?.search ?? null);

/** Marks one worker takes before a second is worth its start, and the most workers at once. */
const JOBS_PER_WORKER = 8;
const MOST_WORKERS = 4;

/** The new bytes of every job, in order, or null when stopped. Nothing is copied from `finds`. */
export async function fillSpecks(
  jobs: readonly SpeckPatchJob[], finds: readonly SpeckMask[], signal: AbortSignal, onProgress: (fraction: number) => void = () => undefined,
): Promise<readonly (Uint8Array | null)[] | null> {
  const workers = Math.min(MOST_WORKERS, Math.ceil(jobs.length / JOBS_PER_WORKER));
  const done = new Array<number>(workers).fill(0);
  const oneFailed = new AbortController();
  const either = AbortSignal.any([signal, oneFailed.signal]);
  // Dealt like cards, so a run of large marks does not land on one worker.
  const shares = done.map((_, share) => askSpeckWorker({ kind: 'clean', jobs: jobs.filter((_job, index) => index % workers === share), finds }, 'cleaned', either, (fraction) => {
    done[share] = fraction;
    onProgress(done.reduce((sum, part) => sum + part, 0) / workers);
  }));
  try {
    const replies = await Promise.all(shares);
    if (replies.includes(null)) return null;
    return jobs.map((_, index) => replies[index % workers]!.patches[Math.floor(index / workers)] ?? null);
  } catch (error) {
    oneFailed.abort();
    throw error;
  }
}
