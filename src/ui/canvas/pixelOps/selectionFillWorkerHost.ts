import type { PreparedSelectionFill } from './selectionFill';
import type { SelectionFillWorkerRequest, SelectionFillWorkerResponse, StrokeCapsuleMask } from './selectionFillWorkerProtocol';

export type SelectionFillOutcome =
  | { readonly kind: 'ok'; readonly pixels: Uint8ClampedArray }
  | { readonly kind: 'cancelled' }
  | { readonly kind: 'failed'; readonly reason: string };

export interface SelectionFillRunOptions {
  readonly signal: AbortSignal;
  readonly onProgress?: (fraction: number) => void;
}

export interface SelectionFillWorkerJob extends Pick<PreparedSelectionFill, 'kind' | 'region' | 'pixels' | 'state'> {
  readonly skipBars?: boolean;
  readonly wideStroke?: boolean;
  readonly strokeMask?: StrokeCapsuleMask;
}

/**
 * Runs one fill in a worker of its own. The kernel never yields, so stopping it means ending the worker, and a fill
 * is rare enough that keeping one warm is not worth its memory. The prepared buffers move to the worker: after this
 * call `pixels` and `state` are empty.
 */
export function runSelectionFillWorker(
  createWorker: () => Worker, prepared: SelectionFillWorkerJob, { signal, onProgress }: SelectionFillRunOptions,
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
    const onAbort = (): void => settle({ kind: 'cancelled' });
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => settle(failed);
    worker.onmessageerror = () => settle(failed);
    worker.onmessage = (event: MessageEvent<SelectionFillWorkerResponse>) => {
      const reply = event.data;
      if (reply.kind === 'progress') onProgress?.(reply.fraction);
      else if (reply.kind === 'no-surround') settle({ kind: 'failed', reason: 'This fill needs surrounding pixels to sample from.' });
      else if (reply.kind === 'done' && reply.pixels.byteLength === width * height * 4) settle({ kind: 'ok', pixels: new Uint8ClampedArray(reply.pixels) });
      else settle(failed);
    };
    const request: SelectionFillWorkerRequest = {
      kind: prepared.kind, width, height, pixels: prepared.pixels.buffer, state: prepared.state.buffer,
      ...(prepared.skipBars ? { skipBars: true } : {}),
      ...(prepared.wideStroke ? { wideStroke: true } : {}),
      ...(prepared.strokeMask ? { strokeMask: prepared.strokeMask } : {}),
    };
    try { worker.postMessage(request, [request.pixels, request.state]); } catch { settle(failed); }
  });
}
