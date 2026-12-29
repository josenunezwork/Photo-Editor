import { describe, expect, it } from 'vitest';

import { pickMiddleExposureIndex } from '@/lib/align/photoAlign';

import {
  FUSION_WEIGHT_EPSILON,
  FUSION_WELL_EXPOSED_SIGMA,
  exposureFusionWeights,
  fuseExposures,
  selectMiddleExposureIndex,
} from './exposureFusion';
import { MergeInputError } from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

const WIDTH = 64;
const HEIGHT = 64;

function makeImage(
  fill: (x: number, y: number) => readonly [number, number, number, number],
  width = WIDTH,
  height = HEIGHT,
): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * width + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }

  return { width, height, data };
}

function sampleRgb(image: RgbaImage, x: number, y: number): [number, number, number] {
  const i = (y * image.width + x) * 4;
  return [image.data[i], image.data[i + 1], image.data[i + 2]];
}

/** Deterministic per-pixel texture so contrast has something to find. */
function texture(x: number, y: number): number {
  return (x * 5 + y * 3) % 24;
}

// A two-region scene, photographed at two exposures. The left half is bright in the
// world, the right half is dark, and neither exposure captures both: the long exposure
// clips the left to pure white, the short exposure crushes the right to black.
const LONG_EXPOSURE = makeImage((x, y) => (
  x < 32
    ? [255, 255, 255, 255]
    : [150 + texture(x, y), 130 + texture(x, y), 105 + texture(x, y), 255]
));
const SHORT_EXPOSURE = makeImage((x, y) => (
  x < 32
    ? [120 + texture(x, y), 100 + texture(x, y), 80 + texture(x, y), 255]
    : [2, 2, 2, 255]
));
const FLAT_MID = makeImage(() => [128, 128, 128, 255]);

describe('exposureFusionWeights', () => {
  it('peaks at mid-grey and falls off toward both clipping points', () => {
    const weightAt = (value: number): number => (
      exposureFusionWeights(makeImage(() => [value, value, value, 255], 8, 8))[20]
    );

    expect(FUSION_WELL_EXPOSED_SIGMA).toBe(0.2);
    expect(weightAt(128)).toBeGreaterThan(weightAt(200));
    expect(weightAt(200)).toBeGreaterThan(weightAt(255));
    expect(weightAt(128)).toBeGreaterThan(weightAt(55));
    expect(weightAt(55)).toBeGreaterThan(weightAt(0));
  });

  it('prefers a saturated pixel over a grey one at the same brightness', () => {
    const grey = exposureFusionWeights(makeImage(() => [128, 128, 128, 255], 8, 8))[20];
    const colored = exposureFusionWeights(makeImage(() => [160, 128, 96, 255], 8, 8))[20];

    expect(colored).toBeGreaterThan(grey);
  });

  it('prefers a textured region over a flat one at the same exposure', () => {
    // Both sampled pixels are RGB 148, so saturation and well-exposedness are identical
    // and the only term left to explain a difference is contrast.
    const flat = exposureFusionWeights(makeImage(() => [148, 148, 148, 255]))[20 * WIDTH + 20];
    const detailed = exposureFusionWeights(makeImage((x, y) => (
      (x + y) % 2 === 0 ? [148, 148, 148, 255] : [108, 108, 108, 255]
    )))[20 * WIDTH + 20];

    expect(detailed).toBeGreaterThan(flat);
  });

  it('zeroes the weight of a transparent pixel and keeps a positive floor otherwise', () => {
    const opaque = exposureFusionWeights(makeImage(() => [128, 128, 128, 255], 8, 8));
    const transparent = exposureFusionWeights(makeImage(() => [128, 128, 128, 0], 8, 8));

    expect(transparent[20]).toBe(0);
    // A flat grey has zero contrast and zero saturation; epsilon keeps it alive anyway.
    expect(opaque[20]).toBeGreaterThan(0);
    expect(opaque[20]).toBeLessThan(FUSION_WEIGHT_EPSILON * 2);
  });
});

describe('fuseExposures', () => {
  const fused = fuseExposures([LONG_EXPOSURE, SHORT_EXPOSURE, FLAT_MID]);

  it('recovers detail in the region every-but-one input clipped', () => {
    // Left half: the long exposure is pure white here, so a naive average would still be
    // washed out. Fusion must land near the short exposure, which is the only input that
    // holds detail.
    for (const [x, y] of [[4, 8], [8, 8], [16, 40]] as const) {
      const [r, g, b] = sampleRgb(fused, x, y);
      const [sr, sg, sb] = sampleRgb(SHORT_EXPOSURE, x, y);

      expect(r, `fused red at ${x},${y}`).toBeLessThan(200);
      expect(Math.abs(r - sr)).toBeLessThan(40);
      expect(Math.abs(g - sg)).toBeLessThan(40);
      expect(Math.abs(b - sb)).toBeLessThan(40);
    }
  });

  it('recovers detail in the region the other input crushed', () => {
    // Right half: the short exposure is near black; fusion must follow the long exposure.
    // Sampled away from the x = 32 seam on purpose: multiband blending mixes the coarsest
    // band across a large spatial extent, so a synthetic razor-edged exposure split does
    // bleed near the boundary. That is the property that removes seams, not a defect.
    for (const [x, y] of [[52, 20], [56, 40], [60, 60]] as const) {
      const [r, g, b] = sampleRgb(fused, x, y);
      const [lr, lg, lb] = sampleRgb(LONG_EXPOSURE, x, y);

      expect(r, `fused red at ${x},${y}`).toBeGreaterThan(60);
      expect(Math.abs(r - lr)).toBeLessThan(40);
      expect(Math.abs(g - lg)).toBeLessThan(40);
      expect(Math.abs(b - lb)).toBeLessThan(40);
    }
  });

  it('keeps the local texture rather than flattening to the mid-grey input', () => {
    const row: number[] = [];
    for (let x = 4; x < 28; x += 1) {
      row.push(sampleRgb(fused, x, 20)[0]);
    }

    expect(Math.max(...row) - Math.min(...row)).toBeGreaterThan(4);
  });

  it('is fully opaque for opaque inputs and transparent where all inputs are', () => {
    const transparentPatch = (base: RgbaImage): RgbaImage => {
      const copy: RgbaImage = { width: base.width, height: base.height, data: new Uint8ClampedArray(base.data) };
      for (let y = 0; y < 8; y += 1) {
        for (let x = 0; x < 8; x += 1) {
          copy.data[(y * copy.width + x) * 4 + 3] = 0;
        }
      }
      return copy;
    };

    expect(fused.data[3]).toBe(255);

    const withHole = fuseExposures([transparentPatch(LONG_EXPOSURE), transparentPatch(SHORT_EXPOSURE)]);
    expect(Array.from(withHole.data.slice(0, 4))).toEqual([0, 0, 0, 0]);
    expect(withHole.data[(20 * WIDTH + 20) * 4 + 3]).toBe(255);
  });

  it('is deterministic', () => {
    const again = fuseExposures([LONG_EXPOSURE, SHORT_EXPOSURE, FLAT_MID]);
    expect(Array.from(again.data)).toEqual(Array.from(fused.data));
  });

  it('enforces the 2..8 input bound', () => {
    expect(() => fuseExposures([LONG_EXPOSURE])).toThrow(MergeInputError);
    expect(() => fuseExposures(Array.from({ length: 9 }, () => FLAT_MID))).toThrow(MergeInputError);
    expect(() => fuseExposures(Array.from({ length: 8 }, () => FLAT_MID))).not.toThrow();
  });

  it('keeps unclipped highlights natural and rejects moving ghosts in a 3-exposure bracket', () => {
    const w = 96;
    const h = 64;
    const linToSrgb = (v: number) => {
      const c = Math.max(0, Math.min(1, v));
      const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
      return Math.round(s * 255);
    };
    const renderBracket = (evGain: number, moverX: number | null): RgbaImage => makeImage((x, y) => {
      // Top band: bright unclipped sky (lin ~0.58); middle/bottom: shaded room + midtone wall (lin ~0.04..0.16).
      let r = y < 22 ? 0.56 : y < 44 ? 0.14 + (x / w) * 0.04 : 0.045;
      let g = y < 22 ? 0.60 : y < 44 ? 0.13 + (y / h) * 0.02 : 0.040;
      let b = y < 22 ? 0.68 : y < 44 ? 0.12 : 0.036;
      if (moverX !== null && x >= moverX && x < moverX + 14 && y >= 24 && y < 42) {
        r = 0.85; g = 0.06; b = 0.05;
      }
      return [linToSrgb(r * evGain), linToSrgb(g * evGain), linToSrgb(b * evGain), 255];
    }, w, h);

    // -2 EV (mover shifted right), 0 EV (mover at x=20), +2 EV (mover shifted left).
    const dark = renderBracket(0.25, 56);
    const mid = renderBracket(1.0, 20);
    const bright = renderBracket(4.0, 76);
    const out = fuseExposures([dark, mid, bright]);

    // Unclipped sky stays bright (not pulled down to muddy gray).
    const [skyR, skyG, skyB] = sampleRgb(out, 48, 10);
    expect(skyB).toBeGreaterThan(190);
    expect(skyG).toBeGreaterThan(175);
    expect(skyR).toBeGreaterThan(165);

    // Where the red mover only appeared in -2 EV (x=63, y=33) or +2 EV (x=82, y=33),
    // the result matches the midtone wall with no red ghost.
    const [ghostLowR, ghostLowG] = sampleRgb(out, 63, 33);
    const [ghostHighR, ghostHighG] = sampleRgb(out, 82, 33);
    expect(ghostLowR - ghostLowG).toBeLessThan(28);
    expect(ghostHighR - ghostHighG).toBeLessThan(28);
  });

  it('normalizes 2-shot exposure brackets to the midpoint exposure and matches alignment reference order', () => {
    const w = 64;
    const h = 48;
    const linToSrgb = (v: number) => {
      const c = Math.max(0, Math.min(1, v));
      const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
      return Math.round(s * 255);
    };
    // True midtone scene (lin ~0.23 -> sRGB ~132) shot at -1 EV (~95) and +1 EV (~181).
    const render = (gain: number): RgbaImage => makeImage((x, y) => {
      const base = 0.21 + ((x / w) * 0.04) + ((y / h) * 0.02);
      return [linToSrgb(base * gain), linToSrgb(base * 0.96 * gain), linToSrgb(base * 0.92 * gain), 255];
    }, w, h);
    const dark = render(0.5);
    const bright = render(2.0);

    // Alignment and fusion must agree on the darker highlight-safe anchor regardless of stack order.
    expect(pickMiddleExposureIndex([dark, bright])).toBe(0);
    expect(selectMiddleExposureIndex([dark, bright])).toBe(0);
    expect(pickMiddleExposureIndex([bright, dark])).toBe(1);
    expect(selectMiddleExposureIndex([bright, dark])).toBe(1);

    const fused = fuseExposures([dark, bright]);
    const [r, g, b] = sampleRgb(fused, 32, 24);
    const trueMid = render(1.0);
    const [tr, tg, tb] = sampleRgb(trueMid, 32, 24);
    expect(Math.abs(r - tr)).toBeLessThanOrEqual(8);
    expect(Math.abs(g - tg)).toBeLessThanOrEqual(8);
    expect(Math.abs(b - tb)).toBeLessThanOrEqual(8);
  });

  it('keeps clipped bright sky white when a dark mover in -2 EV is ghost-rejected', () => {
    const w = 96;
    const h = 64;
    const linToSrgb = (v: number) => {
      const c = Math.max(0, Math.min(1, v));
      const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
      return Math.round(s * 255);
    };
    const render = (evGain: number, hasDarkSkyMover: boolean): RgbaImage => makeImage((x, y) => {
      // Top half: very bright sky (lin = 3.5 -> clipped 255 in 0 EV & +2 EV, ~241 in -2 EV).
      // Bottom half: midtone ground so bracket gain ratios measure cleanly.
      let r = y < 32 ? 3.5 : 0.14 + (x / w) * 0.04;
      let g = y < 32 ? 3.5 : 0.13 + (y / h) * 0.02;
      let b = y < 32 ? 3.5 : 0.12;
      if (hasDarkSkyMover && x >= 36 && x < 60 && y >= 8 && y < 24) {
        r = 0.08; g = 0.06; b = 0.05;
      }
      return [linToSrgb(r * evGain), linToSrgb(g * evGain), linToSrgb(b * evGain), 255];
    }, w, h);

    const out = fuseExposures([render(0.25, true), render(1.0, false), render(4.0, false)]);
    const [cleanSkyR] = sampleRgb(out, 12, 16);
    const [moverSpotR, moverSpotG, moverSpotB] = sampleRgb(out, 48, 16);
    expect(cleanSkyR).toBeGreaterThanOrEqual(250);
    // Clipped fallback must sit at the white highlight ceiling, never compressed into a gray cutout.
    expect(moverSpotR).toBeGreaterThanOrEqual(250);
    expect(moverSpotG).toBeGreaterThanOrEqual(250);
    expect(moverSpotB).toBeGreaterThanOrEqual(250);
  });

  it('scales shadow lift and highlight roll-off monotonically from natural (0) to strong (1)', () => {
    const w = 96;
    const h = 64;
    const linToSrgb = (v: number) => {
      const c = Math.max(0, Math.min(1, v));
      const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
      return Math.round(s * 255);
    };
    const render = (gain: number): RgbaImage => makeImage((x, y) => {
      // Specular sun peak (lin 3.2), bright window (lin 1.15), midtone wall (lin 0.2), deep shadow (lin 0.035).
      const lum = y < 4 ? 3.2 : y < 22 ? 1.15 : y < 44 ? 0.18 + (x / w) * 0.05 : 0.035;
      return [linToSrgb(lum * gain), linToSrgb(lum * 0.98 * gain), linToSrgb(lum * 0.95 * gain), 255];
    }, w, h);

    const stack = [render(0.25), render(1.0), render(4.0)];
    const natural = fuseExposures(stack, { strength: 0 });
    const strong = fuseExposures(stack, { strength: 1 });

    const [natShadow] = sampleRgb(natural, 48, 54);
    const [strShadow] = sampleRgb(strong, 48, 54);
    const [natHigh] = sampleRgb(natural, 48, 12);
    const [strHigh] = sampleRgb(strong, 48, 12);
    // Strong opens deep shadows further and rolls bright highlights further into readable tones.
    expect(strShadow).toBeGreaterThan(natShadow + 4);
    expect(strHigh).toBeLessThan(natHigh);
    expect(strHigh).toBeGreaterThan(175);
  });

  it('applies monotonic tone balance on small-EV stacks that fall back to Mertens blending', () => {
    const w = 64;
    const h = 48;
    const linToSrgb = (v: number) => {
      const c = Math.max(0, Math.min(1, v));
      const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
      return Math.round(s * 255);
    };
    // ±0.2 EV spread (< 0.45 EV threshold): uses Mertens fallback.
    const render = (gain: number): RgbaImage => makeImage((x, y) => {
      const lum = y < 16 ? 0.82 : y < 32 ? 0.25 + (x / w) * 0.05 : 0.04;
      return [linToSrgb(lum * gain), linToSrgb(lum * 0.96 * gain), linToSrgb(lum * 0.92 * gain), 255];
    }, w, h);
    const smallEv = [render(0.87), render(1.0), render(1.15)];
    const def = fuseExposures(smallEv);
    const mid = fuseExposures(smallEv, { strength: 0.35 });
    const nat = fuseExposures(smallEv, { strength: 0 });
    const strong = fuseExposures(smallEv, { strength: 1 });

    expect(Array.from(mid.data)).toEqual(Array.from(def.data));
    // Strong lifts shadows and compresses highlights relative to default and natural.
    expect(sampleRgb(strong, 32, 40)[0]).toBeGreaterThan(sampleRgb(def, 32, 40)[0] + 4);
    expect(sampleRgb(strong, 32, 8)[0]).toBeLessThan(sampleRgb(def, 32, 8)[0] - 2);
    // Natural shifts distinctly from Strong.
    let diff = 0;
    for (let i = 0; i < nat.data.length; i += 4) diff += Math.abs(strong.data[i]! - nat.data[i]!);
    expect(diff).toBeGreaterThan(2000);
  });

  it('recovers warm clipped sky right up to a dark mountain edge without a white coarse-grid halo', () => {
    const w = 128;
    const h = 96;
    const linToSrgb = (v: number) => {
      const c = Math.max(0, Math.min(1, v));
      const s = c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
      return Math.round(s * 255);
    };
    // Diagonal dark ridge (lin 0.04) meeting a bright warm sky (lin R=2.4, G=2.0, B=1.5 -> clipped in 0 EV,
    // unclipped in -2 EV), plus a midtone lake at bottom so bracket gain ratios measure cleanly.
    const render = (gain: number): RgbaImage => makeImage((x, y) => {
      if (y >= 64) {
        const m = 0.14 + (x / w) * 0.05;
        return [linToSrgb(m * gain), linToSrgb(m * 0.98 * gain), linToSrgb(m * 0.95 * gain), 255];
      }
      const isMountain = x > y + 28;
      const r = isMountain ? 0.04 : 2.4;
      const g = isMountain ? 0.04 : 2.0;
      const b = isMountain ? 0.05 : 1.5;
      return [linToSrgb(r * gain), linToSrgb(g * gain), linToSrgb(b * gain), 255];
    }, w, h);

    const out = fuseExposures([render(0.25), render(1.0), render(4.0)], { strength: 0.35 });
    // Sky pixel 3 px beside the mountain ridge must match deep sky tone (not a blown-white 255 halo).
    const [deepR, deepG, deepB] = sampleRgb(out, 12, 30);
    const [nearR, nearG, nearB] = sampleRgb(out, 55, 30);
    expect(Math.abs(nearR - deepR)).toBeLessThanOrEqual(4);
    expect(Math.abs(nearG - deepG)).toBeLessThanOrEqual(4);
    expect(Math.abs(nearB - deepB)).toBeLessThanOrEqual(4);
  });
});
