import { toBrowserDecodableImageFile } from '@/lib/image/foreignImageFormat';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { loadProjectDocumentFittedComposite } from '@/lib/library/projectDocuments';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import type { Document } from '@/model/Document';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';

import LearnFromPairWorker from './learnFromPair.worker?worker';
import type { LearnedPair, PairAnswer, PairPicture, PairRequest } from './learnFromPair.worker';

/** Long side of the picture an open or saved photo is read at; the worker makes it smaller still. */
const READ_EDGE = 1024;

/** One question to a worker of its own, which ends with the answer and gives the photo's memory back with it. */
function ask(request: PairRequest, signal: AbortSignal): Promise<Exclude<PairAnswer, { failed: true }>> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(new DOMException('Closed', 'AbortError')); return; }
    const worker = new LearnFromPairWorker();
    const settle = (then: () => void) => { signal.removeEventListener('abort', stop); worker.terminate(); then(); };
    const fail = () => settle(() => reject(new Error('The photos could not be read.')));
    const stop = () => settle(() => reject(new DOMException('Closed', 'AbortError')));
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<PairAnswer>) => { if ('failed' in data) fail(); else settle(() => resolve(data)); };
    worker.postMessage(request);
  });
}

async function readSmall(photo: Blob | PairPicture, signal: AbortSignal): Promise<PairPicture> {
  const answer = await ask({ kind: 'read', photo }, signal);
  if (!('picture' in answer)) throw new Error('The photo could not be read.');
  return answer.picture;
}

export const readPairFile = async (file: File, signal: AbortSignal): Promise<PairPicture> =>
  readSmall(await toBrowserDecodableImageFile(file, { systemImage: getPlatformHost().image }), signal);

/** An open photo as it looks now, with everything on it. */
export async function readPairTab(document: Document, actions: CanvasActions | null, signal: AbortSignal): Promise<PairPicture> {
  await awaitPendingFullResolutionUpgrade(document.id);
  const scale = Math.min(1, READ_EDGE / Math.max(document.width, document.height));
  const part = await actions?.drawPhotoPart?.(document, { x: 0, y: 0, w: document.width, h: document.height }, scale, () => !signal.aborted);
  signal.throwIfAborted();
  if (!part) throw new Error('The canvas had no time to draw the photo.');
  const { data, height, width } = part.picture;
  return readSmall({ width, height, data: Uint8ClampedArray.from(data) }, signal);
}

/** A photo of a project as it was last saved. */
export async function readPairProjectPhoto(tileDocumentId: string, signal: AbortSignal): Promise<PairPicture> {
  const found = await loadProjectDocumentFittedComposite(tileDocumentId, READ_EDGE);
  signal.throwIfAborted();
  if (!found) throw new Error('The photo could not be read.');
  const { data, height, width } = found.pixels;
  return readSmall({ width, height, data: Uint8ClampedArray.from(data) }, signal);
}

export async function learnPair(before: PairPicture, after: PairPicture, signal: AbortSignal): Promise<LearnedPair> {
  const answer = await ask({ kind: 'learn', before, after }, signal);
  if (!('pair' in answer)) throw new Error('The photos could not be compared.');
  return answer.pair;
}
