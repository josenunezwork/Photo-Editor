import type { Compositor } from '@/engine/Compositor';
import type { HandPlan } from '@/lib/hand/contract';
import { lookAt, type HandLook } from '@/lib/hand/look';
import type { HandWork } from '@/lib/hand/play';
import type { HandPhoto } from '@/lib/hand/snapPath';
import type { HandThing } from '@/lib/hand/thing';
import type { Document } from '@/model/Document';
import { createSelectionFillWorker, runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import HandWorker from './hand.worker?worker';
import type { HandWorkerAnswer, HandWorkerAsk } from './handWorkerProtocol';

/** What the hand has done beside the page. The pixels of `photo` go along: afterwards it is empty. Null when it stopped or failed. */
export interface HandCanvasPorts {
  readonly look: (photo: HandPhoto, signal: AbortSignal) => Promise<HandLook | null>;
  /** What the strokes touch, for those that name a thing (`findHandThings`). */
  readonly find: (plan: HandPlan, photo: Document, renderer: Pick<Compositor, 'captureCompositeSampleAsync'>, signal: AbortSignal) => Promise<readonly (HandThing | null)[]>;
  readonly play: (photo: HandPhoto, plan: HandPlan, things: readonly (HandThing | null)[], signal: AbortSignal, onStroke?: (index: number) => void, onModelMissing?: () => void) => Promise<readonly HandWork[] | null>;
}

/** A close-up from so few pixels is made faster than a worker starts. */
const LOOK_HERE = 1_500_000;

/** The fill, in the worker that fills selections. Wide holes use the on-device fill model if it is already here. */
async function fill({ pixels, state, width, height, options }: Extract<HandWorkerAnswer, { kind: 'fill' }>, signal: AbortSignal, onModelMissing?: () => void): Promise<Uint8ClampedArray | null> {
  const wide = options?.wide === true;
  const result = await runSelectionFillWorker(createSelectionFillWorker, {
    kind: wide ? 'wide' : 'texture', region: { x: 0, y: 0, w: width, h: height },
    pixels: pixels as Uint8ClampedArray<ArrayBuffer>, state: state as Uint8Array<ArrayBuffer>,
  }, { signal, ...(wide ? { idea: 'if-here' as const } : {}) });
  if (result.kind === 'ok' && result.modelMissing) onModelMissing?.();
  return result.kind === 'ok' ? result.pixels : null;
}

function run<T>(ask: Extract<HandWorkerAsk, { photo: HandPhoto }>, signal: AbortSignal, answer: (from: HandWorkerAnswer) => T | undefined, onModelMissing?: () => void): Promise<T | null> {
  if (signal.aborted) return Promise.resolve(null);
  let worker: Worker;
  try { worker = new HandWorker(); } catch { return Promise.resolve(null); }
  // Fills that are still running end with the worker they were for.
  const over = new AbortController();
  return new Promise((resolve) => {
    const settle = (value: T | null): void => { signal.removeEventListener('abort', stop); worker.onmessage = null; worker.terminate(); over.abort(); resolve(value); };
    const stop = (): void => settle(null);
    signal.addEventListener('abort', stop, { once: true });
    worker.onerror = stop;
    worker.onmessageerror = stop;
    worker.onmessage = ({ data }: MessageEvent<HandWorkerAnswer>) => {
      if (data.kind === 'fill') void fill(data, over.signal, onModelMissing).then((pixels) => {
        if (!over.signal.aborted) worker.postMessage({ kind: 'filled', id: data.id, pixels } satisfies HandWorkerAsk, pixels ? [pixels.buffer] : []);
      });
      else if (data.kind === 'failed') settle(null);
      else { const value = answer(data); if (value !== undefined) settle(value); }
    };
    try { worker.postMessage(ask, [ask.photo.data.buffer]); } catch { settle(null); }
  });
}

export const handCanvasPorts: HandCanvasPorts = {
  look: async (photo, signal) => (photo.width * photo.height <= LOOK_HERE ? lookAt(photo)
    : run({ kind: 'look', photo }, signal, (from) => (from.kind === 'looked' ? from.look : undefined))),
  find: async (...asked) => (await import('./handThings')).findHandThings(...asked).catch(() => []),
  play: (photo, plan, things, signal, onStroke, onModelMissing) => run({ kind: 'play', photo, plan, things }, signal, (from) => {
    if (from.kind === 'stroke') onStroke?.(from.index);
    return from.kind === 'played' ? from.works : undefined;
  }, onModelMissing),
};
