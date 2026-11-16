import type { PixelPreparation, PixelPreparationResults, preparePixels } from './pixelPreparation';

type Result = Awaited<ReturnType<typeof preparePixels>>;
let worker: Worker | null = null;
let sequence = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
const pending = new Map<number, { resolve: (value: Result) => void; reject: (error: Error) => void }>();

/** An idle worker releases its image heap; outstanding jobs always settle before it is retired. */
function retire() {
  worker?.terminate(); worker = null;
  for (const job of pending.values()) job.reject(new Error('Image preparation failed.'));
  pending.clear();
}
export function canPreparePixelsInWorker(): boolean {
  return typeof window !== 'undefined' && typeof Worker !== 'undefined';
}
export function preparePixelsInWorker<T extends PixelPreparation>(input: T): Promise<PixelPreparationResults[T['kind']]> {
  clearTimeout(idle);
  if (!worker) {
    worker = new Worker(new URL('./pixelPreparation.worker.ts', import.meta.url), { type: 'module' });
    worker.onerror = retire;
    worker.onmessage = (event: MessageEvent<{ id: number; result: Result; error?: boolean }>) => {
      const job = pending.get(event.data.id);
      if (!job) return;
      pending.delete(event.data.id);
      if (event.data.error) job.reject(new Error('Image preparation failed.')); else job.resolve(event.data.result);
      if (!pending.size) idle = setTimeout(retire, 2_000);
    };
  }
  const id = ++sequence;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve: value => resolve(value as PixelPreparationResults[T['kind']]), reject });
    try { worker!.postMessage({ id, input }); }
    catch { pending.delete(id); reject(new Error('Image preparation failed.')); if (!pending.size) retire(); }
  });
}
