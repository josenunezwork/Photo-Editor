import { describe, expect, it } from 'vitest';
import {
  compareUpgradeVisualPatches,
  patchesLookDifferent,
  rgbaToVisualPatch,
  UPGRADE_VISUAL_PATCH_CHANNELS,
  UPGRADE_VISUAL_PATCH_EDGE,
  UPGRADE_VISUAL_SIMILARITY_THRESHOLD,
} from './projectImportUpgradeVisual';

type Rgba = readonly [number, number, number, number];

function makeProductPatch(
  boxLeft: number,
  boxRight: number,
  boxTop: number,
  boxBottom: number,
  opts: {
    edge?: number;
    bg?: Rgba;
    fg?: Rgba;
    stripe?: Rgba;
    leftTextBlock?: boolean;
  } = {},
): Float32Array {
  const edge = opts.edge ?? UPGRADE_VISUAL_PATCH_EDGE;
  const bg = opts.bg ?? [250, 250, 250, 255];
  const fg = opts.fg ?? [120, 120, 120, 255];
  const stripe = opts.stripe ?? [80, 80, 80, 255];
  const rgba = new Uint8Array(edge * edge * 4);
  for (let y = 0; y < edge; y += 1) {
    for (let x = 0; x < edge; x += 1) {
      let color = bg;
      if (x >= boxLeft && x <= boxRight && y >= boxTop && y <= boxBottom) {
        color = (y % 4 === 0) ? stripe : fg;
      }
      if (opts.leftTextBlock && x >= 1 && x <= 7 && y >= 4 && y <= 18 && (y % 2 === 0)) {
        color = [110, 110, 110, 255];
      }
      const o = (y * edge + x) * 4;
      rgba[o] = color[0];
      rgba[o + 1] = color[1];
      rgba[o + 2] = color[2];
      rgba[o + 3] = color[3];
    }
  }
  return rgbaToVisualPatch(rgba, edge, edge, edge);
}

function makeSolidPatch(r: number, g: number, b: number, a: number): Float32Array {
  const rgba = new Uint8Array(4 * 4 * 4);
  for (let i = 0; i < 16; i += 1) {
    rgba[i * 4] = r;
    rgba[i * 4 + 1] = g;
    rgba[i * 4 + 2] = b;
    rgba[i * 4 + 3] = a;
  }
  return rgbaToVisualPatch(rgba, 4, 4, UPGRADE_VISUAL_PATCH_EDGE);
}

describe('projectImportUpgradeVisual', () => {
  it('scores identical and ~9%-shifted product patches above threshold', () => {
    const base = makeProductPatch(7, 16, 2, 21);
    // ~9% shift on a 24x24 grid is 2 pixels left.
    const shifted = makeProductPatch(5, 14, 2, 21);
    expect(compareUpgradeVisualPatches(base, base)).toBeGreaterThan(0.999);
    expect(compareUpgradeVisualPatches(base, shifted)).toBeGreaterThanOrEqual(UPGRADE_VISUAL_SIMILARITY_THRESHOLD);
    expect(patchesLookDifferent(base, shifted)).toBe(false);
  });

  it('tolerates modest contrast/exposure edits on the same picture', () => {
    const base = makeProductPatch(6, 17, 2, 21, {
      bg: [245, 245, 245, 255],
      fg: [130, 130, 130, 255],
      stripe: [90, 90, 90, 255],
    });
    const vivid = makeProductPatch(6, 17, 2, 21, {
      bg: [255, 255, 255, 255],
      fg: [105, 105, 105, 255],
      stripe: [65, 65, 65, 255],
    });
    expect(patchesLookDifferent(base, vivid)).toBe(false);
  });

  it('flags a hard-shifted picture with overlay text or an unrelated layout as looking different', () => {
    const clean = makeProductPatch(5, 15, 2, 21);
    const hardRightWithOverlayText = makeProductPatch(11, 21, 2, 21, { leftTextBlock: true });
    const unrelatedWideStrip = makeProductPatch(1, 22, 10, 14);

    expect(compareUpgradeVisualPatches(clean, hardRightWithOverlayText)).toBeLessThan(UPGRADE_VISUAL_SIMILARITY_THRESHOLD);
    expect(patchesLookDifferent(clean, hardRightWithOverlayText)).toBe(true);
    expect(compareUpgradeVisualPatches(clean, unrelatedWideStrip)).toBeLessThan(UPGRADE_VISUAL_SIMILARITY_THRESHOLD);
    expect(patchesLookDifferent(clean, unrelatedWideStrip)).toBe(true);
  });

  it('sees colour and transparency: distinguishes red vs green, colour-swapped products, and transparent vs opaque white or black', () => {
    const red = makeSolidPatch(255, 0, 0, 255);
    const green = makeSolidPatch(0, 255, 0, 255);
    const equalLumaGreen = makeSolidPatch(0, 76, 0, 255);
    const transparent = makeSolidPatch(0, 0, 0, 0);
    const transparentNoisyRgb = makeSolidPatch(255, 128, 64, 0);
    const opaqueWhite = makeSolidPatch(255, 255, 255, 255);
    const opaqueBlack = makeSolidPatch(0, 0, 0, 255);

    expect(compareUpgradeVisualPatches(red, red)).toBeGreaterThan(0.999);
    expect(compareUpgradeVisualPatches(transparent, transparentNoisyRgb)).toBeGreaterThan(0.999);

    expect(compareUpgradeVisualPatches(red, green)).toBeLessThan(0.2);
    expect(patchesLookDifferent(red, green)).toBe(true);
    expect(patchesLookDifferent(red, equalLumaGreen)).toBe(true);

    expect(compareUpgradeVisualPatches(transparent, opaqueWhite)).toBeLessThan(0.01);
    expect(patchesLookDifferent(transparent, opaqueWhite)).toBe(true);
    expect(compareUpgradeVisualPatches(transparent, opaqueBlack)).toBeLessThan(0.3);
    expect(patchesLookDifferent(transparent, opaqueBlack)).toBe(true);

    // Same-shape product in different colours or white background vs transparent cutout must look different.
    const redProduct = makeProductPatch(6, 17, 2, 21, { fg: [210, 40, 40, 255], stripe: [160, 20, 20, 255] });
    const blueProduct = makeProductPatch(6, 17, 2, 21, { fg: [40, 60, 210, 255], stripe: [20, 30, 160, 255] });
    const cutoutProduct = makeProductPatch(6, 17, 2, 21, { bg: [0, 0, 0, 0], fg: [120, 120, 120, 255], stripe: [80, 80, 80, 255] });
    const whiteBgProduct = makeProductPatch(6, 17, 2, 21, { bg: [255, 255, 255, 255], fg: [120, 120, 120, 255], stripe: [80, 80, 80, 255] });

    expect(patchesLookDifferent(redProduct, blueProduct)).toBe(true);
    expect(patchesLookDifferent(whiteBgProduct, cutoutProduct)).toBe(true);
  });

  it('converts RGBA buffers into a normalised 24x24 4-channel premultiplied RGBA square', () => {
    const rgba = new Uint8Array(4 * 4 * 4);
    for (let i = 0; i < 16; i += 1) {
      rgba[i * 4] = i < 8 ? 200 : 50;
      rgba[i * 4 + 1] = i < 8 ? 100 : 180;
      rgba[i * 4 + 2] = 40;
      rgba[i * 4 + 3] = i < 8 ? 255 : 128;
    }
    const patch = rgbaToVisualPatch(rgba, 4, 4, 24);
    expect(patch).toHaveLength(24 * 24 * UPGRADE_VISUAL_PATCH_CHANNELS);
    expect(patch[0]).toBeGreaterThan(180);
    expect(patch[3]).toBeCloseTo(255, 0);
    const last = (24 * 24 - 1) * UPGRADE_VISUAL_PATCH_CHANNELS;
    expect(patch[last + 3]).toBeCloseTo(128, 0);
    // Premultiplied green on half-alpha pixel is ~180 * (128/255) ≈ 90.
    expect(patch[last + 1]).toBeGreaterThan(80);
    expect(patch[last + 1]).toBeLessThan(100);
  });
});
