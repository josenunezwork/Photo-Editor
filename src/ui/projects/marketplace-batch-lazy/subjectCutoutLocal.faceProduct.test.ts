import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { computeSubjectCutout, resetRetainedSubjectCutoutRuntime } from './subjectCutoutLocal';

const runtime = vi.hoisted(() => ({ face: null as FaceConfidenceGridV1 | null, alpha: null as Uint8Array | null }));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {
  initialize = vi.fn(async () => undefined);
  dispose = vi.fn();
  segmentSelectionSet = vi.fn(async () => []);
  segmentSubjectAndFace = async () => ({ face: runtime.face, subject: runtime.alpha ? {} : null });
} }));
vi.mock('@/lib/automation/spatial/localSegmentation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/spatial/localSegmentation')>(),
  readLocalSegmentationSelectionCandidateAlpha8: () => runtime.alpha,
}));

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
const photo = () => {
  const rgba = new Uint8Array(W * H * 4).fill(255);
  for (let y = 25; y < 95; y += 1) for (let x = 40; x < 80; x += 1) rgba.set([196, 150, 64, 255], (y * W + x) * 4);
  return { width: W, height: H, rgba, documentId: 'gold-object' };
};
const run = async () => {
  const seen: (FaceConfidenceGridV1 | null)[] = [];
  const outcome = await computeSubjectCutout(photo(), new AbortController().signal, undefined, { onFaceGrid: face => { seen.push(face); } });
  return { reported: seen, outcome };
};

beforeEach(() => { resetRetainedSubjectCutoutRuntime(); runtime.face = null; runtime.alpha = null; });

describe('a weak face on a plain-backdrop product', () => {
  it('is not reported as a face when the model sees the object as mostly background (gold watch)', async () => {
    runtime.face = faceAt(62, 28, 74, 40, false);
    runtime.alpha = box(40, 25, 80, 45);
    const { reported, outcome } = await run();
    expect(reported).toEqual([null]);
    expect(outcome?.faceGrid).toBeUndefined();
    expect(outcome?.method).toBe('plain-background');
  });
  it('is still reported when the model sees the object as a person', async () => {
    runtime.face = faceAt(54, 27, 66, 37, false);
    runtime.alpha = box(40, 25, 80, 95);
    const { reported, outcome } = await run();
    expect(reported).toEqual([runtime.face]);
    expect(outcome?.faceGrid).toBe(runtime.face);
  });
  it('is still reported when the face has hair or body context', async () => {
    runtime.face = faceAt(62, 28, 74, 40, true);
    runtime.alpha = box(40, 25, 80, 45);
    const { reported, outcome } = await run();
    expect(reported).toEqual([runtime.face]);
    expect(outcome?.faceGrid).toBe(runtime.face);
  });
});
