import { fillsLarge } from '@/lib/segmentation/largeFillChoice';
import type { FillIdeaUse } from './fillIdea';
import type { RestOfThing } from './restOfThing';
import type { PreparedSelectionFill } from './selectionFill';
import type { SelectionFillIdea, SelectionFillOther, SelectionFillWorkerRequest, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

export type SelectionFillOutcome =
  /**
   * `other`: a second fill of the same place, by the large model or without it, that looked worse than `pixels`.
   * `rest`: what the mark left out of the thing in it, null for nothing; missing when nobody looked (restOfThing.ts).
   * `hole`: the hole as it was filled, where a rough mark was made wider; the fill has to be laid there too (widerCoverage).
   */
  | { readonly kind: 'ok'; readonly pixels: Uint8ClampedArray; readonly other?: Uint8ClampedArray; readonly rest?: RestOfThing | null; readonly hole?: Uint8Array }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly reason: string };

export interface SelectionFillRunOptions {
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
  /** Whether a small model may help with a hole the surround alone cannot explain (fillIdea.ts); left out, it never does. */
  readonly idea?: FillIdeaUse;
  /** The mark was drawn by hand around a thing: what it left out of it, and its shadow, may go too. */
  readonly isRough?: boolean;
}

type Prepared = Pick<PreparedSelectionFill, 'kind' | 'region' | 'pixels' | 'state'>;

/**
 * Runs one fill in a worker of its own. The kernel never yields, so stopping it means ending the worker, and a fill
 * is rare enough that keeping one warm is not worth its memory. The prepared buffers move to the worker: after this
 * call `pixels` and `state` are empty. With the large model on this device a second worker fills the place without it
 * at the same time, and the better of the two is the answer. Beside the first fill the object finder looks for what the
 * mark left out of the thing; where it finds a rest, the place is filled anew with that hidden, or with that gone too.
 */
export async function runSelectionFillWorker(createWorker: () => Worker, prepared: Prepared, options: SelectionFillRunOptions): Promise<SelectionFillOutcome> {
  if (options.signal.aborted) return { kind: 'cancelled' };
  if (options.idea === undefined || prepared.kind !== 'texture') return fillPrepared(createWorker, prepared, options);
  const again = copyOf(prepared), early = new AbortController(), signal = AbortSignal.any([options.signal, early.signal]), { region: { w, h }, state } = prepared;
  const { isRectangle, takeShadow } = options.isRough ? await import('@/lib/fill/widerHole').catch(() => ({ isRectangle: null, takeShadow: null })) : { isRectangle: null, takeShadow: null }, isRough = isRectangle?.(state, w) === false;
  let hole = isRough && takeShadow?.({ width: w, height: h, data: prepared.pixels }, state) ? state.slice() : undefined;
  const look = import('./restOfThing').then(({ hideRestOfThing }) => hideRestOfThing(again, options.signal, isRough)).catch(() => undefined);
  const first = fillPrepared(createWorker, prepared, { ...options, signal }, look), found = await look;
  if (found) { early.abort(); if (isRough) hole = again.state.slice(); }
  const outcome = await (found ? fillPrepared(createWorker, again, options) : first), rest = found === 'taken' ? null : found;
  return outcome.kind === 'ok' ? { ...outcome, ...(rest !== undefined ? { rest } : {}), ...(hole ? { hole } : {}) } : outcome;
}

const copyOf = (prepared: Prepared): Prepared => ({ ...prepared, pixels: prepared.pixels.slice(), state: prepared.state.slice() });

/** `after`: no model is asked, and no question put to the person, before that is done. */
async function fillPrepared(createWorker: () => Worker, prepared: Prepared, options: SelectionFillRunOptions, after?: Promise<unknown>): Promise<SelectionFillOutcome> {
  if (options.signal.aborted) return { kind: 'cancelled' };
  if (options.idea === undefined || prepared.kind !== 'texture' || !fillsLarge()) return runOne(createWorker, prepared, options, after);
  const own = runOne(createWorker, copyOf(prepared), { signal: options.signal, idea: options.idea }, after, 'own');
  const pixelsOf = (outcome: SelectionFillOutcome): Uint8ClampedArray | null => (outcome.kind === 'ok' ? outcome.pixels : null);
  const larger = await runOne(createWorker, prepared, options, after, 'large', async () => pixelsOf(await own));
  if (larger.kind !== 'failed') return larger;
  // The other one stands by itself where that worker was lost, unless it had been handed over already.
  const alone = await own;
  return pixelsOf(alone)?.length === 0 ? larger : alone;
}

function runOne(createWorker: () => Worker, prepared: Prepared, { signal, onProgress, idea }: SelectionFillRunOptions, after?: Promise<unknown>, way?: SelectionFillWorkerRequest['way'], other?: () => Promise<Uint8ClampedArray | null>): Promise<SelectionFillOutcome> {
  const failed: SelectionFillOutcome = { kind: 'failed', reason: 'The fill could not finish. Try a smaller selection.' };
  const { w: width, h: height } = prepared.region;
  let worker: Worker;
  try { worker = createWorker(); } catch { return Promise.resolve(failed); }
  return new Promise((resolve) => {
    const settle = (outcome: SelectionFillOutcome): void => {
      signal.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      resolve(outcome);
    };
    const answer = async (asked: Extract<SelectionFillWorkerResponse, { kind: 'view' }>): Promise<void> => {
      const none: SelectionFillIdea = { kind: 'idea', picture: null };
      await after;
      if (signal.aborted) return;
      const answered = idea ? await import('./fillIdea').then(({ answerFillView }) => answerFillView(asked, idea, signal)).catch(() => none) : none;
      worker.postMessage(answered, answered.picture ? [answered.picture.buffer] : []);
    };
    const onAbort = (): void => settle({ kind: 'cancelled' });
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => settle(failed);
    worker.onmessageerror = () => settle(failed);
    worker.onmessage = (event: MessageEvent<SelectionFillWorkerResponse>) => {
      const reply = event.data;
      if (reply.kind === 'progress') onProgress?.(reply.fraction);
      else if (reply.kind === 'view') void answer(reply);
      // Handed over whole: the answer brings it back.
      else if (reply.kind === 'compare') void other?.().then((made) => { if (!worker.onmessage) return; const pixels = made && made.buffer as ArrayBuffer; worker.postMessage({ kind: 'other', pixels } satisfies SelectionFillOther, pixels ? [pixels] : []); });
      else if (reply.kind === 'no-surround') settle({ kind: 'failed', reason: 'This fill needs surrounding pixels to sample from.' });
      else if (reply.kind === 'done' && reply.pixels.byteLength === width * height * 4) settle({ kind: 'ok', pixels: new Uint8ClampedArray(reply.pixels), ...(reply.other ? { other: new Uint8ClampedArray(reply.other) } : {}) });
      else settle(failed);
    };
    const request: SelectionFillWorkerRequest = {
      kind: prepared.kind, width, height, pixels: prepared.pixels.buffer, state: prepared.state.buffer, takesIdea: idea !== undefined,
      ...(way ? { way } : {}),
    };
    try { worker.postMessage(request, [request.pixels, request.state]); } catch { settle(failed); }
  });
}
