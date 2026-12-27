import type { FillIdeaUse } from './fillIdea';
import type { PreparedSelectionFill } from './selectionFill';
import type { SelectionFillIdea, SelectionFillWorkerRequest, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

export type SelectionFillOutcome =
  | { readonly kind: 'ok'; readonly pixels: Uint8ClampedArray; readonly modelMissing?: boolean }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly reason: string };

export interface SelectionFillRunOptions {
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
  /** Whether a small model may help with a hole the surround alone cannot explain (fillIdea.ts); left out, it never does. */
  readonly idea?: FillIdeaUse;
  /** For a `thing`: pixels here to one that a program saw. */
  readonly fine?: number;
}

/**
 * Runs one fill in a worker of its own. The kernel never yields, so stopping it means ending the worker, and a fill
 * is rare enough that keeping one warm is not worth its memory. The prepared buffers move to the worker: after this
 * call `pixels` and `state` are empty.
 */
export function runSelectionFillWorker(
  createWorker: () => Worker, prepared: Pick<PreparedSelectionFill, 'kind' | 'region' | 'pixels' | 'state'>, { signal, onProgress, idea, fine }: SelectionFillRunOptions,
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
    let modelMissing = false;
    const answer = async (view: Uint8Array<ArrayBuffer>): Promise<void> => {
      const picture = idea ? await import('./fillIdea').then(({ fillIdea }) => fillIdea(view, idea, signal, () => { modelMissing = true; })).catch(() => null) : null;
      worker.postMessage({ kind: 'idea', picture } satisfies SelectionFillIdea, picture ? [picture.buffer] : []);
    };
    const onAbort = (): void => settle({ kind: 'cancelled' });
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => settle(failed);
    worker.onmessageerror = () => settle(failed);
    worker.onmessage = (event: MessageEvent<SelectionFillWorkerResponse>) => {
      const reply = event.data;
      if (reply.kind === 'progress') onProgress?.(reply.fraction);
      else if (reply.kind === 'view') void answer(reply.view);
      else if (reply.kind === 'no-surround') settle({ kind: 'failed', reason: 'This fill needs surrounding pixels to sample from.' });
      else if (reply.kind === 'done' && reply.pixels.byteLength === width * height * 4) settle({ kind: 'ok', pixels: new Uint8ClampedArray(reply.pixels), ...(modelMissing ? { modelMissing: true } : {}) });
      else settle(failed);
    };
    const request: SelectionFillWorkerRequest = {
      kind: prepared.kind, width, height, pixels: prepared.pixels.buffer, state: prepared.state.buffer, takesIdea: idea !== undefined, ...(fine === undefined ? {} : { fine }),
    };
    try { worker.postMessage(request, [request.pixels, request.state]); } catch { settle(failed); }
  });
}
