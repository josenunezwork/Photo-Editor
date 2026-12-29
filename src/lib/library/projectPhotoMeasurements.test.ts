import { beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from './types';
import { measurePhoto } from './photoMeasurements';

const ports = vi.hoisted(() => ({ project: null as LibraryProject | null, file: null as File | null, decoded: 0, posted: [] as unknown[] }));
vi.mock('./libraryDb', () => ({
  loadProjectStrict: async () => ports.project,
  mutateProject: async (_id: string, transform: (project: LibraryProject) => LibraryProject | null) => {
    if (!ports.project) return { status: 'missing' };
    const next = transform(ports.project);
    if (next) ports.project = next;
    return { status: next ? 'changed' : 'no-op', project: ports.project };
  },
}));
vi.mock('./projectGridThumbnails', () => ({ projectPhotoPreviewFile: async () => ports.file }));
import type { PhotoUnmeasured } from './projectPhotoTriage';
import { triageProjectPhotos } from './projectPhotoTriageRun';
import { getProjectPhotoMeasurements as readMeasurements } from './projectPhotoMeasurements';

const getProjectPhotoMeasurements = (projectId: string, options: Omit<Parameters<typeof readMeasurements>[1], 'workerFactory'> = {}) =>
  readMeasurements(projectId, { workerFactory: () => new Worker('photo-measurements'), ...options });

const measured = measurePhoto({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(128) });
class TestWorker {
  onmessage: ((event: { data: { evidence: typeof measured } }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage(message: unknown) { ports.posted.push(message); ports.decoded++; queueMicrotask(() => this.onmessage?.({ data: { evidence: measured } })); }
  terminate() {}
}
beforeEach(() => {
  vi.stubGlobal('Worker', TestWorker);
  ports.decoded = 0; ports.posted = []; ports.file = new File(['photo'], 'photo.jpg', { type: 'image/jpeg', lastModified: 1 });
  ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: [{ id: 'a', title: 'Photo', width: 6000, height: 4000,
    addedAt: 1, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'tile-1' } }] };
});
it('caches evidence with the item and avoids exporting or decoding a cached snapshot', async () => {
  const progress: number[] = [];
  const first = await getProjectPhotoMeasurements('p', { progress: done => progress.push(done) });
  expect(first[0].evidence).toEqual(measured);
  expect(ports.project?.documents[0].photoMeasurements?.evidence).toEqual(measured);
  expect(ports.project?.updatedAt).toBe(1);
  ports.file = null;
  expect((await getProjectPhotoMeasurements('p'))[0].evidence).toEqual(measured);
  expect(ports.decoded).toBe(1);
  expect(progress).toEqual([0, 1]);
});
it('recomputes a replaced snapshot and reports missing sources instead of inventing evidence', async () => {
  await getProjectPhotoMeasurements('p');
  ports.project!.documents[0] = { ...ports.project!.documents[0], source: { kind: 'snapshot', tileDocumentId: 'tile-2' } };
  await getProjectPhotoMeasurements('p');
  expect(ports.decoded).toBe(2);
  ports.project!.documents[0] = { ...ports.project!.documents[0], source: { kind: 'snapshot', tileDocumentId: 'missing' } };
  ports.file = null;
  expect((await getProjectPhotoMeasurements('p'))[0]).toMatchObject({ evidence: null, unavailable: expect.any(String), unmeasured: 'not-reached' });
});
it('names the photos it left out, with the reason most of them share', () => {
  const missed = (title: string, unmeasured: PhotoUnmeasured) => ({ id: title, title, evidence: null, unmeasured });
  const { summary } = triageProjectPhotos([missed('Mug', 'too-slow'), missed('Lamp', 'not-reached'), missed('Vase', 'too-slow')], { kind: 'dark' });
  expect(summary).toContain('Mug, Lamp and Vase');
  expect(summary).toContain('took too long');
  expect(summary).not.toContain('reached');
});
it('only measures selected ids and aborts without adding evidence', async () => {
  expect(await getProjectPhotoMeasurements('p', { ids: ['missing'] })).toEqual([]);
  const abort = new AbortController(); abort.abort();
  await expect(getProjectPhotoMeasurements('p', { signal: abort.signal })).rejects.toThrow();
  expect(ports.decoded).toBe(0);
  expect(ports.project?.documents[0].photoMeasurements).toBeUndefined();
});
it('uses file modification metadata to invalidate a linked photo', async () => {
  ports.project!.documents[0] = { ...ports.project!.documents[0], source: { kind: 'handle', handle: {} as FileSystemFileHandle } };
  await getProjectPhotoMeasurements('p');
  await getProjectPhotoMeasurements('p');
  expect(ports.decoded).toBe(1);
  ports.file = new File(['different'], 'photo.jpg', { type: 'image/jpeg', lastModified: 2 });
  await getProjectPhotoMeasurements('p');
  expect(ports.decoded).toBe(2);
});

it('serializes concurrent reads so the same photo is decoded once', async () => {
  const [first, second] = await Promise.all([getProjectPhotoMeasurements('p'), getProjectPhotoMeasurements('p')]);
  expect(first).toEqual(second);
  expect(ports.decoded).toBe(1);
});

it('posts subject-cutout worker messages and re-measures plain evidence when subject evidence is asked for', async () => {
  await getProjectPhotoMeasurements('p');
  expect(ports.posted).toEqual([expect.objectContaining({ kind: 'photo-measurement', subject: false, width: 6000, height: 4000 })]);
  await getProjectPhotoMeasurements('p', { subject: true });
  expect(ports.posted[1]).toMatchObject({ kind: 'photo-measurement', subject: true });
  expect(ports.decoded).toBe(2);
});
