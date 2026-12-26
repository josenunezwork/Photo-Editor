import type { SpeckFind } from '@/lib/specks/findSpecks';
import { runOverlayWorker } from '@/ui/canvas/pixelOps/findOverlayLayer';
import FindSpecksWorker from './findSpecks.worker?worker';
import type { SpeckPatchJob, SpeckWorkerRequest, SpeckWorkerResponse } from './speckWorkerProtocol';

const askSpeckWorker = <K extends 'found' | 'cleaned'>(
  request: SpeckWorkerRequest, answer: K, signal: AbortSignal, onProgress?: (fraction: number) => void,
) => runOverlayWorker<SpeckWorkerRequest, SpeckWorkerResponse, K>(
  () => new FindSpecksWorker(), request, answer, request.kind === 'find' ? [request.pixels] : [], signal, 'The speck finder worker did not finish.', onProgress,
);

export const searchForSpecks = async (width: number, height: number, pixels: ArrayBuffer, signal: AbortSignal) => (
  (await askSpeckWorker({ kind: 'find', width, height, pixels }, 'found', signal))?.search ?? null);

/** Marks one worker takes before a second is worth its start, and the most workers at once. */
const JOBS_PER_WORKER = 8;
const MOST_WORKERS = 4;

/** The new bytes of every job, in order, or null when stopped. */
export async function fillSpecks(
  jobs: readonly SpeckPatchJob[], finds: readonly SpeckFind[], signal: AbortSignal, onProgress: (fraction: number) => void,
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
