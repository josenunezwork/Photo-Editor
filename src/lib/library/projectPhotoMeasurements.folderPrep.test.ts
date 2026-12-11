import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from './types';
import type { CachedPhotoMeasurements, PhotoMeasurements } from './photoMeasurements';
import { measurePhoto } from './photoMeasurements';
import type { PhotoMeasurementWorkerRequest } from './photoMeasurementWorker';
import type { MeasuredProjectPhoto } from './projectPhotoTriage';
import { currentFaceEvidence, photoMeasurementFileKey, photoMeasurementSourceKey, reusablePhotoMeasurements } from './photoMeasurementCache';

const ports = vi.hoisted(() => ({
  project: null as LibraryProject | null,
  prepCalls: [] as string[][],
  hostReads: new Map<string, number>(),
  posted: [] as string[],
}));
const hostRead = (id: string) => { ports.hostReads.set(id, (ports.hostReads.get(id) ?? 0) + 1); };
vi.mock('./libraryDb', () => ({
  loadProjectStrict: async () => ports.project,
  mutateProject: async (_id: string, transform: (project: LibraryProject) => LibraryProject | null) => {
    if (!ports.project) return { status: 'missing' };
    const next = transform(ports.project);
    if (next) ports.project = next;
    return { status: next ? 'changed' : 'no-op', project: ports.project };
  },
}));
// The fake host: a folder photo's preview File is one whole-file host read; 'f4' is gone from the folder.
vi.mock('./projectGridThumbnails', () => ({
  projectPhotoPreviewFile: async (ref: LibraryDocumentRef) => {
    if (ref.source.kind === 'folder') {
      hostRead(ref.id);
      return ref.id === 'f4' ? null : new File([`bytes-${ref.id}`], `${ref.id}.png`, { type: 'image/png', lastModified: 5 });
    }
    return new File([`bytes-${ref.id}`], `${ref.id}.png`, { type: 'image/png', lastModified: ref.source.kind === 'handle' ? 7 : 1 });
  },
}));
// The fake prep store, shaped like the real one: every photo has a valid stored prep with measurements; a linked
// folder row is verified by one whole-file host read (size + sha256) and, as the prep worker writes it, has no
// measurementFileKey; a handle row carries the key of the file it measured.
vi.mock('./projectPhotoPrepStore', () => ({
  readValidPhotoPreps: async (project: LibraryProject, ids: readonly string[]) => {
    ports.prepCalls.push([...ids]);
    const preps = new Map<string, unknown>();
    for (const id of ids) {
      const ref = project.documents.find(photo => photo.id === id)!;
      if (ref.source.kind === 'folder') hostRead(id);
      preps.set(id, { measurements: stored(id), ...(ref.source.kind === 'handle'
        ? { measurementFileKey: JSON.stringify([`bytes-${id}`.length, 7, 'image/png']) } : {}) });
    }
    return preps;
  },
}));
import { getProjectPhotoMeasurements } from './projectPhotoMeasurements';
import { loadProjectStrict, mutateProject } from './libraryDb';
import { projectPhotoPreviewFile } from './projectGridThumbnails';

const plain = measurePhoto({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).fill(128) });
/** Prep-stored measurements are distinguishable from freshly measured ones by sharpness. */
const stored = (id: string): PhotoMeasurements => ({ ...plain, sharpness: 1000 + id.charCodeAt(1) });
class TestWorker {
  onmessage: ((event: { data: { evidence?: PhotoMeasurements } }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage(message: PhotoMeasurementWorkerRequest) {
    ports.posted.push((message.file as File).name);
    queueMicrotask(() => this.onmessage?.({ data: { evidence: { ...plain, sharpness: message.file.size } } }));
  }
  terminate() {}
}
const base = { title: 'Photo', width: 16, height: 16, layerCount: 1, thumbnail: null, addedAt: 1 };
const snapshot = (id: string): LibraryDocumentRef => ({ ...base, id, source: { kind: 'snapshot', tileDocumentId: `tile-${id}` } });
const handle = (id: string): LibraryDocumentRef => ({ ...base, id, sourceByteHash: 'a'.repeat(64),
  source: { kind: 'handle', handle: { name: `${id}.png` } as unknown as FileSystemFileHandle } });
const folder = (id: string): LibraryDocumentRef => ({ ...base, id, sourceByteHash: 'b'.repeat(64),
  source: { kind: 'folder', grantId: 'c'.repeat(32), path: `shoots/${id}.png` } });
const documents = () => [snapshot('s1'), folder('f1'), handle('h1'), snapshot('s2'), folder('f2'), handle('h2'),
  folder('f3'), snapshot('s3'), handle('h3'), folder('f4')];

interface Run { results: readonly MeasuredProjectPhoto[]; progress: string[]; prepCalls: string[][]; hostReads: Record<string, number>; posted: string[]; stored: unknown }
async function measure(measureFn: typeof getProjectPhotoMeasurements, docs: LibraryDocumentRef[], options: { ids?: string[]; subject?: boolean } = {}): Promise<Run> {
  ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: docs };
  ports.prepCalls = []; ports.hostReads = new Map(); ports.posted = [];
  const progress: string[] = [];
  const results = await measureFn('p', { workerFactory: () => new Worker('m'), ...options, progress: (done, total) => progress.push(`${done}/${total}`) });
  return { results, progress, prepCalls: ports.prepCalls, hostReads: Object.fromEntries(ports.hostReads), posted: ports.posted,
    stored: ports.project.documents.map(ref => [ref.id, ref.photoMeasurements ?? null]) };
}
const oracle: typeof getProjectPhotoMeasurements = (projectId, options) => mainMeasureProjectPhotos(projectId, options);

beforeEach(() => { vi.stubGlobal('Worker', TestWorker); });

describe('measuring skips the prep read for linked folder photos', () => {
  it('asks the prep store for the 6 non-folder ids only and reads each folder file once; results equal main', async () => {
    const main = await measure(oracle, documents());
    const next = await measure(getProjectPhotoMeasurements, documents());
    // Counter (rule 12): the production path reached the filtered readValidPhotoPreps call exactly once.
    expect(next.prepCalls).toEqual([['s1', 'h1', 's2', 'h2', 's3', 'h3']]);
    expect(main.prepCalls).toEqual([documents().map(ref => ref.id)]);
    expect(next.hostReads).toEqual({ f1: 1, f2: 1, f3: 1, f4: 1 });
    expect(main.hostReads).toEqual({ f1: 2, f2: 2, f3: 2, f4: 2 });
    // Snapshot and handle photos are served from their preps; only folder photos are decoded.
    expect(next.posted).toEqual(['f1.png', 'f2.png', 'f3.png']);
    expect(next.posted).toEqual(main.posted);
    expect(next.results).toEqual(main.results);
    expect(next.progress).toEqual(main.progress);
    expect(next.stored).toEqual(main.stored);
    expect(next.results.find(row => row.id === 'f4')).toMatchObject({ evidence: null, unavailable: 'Local photo is unavailable.' });
    expect(next.results.find(row => row.id === 'h2')?.evidence).toEqual(stored('h2'));
  });

  it('a folder-only selection never calls the prep store; results equal main', async () => {
    const ids = ['f1', 'f3', 'f4'];
    const main = await measure(oracle, documents(), { ids });
    const next = await measure(getProjectPhotoMeasurements, documents(), { ids });
    expect(next.prepCalls).toEqual([]);
    expect(main.prepCalls).toEqual([ids]);
    expect(next.hostReads).toEqual({ f1: 1, f3: 1, f4: 1 });
    expect(next.results).toEqual(main.results);
    expect(next.progress).toEqual(main.progress);
    expect(next.stored).toEqual(main.stored);
  });

  it('old stored measurement rows (main shape) are reused unchanged for every kind, as main reuses them', async () => {
    // Rows exactly as main writes them: snapshot keyed by source key, linked rows by the measured File key.
    const withRows = documents().map(ref => {
      const sourceKey = photoMeasurementSourceKey(ref);
      const file = new File([`bytes-${ref.id}`], `${ref.id}.png`, { type: 'image/png', lastModified: ref.source.kind === 'folder' ? 5 : ref.source.kind === 'handle' ? 7 : 1 });
      const fileKey = ref.source.kind === 'snapshot' ? sourceKey : photoMeasurementFileKey(file);
      return { ...ref, photoMeasurements: { sourceKey, fileKey, evidence: { ...plain, sharpness: 7 } } satisfies CachedPhotoMeasurements };
    });
    const main = await measure(oracle, withRows.map(ref => ({ ...ref })));
    const next = await measure(getProjectPhotoMeasurements, withRows.map(ref => ({ ...ref })));
    expect(next.results).toEqual(main.results);
    expect(next.stored).toEqual(main.stored);
    expect(next.posted).toEqual([]);
    expect(next.results.filter(row => row.evidence?.sharpness === 7).map(row => row.id)).toEqual(['s1', 'f1', 's2', 'f2', 'f3', 's3']);
  });

  it('a subject run makes no prep read, as on main', async () => {
    const main = await measure(oracle, documents(), { subject: true });
    const next = await measure(getProjectPhotoMeasurements, documents(), { subject: true });
    expect(next.prepCalls).toEqual([]);
    expect(main.prepCalls).toEqual([]);
    expect(next.results).toEqual(main.results);
    expect(next.hostReads).toEqual(main.hostReads);
  });
});

// ---- Oracle: main's measureProjectPhotos at 5245d30e01, copied verbatim (renamed only). ----
type MeasurementOptions = Parameters<typeof getProjectPhotoMeasurements>[1];
/** Stored measurements answer a run only when fresh for this file and, for a subject run, carry face evidence from the current rule. */
function mainReusableForRun(cache: CachedPhotoMeasurements | undefined, sourceKey: string, fileKey: string, subject: boolean | undefined): cache is CachedPhotoMeasurements {
  return reusablePhotoMeasurements(cache, sourceKey, fileKey) && (!subject || currentFaceEvidence(cache.evidence));
}
async function mainMeasureProjectPhotos(projectId: string, options: MeasurementOptions): Promise<readonly MeasuredProjectPhoto[]> {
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
    const preparedPhotos = options.subject ? null : await import('./projectPhotoPrepStore')
      .then(({ readValidPhotoPreps }) => readValidPhotoPreps(project, refs.map(ref => ref.id), { signal: options.signal }))
      .catch(() => null);
    for (const ref of refs) {
      options.signal?.throwIfAborted();
      try {
        const sourceKey = photoMeasurementSourceKey(ref);
        if (ref.source.kind === 'snapshot' && mainReusableForRun(ref.photoMeasurements, sourceKey, sourceKey, options.subject)) {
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
        const measured = mainReusableForRun(ref.photoMeasurements, sourceKey, fileKey, options.subject)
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
          if (keepOld || mainReusableForRun(live.photoMeasurements, sourceKey, fileKey, options.subject)) return null;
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
