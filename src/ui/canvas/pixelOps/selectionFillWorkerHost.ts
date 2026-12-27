import { fillsLarge } from '@/lib/segmentation/largeFillChoice';
import type { FillIdeaUse } from './fillIdea';
import type { PreparedSelectionFill } from './selectionFill';
import type { SelectionFillIdea, SelectionFillWorkerRequest, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

export type SelectionFillOutcome =
  | { readonly kind: 'ok'; readonly pixels: Uint8ClampedArray }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly reason: string };

export interface SelectionFillRunOptions {
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
  /** Whether a small model may help with a hole the surround alone cannot explain (fillIdea.ts); left out, it never does. */
  readonly idea?: FillIdeaUse;
}

/**
 * Runs one fill in a worker of its own. The kernel never yields, so stopping it means ending the worker, and a fill
 * is rare enough that keeping one warm is not worth its memory. The prepared buffers move to the worker: after this
 * call `pixels` and `state` are empty.
 */
export function runSelectionFillWorker(
  createWorker: () => Worker, prepared: Pick<PreparedSelectionFill, 'kind' | 'region' | 'pixels' | 'state'>, { signal, onProgress, idea }: SelectionFillRunOptions,
): Promise<SelectionFillOutcome> {
  if (signal.aborted) return Promise.resolve({ kind: 'cancelled' });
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
      else if (reply.kind === 'no-surround') settle({ kind: 'failed', reason: 'This fill needs surrounding pixels to sample from.' });
      else if (reply.kind === 'done' && reply.pixels.byteLength === width * height * 4) settle({ kind: 'ok', pixels: new Uint8ClampedArray(reply.pixels) });
      else settle(failed);
    };
    const request: SelectionFillWorkerRequest = {
      kind: prepared.kind, width, height, pixels: prepared.pixels.buffer, state: prepared.state.buffer, takesIdea: idea !== undefined,
      isLarge: idea !== undefined && prepared.kind === 'texture' && fillsLarge(),
    };
    try { worker.postMessage(request, [request.pixels, request.state]); } catch { settle(failed); }
  });
}
