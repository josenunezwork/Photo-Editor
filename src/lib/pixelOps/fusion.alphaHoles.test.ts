import { describe, expect, it } from 'vitest';

import { exposureFusionWeights, fuseExposures } from './exposureFusion';
import { focusStack, focusStackWeights } from './focusStack';
import { fillHiddenPlane, lumaPlane, visibleLumaPlane } from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

// Alignment shifts a frame and leaves fully transparent (0,0,0,0) columns. Those hidden
// pixels must not act as a hard step in the sharpness/contrast measures, and their RGB
// must not reach the merged output.

const WIDTH = 64;
const HEIGHT = 64;
const HOLE = 16;

function makeImage(fill: (x: number, y: number) => readonly [number, number, number, number]): RgbaImage {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);

  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const i = (y * WIDTH + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = a;
    }
  }

  return { width: WIDTH, height: HEIGHT, data };
}

/** Same scene as focusStack.test.ts: a 4 px checker vs. its defocused ramp. */
function checker(x: number, y: number): number {
  return (Math.floor(x / 4) + Math.floor(y / 4)) % 2 === 0 ? 40 : 210;
}

function defocused(x: number, y: number): number {
  return 125 + 8 * Math.sin(x / 9) * Math.cos(y / 11);
}

/** FRONT (sharp on the left) with its left strip cut away to `hidden` RGB at alpha 0. */
function holedFront(hidden: number): RgbaImage {
  return makeImage((x, y) => {
    if (x < HOLE) return [hidden, hidden, hidden, 0];
    const value = x < 32 ? checker(x, y) : defocused(x, y);
    return [value, value, value, 255];
  });
}

const BACK = makeImage((x, y) => {
  const value = x < 32 ? defocused(x, y) : checker(x, y);
  return [value, value, value, 255];
});

function texture(x: number, y: number): number {
  return (x * 5 + y * 3) % 24;
}

/** A mid-grey textured exposure, optionally with a hidden left strip. */
function exposure(offset: number, hidden: number | null): RgbaImage {
  return makeImage((x, y) => {
    if (hidden !== null && x < HOLE) return [hidden, hidden, hidden, 0];
    const v = offset + texture(x, y);
    return [v + 10, v, v - 10, 255];
  });
}

describe('fillHiddenPlane', () => {
  it('returns the plane unchanged when nothing is hidden', () => {
    const image = BACK;
    const luma = lumaPlane(image);
    expect(Array.from(visibleLumaPlane(image).data)).toEqual(Array.from(luma.data));
  });

  it('keeps visible values exactly and ignores hidden ones', () => {
    const a = visibleLumaPlane(holedFront(0)).data;
    const b = visibleLumaPlane(holedFront(255)).data;
    const raw = lumaPlane(holedFront(0)).data;

    expect(Array.from(a)).toEqual(Array.from(b));
    for (let y = 0; y < HEIGHT; y += 1) {
      for (let x = HOLE; x < WIDTH; x += 1) {
        expect(a[y * WIDTH + x]).toBe(raw[y * WIDTH + x]);
      }
    }
    // The filled strip sits near the visible average, not at black.
    expect(a[32 * WIDTH + HOLE - 1]).toBeGreaterThan(0.25);
  });

  it('returns zeros when every pixel is hidden', () => {
    const plane = { width: 4, height: 4, data: new Float32Array(16).fill(0.7) };
    const filled = fillHiddenPlane(plane, new Uint8Array(16));
    expect(Array.from(filled.data)).toEqual(new Array<number>(16).fill(0));
  });
});

describe('focus stack next to an alignment hole', () => {
  const holed = holedFront(0);
  const weights = focusStackWeights([holed, BACK]);
  const merged = focusStack([holed, BACK]);

  // Measured on this scene (whole 64-row column): before the fix the in-focus frame's share
  // fell to 0.61 / 0.76 and the mean error was 37 / 33 levels at 2 / 4 px; after it, share
  // >= 0.99 and mean error 10.9 / 5.1. What remains is the ordinary multiresolution seam
  // transition (the other frame must take over inside the hole), not the hole's step.
  it.each([2, 4])('the in-focus frame keeps the pixels %i px from the hole', (distance) => {
    const x = HOLE - 1 + distance;
    let error = 0;

    for (let y = 0; y < HEIGHT; y += 1) {
      const p = y * WIDTH + x;
      const total = weights[0][p] + weights[1][p];
      expect(weights[0][p] / total).toBeGreaterThan(0.9);
      error += Math.abs(merged.data[p * 4] - holed.data[p * 4]);
    }

    expect(error / HEIGHT).toBeLessThanOrEqual(12);
  });

  it('is byte-identical whatever RGB hides under the hole', () => {
    expect(Array.from(focusStack([holedFront(255), BACK]).data)).toEqual(Array.from(merged.data));
  });
});

describe('exposure fusion next to an alignment hole', () => {
  it('the seam does not take over the holed frame weight', () => {
    const weights = exposureFusionWeights(exposure(110, 0));
    let seam = 0;
    let interior = 0;

    for (let y = 0; y < HEIGHT; y += 1) {
      seam += weights[y * WIDTH + HOLE];
      interior += weights[y * WIDTH + 40];
    }

    expect(seam).toBeLessThanOrEqual(interior * 2);
  });

  it('is byte-identical whatever RGB hides under the hole', () => {
    const dark = fuseExposures([exposure(110, 0), exposure(140, null)]);
    const light = fuseExposures([exposure(110, 255), exposure(140, null)]);
    expect(Array.from(light.data)).toEqual(Array.from(dark.data));
  });
});
