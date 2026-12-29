import { describe, expect, it } from 'vitest';

import {
  patchesLookDifferent,
  rgbaToVisualPatch,
  UPGRADE_VISUAL_COLOR_LIMIT,
  UPGRADE_VISUAL_PATCH_EDGE as EDGE,
  visualPatchColorDistance,
} from './projectImportUpgradeVisual';

/** A product in the middle of a light ground. */
function picture(product: readonly [number, number, number], light = 1): Float32Array {
  const rgba = new Uint8ClampedArray(EDGE * EDGE * 4);
  for (let y = 0; y < EDGE; y += 1) {
    for (let x = 0; x < EDGE; x += 1) {
      const isProduct = x > 6 && x < 18 && y > 5 && y < 20;
      const color = isProduct ? product : [225, 225, 225];
      rgba.set([color[0]! * light, color[1]! * light, color[2]! * light, 255], (y * EDGE + x) * 4);
    }
  }
  return rgbaToVisualPatch(rgba, EDGE, EDGE);
}

describe('the color of two pictures', () => {
  it('tells the same picture in another color apart, which the similarity alone lets pass', () => {
    const gray = picture([70, 70, 70]);
    const green = picture([20, 100, 40]);
    expect(patchesLookDifferent(gray, green)).toBe(false);
    expect(visualPatchColorDistance(gray, green)).toBeGreaterThan(UPGRADE_VISUAL_COLOR_LIMIT);
  });

  it('takes a darker shot for the same color', () => {
    const shot = picture([150, 70, 40]);
    expect(visualPatchColorDistance(shot, picture([150, 70, 40], 0.85))).toBeLessThan(UPGRADE_VISUAL_COLOR_LIMIT);
    expect(visualPatchColorDistance(shot, shot)).toBe(0);
  });
});
