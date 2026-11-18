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

export async function checkCatalogue(project: LibraryProject, signal: AbortSignal,
  progress: CheckProgress, worker = createCatalogueWorker()) {
  const photos = [];
  const updateInterval = Math.max(FINDINGS_UPDATE_INTERVAL, Math.ceil(project.documents.length / 32));
  try {
    for (const photo of project.documents) {
      signal.throwIfAborted();
      // A linked file can change outside the project, even when its Library row stays the same.
      const file = photo.source.kind === 'handle' ? await catalogueLinkedFile(photo) : null;
      signal.throwIfAborted();
      const request: CatalogueRequest | null = photo.source.kind === 'snapshot' ? { kind: 'snapshot', tileId: photo.source.tileDocumentId }
        : file ? { kind: 'file', file } : null;
      const key = JSON.stringify([project.id, project.createdAt, photo.id, photoMeasurementSourceKey(photo), file && photoMeasurementFileKey(file)]);
      let result = request ? measurements.get(key) : undefined;
      if (request && !result) {
        const response = await worker.run(request, signal);
        signal.throwIfAborted();
        if (response && !(response instanceof Blob)) result = response;
      }
      if (result) {
        measurements.delete(key);
        measurements.set(key, result);
        if (measurements.size > MAX_MEASUREMENTS) measurements.delete(measurements.keys().next().value!);
      }
      photos.push({ id: photo.id, measurement: result ?? null });
      if (photos.length < project.documents.length && (photos.length === 1 || photos.length % updateInterval === 0)) {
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
