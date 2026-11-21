import type { PixelPreparation, PixelPreparationResults, preparePixels } from './pixelPreparation';

type Result = Awaited<ReturnType<typeof preparePixels>>;
interface WorkerLane {
  worker: Worker | null;
  verified: boolean;
  idle: ReturnType<typeof setTimeout> | undefined;
  readonly pending: Map<number, { resolve: (value: Result) => void; reject: (error: Error) => void }>;
}

const primaryLane: WorkerLane = { worker: null, verified: false, idle: undefined, pending: new Map() };
const collectionLanes: WorkerLane[] = Array.from({ length: 2 }, () => ({ worker: null, verified: false, idle: undefined, pending: new Map() }));
const scaledLane: WorkerLane = { worker: null, verified: false, idle: undefined, pending: new Map() };
let unavailable = false;
let sequence = 0;

/** An idle worker releases its image heap; outstanding jobs always settle before it is retired. */
function retireLane(lane: WorkerLane) {
  clearTimeout(lane.idle);
  lane.idle = undefined;
  lane.worker?.terminate();
  lane.worker = null;
  lane.verified = false;
  for (const job of lane.pending.values()) job.reject(new Error('Image preparation failed.'));
  lane.pending.clear();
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
  const lane = input.kind === 'collectionEncodePng' || input.kind === 'collectionDecodePng'
    ? collectionLanes.reduce((least, candidate) => candidate.pending.size < least.pending.size ? candidate : least)
    : (input.kind === 'scaled' || input.kind === 'nativeScaled') ? scaledLane : primaryLane;
  clearTimeout(lane.idle);
  if (!lane.worker) {
    try { lane.worker = new Worker(new URL('./pixelPreparation.worker.ts', import.meta.url), { type: 'module' }); }
    catch { unavailable = true; return fallback(input); }
    lane.worker.onerror = () => { unavailable = true; retireLane(primaryLane); retireLane(scaledLane); collectionLanes.forEach(retireLane); };
    lane.worker.onmessage = (event: MessageEvent<{ id: number; result: Result; error?: boolean }>) => {
      lane.verified = true;
      const job = lane.pending.get(event.data.id);
      if (!job) return;
      lane.pending.delete(event.data.id);
      if (event.data.error) job.reject(new Error('Image preparation failed.')); else job.resolve(event.data.result);
      if (!lane.pending.size) lane.idle = setTimeout(() => retireLane(lane), 2_000);
    };
  }
  const id = ++sequence;
  return new Promise<PixelPreparationResults[T['kind']]>((resolve, reject) => {
    lane.pending.set(id, { resolve: value => resolve(value as PixelPreparationResults[T['kind']]), reject });
    try {
      if (lane.verified && transfer && transfer.length > 0) lane.worker!.postMessage({ id, input }, transfer);
      else lane.worker!.postMessage({ id, input });
    } catch {
      lane.pending.delete(id);
      reject(new Error('Image preparation failed.'));
      if (!lane.pending.size) retireLane(lane);
    }
  }).catch(error => { if (unavailable) return fallback(input); throw error; });
}
