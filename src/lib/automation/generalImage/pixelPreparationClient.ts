import type { PixelPreparation, PixelPreparationResults, preparePixels } from './pixelPreparation';

type Result = Awaited<ReturnType<typeof preparePixels>>;
let worker: Worker | null = null;
let workerVerified = false;
let unavailable = false;
let sequence = 0;
let idle: ReturnType<typeof setTimeout> | undefined;
const pending = new Map<number, { resolve: (value: Result) => void; reject: (error: Error) => void }>();

/** An idle worker releases its image heap; outstanding jobs always settle before it is retired. */
function retire() {
  worker?.terminate(); worker = null; workerVerified = false;
  for (const job of pending.values()) job.reject(new Error('Image preparation failed.'));
  pending.clear();
}
export function canPreparePixelsInWorker(): boolean {
  return !unavailable && typeof window !== 'undefined' && typeof Worker !== 'undefined';
}
async function fallback<T extends PixelPreparation>(input: T): Promise<PixelPreparationResults[T['kind']]> {
  const { preparePixels } = await import('./pixelPreparation');
  return await preparePixels(input) as PixelPreparationResults[T['kind']];
}
export function preparePixelsInWorker<T extends PixelPreparation>(
  input: T,
  transfer?: Transferable[],
): Promise<PixelPreparationResults[T['kind']]> {
  if (unavailable) return fallback(input);
  clearTimeout(idle);
  if (!worker) {
    try { worker = new Worker(new URL('./pixelPreparation.worker.ts', import.meta.url), { type: 'module' }); }
    catch { unavailable = true; return fallback(input); }
    worker.onerror = () => { unavailable = true; retire(); };
    worker.onmessage = (event: MessageEvent<{ id: number; result: Result; error?: boolean }>) => {
      workerVerified = true;
      const job = pending.get(event.data.id);
      if (!job) return;
      pending.delete(event.data.id);
      if (event.data.error) job.reject(new Error('Image preparation failed.')); else job.resolve(event.data.result);
      if (!pending.size) idle = setTimeout(retire, 2_000);
    };
  }
  const id = ++sequence;
  return new Promise<PixelPreparationResults[T['kind']]>((resolve, reject) => {
    pending.set(id, { resolve: value => resolve(value as PixelPreparationResults[T['kind']]), reject });
    try {
      if (workerVerified && transfer && transfer.length > 0) worker!.postMessage({ id, input }, transfer);
      else worker!.postMessage({ id, input });
    } catch {
      pending.delete(id);
      reject(new Error('Image preparation failed.'));
      if (!pending.size) retire();
    }
  }).catch(error => { if (unavailable) return fallback(input); throw error; });
}
