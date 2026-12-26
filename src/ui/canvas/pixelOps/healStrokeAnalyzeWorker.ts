import HealStrokeAnalyzeWorker from './healStrokeAnalyze.worker?worker';
import type { HealStrokeAnalyzeRequest, HealStrokeAnalyzeResponse, HealStrokeAnalyzeResult } from './healStrokeAnalyze.worker';

/** Runs stain and scratch/fold analysis for a large spot-healing stroke in a dedicated worker. */
export function analyzeHealStrokeInWorker(
  width: number,
  height: number,
  pixels: Uint8Array,
  way: readonly { readonly x: number; readonly y: number }[],
  radius: number,
  signal: AbortSignal,
): Promise<HealStrokeAnalyzeResult | null> {
  if (signal.aborted) return Promise.resolve(null);
  let worker: Worker;
  try { worker = new HealStrokeAnalyzeWorker(); } catch { return Promise.resolve(null); }
  return new Promise((resolve) => {
    const settle = (value: HealStrokeAnalyzeResult | null): void => {
      signal.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      resolve(value);
    };
    const onAbort = (): void => settle(null);
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => settle(null);
    worker.onmessageerror = () => settle(null);
    worker.onmessage = (event: MessageEvent<HealStrokeAnalyzeResponse>) => {
      settle(event.data.kind === 'analyzed' ? event.data.result : null);
    };
    const copy = new Uint8Array(pixels);
    const request: HealStrokeAnalyzeRequest = { width, height, pixels: copy.buffer, way, radius };
    try { worker.postMessage(request, [request.pixels]); } catch { settle(null); }
  });
}
