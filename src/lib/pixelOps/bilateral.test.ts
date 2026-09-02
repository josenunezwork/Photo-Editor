import { describe, expect, it } from 'vitest';

import { bilateral, type BilateralImage } from './bilateral';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): BilateralImage {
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

describe('bilateral', () => {
  it('leaves a uniform image unchanged', () => {
    const img = makeImage(16, 16, () => [120, 130, 140, 255]);
    const out = bilateral(img, { radius: 3 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(120);
      expect(out.data[p * 4 + 1]).toBe(130);
      expect(out.data[p * 4 + 2]).toBe(140);
    }
  });

  it('preserves a hard edge (unlike a plain blur)', () => {
    // Left half 20, right half 230. A pixel on the dark side next to the edge
    // should stay dark because the bright side is rejected by the range weight.
    const W = 20;
    const H = 8;
    const img = makeImage(W, H, (x) => {
      const v = x < W / 2 ? 20 : 230;
      return [v, v, v, 255];
    });
    const out = bilateral(img, { radius: 4, rangeSigma: 20 });
    const darkEdge = out.data[(4 * W + (W / 2 - 1)) * 4]; // last dark column
    const brightEdge = out.data[(4 * W + W / 2) * 4]; // first bright column
    expect(darkEdge).toBeLessThan(70); // stayed dark, not averaged to mid-gray
    expect(brightEdge).toBeGreaterThan(180); // stayed bright
  });

  it('reduces variance in a noisy flat region', () => {
    let seed = 12345;
    const rand = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
    const base = 128;
    const img = makeImage(40, 40, () => {
      const n = base + Math.round((rand() - 0.5) * 60);
      return [n, n, n, 255];
    });
    const variance = (im: BilateralImage) => {
      const n = im.width * im.height;
      let s = 0;
      for (let i = 0; i < n; i += 1) s += im.data[i * 4];
      const m = s / n;
      let v = 0;
      for (let i = 0; i < n; i += 1) v += (im.data[i * 4] - m) ** 2;
      return v / n;
    };
    const out = bilateral(img, { radius: 4, rangeSigma: 40 });
    expect(variance(out)).toBeLessThan(variance(img));
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, 150, x % 2 ? 128 : 255]);
    const out = bilateral(img, { radius: 3 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic', () => {
    const build = () => makeImage(28, 20, (x, y) => [(x * 7) % 256, (y * 11) % 256, ((x + y) * 5) % 256, 255]);
    const a = bilateral(build(), { radius: 3 });
    const b = bilateral(build(), { radius: 3 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
