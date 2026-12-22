import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cutoutError, drawLitScene, HARD_SCENES, LIT_SCENES, PLAIN_SCENES, type DrawnScene } from '@/lib/marketplace/litBackdropScenes.testFixture';
import { litBackdropCutout } from '@/lib/marketplace/litBackdropCutout';

// The subject model finds no person in a product photo, so the cutout falls to the routes that read colour and edges.
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({
  LocalSegmentationRuntime: class {
    initialize = () => Promise.resolve();
    dispose = () => undefined;
    segmentSubjectAndFace = () => Promise.resolve({ face: null, subject: null });
  },
}));
import { computeSubjectCutout, resetRetainedSubjectCutoutRuntime, type SubjectCutoutSource } from './subjectCutoutLocal';

const SIZE = 600;
const cutout = (scene: DrawnScene, litBackdrop: boolean, hint?: SubjectCutoutSource['hint']) => computeSubjectCutout(
  { width: scene.width, height: scene.height, rgba: scene.rgba, documentId: 'scene', ...(hint ? { hint } : {}) },
  new AbortController().signal, undefined, { retainRuntime: true, ...(litBackdrop ? { litBackdrop } : {}) },
);

describe('a product on an unevenly lit backdrop', () => {
  beforeEach(resetRetainedSubjectCutoutRuntime);

  it.each([...LIT_SCENES, ...PLAIN_SCENES].map(scene => [scene.name, scene] as const))('%s: keeps the product and none of the light', async (_, scene) => {
    const drawn = drawLitScene(scene, SIZE), found = await cutout(drawn, true), error = cutoutError(drawn, found?.alpha ?? null);
    expect(error.iou).toBeGreaterThan(0.975);
    expect(error.edge).toBeLessThan(2.5);
    expect(error.edge95).toBeLessThan(8);
  });

  it('keeps a thin cord handle and opens the space under it', async () => {
    const drawn = drawLitScene(HARD_SCENES.find(scene => scene.shape === 'bag')!, SIZE), found = await cutout(drawn, true);
    expect(cutoutError(drawn, found?.alpha ?? null).iou).toBeGreaterThan(0.97);
  });

  it('gives the edge partial coverage rather than a hard step', async () => {
    const drawn = drawLitScene(LIT_SCENES[0]!, SIZE), found = await cutout(drawn, true);
    let error = 0, edge = 0;
    for (let i = 0; i < drawn.truth.length; i += 1) if (drawn.truth[i]! > 25 && drawn.truth[i]! < 230) { error += Math.abs(found!.alpha[i]! - drawn.truth[i]!); edge += 1; }
    expect(edge).toBeGreaterThan(300);
    expect(error / edge / 255).toBeLessThan(0.12);
  });

  it('answers as before when the caller did not ask for it, or named a region', async () => {
    const drawn = drawLitScene(LIT_SCENES[0]!, 300), solve = drawn.truth.map(value => (value >= 128 ? 1 : 0));
    const hint = { regionMask: solve, regionWidth: 300, regionHeight: 300 };
    expect((await cutout(drawn, true, hint))?.alpha).toEqual((await cutout(drawn, false, hint))?.alpha);
    expect((await cutout(drawn, false))?.alpha).not.toEqual(litBackdropCutout({ width: 300, height: 300, data: drawn.rgba })!.alpha);
  });
});

describe('litBackdropCutout', () => {
  const photo = (width: number, height: number, at: (x: number, y: number) => number) => {
    const data = new Uint8Array(width * height * 4).fill(255);
    for (let i = 0; i < width * height; i += 1) data.fill(at(i % width, Math.floor(i / width)), i * 4, i * 4 + 3);
    return { width, height, data };
  };
  it('declines an empty backdrop, a patterned one and a photo with transparency', () => {
    expect(litBackdropCutout(photo(200, 200, (x, y) => 120 + (x + y) / 8))).toBeNull();
    expect(litBackdropCutout(photo(200, 200, (x, y) => ((x >> 4) + (y >> 4)) % 2 ? 60 : 200))).toBeNull();
    const clear = photo(200, 200, (x, y) => (Math.hypot(x - 100, y - 100) < 50 ? 40 : 200));
    expect(litBackdropCutout(clear)).not.toBeNull();
    clear.data[3] = 0;
    expect(litBackdropCutout(clear)).toBeNull();
  });
  it('prefers its outline to one that keeps light or lacks a piece, and not to an equal one', () => {
    const drawn = drawLitScene(LIT_SCENES.find(scene => scene.shape === 'pair')!, 400);
    const lit = litBackdropCutout({ width: 400, height: 400, data: drawn.rgba })!;
    expect(lit.beats(drawn.truth)).toBe(false);
    expect(lit.beats(drawn.truth.map((value, i) => (i % 400 < 200 ? value : 0)))).toBe(true);
    expect(lit.beats(drawn.truth.map((value, i) => (Math.hypot(i % 400 - 200, Math.floor(i / 400) - 200) < 150 ? 255 : value)))).toBe(true);
  });
});
