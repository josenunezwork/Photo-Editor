import { describe, expect, it } from 'vitest';

import { equalize } from './equalize';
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

function channelRange(img: RgbaImage, c: number): [number, number] {
  let min = 255;
  let max = 0;
  for (let p = 0; p < img.width * img.height; p += 1) {
    const v = img.data[p * 4 + c];
    if (v < min) min = v;
    if (v > max) max = v;
  }
  return [min, max];
}

describe('equalize', () => {
  it('leaves a uniform image unchanged (nothing to equalize)', () => {
    const img = makeImage(20, 20, () => [120, 80, 200, 255]);
    const out = equalize(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(120);
      expect(out.data[p * 4 + 1]).toBe(80);
      expect(out.data[p * 4 + 2]).toBe(200);
    }
  });

  it('expands a low-contrast image toward the full range', () => {
    // Narrow gradient 100..150 → equalization should spread it across [0,255].
    const img = makeImage(64, 4, (x) => {
      const v = 100 + Math.round((x / 63) * 50);
      return [v, v, v, 255];
    });
    const out = equalize(img);
    const [min, max] = channelRange(out, 0);
    expect(min).toBeLessThanOrEqual(2);
    expect(max).toBeGreaterThanOrEqual(253);
  });

  it('equalizes a single-row (1×N) layer instead of no-opping', () => {
    // Global equalization has no 2-D neighbourhood need, so a 1px-tall strip
    // (reachable via crop/seam-carve) must still equalize.
    const img = makeImage(64, 1, (x) => {
      const v = 100 + Math.round((x / 63) * 50);
      return [v, v, v, 255];
    });
    const out = equalize(img);
    const [min, max] = channelRange(out, 0);
    expect(min).toBeLessThanOrEqual(2);
    expect(max).toBeGreaterThanOrEqual(253);
  });

  it('is monotonic per channel (preserves tonal ordering)', () => {
    const img = makeImage(64, 4, (x) => {
      const v = 40 + Math.round((x / 63) * 160);
      return [v, v, v, 255];
    });
    const out = equalize(img);
    for (let x = 1; x < 64; x += 1) {
      const prev = out.data[x - 1 < 0 ? 0 : (x - 1) * 4];
      const cur = out.data[x * 4];
      expect(cur).toBeGreaterThanOrEqual(prev);
    }
  });

  it('preserves alpha and leaves transparent pixels untouched', () => {
    const img = makeImage(24, 24, (x, y) => {
      if (x === 0 && y === 0) return [7, 9, 11, 0];
      const v = 80 + ((x * 3) % 80);
      return [v, v, v, x % 2 ? 128 : 255];
    });
    const out = equalize(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
    // Transparent pixel keeps its hidden RGB.
    expect(out.data[0]).toBe(7);
    expect(out.data[1]).toBe(9);
    expect(out.data[2]).toBe(11);
  });

  it('is deterministic', () => {
    const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = equalize(build());
    const b = equalize(build());
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
