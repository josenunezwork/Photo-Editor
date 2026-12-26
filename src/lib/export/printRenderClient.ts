import PrintRenderWorker from './printRender.worker?worker';
import type { PrintWorkerRequest, PrintWorkerResponse, PrintWorkerSourceEntry } from './printRender.worker';
import type { PrintDocumentPlan, PrintPaperStock } from './printPlan';

export interface PrintRenderProgress {
  readonly done: number;
  readonly total: number;
}

function runPrintWorker<K extends 'pdf-ready' | 'sheets-ready' | 'previews-ready'>(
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
    worker.onmessage = (event: MessageEvent<PrintWorkerResponse>) => {
      const msg = event.data;
      if (msg.kind === 'progress') {
        onProgress?.({ done: msg.done, total: msg.total });
      } else if (msg.kind === 'error') {
        finish(() => reject(new Error(msg.message)));
      } else if (msg.kind === expectedKind) {
        finish(() => resolve(msg as Extract<PrintWorkerResponse, { kind: K }>));
      } else {
        onError();
      }
    };
    worker.postMessage(request);
  });
}

/** Builds a print-shop PDF completely off the main thread; returns null when cancelled. */
export async function buildPrintPdfInWorker({
  plan,
  sources,
  shadowLift,
  paperStock,
  signal,
  onProgress,
}: {
  readonly plan: PrintDocumentPlan;
  readonly sources: readonly PrintWorkerSourceEntry[];
  readonly shadowLift: boolean;
  readonly paperStock: PrintPaperStock;
  readonly signal: AbortSignal;
  readonly onProgress?: (progress: PrintRenderProgress) => void;
}): Promise<Uint8Array | null> {
  const reply = await runPrintWorker(
    { kind: 'build-pdf', plan, sources, shadowLift, paperStock, jpegQuality: 0.95 },
    'pdf-ready',
    signal,
    onProgress,
  );
  return reply ? new Uint8Array(reply.bytes) : null;
}

/** Renders per-cell print bitmaps (with crop, rotation, bleed, and optional shadow lift) off the main thread. */
export async function buildPrintSheetBlobsInWorker({
  plan,
  sources,
  shadowLift,
  paperStock,
  signal,
  onProgress,
}: {
  readonly plan: PrintDocumentPlan;
  readonly sources: readonly PrintWorkerSourceEntry[];
  readonly shadowLift: boolean;
  readonly paperStock: PrintPaperStock;
  readonly signal: AbortSignal;
  readonly onProgress?: (progress: PrintRenderProgress) => void;
}): Promise<Readonly<Record<string, Blob>> | null> {
  const reply = await runPrintWorker(
    { kind: 'build-sheets', plan, sources, shadowLift, paperStock, jpegQuality: 0.95 },
    'sheets-ready',
    signal,
    onProgress,
  );
  return reply ? reply.cellBlobs : null;
}

/** Applies bounded resize, paper soft-proof, and/or print shadow lift to a batch of preview blobs in one worker call. */
export async function renderPaperProofPreviewsInWorker({
  items,
  maxEdge,
  paperProof,
  shadowLift,
  paperStock,
  signal,
}: {
  readonly items: readonly PrintWorkerSourceEntry[];
  readonly maxEdge: number;
  readonly paperProof: boolean;
  readonly shadowLift: boolean;
  readonly paperStock: PrintPaperStock;
  readonly signal: AbortSignal;
}): Promise<Readonly<Record<string, Blob>> | null> {
  if (items.length === 0) return {};
  const reply = await runPrintWorker(
    { kind: 'proof-previews', items, maxEdge, paperProof, shadowLift, paperStock },
    'previews-ready',
    signal,
  );
  return reply ? reply.blobs : null;
}
