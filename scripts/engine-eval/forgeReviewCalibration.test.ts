import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { REVIEW_PRIMITIVES } from '@/lib/automation/generalImage/reviewContract';
import {
  REVIEW_CALIBRATION_DEFECT_KINDS,
  REVIEW_CALIBRATION_SEVERITIES,
  buildReviewCalibrationRecipes,
  calibrationPrimitiveForDefect,
  forgeReviewCalibrationCase,
  type ReviewCalibrationRecipe,
} from './forgeReviewCalibration';

function makeProductFixture(width = 300, height = 300): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      let r = 252;
      let g = 252;
      let b = 252;
      if (x >= 70 && x < 230 && y >= 40 && y < 260) {
        const shade = 0.85 + 0.2 * (1 - (x - 70) / 160);
        r = Math.round(52 * shade);
        g = Math.round(112 * shade);
        b = Math.round(166 * shade);
        // Silver recessed handle.
        if (x >= 136 && x < 164 && y >= 125 && y < 175) {
          r = 194;
          g = 198;
          b = 202;
        }
        // Dark interior vent louvers.
        if (x >= 96 && x < 204 && y >= 68 && y < 96 && (y % 6) < 2) {
          r = 22;
          g = 24;
          b = 28;
        }
      }
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

describe('Truth Factory review calibration set (forgeReviewCalibration)', () => {
  it('covers all 6 primitives and 7 defect kinds across graded severities and refuses held-out paths', () => {
    const mappedPrimitives = new Set(REVIEW_CALIBRATION_DEFECT_KINDS.map(calibrationPrimitiveForDefect));
    for (const primitive of REVIEW_PRIMITIVES) {
      expect(mappedPrimitives.has(primitive)).toBe(true);
    }

    const inventory = {
      lockers: ['/dev/smb/lockers/a.jpg', '/dev/smb/lockers/b.jpg'],
      lockers1000: ['/dev/smb/lockers-1000/a.jpg', '/dev/smb/lockers-1000/b.jpg', '/dev/smb/lockers-1000/c.jpg'],
      mailboxes: ['/dev/smb/mailboxes/m1.jpg', '/dev/smb/mailboxes/m2.jpg'],
      periodic: ['/dev/smb/lockers-1000/a.jpg', '/dev/smb/mailboxes/m1.jpg'],
      cleanCorner: ['/dev/smb/lockers-1000/a.jpg', '/dev/smb/lockers-1000/b.jpg'],
      all: ['/dev/smb/lockers/a.jpg', '/dev/smb/lockers-1000/a.jpg', '/dev/smb/mailboxes/m1.jpg'],
    };
    const recipes = buildReviewCalibrationRecipes(inventory);
    expect(recipes.length).toBeGreaterThanOrEqual(140);
    expect(recipes.filter(r => r.defectKind === null).length).toBeGreaterThanOrEqual(45);
    expect(recipes.filter(r => r.defectKind !== null).length).toBeGreaterThanOrEqual(90);

    // Every primitive and every severity is represented in the generated recipes.
    const seenPrimitives = new Set(
      recipes.filter(r => r.defectKind !== null).map(r => calibrationPrimitiveForDefect(r.defectKind!)),
    );
    expect(seenPrimitives.size).toBe(REVIEW_PRIMITIVES.length);
    for (const sev of REVIEW_CALIBRATION_SEVERITIES) {
      expect(recipes.some(r => r.severity === sev)).toBe(true);
    }

    const photo = makeProductFixture();
    expect(() =>
      forgeReviewCalibrationCase(photo, {
        id: 'bad-heldout',
        forgeFamily: 'opaque-mark',
        layerKind: 'patch-inpaint',
        photoPath: '/tmp/heldout/nope.jpg',
        seed: 1,
        defectKind: 'ghost',
        severity: 'moderate',
      }),
    ).toThrow(/held-out/i);
  });

  it('produces exact-truth clean cases and measurable monotonically graded defects across all 7 defect kinds and upscale-real', () => {
    const photo = makeProductFixture();
    const cases: readonly ReviewCalibrationRecipe[] = [
      { id: 'c1', forgeFamily: 'opaque-mark', layerKind: 'patch-inpaint', photoPath: '/dev/smb/lockers/01.jpg', seed: 101, defectKind: null, severity: null },
      { id: 'c2', forgeFamily: 'opaque-mark', layerKind: 'patch-inpaint', photoPath: '/dev/smb/lockers/01.jpg', seed: 101, defectKind: 'ghost', severity: 'mild' },
      { id: 'c3', forgeFamily: 'opaque-mark', layerKind: 'patch-inpaint', photoPath: '/dev/smb/lockers/01.jpg', seed: 101, defectKind: 'ghost', severity: 'severe' },
      { id: 'c4', forgeFamily: 'recolor-variant', layerKind: 'patch-op', photoPath: '/dev/smb/lockers/01.jpg', seed: 102, defectKind: 'seam', severity: 'moderate' },
      { id: 'c5', forgeFamily: 'recolor-variant', layerKind: 'patch-op', photoPath: '/dev/smb/lockers/01.jpg', seed: 102, defectKind: 'spill', severity: 'moderate' },
      { id: 'c6', forgeFamily: 'recolor-variant', layerKind: 'patch-op', photoPath: '/dev/smb/lockers/01.jpg', seed: 102, defectKind: 'lost-detail', severity: 'moderate' },
      { id: 'c7', forgeFamily: 'recolor-variant', layerKind: 'patch-op', photoPath: '/dev/smb/lockers/01.jpg', seed: 102, defectKind: 'wrong-surface', severity: 'moderate' },
      { id: 'c8', forgeFamily: 'framing', layerKind: 'reframe-frame', photoPath: '/dev/smb/lockers/01.jpg', seed: 103, defectKind: 'wrong-composition', severity: 'moderate' },
      { id: 'c9', forgeFamily: 'straighten', layerKind: 'reframe-straighten', photoPath: '/dev/smb/lockers/01.jpg', seed: 104, defectKind: 'wrong-composition', severity: 'moderate' },
      { id: 'c10', forgeFamily: 'masked-tone', layerKind: 'adjust', photoPath: '/dev/smb/lockers/01.jpg', seed: 105, defectKind: 'missed-intent', severity: 'moderate' },
      { id: 'c11', forgeFamily: 'upscale-real', layerKind: 'reframe-upscale', photoPath: '/dev/smb/lockers/01.jpg', seed: 106, defectKind: null, severity: null },
      { id: 'c12', forgeFamily: 'upscale-real', layerKind: 'reframe-upscale', photoPath: '/dev/smb/lockers/01.jpg', seed: 106, defectKind: 'wrong-surface', severity: 'moderate' },
    ];

    const materialized = cases.map(recipe => forgeReviewCalibrationCase(photo, recipe));
    // Clean cases match truth byte-for-byte.
    expect(materialized[0]!.expectedClean).toBe(true);
    expect(materialized[0]!.after.data).toEqual(materialized[0]!.truth.data);
    expect(materialized[10]!.expectedClean).toBe(true);
    expect(materialized[10]!.before.width).toBeLessThan(materialized[10]!.after.width);

    // Severe ghost mutates more strongly than mild ghost.
    expect(materialized[2]!.expectedDefect!.maxDelta).toBeGreaterThan(materialized[1]!.expectedDefect!.maxDelta);

    // Every seeded defect case produces measurable pixel mutations and valid 0..10000 boxes.
    for (const item of materialized) {
      if (item.expectedClean) continue;
      expect(item.expectedDefect).not.toBeNull();
      expect(item.expectedDefect!.changedPixels).toBeGreaterThan(0);
      expect(item.expectedDefect!.maxDelta).toBeGreaterThanOrEqual(4);
      expect(item.expectedDefect!.box.left).toBeLessThan(item.expectedDefect!.box.right);
      expect(item.expectedDefect!.box.top).toBeLessThan(item.expectedDefect!.box.bottom);
    }
  });
});
