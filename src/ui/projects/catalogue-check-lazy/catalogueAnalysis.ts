import { photoMeasurementFileKey, photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { catalogueFindings, type CatalogueMeasurement } from './catalogueFindings';
import type { CatalogueRequest, CatalogueResponse } from './catalogueWorkerRequests';

const measurements = new Map<string, CatalogueMeasurement>();
const MAX_MEASUREMENTS = 4000;
const FINDINGS_UPDATE_INTERVAL = 8;

type CheckProgress = (count: number, partial?: ReturnType<typeof catalogueFindings>) => void;

export function createCatalogueWorker() {
  let worker: Worker | null = null;
  let queue: Promise<unknown> = Promise.resolve();
  let closed = false;
  let finish: (() => void) | undefined;

  function run(input: CatalogueRequest | (() => Promise<CatalogueRequest | null>), signal: AbortSignal): Promise<CatalogueResponse> {
    const pending = queue.then(async () => {
      if (signal.aborted || closed) return null;
      const request = typeof input === 'function' ? await input() : input;
      if (!request || signal.aborted || closed) return null;
      return new Promise<CatalogueResponse>(resolve => {
        const active = worker ??= new Worker(new URL('@/ui/projects/project-methods-lazy/projectMethodSampleSubject.worker.ts', import.meta.url), { type: 'module' });
        const settle = (result: CatalogueResponse, stop: boolean) => {
          clearTimeout(timeout);
          signal.removeEventListener('abort', abort);
          active.onmessage = active.onerror = active.onmessageerror = null;
          if (stop) { active.terminate(); worker = null; }
          finish = undefined;
          resolve(result);
        };
        const abort = () => settle(null, true);
        const timeout = setTimeout(abort, 15_000);
        finish = abort;
        signal.addEventListener('abort', abort, { once: true });
        active.onmessage = ({ data }: MessageEvent<CatalogueResponse>) => settle(data, false);
        active.onerror = active.onmessageerror = abort;
        const buffer = request.kind === 'preview' ? request.pixels.data.buffer : null;
        try { active.postMessage(request, buffer instanceof ArrayBuffer ? [buffer] : []); } catch { abort(); }
      });
    }).catch(() => null);
    queue = pending;
    return pending;
  }

  return { run, close: () => { closed = true; finish?.(); worker?.terminate(); worker = null; } };
}

/** Read an already granted link without opening a picker or asking for access. */
export async function catalogueLinkedFile(photo: LibraryDocumentRef): Promise<File | null> {
  if (photo.source.kind !== 'handle') return null;
  try {
    const { handle } = photo.source;
    return await handle.queryPermission?.({ mode: 'read' }) === 'granted' ? await handle.getFile() : null;
  } catch { return null; }
}

type CatalogueRunner = { run: ReturnType<typeof createCatalogueWorker>['run']; close: () => void; readonly size?: number };

/** How many photos are measured at once: one worker per core, never more than four. */
export function cataloguePoolSize(): number {
  const cores = typeof navigator === 'undefined' ? 0 : navigator.hardwareConcurrency;
  return Math.min(4, Math.max(1, cores || 2));
}

/** A bounded set of workers. Each keeps its own serial queue; a request goes to the one with the least waiting. */
export function createCataloguePool(size = cataloguePoolSize()): CatalogueRunner & { readonly size: number } {
  const slots = Array.from({ length: Math.max(1, size) }, () => ({ worker: createCatalogueWorker(), waiting: 0 }));
  const run: CatalogueRunner['run'] = (input, signal) => {
    const slot = slots.reduce((best, next) => next.waiting < best.waiting ? next : best);
    slot.waiting += 1;
    return slot.worker.run(input, signal).finally(() => { slot.waiting -= 1; });
  };
  return { run, size: slots.length, close: () => { for (const slot of slots) slot.worker.close(); } };
}

export async function checkCatalogue(project: LibraryProject, signal: AbortSignal,
  progress: CheckProgress, worker: CatalogueRunner = createCataloguePool()) {
  const documents = project.documents;
  const photos: { id: string; measurement: CatalogueMeasurement | null }[] = [];
  const done = new Map<number, CatalogueMeasurement | null>();
  const inFlight = new Map<string, Promise<CatalogueMeasurement | null>>();
  const updateInterval = Math.max(FINDINGS_UPDATE_INTERVAL, Math.ceil(documents.length / 32));
  let next = 0;

  async function measure(index: number): Promise<CatalogueMeasurement | null> {
    const photo = documents[index]!;
    // A linked file can change outside the project, even when its Library row stays the same.
    const file = photo.source.kind === 'handle' ? await catalogueLinkedFile(photo) : null;
    signal.throwIfAborted();
    const request: CatalogueRequest | null = photo.source.kind === 'snapshot' ? { kind: 'snapshot', tileId: photo.source.tileDocumentId }
      : file ? { kind: 'file', file } : null;
    if (!request) return null;
    const key = JSON.stringify([project.id, project.createdAt, photo.id, photoMeasurementSourceKey(photo), file && photoMeasurementFileKey(file)]);
    const cached = measurements.get(key);
    if (cached) return cached;
    let pending = inFlight.get(key);
    if (!pending) {
      pending = worker.run(request, signal).then(response => response && !(response instanceof Blob) ? response : null);
      inFlight.set(key, pending);
      void pending.finally(() => inFlight.delete(key)).catch(() => undefined);
    }
    const result = await pending;
    signal.throwIfAborted();
    if (result) {
      measurements.delete(key);
      measurements.set(key, result);
      if (measurements.size > MAX_MEASUREMENTS) measurements.delete(measurements.keys().next().value!);
    }
    return result;
  }

  /** Results arrive in any order; photos and progress are reported strictly in project order. */
  function drain(): boolean {
    let crossed = false;
    while (done.has(photos.length)) {
      const index = photos.length;
      photos.push({ id: documents[index]!.id, measurement: done.get(index) ?? null });
      done.delete(index);
      if (photos.length < documents.length && (photos.length === 1 || photos.length % updateInterval === 0)) {
        progress(photos.length, catalogueFindings(photos));
      } else {
        progress(photos.length);
      }
      if (photos.length % 16 === 0) crossed = true;
    }
    return crossed;
  }

  async function lane() {
    while (next < documents.length) {
      signal.throwIfAborted();
      const index = next++;
      done.set(index, await measure(index));
      signal.throwIfAborted();
      // A cached run must also yield so navigation and Cancel stay responsive.
      if (drain()) await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(Math.max(1, worker.size ?? 1), documents.length) }, lane));
    signal.throwIfAborted();
    return catalogueFindings(photos);
  } finally { worker.close(); }
}
