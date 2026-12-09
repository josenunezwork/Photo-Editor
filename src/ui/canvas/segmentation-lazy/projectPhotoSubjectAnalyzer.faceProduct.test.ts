import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';

const runtime = vi.hoisted(() => ({ face: null as FaceConfidenceGridV1 | null, alpha: null as Uint8Array | null, calls: 0 }));
vi.mock('./localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {
  dispose = vi.fn();
  segmentSubjectAndFace = async () => { runtime.calls += 1; return { face: runtime.face, subject: runtime.alpha ? {} : null }; };
} }));
vi.mock('@/lib/automation/spatial/localSegmentation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/spatial/localSegmentation')>(),
  readLocalSegmentationSelectionCandidateAlpha8: () => runtime.alpha,
}));
vi.stubGlobal('self', { location: { origin: 'http://localhost' } });
const { analyzeProjectPhotoSubject } = await import('./projectPhotoSubjectAnalyzer');

const W = 200, H = 200;
const box = (x0: number, y0: number, x1: number, y1: number) => {
  const m = new Uint8Array(W * H);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) m[y * W + x] = 255;
  return m;
};
const faceAt = (x0: number, y0: number, x1: number, y1: number, portraitEvidence: boolean): FaceConfidenceGridV1 => {
  const grid = new Float32Array(256 * 256);
  for (let gy = 0; gy < 256; gy += 1) for (let gx = 0; gx < 256; gx += 1) {
    const x = (gx + 0.5) * W / 256, y = (gy + 0.5) * H / 256;
    if (x >= x0 && x < x1 && y >= y0 && y < y1) grid[gy * 256 + gx] = 1;
  }
  return { grid, portraitEvidence, preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: W, sourceHeight: H, padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
};
/** A warm gold object on a plain white backdrop. */
const frame = () => {
  const data = new Uint8ClampedArray(W * H * 4).fill(255);
  for (let y = 25; y < 95; y += 1) for (let x = 40; x < 80; x += 1) data.set([196, 150, 64, 255], (y * W + x) * 4);
  return { width: W, height: H, data } as unknown as Parameters<typeof analyzeProjectPhotoSubject>[0];
};
const analyze = () => analyzeProjectPhotoSubject(frame(), 'http://localhost/litert-wasm/');

beforeEach(() => { runtime.face = null; runtime.alpha = null; runtime.calls = 0; });

describe('project photo triage face evidence on a plain-backdrop product', () => {
  it('reports no face for a weak face speck the model sees as mostly background (gold watch)', async () => {
    runtime.face = faceAt(62, 28, 74, 40, false);
    runtime.alpha = box(40, 25, 80, 45);
    expect(await analyze()).toEqual({ faceDetected: false, matte: null });
    expect(runtime.calls).toBe(1);
  });
  it('keeps a weak face the model sees as a person, with the person matte', async () => {
    runtime.face = faceAt(54, 27, 66, 37, false);
    runtime.alpha = box(40, 25, 80, 95);
    const out = await analyze();
    expect(out.faceDetected).toBe(true);
    expect(out.matte).toBe(runtime.alpha);
  });
  it('never vetoes a face with portrait evidence, even on a product-like object', async () => {
    runtime.face = faceAt(62, 28, 74, 40, true);
    runtime.alpha = box(40, 25, 80, 45);
    const out = await analyze();
    expect(out.faceDetected).toBe(true);
    expect(out.matte).toBe(runtime.alpha);
  });
  it('keeps the face when there is no person matte to judge by', async () => {
    runtime.face = faceAt(62, 28, 74, 40, false);
    expect(await analyze()).toEqual({ faceDetected: true, matte: null });
  });
  it('reports no face and no matte when the model finds no face', async () => {
    runtime.alpha = box(40, 25, 80, 45);
    expect(await analyze()).toEqual({ faceDetected: false, matte: null });
  });
});
