import type { Compositor } from '@/engine/Compositor';
import type { HandPlan } from '@/lib/hand/contract';
import { lookAt, type HandLook } from '@/lib/hand/look';
import type { HandPatch } from '@/lib/hand/patch';
import type { HandWork } from '@/lib/hand/play';
import type { HandPhoto } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';
import type { Document } from '@/model/Document';
import ColorOldPhotoWorker from '@/ui/canvas/color-old-photo-lazy/colorOldPhoto.worker?worker';
import type { ColorOldPhotoWorkerRequest, ColorOldPhotoWorkerResponse } from '@/ui/canvas/color-old-photo-lazy/colorOldPhotoProtocol';
import { createSelectionFillWorker, runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import HandWorker from './hand.worker?worker';
import type { HandWorkerAnswer, HandWorkerAsk } from './handWorkerProtocol';

/** What the hand has done beside the page. The pixels of `photo` go along: afterwards it is empty. Null when it stopped or failed. */
export interface HandCanvasPorts {
  readonly look: (photo: HandPhoto, signal: AbortSignal) => Promise<HandLook | null>;
  /** What the strokes touch, for those that name a thing (`findHandThings`). */
  readonly find: (plan: HandPlan, photo: Document, renderer: Pick<Compositor, 'captureCompositeSampleAsync'>, signal: AbortSignal) => Promise<readonly (HandThing | null)[]>;
  readonly play: (photo: HandPhoto, plan: HandPlan, things: readonly (HandThing | null)[], signal: AbortSignal, onStroke?: (index: number) => void) => Promise<readonly HandWork[] | null>;
}

/** A close-up from so few pixels is made faster than a worker starts. */
const LOOK_HERE = 1_500_000;

/** The fill, in the worker that fills selections. */
async function fill({ pixels, state, width, height }: Extract<HandWorkerAnswer, { kind: 'fill' }>, signal: AbortSignal): Promise<Uint8ClampedArray | null> {
  const result = await runSelectionFillWorker(createSelectionFillWorker, {
    kind: 'texture', region: { x: 0, y: 0, w: width, h: height }, pixels: new Uint8ClampedArray(pixels), state: new Uint8Array(state),
  }, { signal });
  return result.kind === 'ok' ? result.pixels : null;
}

/** A natural color, in the worker of Color an Old Photo. Rejects when it stopped or failed. */
function color({ photo, cover, options }: Extract<HandWorkerAnswer, { kind: 'natural' }>, signal: AbortSignal): Promise<HandPatch | null> {
  const worker = new ColorOldPhotoWorker();
  return new Promise<HandPatch | null>((resolve, reject) => {
    const stop = (): void => reject(new Error('The coloring stopped.'));
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = stop;
    worker.onmessageerror = stop;
    worker.onmessage = ({ data }: MessageEvent<ColorOldPhotoWorkerResponse>) => { if (data.kind === 'rendered-thing') resolve(data.patch); else stop(); };
    worker.postMessage({ id: 0, kind: 'tint', photo, cover, options } satisfies ColorOldPhotoWorkerRequest, [photo.data.buffer]);
  }).finally(() => worker.terminate());
}

function run<T>(ask: Extract<HandWorkerAsk, { photo: HandPhoto }>, signal: AbortSignal, answer: (from: HandWorkerAnswer) => T | undefined): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  let worker: Worker;
  try { worker = new HandWorker(); } catch { return Promise.resolve(null); }
  // Fills and colors that are still running end with the worker they were for.
  const over = new AbortController();
  return new Promise((resolve) => {
    const settle = (value: T | null): void => { signal.removeEventListener('abort', stop); worker.onmessage = null; worker.terminate(); over.abort(); resolve(value); };
    const stop = (): void => settle(null);
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = stop;
    worker.onmessageerror = stop;
    worker.onmessage = ({ data }: MessageEvent<HandWorkerAnswer>) => {
      if (data.kind === 'fill') void fill(data, over.signal).then((pixels) => { if (!over.signal.aborted) worker.postMessage({ kind: 'filled', id: data.id, pixels } satisfies HandWorkerAsk); });
      else if (data.kind === 'natural') {
        void color(data, over.signal).then(
          (patch) => { if (!over.signal.aborted) worker.postMessage({ kind: 'colored', id: data.id, patch } satisfies HandWorkerAsk, patch ? [patch.data.buffer] : []); },
          () => { if (!over.signal.aborted) settle(null); },
        );
      } else if (data.kind === 'failed') settle(null);
      else { const value = answer(data); if (value !== undefined) settle(value); }
    };
    try { worker.postMessage(ask, [ask.photo.data.buffer]); } catch { settle(null); }
  });
}

export const handCanvasPorts: HandCanvasPorts = {
  look: async (photo, signal) => (photo.width * photo.height <= LOOK_HERE ? lookAt(photo)
    : run({ kind: 'look', photo }, signal, (from) => (from.kind === 'looked' ? from.look : undefined))),
  find: async (...asked) => (await import('./handThings')).findHandThings(...asked).catch(() => []),
  play: (photo, plan, things, signal, onStroke) => run({ kind: 'play', photo, plan, things }, signal, (from) => {
    if (from.kind === 'stroke') onStroke?.(from.index);
    return from.kind === 'played' ? from.works : undefined;
  }),
};
