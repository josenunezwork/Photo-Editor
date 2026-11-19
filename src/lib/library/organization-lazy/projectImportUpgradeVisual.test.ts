import { describe, expect, it } from 'vitest';
import {
  compareUpgradeGreyPatches,
  patchesLookDifferent,
  rgbaToGreyPatch,
  UPGRADE_VISUAL_PATCH_EDGE,
  UPGRADE_VISUAL_SIMILARITY_THRESHOLD,
} from './projectImportUpgradeVisual';

function makeProductPatch(
  boxLeft: number,
  boxRight: number,
  boxTop: number,
  boxBottom: number,
  opts: {
    edge?: number;
    bg?: number;
    fg?: number;
    stripe?: number;
    leftTextBlock?: boolean;
  } = {},
): Float32Array {
  const edge = opts.edge ?? UPGRADE_VISUAL_PATCH_EDGE;
  const bg = opts.bg ?? 250;
  const fg = opts.fg ?? 120;
  const stripe = opts.stripe ?? 80;
  const out = new Float32Array(edge * edge);
  for (let y = 0; y < edge; y += 1) {
    for (let x = 0; x < edge; x += 1) {
      let value = bg;
      if (x >= boxLeft && x <= boxRight && y >= boxTop && y <= boxBottom) {
        value = (y % 4 === 0) ? stripe : fg;
      }
      if (opts.leftTextBlock && x >= 1 && x <= 7 && y >= 4 && y <= 18 && (y % 2 === 0)) {
        value = 110;
      }
      out[y * edge + x] = value;
    }
  }
  return out;
}

describe('projectImportUpgradeVisual', () => {
  it('scores identical and ~9%-shifted product patches above threshold', () => {
    const base = makeProductPatch(7, 16, 2, 21);
    // ~9% shift on a 24x24 grid is 2 pixels left.
    const shifted = makeProductPatch(5, 14, 2, 21);
    expect(compareUpgradeGreyPatches(base, base)).toBeGreaterThan(0.999);
    expect(compareUpgradeGreyPatches(base, shifted)).toBeGreaterThanOrEqual(UPGRADE_VISUAL_SIMILARITY_THRESHOLD);
    expect(patchesLookDifferent(base, shifted)).toBe(false);
  });

  it('tolerates global contrast/exposure edits on the same picture', () => {
    const base = makeProductPatch(6, 17, 2, 21, { bg: 245, fg: 130, stripe: 90 });
    const vivid = makeProductPatch(6, 17, 2, 21, { bg: 255, fg: 100, stripe: 50 });
    expect(patchesLookDifferent(base, vivid)).toBe(false);
  });

  it('flags a hard-shifted picture with overlay text or an unrelated layout as looking different', () => {
    const clean = makeProductPatch(5, 15, 2, 21);
    const hardRightWithOverlayText = makeProductPatch(11, 21, 2, 21, { leftTextBlock: true });
    const unrelatedWideStrip = makeProductPatch(1, 22, 10, 14);

    expect(compareUpgradeGreyPatches(clean, hardRightWithOverlayText)).toBeLessThan(UPGRADE_VISUAL_SIMILARITY_THRESHOLD);
    expect(patchesLookDifferent(clean, hardRightWithOverlayText)).toBe(true);
    expect(compareUpgradeGreyPatches(clean, unrelatedWideStrip)).toBeLessThan(UPGRADE_VISUAL_SIMILARITY_THRESHOLD);
    expect(patchesLookDifferent(clean, unrelatedWideStrip)).toBe(true);
  });

  it('distinguishes flat solid images of different brightness while accepting identical flats', () => {
    const light = new Float32Array(UPGRADE_VISUAL_PATCH_EDGE * UPGRADE_VISUAL_PATCH_EDGE).fill(240);
    const dark = new Float32Array(UPGRADE_VISUAL_PATCH_EDGE * UPGRADE_VISUAL_PATCH_EDGE).fill(40);
    expect(patchesLookDifferent(light, light)).toBe(false);
    expect(patchesLookDifferent(light, dark)).toBe(true);
  });

  it('converts RGBA buffers into a normalised 24x24 grey square', () => {
    const rgba = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i += 1) {
      rgba[i * 4] = i < 8 ? 200 : 50;
      rgba[i * 4 + 1] = i < 8 ? 200 : 50;
      rgba[i * 4 + 2] = i < 8 ? 200 : 50;
      rgba[i * 4 + 3] = 255;
    }
    const patch = rgbaToGreyPatch(rgba, 4, 4, 24);
    expect(patch).toHaveLength(24 * 24);
    expect(patch[0]).toBeGreaterThan(180);
    expect(patch[24 * 24 - 1]).toBeLessThan(70);
  });
});
