import { describe, expect, it } from 'vitest';

import { bilateral } from './bilateral';
import type { RgbaImage } from './rgbaImage';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): RgbaImage {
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
    const variance = (im: RgbaImage) => {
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

  it('does not bleed a fully-transparent neighbour’s hidden RGB into opaque pixels', () => {
    // A small opaque patch ringed by alpha-0 pixels that still carry a loud hidden
    // colour — exactly what an eraser (which keeps dst.rgb) or a decoded PNG cutout
    // leaves behind. Every visible pixel is the same grey, so an alpha-aware filter
    // must return that grey byte-for-byte; an alpha-blind one averages in magenta.
    const W = 9;
    const H = 9;
    const img = makeImage(W, H, (x, y) => (
      x >= 3 && x <= 5 && y >= 3 && y <= 5 ? [128, 128, 128, 255] : [255, 0, 255, 0]
    ));
    const out = bilateral(img, { radius: 4, rangeSigma: 90 });
    for (let y = 3; y <= 5; y += 1) {
      for (let x = 3; x <= 5; x += 1) {
        const i = (y * W + x) * 4;
        expect([out.data[i], out.data[i + 1], out.data[i + 2]], `visible pixel ${x},${y}`)
          .toEqual([128, 128, 128]);
      }
    }
  });

  it('leaves a fully-transparent pixel’s hidden RGB untouched', () => {
    // Matches median/kuwahara/crosshatch: invisible pixels are not processed, so a
    // later un-erase or alpha edit recovers the colour that was actually there.
    const W = 7;
    const H = 7;
    const img = makeImage(W, H, (x, y) => (
      x === 3 && y === 3 ? [10, 200, 30, 0] : [240, 240, 240, 255]
    ));
    const out = bilateral(img, { radius: 3, rangeSigma: 120 });
    const i = (3 * W + 3) * 4;
    expect([out.data[i], out.data[i + 1], out.data[i + 2], out.data[i + 3]]).toEqual([10, 200, 30, 0]);
  });

  it('still averages partially-transparent neighbours', () => {
    // 0 < alpha < 255 stores the genuine colour shown at that coverage, so excluding
    // it would be a different bug. This pins the guard to alpha === 0 only.
    const W = 9;
    const H = 9;
    const img = makeImage(W, H, (x, y) => (
      x === 4 && y === 4 ? [100, 100, 100, 255] : [200, 200, 200, 128]
    ));
    const out = bilateral(img, { radius: 4, rangeSigma: 120 });
    const i = (4 * W + 4) * 4;
    expect(out.data[i]).toBeGreaterThan(150);
    expect(out.data[i + 3]).toBe(255);
  });

  it('is byte-identical on a fully-opaque layer (alpha guards never fire)', () => {
    // Golden captured from the pre-alpha-guard implementation. The guards are pure
    // additions on the transparent path; an opaque layer must produce the same bytes
    // it always did, so this pin is what proves the fix changed no visible output.
    const W = 37;
    const H = 29;
    let seed = 987654321;
    const rnd = () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return (seed >>> 15) & 0xff;
    };
    const img = makeImage(W, H, () => [rnd(), rnd(), rnd(), 255]);
    const out = bilateral(img, { radius: 4, rangeSigma: 45 });
    let hash = 2166136261 >>> 0;
    let sum = 0;
    for (let i = 0; i < out.data.length; i += 1) {
      hash ^= out.data[i];
      hash = Math.imul(hash, 16777619) >>> 0;
      sum += out.data[i];
    }
    expect(hash).toBe(2619615116);
    expect(sum).toBe(683311);
    expect(Array.from(out.data.slice(0, 12))).toEqual([251, 13, 52, 255, 196, 195, 114, 255, 54, 52, 53, 255]);
    expect(Array.from(out.data.slice(-12))).toEqual([176, 202, 193, 255, 104, 183, 196, 255, 102, 164, 149, 255]);
  });

  it('is deterministic', () => {
    const build = () => makeImage(28, 20, (x, y) => [(x * 7) % 256, (y * 11) % 256, ((x + y) * 5) % 256, 255]);
    const a = bilateral(build(), { radius: 3 });
    const b = bilateral(build(), { radius: 3 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
