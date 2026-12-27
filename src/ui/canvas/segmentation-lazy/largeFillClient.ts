/** The page's side of the large fill model (largeFill.worker.ts). */
import LargeFillWorker from './largeFill.worker?worker';
import type { LargeFillReply, LargeFillRequest } from './largeFillProtocol';
import type { PromptDownloadProgress } from './promptSegmentationProtocol';

/** It holds much of the graphics card's memory, so it goes when nothing was filled for so long. */
const REST_MS = 90_000;
/** An answer to a fill or a look that has not come by now will not come. */
const LATE_MS = 30_000;

let worker: Worker | null = null;
let rest: ReturnType<typeof setTimeout> | undefined;
let last: Promise<unknown> = Promise.resolve();
let runs: Promise<boolean> | null = null;

function close(): void {
  clearTimeout(rest);
  worker?.terminate();
  worker = null;
}

type Failed = Extract<LargeFillReply, { kind: 'failed' }>['reason'] | 'stopped';
type Answered<Kind extends LargeFillRequest['kind']> = Extract<LargeFillReply, { kind: Kind }> | { readonly kind: 'failed'; readonly reason: Failed };

/** One at a time. Stopping it ends the worker, and with it a download or a run on the card. */
function ask<Kind extends LargeFillRequest['kind']>(request: Extract<LargeFillRequest, { kind: Kind }>, signal?: AbortSignal, onProgress?: (progress: PromptDownloadProgress) => void): Promise<Answered<Kind>> {
  const next = last.then(() => new Promise<Answered<Kind>>((resolve) => {
    if (signal?.aborted) { resolve({ kind: 'failed', reason: 'stopped' }); return; }
    clearTimeout(rest);
    let late: ReturnType<typeof setTimeout> | undefined;
    const settle = (answer: Answered<Kind>): void => {
      clearTimeout(late);
      signal?.removeEventListener('abort', stop);
      if (worker) { worker.onmessage = null; worker.onerror = null; }
      if (answer.kind === 'failed') close(); else rest = setTimeout(close, REST_MS);
      resolve(answer);
    };
    const stop = (): void => { settle({ kind: 'failed', reason: 'stopped' }); };
    const fail = (): void => { settle({ kind: 'failed', reason: 'graphics' }); };
    try { worker ??= new LargeFillWorker(); } catch { fail(); return; }
    signal?.addEventListener('abort', stop, { once: true });
    if (request.kind !== 'open') late = setTimeout(fail, LATE_MS);
    worker.onerror = fail;
    worker.onmessage = ({ data }: MessageEvent<LargeFillReply>) => {
      if (data.kind === 'progress') onProgress?.(data.progress); else settle(data as Answered<Kind>);
    };
    worker.postMessage(request, request.kind === 'fill' ? [request.view.buffer] : []);
  }));
  last = next;
  return next;
}

/** Whether this computer can run it well. Looked at once a visit, by a short piece of the same work; downloads nothing. */
export function canFillLarge(): Promise<boolean> {
  runs ??= ask({ kind: 'look' }).then((answer) => answer.kind === 'look' && answer.runs);
  return runs;
}

/** Makes it ready: null, or why it is not. */
export async function openLargeFill(mayDownload: boolean, signal: AbortSignal, onProgress?: (progress: PromptDownloadProgress) => void): Promise<Failed | null> {
  const answer = await ask({ kind: 'open', mayDownload }, signal, onProgress);
  return answer.kind === 'failed' ? answer.reason : null;
}

/** Its picture of `view` without the hole, once it is open. */
export async function drawLargeFill(view: Uint8ClampedArray<ArrayBuffer>, signal: AbortSignal): Promise<Uint8ClampedArray<ArrayBuffer> | Failed> {
  const answer = await ask({ kind: 'fill', view }, signal);
  return answer.kind === 'failed' ? answer.reason : answer.picture;
}
