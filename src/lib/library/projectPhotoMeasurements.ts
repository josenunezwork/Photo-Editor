import { currentFaceEvidence, photoMeasurementSourceKey, photoMeasurementFileKey, reusablePhotoMeasurements } from './photoMeasurementCache';
import type { LibraryDocumentRef, LibraryProject } from './types';
import type { CachedPhotoMeasurements, PhotoMeasurements } from './photoMeasurements';
import type { PhotoMeasurementWorkerRequest } from './photoMeasurementWorker';
import type { MeasuredProjectPhoto, PhotoUnmeasured } from './projectPhotoTriage';
import { loadProjectStrict, mutateProject } from './libraryDb';
import { projectPhotoPreviewFile } from './projectGridThumbnails';

const FLUSH_BATCH_SIZE = 16;
const PLAIN_WORKER_CAP = 12;
const SUBJECT_WORKER_CAP = 4;
const WORKER_TIMEOUT_MS = 15_000;

/** Bounded worker pool per review; no full-resolution pixel buffer ever crosses the UI thread. */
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

function workerPoolSize(subject: boolean, uncachedCount: number): number {
  if (uncachedCount <= 0) return 0;
  const cores = typeof navigator === 'object' && Number.isFinite(navigator.hardwareConcurrency) && navigator.hardwareConcurrency > 0
    ? navigator.hardwareConcurrency : 4;
  return Math.min(subject ? SUBJECT_WORKER_CAP : PLAIN_WORKER_CAP, Math.max(1, Math.floor(cores / 2)), uncachedCount);
}

/** A photo that was not measured, with the reason a person is told. An error without one comes from reading its file. */
class UnmeasuredError extends Error {
  constructor(readonly reason: PhotoUnmeasured, message: string) { super(message); }
}

const projectQueues = new Map<string, Promise<unknown>>();
export function getProjectPhotoMeasurements(projectId: string, options: MeasurementOptions): Promise<readonly MeasuredProjectPhoto[]> {
  const pending = (projectQueues.get(projectId) ?? Promise.resolve()).catch(() => undefined).then(() => measureProjectPhotos(projectId, options));
  projectQueues.set(projectId, pending);
  void pending.finally(() => { if (projectQueues.get(projectId) === pending) projectQueues.delete(projectId); }).catch(() => undefined);
  return pending;
}

type WorkerSlot = { worker: Worker | null };
type PreparedHit = { readonly index: number; readonly ref: LibraryDocumentRef; readonly sourceKey: string; readonly fileKey: string; readonly evidence: PhotoMeasurements };
type UncachedItem = { readonly index: number; readonly ref: LibraryDocumentRef; readonly sourceKey: string };
type PendingEntry = {
  readonly index: number;
  readonly ref: LibraryDocumentRef;
  readonly sourceKey: string;
  readonly fileKey: string;
  readonly evidence: PhotoMeasurements;
  readonly keepOld: boolean;
  readonly write: boolean;
};

async function measureProjectPhotos(projectId: string, options: MeasurementOptions): Promise<readonly MeasuredProjectPhoto[]> {
  const project = await loadProjectStrict(projectId);
  if (!project) throw new Error('Project is unavailable.');
  const selected = options.ids ? new Set(options.ids) : null;
  const refs = project.documents.filter(ref => !selected || selected.has(ref.id));
  const results = new Array<MeasuredProjectPhoto>(refs.length);
  let completed = 0;
  const reportProgress = () => { if (!options.signal?.aborted) options.progress?.(++completed, refs.length); };

  const slots: WorkerSlot[] = [];
  const freeSlots: WorkerSlot[] = [];
  const slotWaiters: Array<{ resolve: (slot: WorkerSlot) => void; reject: (error: Error) => void }> = [];
  const activeCancels = new Set<() => void>();
  const terminatePool = () => {
    for (const slot of slots) { slot.worker?.terminate(); slot.worker = null; }
  };
  const onAbort = () => {
    for (const cancel of [...activeCancels]) cancel();
    activeCancels.clear();
    while (slotWaiters.length) slotWaiters.shift()!.reject(new Error('Measurement canceled.'));
    terminatePool();
  };
  options.signal?.addEventListener('abort', onAbort, { once: true });

  const acquireSlot = (): Promise<WorkerSlot> => {
    if (options.signal?.aborted) return Promise.reject(new Error('Measurement canceled.'));
    const available = freeSlots.pop();
    if (available) return Promise.resolve(available);
    return new Promise((resolve, reject) => { slotWaiters.push({ resolve, reject }); });
  };
  const releaseSlot = (slot: WorkerSlot) => {
    while (slotWaiters.length) {
      const waiter = slotWaiters.shift()!;
      if (options.signal?.aborted) { waiter.reject(new Error('Measurement canceled.')); continue; }
      waiter.resolve(slot);
      return;
    }
    freeSlots.push(slot);
  };

  const runOnWorker = async (file: File, ref: LibraryDocumentRef): Promise<PhotoMeasurements> => {
    const slot = await acquireSlot();
    try {
      if (options.signal?.aborted) throw new Error('Measurement canceled.');
      slot.worker ??= options.workerFactory();
      const activeWorker = slot.worker;
      return await new Promise<PhotoMeasurements>((resolve, reject) => {
        const finish = () => {
          clearTimeout(timeout);
          activeCancels.delete(abort);
          activeWorker.onmessage = null;
          activeWorker.onerror = null;
        };
        const abort = () => { finish(); reject(new Error('Measurement canceled.')); };
        const timeout = setTimeout(() => {
          finish();
          activeWorker.terminate();
          if (slot.worker === activeWorker) slot.worker = null;
          reject(new UnmeasuredError('too-slow', 'Measurement timed out.'));
        }, WORKER_TIMEOUT_MS);
        activeCancels.add(abort);
        activeWorker.onmessage = (event: MessageEvent<{ evidence?: PhotoMeasurements }>) => {
          finish();
          if (event.data.evidence) resolve(event.data.evidence);
          else reject(new UnmeasuredError('not-readable', 'Photo could not be decoded.'));
        };
        activeWorker.onerror = () => {
          finish();
          activeWorker.terminate();
          if (slot.worker === activeWorker) slot.worker = null;
          reject(new UnmeasuredError('failed', 'Measurement worker failed.'));
        };
        const request: PhotoMeasurementWorkerRequest = {
          kind: 'photo-measurement', file, width: ref.width, height: ref.height, wasmUrl: options.wasmUrl, subject: options.subject === true,
        };
        try { activeWorker.postMessage(request); } catch (error) { finish(); reject(error); }
      });
    } finally { releaseSlot(slot); }
  };

  const pendingBatch: PendingEntry[] = [];
  let pendingWrites = 0;
  let flushChain: Promise<void> = Promise.resolve();

  const commitBatch = async (batch: readonly PendingEntry[], aborting: boolean): Promise<void> => {
    if (!batch.length) return;
    const hasWrites = batch.some(item => item.write);
    if (aborting && !hasWrites) return;
    try {
      let current = null as LibraryProject | null;
      if (hasWrites) {
        const saved = await mutateProject(projectId, latest => {
          if (latest.createdAt !== project.createdAt) return null;
          const liveById = new Map(latest.documents.map(photo => [photo.id, photo]));
          const updates = new Map<string, CachedPhotoMeasurements>();
          for (const item of batch) {
            if (!item.write) continue;
            const live = liveById.get(item.ref.id);
            if (!live || photoMeasurementSourceKey(live) !== item.sourceKey) continue;
            if (item.keepOld || reusableForRun(live.photoMeasurements, item.sourceKey, item.fileKey, options.subject)) continue;
            updates.set(item.ref.id, { sourceKey: item.sourceKey, fileKey: item.fileKey, evidence: item.evidence });
          }
          if (!updates.size) return null;
          return { ...latest, documents: latest.documents.map(photo => {
            const next = updates.get(photo.id);
            return next ? { ...photo, photoMeasurements: next } : photo;
          }) };
        }, 'not-the-person');
        current = saved.status === 'missing' ? null : saved.project;
      } else {
        current = await loadProjectStrict(projectId);
      }
      if (aborting) return;
      const liveById = current && current.createdAt === project.createdAt
        ? new Map(current.documents.map(photo => [photo.id, photo])) : null;
      for (const item of batch) {
        const live = liveById?.get(item.ref.id);
        if (!live || photoMeasurementSourceKey(live) !== item.sourceKey) {
          results[item.index] = { id: item.ref.id, title: item.ref.title, evidence: null, unavailable: 'Photo changed during review.', unmeasured: 'changed' };
        } else {
          results[item.index] = { id: item.ref.id, title: live.title, evidence: item.evidence, sourceKey: item.sourceKey, fileKey: item.fileKey };
        }
      }
    } catch (error) {
      if (aborting) return;
      const message = error instanceof Error ? error.message : 'Measurement unavailable.';
      for (const item of batch) {
        results[item.index] = { id: item.ref.id, title: item.ref.title, evidence: null, unavailable: message, unmeasured: 'failed' };
      }
    }
  };

  const scheduleFlush = (aborting: boolean): Promise<void> => {
    if (!pendingBatch.length) return flushChain;
    const batch = pendingBatch.splice(0, pendingBatch.length);
    pendingWrites = 0;
    const next = flushChain.then(() => commitBatch(batch, aborting));
    flushChain = next;
    return next;
  };

  options.progress?.(0, refs.length);
  let finished = false;
  try {
    options.signal?.throwIfAborted();
    // A folder prep never carries a measurementFileKey (its File time is the read time), so it is never reused here;
    // verifying it would cost one whole-file host read per photo for nothing.
    const preppedIds = options.subject ? [] : refs.filter(ref => ref.source.kind !== 'folder').map(ref => ref.id);
    const preparedPhotos = !preppedIds.length ? null : await import('./projectPhotoPrepStore')
      .then(({ readValidPhotoPreps }) => readValidPhotoPreps(project, preppedIds, { signal: options.signal }))
      .catch(() => null);
    options.signal?.throwIfAborted();

    const preparedHits: PreparedHit[] = [];
    const uncached: UncachedItem[] = [];
    for (let index = 0; index < refs.length; index++) {
      const ref = refs[index];
      const sourceKey = photoMeasurementSourceKey(ref);
      if (ref.source.kind === 'snapshot' && reusableForRun(ref.photoMeasurements, sourceKey, sourceKey, options.subject)) {
        results[index] = { id: ref.id, title: ref.title, evidence: ref.photoMeasurements.evidence, sourceKey, fileKey: sourceKey };
        reportProgress();
        continue;
      }
      const prepared = preparedPhotos?.get(ref.id);
      const preparedFileKey = ref.source.kind === 'snapshot' ? sourceKey : prepared?.measurementFileKey;
      const cached = prepared?.measurements && preparedFileKey && { sourceKey, fileKey: preparedFileKey, evidence: prepared.measurements };
      if (cached && reusablePhotoMeasurements(cached, sourceKey, preparedFileKey)) {
        preparedHits.push({ index, ref, ...cached });
        continue;
      }
      uncached.push({ index, ref, sourceKey });
    }

    if (preparedHits.length) {
      let current = null as LibraryProject | null;
      let loadError: unknown = null;
      try { current = await loadProjectStrict(projectId); } catch (error) { loadError = error; }
      options.signal?.throwIfAborted();
      const liveById = !loadError && current && current.createdAt === project.createdAt
        ? new Map(current.documents.map(photo => [photo.id, photo])) : null;
      const loadErrorMessage = loadError instanceof Error ? loadError.message : 'Measurement unavailable.';
      for (const hit of preparedHits) {
        if (loadError) {
          results[hit.index] = { id: hit.ref.id, title: hit.ref.title, evidence: null, unavailable: loadErrorMessage, unmeasured: 'failed' };
        } else {
          const live = liveById?.get(hit.ref.id);
          if (!live || photoMeasurementSourceKey(live) !== hit.sourceKey || live.sourceByteHash !== hit.ref.sourceByteHash) {
            results[hit.index] = { id: hit.ref.id, title: hit.ref.title, evidence: null, unavailable: 'Photo changed during review.', unmeasured: 'changed' };
          } else {
            results[hit.index] = { id: hit.ref.id, title: live.title, evidence: hit.evidence, sourceKey: hit.sourceKey, fileKey: hit.fileKey };
          }
        }
        reportProgress();
      }
    }

    if (uncached.length) {
      const poolSize = workerPoolSize(options.subject === true, uncached.length);
      for (let i = 0; i < poolSize; i++) {
        const slot: WorkerSlot = { worker: null };
        slots.push(slot);
        freeSlots.push(slot);
      }
      // Overlap bounded preview-file reads ahead of active workers without prefetching the entire folder on abort.
      const runnerCount = Math.min(uncached.length, poolSize + Math.min(4, poolSize));
      let cursor = 0;

      const processItem = async (item: UncachedItem): Promise<void> => {
        const { index, ref, sourceKey } = item;
        try {
          options.signal?.throwIfAborted();
          const file = await projectPhotoPreviewFile(ref);
          options.signal?.throwIfAborted();
          if (!file) throw new UnmeasuredError('not-reached', 'Local photo is unavailable.');
          // Snapshot export creates a fresh File timestamp; its immutable tile id supplies freshness instead.
          const fileKey = ref.source.kind === 'snapshot' ? sourceKey : photoMeasurementFileKey(file);
          const cachedRef = reusableForRun(ref.photoMeasurements, sourceKey, fileKey, options.subject) ? ref.photoMeasurements : null;
          const measured = cachedRef ? cachedRef.evidence : await runOnWorker(file, ref);
          // A local model that is unavailable answers a null face; that must not replace a stored face, so the next run retries.
          const old = ref.photoMeasurements;
          const keepOld = options.subject === true && measured.faceDetected === null && old?.evidence.faceDetected === true
            && reusablePhotoMeasurements(old, sourceKey, fileKey);
          // A kept face from an older rule was never checked against the product-mark veto, so this run reads it as unknown.
          const evidence = !keepOld ? measured : currentFaceEvidence(old.evidence) ? old.evidence : { ...old.evidence, faceDetected: null };
          const write = !cachedRef && !keepOld;
          pendingBatch.push({ index, ref, sourceKey, fileKey, evidence, keepOld, write });
          if (write) pendingWrites++;
          options.signal?.throwIfAborted();
          reportProgress();
          if (pendingWrites >= FLUSH_BATCH_SIZE) void scheduleFlush(false);
        } catch (error) {
          if (options.signal?.aborted) return;
          results[index] = { id: ref.id, title: ref.title, evidence: null, unavailable: error instanceof Error ? error.message : 'Measurement unavailable.', unmeasured: error instanceof UnmeasuredError ? error.reason : 'not-reached' };
          reportProgress();
        }
      };

      const runners = Array.from({ length: runnerCount }, async () => {
        while (!options.signal?.aborted) {
          const nextIndex = cursor++;
          if (nextIndex >= uncached.length) break;
          await processItem(uncached[nextIndex]);
        }
      });
      await Promise.all(runners);
      options.signal?.throwIfAborted();
      await scheduleFlush(false);
    }

    finished = true;
    return results;
  } finally {
    options.signal?.removeEventListener('abort', onAbort);
    terminatePool();
    // Flush measurements accumulated since the last 16-photo batch so mid-run cancel never discards completed work.
    if (!finished) await scheduleFlush(true).catch(() => undefined);
  }
}
