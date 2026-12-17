import { beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from './types';
import { measurePhoto, PHOTO_FACE_EVIDENCE_VERSION, type PhotoMeasurements } from './photoMeasurements';
import { photoMeasurementSourceKey } from './photoMeasurementCache';

const ports = vi.hoisted(() => ({ project: null as LibraryProject | null, posted: [] as Array<{ subject: boolean }> }));
vi.mock('./libraryDb', () => ({
  loadProjectStrict: async () => ports.project,
  mutateProject: async (_id: string, transform: (project: LibraryProject) => LibraryProject | null) => {
    if (!ports.project) return { status: 'missing' };
    const next = transform(ports.project);
    if (next) ports.project = next;
    return { status: next ? 'changed' : 'no-op', project: ports.project };
  },
}));
vi.mock('./projectGridThumbnails', () => ({ projectPhotoPreviewFile: async () => new File(['photo'], 'photo.jpg', { type: 'image/jpeg', lastModified: 1 }) }));
import { getProjectPhotoMeasurements } from './projectPhotoMeasurements';

const plain = measurePhoto({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(128) });
/** What the subject worker answers under the current rule: the watch is no longer a face. */
const fresh: PhotoMeasurements = { ...plain, faceDetected: false, faceVersion: PHOTO_FACE_EVIDENCE_VERSION };
class TestWorker {
  onmessage: ((event: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage(message: { subject: boolean }) {
    ports.posted.push(message);
    queueMicrotask(() => this.onmessage?.({ data: { evidence: message.subject ? fresh : plain } }));
  }
  terminate() {}
}
const ref: LibraryDocumentRef = { id: 'a', title: 'Photo', width: 6000, height: 4000, addedAt: 1, layerCount: 1, thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: 'tile-1' } };
const key = photoMeasurementSourceKey(ref);
/** A record exactly as main wrote it before face rule 2: version 1 evidence, no faceVersion field. */
const oldRecord = (faceDetected: boolean | null | undefined) => ({ sourceKey: key, fileKey: key,
  evidence: JSON.parse(JSON.stringify({ ...plain, faceDetected, subject: { area: 0.4, x: 0.5, y: 0.5, method: 'local-segmentation' } })) as PhotoMeasurements });
const seed = (photoMeasurements: LibraryDocumentRef['photoMeasurements']) => {
  ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: [{ ...ref, photoMeasurements }] };
};
const read = (subject: boolean) => getProjectPhotoMeasurements('p', { workerFactory: () => new Worker('m'), subject });

beforeEach(() => { vi.stubGlobal('Worker', TestWorker); ports.posted = []; });

it('re-measures a cached face from before rule 2 once, then reuses the stamped record', async () => {
  seed(oldRecord(true));
  const first = await read(true);
  expect(ports.posted).toEqual([expect.objectContaining({ subject: true })]);
  expect(first[0].evidence).toEqual(fresh);
  expect(ports.project?.documents[0].photoMeasurements?.evidence).toEqual(fresh);
  await read(true);
  expect(ports.posted).toHaveLength(1);
});

it('reuses current-rule face evidence without decoding', async () => {
  const current = { sourceKey: key, fileKey: key, evidence: { ...plain, faceDetected: true, faceVersion: PHOTO_FACE_EVIDENCE_VERSION } };
  seed(current);
  expect((await read(true))[0].evidence).toEqual(current.evidence);
  expect(ports.posted).toHaveLength(0);
  expect(ports.project?.documents[0].photoMeasurements).toBe(current);
});

it('reuses rule-1 false and null face evidence, which rule 2 cannot change', async () => {
  for (const face of [false, null]) {
    const record = oldRecord(face);
    seed(record);
    expect((await read(true))[0].evidence).toEqual(record.evidence);
    expect(ports.project?.documents[0].photoMeasurements).toBe(record);
  }
  expect(ports.posted).toHaveLength(0);
});

it('plain runs keep reusing an old stale-face record untouched', async () => {
  const record = oldRecord(true);
  seed(record);
  expect((await read(false))[0].evidence).toEqual(record.evidence);
  expect(ports.posted).toHaveLength(0);
  expect(ports.project?.documents[0].photoMeasurements).toBe(record);
});
