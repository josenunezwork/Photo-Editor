import { describe, expect, it } from 'vitest';

import {
  FUSION_WEIGHT_EPSILON,
  FUSION_WELL_EXPOSED_SIGMA,
  exposureFusionWeights,
  fuseExposures,
} from './exposureFusion';
import { MergeInputError } from './imagePyramid';
import type { CarveImage } from '@/lib/seamCarving';

const WIDTH = 64;
const HEIGHT = 64;

function makeImage(
  fill: (x: number, y: number) => readonly [number, number, number, number],
  width = WIDTH,
  height = HEIGHT,
): CarveImage {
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

function sampleRgb(image: CarveImage, x: number, y: number): [number, number, number] {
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
    const transparentPatch = (base: CarveImage): CarveImage => {
      const copy: CarveImage = { width: base.width, height: base.height, data: new Uint8ClampedArray(base.data) };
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
});
