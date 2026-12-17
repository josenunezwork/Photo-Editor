import { describe, expect, it } from 'vitest';
import { faceGridIsProductMarkV1, faceMatteCoverageV1, projectPhotoPeopleV1, type FaceConfidenceGridV1 } from './faceRegionMask';

const W = 100, H = 100;
const box = (x0: number, y0: number, x1: number, y1: number) => {
  const m = new Uint8Array(W * H);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) m[y * W + x] = 255;
  return m;
};
/** Face grid whose confident cells cover image pixels [x0, x1) × [y0, y1) of a 100 × 100 photo. */
const faceAt = (x0: number, y0: number, x1: number, y1: number, portraitEvidence: boolean | undefined): FaceConfidenceGridV1 => {
  const grid = new Float32Array(256 * 256);
  for (let gy = 0; gy < 256; gy += 1) for (let gx = 0; gx < 256; gx += 1) {
    const x = (gx + 0.5) * W / 256, y = (gy + 0.5) * H / 256;
    if (x >= x0 && x < x1 && y >= y0 && y < y1) grid[gy * 256 + gx] = 1;
  }
  return { grid, portraitEvidence, preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: W, sourceHeight: H, padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
};

describe('faceGridIsProductMarkV1', () => {
  const product = box(30, 20, 70, 80);
  it('flags a weak face speck on a product the selfie model mostly calls background', () => {
    // A watch: face-skin on the dial, person classes on a quarter of the object.
    expect(faceGridIsProductMarkV1(faceAt(55, 25, 65, 35, false), W, H, product, box(30, 20, 70, 35))).toBe(true);
  });
  it('keeps a weak face on a person the model sees as a person (full-body person on a plain backdrop)', () => {
    expect(faceGridIsProductMarkV1(faceAt(45, 22, 55, 30, false), W, H, product, box(30, 20, 70, 76))).toBe(false);
  });
  it('keeps a person standing next to a product: only the face object counts', () => {
    const scene = box(10, 10, 30, 90);
    const productBeside = box(50, 30, 95, 95);
    for (let i = 0; i < scene.length; i += 1) scene[i] = Math.max(scene[i]!, productBeside[i]!);
    expect(faceGridIsProductMarkV1(faceAt(15, 12, 25, 20, false), W, H, scene, box(10, 10, 30, 90))).toBe(false);
  });
  it('keeps any face with hair or body context, unknown evidence, or no person matte', () => {
    const person = box(30, 20, 70, 35);
    expect(faceGridIsProductMarkV1(faceAt(55, 25, 65, 35, true), W, H, product, person)).toBe(false);
    expect(faceGridIsProductMarkV1(faceAt(55, 25, 65, 35, undefined), W, H, product, person)).toBe(false);
    expect(faceGridIsProductMarkV1(faceAt(55, 25, 65, 35, false), W, H, product, null)).toBe(false);
  });
  it('keeps a face that lies off the product cutout', () => {
    expect(faceGridIsProductMarkV1(faceAt(75, 25, 90, 40, false), W, H, product, box(30, 20, 70, 35))).toBe(false);
  });
  it('keeps an empty face grid as it is', () => {
    expect(faceGridIsProductMarkV1(faceAt(0, 0, 0, 0, false), W, H, product, box(30, 20, 70, 35))).toBe(false);
  });
});

// Review round 1 (fable): in the run, a face the body matte covers is never a product mark, whatever the cutout says.
describe('projectPhotoPeopleV1 product-mark exception', () => {
  const product = box(30, 20, 70, 80);
  const face = faceAt(55, 25, 65, 35, false);
  it('releases a printed face the body matte leaves uncovered', () => {
    const person = box(30, 60, 70, 80);
    expect(faceMatteCoverageV1(face, W, H, person)).toBe(0);
    expect(projectPhotoPeopleV1({ face, width: W, height: H, product, person })).toBe('clear');
  });
  it('holds a weak face the body matte covers, even when the cutout rule calls it a mark', () => {
    const person = box(30, 20, 70, 35);
    expect(faceGridIsProductMarkV1(face, W, H, product, person)).toBe(true);
    expect(faceMatteCoverageV1(face, W, H, person)).toBe(1);
    expect(projectPhotoPeopleV1({ face, width: W, height: H, product, person })).toBe('detected');
  });
});
