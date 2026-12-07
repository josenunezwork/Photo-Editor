import { describe, expect, it } from 'vitest';

import { mulberry32 } from '@/lib/patchMatch';

import { medianFilter } from './median';
import type { RgbaImage } from './rgbaImage';

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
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

describe('medianFilter', () => {
  it('leaves a uniform image unchanged', () => {
    const img = makeImage(20, 20, () => [100, 150, 60, 255]);
    const out = medianFilter(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(100);
      expect(out.data[p * 4 + 1]).toBe(150);
      expect(out.data[p * 4 + 2]).toBe(60);
    }
  });

  it('removes salt-and-pepper impulse noise', () => {
    const rnd = mulberry32(17);
    const base = 128;
    const img = makeImage(40, 40, () => {
      const roll = rnd();
      let v = base;
      if (roll < 0.1) v = 0; // pepper
      else if (roll > 0.9) v = 255; // salt
      return [v, v, v, 255];
    });
    let impulsesBefore = 0;
    for (let p = 0; p < img.width * img.height; p += 1) {
      const v = img.data[p * 4];
      if (v === 0 || v === 255) impulsesBefore += 1;
    }
    expect(impulsesBefore).toBeGreaterThan(0);
    const out = medianFilter(img, { radius: 1 });
    // Most pixels return to the background; isolated impulses are deleted.
    let restored = 0;
    for (let p = 0; p < out.width * out.height; p += 1) {
      if (Math.abs(out.data[p * 4] - base) <= 2) restored += 1;
    }
    expect(restored).toBeGreaterThan(out.width * out.height * 0.9);
  });

  it('preserves a step edge (no blurring across it)', () => {
    const img = makeImage(20, 12, (x) => {
      const v = x < 10 ? 60 : 200;
      return [v, v, v, 255];
    });
    const out = medianFilter(img, { radius: 1 });
    for (let y = 1; y < 11; y += 1) {
      // Interiors keep their exact region value (median of a same-region window).
      expect(out.data[(y * 20 + 4) * 4]).toBe(60);
      expect(out.data[(y * 20 + 15) * 4]).toBe(200);
    }
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(18, 18, (x, y) => [(x * 12) % 256, (y * 12) % 256, 90, x % 2 ? 128 : 255]);
    const out = medianFilter(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('does not pull colour across a transparency boundary (alpha-aware)', () => {
    // Opaque red pixel amid transparent-blue (hidden RGB) neighbours.
    const W = 9;
    const H = 9;
    const img = makeImage(W, H, (x, y) => (x === 4 && y === 4 ? [255, 0, 0, 255] : [0, 0, 255, 0]));
    const out = medianFilter(img, { radius: 1 });
    const c = (4 * W + 4) * 4;
    expect(out.data[c]).toBe(255); // red preserved, not bled to blue
    expect(out.data[c + 1]).toBe(0);
    expect(out.data[c + 2]).toBe(0);
    // Transparent pixel keeps its hidden RGB untouched.
    expect(out.data[0]).toBe(0);
    expect(out.data[2]).toBe(255);
    expect(out.data[3]).toBe(0);
  });

  it('is deterministic', () => {
    const build = () => makeImage(24, 20, (x, y) => [(x * 7) % 256, (y * 9) % 256, ((x + y) * 5) % 256, 255]);
    const a = medianFilter(build(), { radius: 2 });
    const b = medianFilter(build(), { radius: 2 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('matches direct neighbourhood sorting bit-for-bit on mixed opaque and transparent pixels', () => {
    const rnd = mulberry32(99);
    const img = makeImage(31, 23, () => [
      Math.floor(rnd() * 256),
      Math.floor(rnd() * 256),
      Math.floor(rnd() * 256),
      rnd() < 0.25 ? 0 : Math.floor(rnd() * 255) + 1,
    ]);
    for (const radius of [1, 2, 4]) {
      const actual = medianFilter(img, { radius });
      const expected = new Uint8ClampedArray(img.data);
      for (let y = 0; y < img.height; y += 1) {
        for (let x = 0; x < img.width; x += 1) {
          const o = (y * img.width + x) * 4;
          if (img.data[o + 3] === 0) continue;
          const rs: number[] = [];
          const gs: number[] = [];
          const bs: number[] = [];
          for (let dy = -radius; dy <= radius; dy += 1) {
            const sy = Math.max(0, Math.min(img.height - 1, y + dy));
            for (let dx = -radius; dx <= radius; dx += 1) {
              const sx = Math.max(0, Math.min(img.width - 1, x + dx));
              const i = (sy * img.width + sx) * 4;
              if (img.data[i + 3] === 0) continue;
              rs.push(img.data[i]);
              gs.push(img.data[i + 1]);
              bs.push(img.data[i + 2]);
            }
          }
          rs.sort((a, b) => a - b);
          gs.sort((a, b) => a - b);
          bs.sort((a, b) => a - b);
          expected[o] = rs[rs.length >> 1];
          expected[o + 1] = gs[gs.length >> 1];
          expected[o + 2] = bs[bs.length >> 1];
        }
      }
      expect(Array.from(actual.data)).toEqual(Array.from(expected));
    }
  });
});
