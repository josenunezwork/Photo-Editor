import { describe, expect, it } from 'vitest';
import type { LocalSegmentationPreprocessV1 } from '@/lib/automation/spatial/localSegmentation';
import { deriveFaceConfidenceGridFromLogitsV1, hasPortraitFaceEvidenceV1, upsampleFaceConfidenceGridAlpha8V1 } from './faceRegionMask';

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
    expect(hasPortraitFaceEvidenceV1(derived)).toBe(true);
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
  expect(hasPortraitFaceEvidenceV1(face)).toBe(false);
});

it('requires head or body context as well as enough coherent face-skin area', () => {
  const food = makeLogits((x, y) => Math.hypot((x - 128) / 24, (y - 90) / 30) < 1 ? [3, 5] : [0, 5]);
  const face = deriveFaceConfidenceGridFromLogitsV1(food, FULL_PREPROCESS);
  expect(face).not.toBeNull();
  expect(hasPortraitFaceEvidenceV1(face)).toBe(false);
  expect(hasPortraitFaceEvidenceV1({ grid: new Float32Array(256 * 256).fill(1), preprocess: FULL_PREPROCESS })).toBe(false);
});
