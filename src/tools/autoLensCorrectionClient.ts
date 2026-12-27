/** Off-thread client for Lens Correction's Auto; terminates the worker immediately when cancelled. */
import { proposeAutoLensCorrection, type AutoLensCorrectionProposal, type LensCorrectionSample } from './autoLensCorrection';
import type { AutoLensWorkerReply } from './autoLensCorrection.worker';

export function runAutoLensCorrection(sample: LensCorrectionSample, signal?: AbortSignal): Promise<AutoLensCorrectionProposal | null> {
  if (signal?.aborted) return Promise.resolve(null);
  if (typeof Worker !== 'function') return Promise.resolve(proposeAutoLensCorrection(sample));
  return new Promise((resolve) => {
    let worker: Worker;
    try {
      worker = new Worker(new URL('./autoLensCorrection.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(proposeAutoLensCorrection(sample));
      return;
    }
    let settled = false;
    const finish = (proposal: AutoLensCorrectionProposal | null, fallback = false) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      worker.onmessage = null; worker.onerror = null; worker.onmessageerror = null;
      worker.terminate();
      resolve(fallback && !signal?.aborted ? proposeAutoLensCorrection(sample) : proposal);
    };
    const onAbort = () => finish(null);
    signal?.addEventListener('abort', onAbort, { once: true });
    worker.onmessage = (event: MessageEvent<AutoLensWorkerReply>) => {
      if (event.data.ok) finish(event.data.proposal);
      else finish(null, true);
    };
    worker.onerror = () => finish(null, true);
    worker.onmessageerror = () => finish(null, true);
    const bytes = new Uint8Array(sample.data.buffer, sample.data.byteOffset, sample.data.byteLength).slice();
    try { worker.postMessage({ width: sample.width, height: sample.height, data: bytes }, [bytes.buffer]); }
    catch { finish(null, true); }
  });
}
