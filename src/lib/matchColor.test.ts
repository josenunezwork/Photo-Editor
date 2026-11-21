import { describe, expect, it } from 'vitest';

import { labStats, matchColor, meanRgb, createMatchColorCube, type ColorImage } from './matchColor';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { sampleLut3d } from '@/lib/pixelOps/lut3d';
import { createLutAsset } from '@/model/LutAsset';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): ColorImage {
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

function lumaStd(img: ColorImage): number {
  const n = img.width * img.height;
  let s = 0;
  const ys: number[] = [];
  for (let i = 0; i < n; i += 1) {
    const y = 0.2126 * img.data[i * 4] + 0.7152 * img.data[i * 4 + 1] + 0.0722 * img.data[i * 4 + 2];
    ys.push(y);
    s += y;
  }
  const m = s / n;
  let v = 0;
  for (const y of ys) v += (y - m) ** 2;
  return Math.sqrt(v / n);
}

describe('matchColor', () => {
  it('uses the chosen reference in the editable linear-domain color transfer', async () => {
    const target = makeImage(8, 8, (x, y) => [85 + x * 9, 92 + y * 8, 105 + x * 7, 255]);
    const warm = makeImage(8, 8, (x, y) => [130 + x * 9, 94 + y * 8, 65 + x * 7, 255]);
    const cool = makeImage(8, 8, (x, y) => [72 + x * 9, 94 + y * 8, 145 + x * 7, 255]);
    const input = [target.data[0], target.data[1], target.data[2]].map(value => srgbToLinearChannel(value / 255)) as [number, number, number];
    for (const [name, reference] of [['Warm', warm], ['Cool', cool]] as const) {
      const asset = await createLutAsset(name, createMatchColorCube(target, reference, name));
      const output = sampleLut3d(asset, input).map(value => Math.round(linearToSrgbChannel(value) * 255));
      const expected = matchColor(target, reference).data;
      output.forEach((value, channel) => expect(Math.abs(value - expected[channel])).toBeLessThanOrEqual(2));
    }
  });
  it('is approximately identity when the reference is the target itself', () => {
    const img = makeImage(24, 24, (x, y) => [(x * 9 + 40) % 256, (y * 7 + 30) % 256, ((x + y) * 5 + 20) % 256, 255]);
    const out = matchColor(img, img);
    // Round-trip through lαβ + matched stats should return close to the original.
    let maxDiff = 0;
    for (let i = 0; i < img.width * img.height; i += 1) {
      for (let c = 0; c < 3; c += 1) {
        maxDiff = Math.max(maxDiff, Math.abs(out.data[i * 4 + c] - img.data[i * 4 + c]));
      }
    }
    expect(maxDiff).toBeLessThanOrEqual(4);
  });

  it('shifts a flat target toward the reference mean colour', () => {
    const target = makeImage(16, 16, () => [100, 100, 100, 255]); // flat gray
    const reference = makeImage(16, 16, () => [200, 120, 60, 255]); // warm
    const out = matchColor(target, reference);
    const [r, g, b] = meanRgb(out);
    const [rr, rg, rb] = meanRgb(reference);
    // Flat source (std 0) → output collapses to the reference mean colour.
    expect(Math.abs(r - rr)).toBeLessThanOrEqual(6);
    expect(Math.abs(g - rg)).toBeLessThanOrEqual(6);
    expect(Math.abs(b - rb)).toBeLessThanOrEqual(6);
    expect(r).toBeGreaterThan(g); // warm cast transferred
    expect(g).toBeGreaterThan(b);
  });

  it('increases contrast when matching a low-variance target to a high-variance reference', () => {
    const target = makeImage(32, 32, (x) => {
      const v = 110 + (x % 4); // very low variance
      return [v, v, v, 255];
    });
    const reference = makeImage(32, 32, (x) => {
      const v = (x * 8) % 256; // high variance
      return [v, v, v, 255];
    });
    const before = lumaStd(target);
    const after = lumaStd(matchColor(target, reference));
    expect(after).toBeGreaterThan(before);
  });

  it('preserves alpha and produces valid bytes', () => {
    const target = makeImage(20, 20, (x, y) => [(x * 11) % 256, (y * 13) % 256, 150, x % 2 ? 128 : 255]);
    const reference = makeImage(10, 10, () => [180, 90, 200, 255]);
    const out = matchColor(target, reference);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(Number.isNaN(out.data[i])).toBe(false);
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(target.data[p * 4 + 3]);
    }
  });

  it('ignores fully-transparent texels in the colour statistics', () => {
    // Target: top half opaque red, bottom half transparent garbage (cyan, alpha 0).
    const target = makeImage(16, 16, (x, y) => (y < 8 ? [210, 40, 40, 255] : [0, 255, 255, 0]));
    // Reference: solid opaque red.
    const reference = makeImage(8, 8, () => [210, 40, 40, 255]);
    const out = matchColor(target, reference);
    // The opaque red region should stay ~red (the transparent cyan must not skew
    // the source stats toward cyan and thus mis-grade the visible pixels).
    const i = (2 * 16 + 8) * 4; // an opaque texel
    expect(out.data[i]).toBeGreaterThan(150); // red preserved
    expect(out.data[i + 2]).toBeLessThan(110); // not pushed toward cyan/blue
    expect(out.data[i]).toBeGreaterThan(out.data[i + 2]);
  });

  it('is deterministic', () => {
    const t = () => makeImage(24, 18, (x, y) => [(x * 5) % 256, (y * 6) % 256, ((x * y) % 200) + 30, 255]);
    const ref = makeImage(12, 12, () => [60, 160, 210, 255]);
    expect(Array.from(matchColor(t(), ref).data)).toEqual(Array.from(matchColor(t(), ref).data));
  });

  it('grades a fully-transparent image without producing NaN (equal-weight fallback)', () => {
    // Every texel invisible: the alpha weights sum to 0, so the statistics fall
    // back to an unweighted pass rather than dividing by zero.
    const target = makeImage(16, 16, (x, y) => [(x * 15) % 256, (y * 9) % 256, 200, 0]);
    const reference = makeImage(8, 8, () => [40, 90, 160, 255]);
    const out = matchColor(target, reference);

    for (let i = 0; i < out.data.length; i += 1) {
      expect(Number.isNaN(out.data[i])).toBe(false);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(0);
    }
  });
});

describe('labStats scratch strategies', () => {
  // The cached strategy holds one lαβ triple per pixel (24 B/px) so the variance
  // pass can read it back; above a scratch budget it streams instead and
  // re-derives the triple. Both must produce the SAME doubles — that identity is
  // what makes the memory bound free of any output drift.
  const CACHE_EVERYTHING = Number.POSITIVE_INFINITY;
  const CACHE_NOTHING = 0;

  function expectStrategiesAgree(img: ColorImage): void {
    const cached = labStats(img.data, img.width, img.height, CACHE_EVERYTHING);
    const streamed = labStats(img.data, img.width, img.height, CACHE_NOTHING);

    for (let c = 0; c < 3; c += 1) {
      // toBe, not toBeCloseTo: bit-for-bit or the bound is not free.
      expect(streamed.mean[c]).toBe(cached.mean[c]);
      expect(streamed.std[c]).toBe(cached.std[c]);
    }
  }

  it('agree bit-for-bit on a mixed-alpha image', () => {
    expectStrategiesAgree(
      makeImage(37, 29, (x, y) => [(x * 17 + y * 3) % 256, (y * 23 + 11) % 256, (x * y) % 256, (x + y) % 5 === 0 ? 0 : (x * 7) % 256]),
    );
  });

  it('agree bit-for-bit on a fully opaque image', () => {
    expectStrategiesAgree(makeImage(31, 31, (x, y) => [(x * 8) % 256, (y * 8) % 256, ((x + y) * 4) % 256, 255]));
  });

  it('agree bit-for-bit on the fully-transparent fallback', () => {
    expectStrategiesAgree(makeImage(23, 19, (x, y) => [(x * 13) % 256, (y * 29) % 256, (x + y) % 256, 0]));
  });

  it('agree bit-for-bit on a flat image (zero variance)', () => {
    expectStrategiesAgree(makeImage(12, 12, () => [77, 77, 77, 255]));
  });

  /** Total Float64Array elements allocated while `run` executes. */
  function scratchElementsDuring(run: () => void): number {
    const real = globalThis.Float64Array;
    let elements = 0;
    globalThis.Float64Array = new Proxy(real, {
      construct(target, args, newTarget) {
        if (typeof args[0] === 'number') elements += args[0];
        return Reflect.construct(target, args, newTarget) as Float64Array;
      },
    });
    try {
      run();
    } finally {
      globalThis.Float64Array = real;
    }
    return elements;
  }

  it('allocates no per-pixel scratch once the image exceeds the budget', () => {
    const img = makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 6) % 256, 128, 255]);
    const pixels = img.width * img.height;

    const cached = scratchElementsDuring(() => {
      labStats(img.data, img.width, img.height, CACHE_EVERYTHING);
    });
    const streamed = scratchElementsDuring(() => {
      labStats(img.data, img.width, img.height, CACHE_NOTHING);
    });

    // The cached strategy holds one lαβ triple per pixel; the streamed one holds none.
    expect(cached).toBe(pixels * 3);
    expect(streamed).toBe(0);
  });

  it('switches strategy on the budget, at 24 bytes per pixel', () => {
    const two = makeImage(2, 1, () => [10, 20, 30, 255]);
    const elementsAt = (budget: number) =>
      scratchElementsDuring(() => {
        labStats(two.data, 2, 1, budget);
      });

    // Two pixels need exactly 48 bytes of cache: 48 is admitted, 47 is not.
    expect(elementsAt(48)).toBe(6);
    expect(elementsAt(47)).toBe(0);
  });

  it('grades identically whichever strategy the budget selects', () => {
    const target = makeImage(28, 21, (x, y) => [(x * 9 + 20) % 256, (y * 11 + 60) % 256, ((x + y) * 6) % 256, x % 3 === 0 ? 90 : 255]);
    const reference = makeImage(14, 14, (x, y) => [(x * 18) % 256, 120, (y * 18) % 256, 255]);

    const cachedGrade = matchColor(target, reference, CACHE_EVERYTHING).data;
    const streamedGrade = matchColor(target, reference, CACHE_NOTHING).data;

    expect(Array.from(streamedGrade)).toEqual(Array.from(cachedGrade));
    expect(Array.from(streamedGrade)).toEqual(Array.from(matchColor(target, reference).data));
  });
});
