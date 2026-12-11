import { currentFaceEvidence, photoMeasurementSourceKey, photoMeasurementFileKey, reusablePhotoMeasurements } from './photoMeasurementCache';
import type { LibraryDocumentRef } from './types';
import type { CachedPhotoMeasurements, PhotoMeasurements } from './photoMeasurements';
import type { PhotoMeasurementWorkerRequest } from './photoMeasurementWorker';
import type { MeasuredProjectPhoto } from './projectPhotoTriage';
import { loadProjectStrict, mutateProject } from './libraryDb';
import { projectPhotoPreviewFile } from './projectGridThumbnails';

/** One bounded worker per review; no full-resolution pixel buffer ever crosses the UI thread. */
type MeasurementOptions = {
  /** The caller supplies the worker; the library layer does not own a worker entry of its own. */
  workerFactory: () => Worker;
  /** Ask for local face and subject evidence too; plain measurements are reused only without it. */
  subject?: boolean;
  wasmUrl?: string;
  ids?: readonly string[]; signal?: AbortSignal; progress?: (done: number, total: number) => void;
};

/** Stored measurements answer a run only when fresh for this file and, for a subject run, carry face evidence from the current rule. */
function reusableForRun(cache: CachedPhotoMeasurements | undefined, sourceKey: string, fileKey: string, subject: boolean | undefined): cache is CachedPhotoMeasurements {
  return reusablePhotoMeasurements(cache, sourceKey, fileKey) && (!subject || currentFaceEvidence(cache.evidence));
}

const projectQueues = new Map<string, Promise<unknown>>();
export function getProjectPhotoMeasurements(projectId: string, options: MeasurementOptions): Promise<readonly MeasuredProjectPhoto[]> {
  const pending = (projectQueues.get(projectId) ?? Promise.resolve()).catch(() => undefined).then(() => measureProjectPhotos(projectId, options));
  projectQueues.set(projectId, pending);
  void pending.finally(() => { if (projectQueues.get(projectId) === pending) projectQueues.delete(projectId); }).catch(() => undefined);
  return pending;
}

async function measureProjectPhotos(projectId: string, options: MeasurementOptions): Promise<readonly MeasuredProjectPhoto[]> {
  const project = await loadProjectStrict(projectId);
  if (!project) throw new Error('Project is unavailable.');
  const selected = options.ids ? new Set(options.ids) : null;
  const refs = project.documents.filter(ref => !selected || selected.has(ref.id));
  let worker: Worker | null = null;
  const results: MeasuredProjectPhoto[] = [];
  const run = (file: File, ref: LibraryDocumentRef): Promise<PhotoMeasurements> => {
    worker ??= options.workerFactory();
    const activeWorker = worker;
    return new Promise((resolve, reject) => {
      const finish = () => { clearTimeout(timeout); options.signal?.removeEventListener('abort', abort); activeWorker.onmessage = null; activeWorker.onerror = null; };
      const abort = () => { finish(); reject(new Error('Measurement cancelled.')); };
      const timeout = setTimeout(() => { finish(); activeWorker.terminate(); worker = null; reject(new Error('Measurement timed out.')); }, 15_000);
      options.signal?.addEventListener('abort', abort, { once: true });
      activeWorker.onmessage = (event: MessageEvent<{ evidence?: PhotoMeasurements }>) => {
        finish(); if (event.data.evidence) resolve(event.data.evidence); else reject(new Error('Photo could not be decoded.'));
      };
      activeWorker.onerror = () => { finish(); activeWorker.terminate(); worker = null; reject(new Error('Measurement worker failed.')); };
      const request: PhotoMeasurementWorkerRequest = { kind: 'photo-measurement', file, width: ref.width, height: ref.height, wasmUrl: options.wasmUrl, subject: options.subject === true };
      activeWorker.postMessage(request);
    });
  };
  options.progress?.(0, refs.length);
  try {
    options.signal?.throwIfAborted();
    // A folder prep never carries a measurementFileKey (its File time is the read time), so it is never reused here;
    // verifying it would cost one whole-file host read per photo for nothing.
    const preppedIds = options.subject ? [] : refs.filter(ref => ref.source.kind !== 'folder').map(ref => ref.id);
    const preparedPhotos = !preppedIds.length ? null : await import('./projectPhotoPrepStore')
      .then(({ readValidPhotoPreps }) => readValidPhotoPreps(project, preppedIds, { signal: options.signal }))
      .catch(() => null);
    for (const ref of refs) {
      options.signal?.throwIfAborted();
      try {
        const sourceKey = photoMeasurementSourceKey(ref);
        if (ref.source.kind === 'snapshot' && reusableForRun(ref.photoMeasurements, sourceKey, sourceKey, options.subject)) {
          results.push({ id: ref.id, title: ref.title, evidence: ref.photoMeasurements.evidence, sourceKey, fileKey: sourceKey });
          options.progress?.(results.length, refs.length);
          continue;
        }
        const prepared = preparedPhotos?.get(ref.id);
        const preparedFileKey = ref.source.kind === 'snapshot' ? sourceKey : prepared?.measurementFileKey;
        const cached = prepared?.measurements && preparedFileKey && { sourceKey, fileKey: preparedFileKey, evidence: prepared.measurements };
        if (cached && reusablePhotoMeasurements(cached, sourceKey, preparedFileKey)) {
          const current = await loadProjectStrict(projectId);
          options.signal?.throwIfAborted();
          const live = current?.documents.find(photo => photo.id === ref.id);
          if (!live || current?.createdAt !== project.createdAt || photoMeasurementSourceKey(live) !== sourceKey
            || live.sourceByteHash !== ref.sourceByteHash) throw new Error('Photo changed during review.');
          results.push({ id: ref.id, title: live.title, ...cached });
          options.progress?.(results.length, refs.length);
          continue;
        }
        const file = await projectPhotoPreviewFile(ref);
        options.signal?.throwIfAborted();
        if (!file) throw new Error('Local photo is unavailable.');
        // Snapshot export creates a fresh File timestamp; its immutable tile id supplies freshness instead.
        const fileKey = ref.source.kind === 'snapshot' ? sourceKey : photoMeasurementFileKey(file);
        const measured = reusableForRun(ref.photoMeasurements, sourceKey, fileKey, options.subject)
          ? ref.photoMeasurements.evidence : await run(file, ref);
        // A local model that is unavailable answers a null face; that must not replace a stored face, so the next run retries.
        const old = ref.photoMeasurements;
        const keepOld = options.subject === true && measured.faceDetected === null && old?.evidence.faceDetected === true
          && reusablePhotoMeasurements(old, sourceKey, fileKey);
        // A kept face from an older rule was never checked against the product-mark veto, so this run reads it as unknown.
        const evidence = !keepOld ? measured : currentFaceEvidence(old.evidence) ? old.evidence : { ...old.evidence, faceDetected: null };
        options.signal?.throwIfAborted();
        const saved = await mutateProject(projectId, current => {
          if (current.createdAt !== project.createdAt) return null;
          const live = current.documents.find(photo => photo.id === ref.id);
          if (!live || photoMeasurementSourceKey(live) !== sourceKey) return null;
          if (keepOld || reusableForRun(live.photoMeasurements, sourceKey, fileKey, options.subject)) return null;
          return { ...current, documents: current.documents.map(photo => photo.id === ref.id
            ? { ...photo, photoMeasurements: { sourceKey, fileKey, evidence } } : photo) };
        });
        const current = saved.status === 'missing' ? null : saved.project;
        const live = current?.documents.find(photo => photo.id === ref.id);
        if (!live || current?.createdAt !== project.createdAt || photoMeasurementSourceKey(live) !== sourceKey) throw new Error('Photo changed during review.');
        results.push({ id: ref.id, title: live.title, evidence, sourceKey, fileKey });
      } catch (error) {
        options.signal?.throwIfAborted();
        results.push({ id: ref.id, title: ref.title, evidence: null, unavailable: error instanceof Error ? error.message : 'Measurement unavailable.' });
      }
      options.progress?.(results.length, refs.length);
    }
    return results;
  } finally { const activeWorker = worker as Worker | null; activeWorker?.terminate(); }
}
