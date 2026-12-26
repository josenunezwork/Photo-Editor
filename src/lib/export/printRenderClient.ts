import PrintRenderWorker from './printRender.worker?worker';
import type { PrintWorkerRequest, PrintWorkerResponse } from './printRender.worker';

export interface PrintRenderProgress { readonly done: number; readonly total: number; }

type ReplyKind = 'pdf-ready' | 'sheets-ready' | 'previews-ready';

/** Runs a cancelable print worker job off the main thread; returns null when aborted. */
export function runPrintWorker<K extends ReplyKind>(
  request: PrintWorkerRequest,
  expectedKind: K,
  signal: AbortSignal,
  onProgress?: (progress: PrintRenderProgress) => void,
): Promise<Extract<PrintWorkerResponse, { kind: K }> | null> {
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve, reject) => {
    const worker = new PrintRenderWorker();
    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
      cb();
    };
    const onAbort = () => finish(() => resolve(null));
    const onError = () => finish(() => reject(new Error('Could not finish preparing the print.')));
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = onError;
    worker.onmessageerror = onError;
    worker.onmessage = ({ data: msg }: MessageEvent<PrintWorkerResponse>) => {
      if (msg.kind === 'progress') onProgress?.({ done: msg.done, total: msg.total });
      else if (msg.kind === 'error') finish(() => reject(new Error(msg.message)));
      else if (msg.kind === expectedKind) finish(() => resolve(msg as Extract<PrintWorkerResponse, { kind: K }>));
      else onError();
    };
    worker.postMessage(request);
  });
}
