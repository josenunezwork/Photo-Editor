import { afterEach, expect, it, vi } from 'vitest';
import { currentFaceEvidence, reusablePhotoMeasurements } from './photoMeasurementCache';
import { measurePhoto, PHOTO_FACE_EVIDENCE_VERSION } from './photoMeasurements';
import { measurePhotoMessage } from './photoMeasurementWorker';

const plain = measurePhoto({ width: 16, height: 16, data: new Uint8Array(16 * 16 * 4).fill(128) });

it('reads an old record (no faceVersion) as rule 1 and keeps it reusable for plain runs', () => {
  const old = JSON.parse(JSON.stringify({ ...plain, faceDetected: true })) as typeof plain;
  expect(reusablePhotoMeasurements({ sourceKey: 's', fileKey: 'f', evidence: old }, 's', 'f')).toBe(true);
  expect(currentFaceEvidence(old)).toBe(false);
  expect(currentFaceEvidence({ ...old, faceDetected: false })).toBe(true);
  expect(currentFaceEvidence({ ...old, faceDetected: null })).toBe(true);
  expect(currentFaceEvidence(plain)).toBe(false);
  expect(currentFaceEvidence({ ...old, faceVersion: PHOTO_FACE_EVIDENCE_VERSION })).toBe(true);
});

afterEach(() => vi.unstubAllGlobals());
it('the worker stamps the current face rule whenever it reports face evidence', async () => {
  vi.stubGlobal('createImageBitmap', async (_file: Blob, options: { resizeWidth: number; resizeHeight: number }) => ({ width: options.resizeWidth, height: options.resizeHeight, close() {} }));
  vi.stubGlobal('OffscreenCanvas', class {
    constructor(readonly width: number, readonly height: number) {}
    getContext() { return { drawImage() {}, getImageData: (_x: number, _y: number, w: number, h: number) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4).fill(128) }) }; }
  });
  const request = { kind: 'photo-measurement' as const, file: new Blob(['x']), width: 30, height: 30, subject: true };
  const withFace = await measurePhotoMessage(request, async () => ({ faceDetected: true, matte: null }));
  expect(withFace).toMatchObject({ evidence: { faceDetected: true, faceVersion: PHOTO_FACE_EVIDENCE_VERSION } });
  const withoutAnalyzer = await measurePhotoMessage(request);
  expect('evidence' in withoutAnalyzer && withoutAnalyzer.evidence.faceVersion).toBeUndefined();
});
