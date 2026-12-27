import { fillsLarge } from '@/lib/segmentation/largeFillChoice';
import type { FillIdeaUse } from './fillIdea';
import type { RestOfThing } from './restOfThing';
import type { PreparedSelectionFill } from './selectionFill';
import type { SelectionFillIdea, SelectionFillOther, SelectionFillWorkerRequest, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

export type SelectionFillOutcome =
  /**
   * `other`: a second fill of the same place, by the large model or without it, that looked worse than `pixels`.
   * `rest`: what the mark left out of the thing in it, null for nothing; missing when nobody looked (restOfThing.ts).
   */
  | { readonly kind: 'ok'; readonly pixels: Uint8ClampedArray; readonly other?: Uint8ClampedArray; readonly rest?: RestOfThing | null }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly reason: string };

export interface SelectionFillRunOptions {
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
  /** Whether a small model may help with a hole the surround alone cannot explain (fillIdea.ts); left out, it never does. */
  readonly idea?: FillIdeaUse;
}

type Prepared = Pick<PreparedSelectionFill, 'kind' | 'region' | 'pixels' | 'state'>;

/**
 * Runs one fill in a worker of its own. The kernel never yields, so stopping it means ending the worker, and a fill
 * is rare enough that keeping one warm is not worth its memory. The prepared buffers move to the worker: after this
 * call `pixels` and `state` are empty. With the large model on this device a second worker fills the place without it
 * at the same time, and the better of the two is the answer.
 */
export async function runSelectionFillWorker(createWorker: () => Worker, prepared: Prepared, options: SelectionFillRunOptions): Promise<SelectionFillOutcome> {
  if (options.signal.aborted) return { kind: 'cancelled' };
  const rest = options.idea !== undefined && prepared.kind === 'texture' ? await import('./restOfThing').then(({ hideRestOfThing }) => hideRestOfThing(prepared, options.signal)).catch(() => undefined) : undefined;
  const outcome = await fillPrepared(createWorker, prepared, options);
  return outcome.kind === 'ok' && rest !== undefined ? { ...outcome, rest } : outcome;
}

async function fillPrepared(createWorker: () => Worker, prepared: Prepared, options: SelectionFillRunOptions): Promise<SelectionFillOutcome> {
  if (options.signal.aborted) return { kind: 'cancelled' };
  if (options.idea === undefined || prepared.kind !== 'texture' || !fillsLarge()) return runOne(createWorker, prepared, options);
  const own = runOne(createWorker, { ...prepared, pixels: prepared.pixels.slice(), state: prepared.state.slice() }, { signal: options.signal, idea: options.idea }, 'own');
  const pixelsOf = (outcome: SelectionFillOutcome): Uint8ClampedArray | null => (outcome.kind === 'ok' ? outcome.pixels : null);
  const larger = await runOne(createWorker, prepared, options, 'large', async () => pixelsOf(await own));
  if (larger.kind !== 'failed') return larger;
  // The other one stands by itself where that worker was lost, unless it had been handed over already.
  const alone = await own;
  return pixelsOf(alone)?.length === 0 ? larger : alone;
}

function runOne(createWorker: () => Worker, prepared: Prepared, { signal, onProgress, idea }: SelectionFillRunOptions, way?: SelectionFillWorkerRequest['way'], other?: () => Promise<Uint8ClampedArray | null>): Promise<SelectionFillOutcome> {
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
