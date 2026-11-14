import SubjectCutoutWorker from './subjectCutoutFull.worker?worker';
import type { SubjectCutoutGrid } from './subjectCutoutRefinement';

export function refineFullSubjectCutout(
  width: number, height: number, rgba: Uint8Array, seed: Uint8Array, grid: SubjectCutoutGrid, signal: AbortSignal,
): Promise<Uint8Array | null> {
  if (signal.aborted || typeof Worker === 'undefined') return Promise.resolve(null);
  return new Promise(resolve => {
    let worker: Worker;
    try { worker = new SubjectCutoutWorker(); } catch { resolve(null); return; }
    const finish = (result: Uint8Array | null) => {
      signal.removeEventListener('abort', cancel);
      worker.terminate();
      resolve(result);
    };
    const cancel = () => finish(null);
    signal.addEventListener('abort', cancel, { once: true });
    worker.onmessage = (event: MessageEvent<{ result: Uint8Array | null }>) => finish(event.data.result);
    worker.onerror = () => finish(null);
    worker.postMessage({ width, height, rgba, seed, grid }, [rgba.buffer, seed.buffer]);
  });
}
