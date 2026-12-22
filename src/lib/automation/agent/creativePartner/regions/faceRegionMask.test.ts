import { describe, expect, it } from 'vitest';
import type { LocalSegmentationPreprocessV1 } from '@/lib/automation/spatial/localSegmentation';
import { deriveFaceConfidenceGridFromLogitsV1, upsampleFaceConfidenceGridAlpha8V1, faceGridIsProductMarkV1, faceMatteCoverageV1, projectPhotoPeopleV1, type FaceConfidenceGridV1 } from './faceRegionMask';

const FULL_PREPROCESS: LocalSegmentationPreprocessV1 = {
  kind: 'rgba8-aspect-fit-letterbox-256-v1',
  sourceWidth: 512,
  sourceHeight: 512,
  padLeft: 0,
  padTop: 0,
  resizedWidth: 256,
  resizedHeight: 256,
};

function makeLogits(assignClass: (x: number, y: number) => readonly [klass: number, margin?: number]): Float32Array {
  const logits = new Float32Array(256 * 256 * 6);
  for (let y = 0; y < 256; y += 1) {
    for (let x = 0; x < 256; x += 1) {
      const [klass, margin = 5] = assignClass(x, y);
      const base = (y * 256 + x) * 6;
      for (let c = 0; c < 6; c += 1) logits[base + c] = c === klass ? margin : 0;
    }
  }
  return logits;
}

describe('on-device face region extraction from multiclass selfie logits', () => {
  it('extracts face-skin (class 3), fills enclosed glasses/eye holes, feathers edges, and excludes torso/clothes', () => {
    const logits = makeLogits((x, y) => {
      const faceDist = Math.hypot((x - 128) / 22, (y - 76) / 28);
      if (faceDist <= 1) {
        // Eyeglasses / eyes inside the face contour classified as class 5 (others).
        if (Math.abs(y - 72) <= 3 && (Math.abs(x - 118) <= 5 || Math.abs(x - 138) <= 5)) return [5, 4];
        return [3, 5];
      }
      // Hair halo around top of head (class 1).
      if (Math.hypot((x - 128) / 30, (y - 68) / 34) <= 1 && y < 86) return [1, 5];
      // Neck/arms body-skin (class 2) and shirt (class 4) below the face.
      if (x >= 96 && x <= 160 && y >= 105 && y <= 140) return [2, 5];
      if (x >= 72 && x <= 184 && y > 140 && y <= 240) return [4, 5];
      return [0, 5];
    });

    const derived = deriveFaceConfidenceGridFromLogitsV1(logits, FULL_PREPROCESS);
    expect(derived).not.toBeNull();
    expect(derived?.portraitEvidence).toBe(true);
    const mask = upsampleFaceConfidenceGridAlpha8V1(derived!, 512, 512);
    expect(mask).not.toBeNull();

    // Forehead and enclosed eye/glasses interior are solid 255.
    expect(mask![152 * 512 + 256]).toBeGreaterThanOrEqual(245);
    expect(mask![144 * 512 + 236]).toBeGreaterThan(220);

    // Feathered jawline transition contains intermediate alpha values (not a hard binary step).
    const jawBand = Array.from({ length: 40 }, (_, i) => mask![(190 + i) * 512 + 256]!);
    expect(jawBand.some((v) => v > 20 && v < 235)).toBe(true);

    // Shirt/torso and background remain untouched (0).
    expect(mask![360 * 512 + 256]).toBe(0);
    expect(mask![40 * 512 + 40]).toBe(0);
  });

  it('returns null on products, landscapes, or low-confidence noise without a real face', () => {
    const productLogits = makeLogits((x, y) => {
      if (x >= 80 && x <= 176 && y >= 50 && y <= 210) return [5, 5];
      return [0, 5];
    });
    expect(deriveFaceConfidenceGridFromLogitsV1(productLogits, FULL_PREPROCESS)).toBeNull();

    const tinySpeckLogits = makeLogits((x, y) => (x >= 120 && x < 122 && y >= 120 && y < 122 ? [3, 5] : [0, 5]));
    expect(deriveFaceConfidenceGridFromLogitsV1(tinySpeckLogits, FULL_PREPROCESS)).toBeNull();
  });
});

it('keeps small face treatment regions but does not use them to label a portrait', () => {
  const logits = makeLogits((x, y) => x >= 120 && x < 130 && y >= 70 && y < 80 ? [3, 5] : [0, 5]);
  const face = deriveFaceConfidenceGridFromLogitsV1(logits, FULL_PREPROCESS);
  expect(face).not.toBeNull();
  expect(face?.portraitEvidence).toBe(false);
});

it('requires head or body context as well as enough coherent face-skin area', () => {
  const food = makeLogits((x, y) => Math.hypot((x - 128) / 24, (y - 90) / 30) < 1 ? [3, 5] : [0, 5]);
  const face = deriveFaceConfidenceGridFromLogitsV1(food, FULL_PREPROCESS);
  expect(face).not.toBeNull();
  expect(face?.portraitEvidence).toBe(false);
});

describe('faceRegionMask.productMark', () => {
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
});
