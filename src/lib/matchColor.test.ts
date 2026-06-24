import { describe, expect, it } from 'vitest';

import { matchColor, meanRgb, type ColorImage } from './matchColor';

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
});
