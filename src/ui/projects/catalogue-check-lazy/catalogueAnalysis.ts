import { photoMeasurementFileKey, photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import { isLinkedSource, readLinkedFile } from '@/lib/library/linkedSource';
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

/** A handle without queryPermission counts as not granted here, unlike the seam's query-only default. */
async function grantedOnly(handle: FileSystemFileHandle) {
  return await handle.queryPermission?.({ mode: 'read' }) === 'granted';
}

/** Read an already granted link without opening a picker or asking for access. */
export async function catalogueLinkedFile(photo: LibraryDocumentRef): Promise<File | null> {
  if (!isLinkedSource(photo.source)) return null;
  try {
    const read = await readLinkedFile(photo.source, { prompt: false, permission: grantedOnly });
    return read.ok ? read.file : null;
  } catch { return null; }
}

type CatalogueRunner = { run: ReturnType<typeof createCatalogueWorker>['run']; close: () => void; size?: number };

export function defaultCataloguePoolSize() {
  const cores = typeof navigator === 'undefined' ? 2 : navigator.hardwareConcurrency || 2;
  return Math.min(12, Math.max(2, Math.floor(cores / 2)));
}

/** Independent workers, each with its own queue and timeout; a request goes to the least loaded one. */
export function createCatalogueWorkerPool(size = defaultCataloguePoolSize()) {
  const count = Math.max(1, Math.floor(size));
  const workers = Array.from({ length: count }, () => ({ worker: createCatalogueWorker(), load: 0 }));
  function run(input: Parameters<ReturnType<typeof createCatalogueWorker>['run']>[0], signal: AbortSignal) {
    const slot = workers.reduce((best, next) => next.load < best.load ? next : best);
    slot.load++;
    return slot.worker.run(input, signal).finally(() => { slot.load--; });
  }
  return { run, size: count, close: () => { for (const { worker } of workers) worker.close(); } };
}

export async function checkCatalogue(project: LibraryProject, signal: AbortSignal,
  progress: CheckProgress, worker: CatalogueRunner = createCatalogueWorkerPool(Math.max(1, Math.min(defaultCataloguePoolSize(), project.documents.length)))) {
  const photos = [];
  const documents = project.documents;
  const updateInterval = Math.max(FINDINGS_UPDATE_INTERVAL, Math.ceil(documents.length / 32));
  // Twice the workers, so idle workers stay fed past one slow photo at the head of the line.
  const window = worker.size ? worker.size * 2 : 1;
  const inflight = new Map<string, Promise<CatalogueMeasurement | null>>();

  // Never rejects: an unreadable or aborted photo is a null measurement.
  async function measure(photo: LibraryDocumentRef) {
    try {
      if (signal.aborted) return null;
      // A linked file can change outside the project, even when its Library row stays the same.
      const file = photo.source.kind === 'handle' ? await catalogueLinkedFile(photo) : null;
      if (signal.aborted) return null;
      const request: CatalogueRequest | null = photo.source.kind === 'snapshot' ? { kind: 'snapshot', tileId: photo.source.tileDocumentId }
        : file ? { kind: 'file', file } : null;
      const key = JSON.stringify([project.id, project.createdAt, photo.id, photoMeasurementSourceKey(photo), file && photoMeasurementFileKey(file)]);
      if (!request) return { key, result: undefined };
      const cached = measurements.get(key);
      if (cached) return { key, result: cached };
      let pending = inflight.get(key);
      if (!pending) {
        pending = worker.run(request, signal).then(response => response && !(response instanceof Blob) ? response : null);
        inflight.set(key, pending);
      }
      return { key, result: (await pending) ?? undefined };
    } catch { return { key: '', result: undefined }; }
  }

  const tasks: Promise<{ key: string; result: CatalogueMeasurement | undefined }>[] = [];
  try {
    for (let index = 0; index < documents.length; index++) {
      signal.throwIfAborted();
      // At most `window` photos are read and decoded ahead of the one being recorded.
      while (tasks.length < documents.length && tasks.length - index < window) tasks.push(measure(documents[tasks.length]) as never);
      const { key, result } = await tasks[index];
      signal.throwIfAborted();
      if (result) {
        measurements.delete(key);
        measurements.set(key, result);
        if (measurements.size > MAX_MEASUREMENTS) measurements.delete(measurements.keys().next().value!);
      }
      photos.push({ id: documents[index].id, measurement: result ?? null });
      if (photos.length < documents.length && (photos.length === 1 || photos.length % updateInterval === 0)) {
        progress(photos.length, catalogueFindings(photos));
      } else {
        progress(photos.length);
      }
      // A cached run must also yield so navigation and Cancel stay responsive.
      if (photos.length % 16 === 0) await new Promise<void>(resolve => setTimeout(resolve, 0));
    }
    signal.throwIfAborted();
    return catalogueFindings(photos);
  } finally { worker.close(); }
}
