import { describe, expect, it } from 'vitest';

import { totalVariationDenoise, type TVImage } from './totalVariation';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): TVImage {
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

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Total variation of channel 0 (forward differences).
function tv(img: TVImage): number {
  let acc = 0;
  for (let y = 0; y < img.height; y += 1) {
    for (let x = 0; x < img.width; x += 1) {
      const p = (y * img.width + x) * 4;
      const gx = x < img.width - 1 ? img.data[p + 4] - img.data[p] : 0;
      const gy = y < img.height - 1 ? img.data[p + img.width * 4] - img.data[p] : 0;
      acc += Math.sqrt(gx * gx + gy * gy);
    }
  }
  return acc;
}

describe('totalVariationDenoise', () => {
  it('leaves a uniform image unchanged', () => {
    const img = makeImage(24, 24, () => [120, 80, 200, 255]);
    const out = totalVariationDenoise(img, { iterations: 20 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(Math.abs(out.data[p * 4] - 120)).toBeLessThanOrEqual(1);
      expect(Math.abs(out.data[p * 4 + 1] - 80)).toBeLessThanOrEqual(1);
      expect(Math.abs(out.data[p * 4 + 2] - 200)).toBeLessThanOrEqual(1);
    }
  });

  it('reduces total variation and noise on a noisy image', () => {
    const rnd = mulberry32(31);
    const base = 130;
    const noisy = makeImage(48, 48, () => {
      const n = () => Math.round((rnd() - 0.5) * 70);
      return [base + n(), base + n(), base + n(), 255];
    });
    const beforeTV = tv(noisy);
    let beforeVar = 0;
    for (let p = 0; p < noisy.width * noisy.height; p += 1) beforeVar += (noisy.data[p * 4] - base) ** 2;
    const out = totalVariationDenoise(noisy, { lambda: 18, iterations: 50 });
    const afterTV = tv(out);
    let afterVar = 0;
    for (let p = 0; p < out.width * out.height; p += 1) afterVar += (out.data[p * 4] - base) ** 2;
    expect(afterTV).toBeLessThan(beforeTV * 0.5); // TV minimised
    expect(afterVar).toBeLessThan(beforeVar * 0.5); // noise reduced
  });

  it('preserves a strong edge while smoothing each side', () => {
    const rnd = mulberry32(8);
    const left = 60;
    const right = 190;
    const noisy = makeImage(48, 32, (x) => {
      const v = x < 24 ? left : right;
      const n = () => Math.round((rnd() - 0.5) * 24);
      return [v + n(), v + n(), v + n(), 255];
    });
    const out = totalVariationDenoise(noisy, { lambda: 12, iterations: 40 });
    const at = (x: number, y: number) => out.data[(y * out.width + x) * 4];
    let leftMean = 0;
    let rightMean = 0;
    for (let y = 6; y < 26; y += 1) {
      leftMean += at(6, y);
      rightMean += at(42, y);
    }
    leftMean /= 20;
    rightMean /= 20;
    expect(Math.abs(leftMean - left)).toBeLessThan(14);
    expect(Math.abs(rightMean - right)).toBeLessThan(14);
    expect(rightMean - leftMean).toBeGreaterThan(100); // edge contrast preserved
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(20, 20, (x, y) => [(x * 12) % 256, (y * 12) % 256, 90, x % 2 ? 128 : 255]);
    const out = totalVariationDenoise(img, { iterations: 15 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic', () => {
    const build = () => makeImage(32, 24, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
    const a = totalVariationDenoise(build(), { iterations: 20 });
    const b = totalVariationDenoise(build(), { iterations: 20 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
