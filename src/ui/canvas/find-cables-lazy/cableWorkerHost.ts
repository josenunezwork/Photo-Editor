import type { CableHealPatch } from '@/lib/cables/removeCables';
import type { CableFind, CablePoint, CableSearch } from '@/lib/cables/types';

import FindCablesWorker from './findCables.worker?worker';
import type {
  CableSelectionMaskTransfer,
  CableWorkerRequest,
  CableWorkerResponse,
  ManualSnapChunkTransfer,
} from './cableWorkerProtocol';

type Reply<K extends CableWorkerResponse['kind']> = Extract<CableWorkerResponse, { kind: K }>;

/**
 * Runs one cable search, manual stroke snap, or removal in a dedicated worker. Aborting terminates
 * the worker immediately so cancelling releases pixel buffers and stops CPU work at once.
 */
function askCableWorker<K extends 'found' | 'snapped' | 'removed'>(
  request: CableWorkerRequest,
  answer: K,
  transfers: Transferable[],
  signal: AbortSignal,
  onProgress?: (fraction: number) => void,
): Promise<Reply<K> | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const worker = new FindCablesWorker();
    const settle = (finish: () => void) => {
      signal.removeEventListener('abort', stop);
      worker.terminate();
      finish();
    };
    const stop = () => settle(() => resolve(null));
    const fail = () => settle(() => reject(new Error('The cable finder worker did not finish.')));
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = (event: MessageEvent<CableWorkerResponse>) => {
      const reply = event.data;
      if (reply.kind === 'progress') onProgress?.(reply.fraction);
      else if (reply.kind === answer) settle(() => resolve(reply as Reply<K>));
      else fail();
    };
    worker.postMessage(request, transfers);
  });
}

export async function searchForCables(
  width: number,
  height: number,
  pixels: ArrayBuffer,
  signal: AbortSignal,
): Promise<CableSearch | null> {
  return (await askCableWorker({ kind: 'find', width, height, pixels }, 'found', [pixels], signal))?.search ?? null;
}

export async function snapManualCableInWorker(
  id: string,
  layerWidth: number,
  layerHeight: number,
  reachPx: number,
  roughFallback: readonly CablePoint[],
  chunks: readonly ManualSnapChunkTransfer[],
  signal: AbortSignal,
): Promise<CableFind | null> {
  const transfers: Transferable[] = chunks.map((chunk) => chunk.pixels);
  const reply = await askCableWorker(
    { kind: 'snap', id, layerWidth, layerHeight, reachPx, roughFallback, chunks },
    'snapped',
    transfers,
    signal,
  );
  return reply?.find ?? null;
}

export async function removeFoundCables(
  width: number,
  height: number,
  pixels: ArrayBuffer,
  cables: readonly CableFind[],
  selectionMask: CableSelectionMaskTransfer | null,
  signal: AbortSignal,
  onProgress: (fraction: number) => void,
): Promise<readonly CableHealPatch[] | null> {
  const transfers: Transferable[] = [pixels];
  if (selectionMask) transfers.push(selectionMask.alpha);
  return (await askCableWorker(
    { kind: 'remove', width, height, pixels, cables, selectionMask },
    'removed',
    transfers,
    signal,
    onProgress,
  ))?.patches ?? null;
}
