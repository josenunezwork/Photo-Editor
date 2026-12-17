import { beforeEach, expect, it, vi } from 'vitest';
import type { LibraryDocumentRef, LibraryProject } from './types';
import { measurePhoto, PHOTO_FACE_EVIDENCE_VERSION, type PhotoMeasurements } from './photoMeasurements';
import { photoMeasurementSourceKey } from './photoMeasurementCache';

const ports = vi.hoisted(() => ({ project: null as LibraryProject | null, posted: 0, modelUp: false }));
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
const segmented = { area: 0.4, x: 0.5, y: 0.5, method: 'local-segmentation' as const };
/** What the worker answers while the local model is unavailable: plain evidence, null face, stamped with the current rule. */
const modelDown: PhotoMeasurements = { ...plain, faceDetected: null, faceVersion: PHOTO_FACE_EVIDENCE_VERSION };
const modelBack: PhotoMeasurements = { ...plain, subject: segmented, faceDetected: true, faceVersion: PHOTO_FACE_EVIDENCE_VERSION };
class TestWorker {
  onmessage: ((event: { data: { evidence: PhotoMeasurements } }) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage() { ports.posted++; queueMicrotask(() => this.onmessage?.({ data: { evidence: ports.modelUp ? modelBack : modelDown } })); }
  terminate() {}
}
const ref: LibraryDocumentRef = { id: 'a', title: 'Portrait', width: 6000, height: 4000, addedAt: 1, layerCount: 1, thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: 'tile-1' } };
const key = photoMeasurementSourceKey(ref);
const read = () => getProjectPhotoMeasurements('p', { workerFactory: () => new Worker('m'), subject: true });

beforeEach(() => { vi.stubGlobal('Worker', TestWorker); ports.posted = 0; ports.modelUp = false; });

it('a real portrait measured before rule 2 keeps its face when the local model is unavailable during the re-measure', async () => {
  const record = { sourceKey: key, fileKey: key, evidence: JSON.parse(JSON.stringify({ ...plain, faceDetected: true, subject: segmented })) as PhotoMeasurements };
  ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: [{ ...ref, photoMeasurements: record }] };
  await read();
  expect(ports.project?.documents[0].photoMeasurements?.evidence.faceDetected).toBe(true);
  ports.modelUp = true;
  await read();
  const stored = ports.project?.documents[0].photoMeasurements?.evidence;
  expect(stored?.faceDetected).toBe(true);
  expect(stored?.faceVersion).toBe(PHOTO_FACE_EVIDENCE_VERSION);
  expect(ports.posted).toBe(2);
});

it('a face kept from an older rule counts as unknown in the run while the local model is unavailable', async () => {
  const record = { sourceKey: key, fileKey: key, evidence: JSON.parse(JSON.stringify({ ...plain, faceDetected: true, subject: segmented })) as PhotoMeasurements };
  ports.project = { id: 'p', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: [{ ...ref, photoMeasurements: record }] };
  const [result] = await read();
  expect(result.evidence?.faceDetected).toBeNull();
  expect(ports.project?.documents[0].photoMeasurements?.evidence.faceDetected).toBe(true);
});
