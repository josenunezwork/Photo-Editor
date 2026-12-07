import { describe, expect, it } from 'vitest';

import { crosshatch } from './crosshatch';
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

function countInk(img: RgbaImage, x0: number, x1: number): number {
  let n = 0;
  for (let y = 0; y < img.height; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      if (img.data[(y * img.width + x) * 4] < 128) n += 1;
    }
  }
  return n;
}

describe('crosshatch', () => {
  it('leaves a bright image blank (no hatching)', () => {
    const img = makeImage(40, 40, () => [240, 240, 240, 255]);
    const out = crosshatch(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(255);
    }
  });

  it('hatches a dark image densely', () => {
    const img = makeImage(40, 40, () => [20, 20, 20, 255]);
    const out = crosshatch(img);
    const ink = countInk(out, 0, 40);
    expect(ink).toBeGreaterThan(0);
    // Four overlaid line sets → substantial coverage.
    expect(ink).toBeGreaterThan(40 * 40 * 0.3);
  });

  it('puts more ink in darker regions', () => {
    const img = makeImage(80, 40, (x) => {
      const v = x < 40 ? 40 : 210; // dark left, light right
      return [v, v, v, 255];
    });
    const out = crosshatch(img);
    expect(countInk(out, 0, 40)).toBeGreaterThan(countInk(out, 40, 80));
  });

  it('produces bi-tonal ink-on-paper output', () => {
    const img = makeImage(48, 48, () => [128, 128, 128, 255]);
    const out = crosshatch(img);
    let paper = 0;
    let ink = 0;
    for (let p = 0; p < out.width * out.height; p += 1) {
      const v = out.data[p * 4];
      expect(v === 255 || v === 30).toBe(true);
      expect(out.data[p * 4 + 1]).toBe(v);
      if (v === 255) paper += 1;
      else ink += 1;
    }
    expect(paper).toBeGreaterThan(0);
    expect(ink).toBeGreaterThan(0);
  });

  it('preserves alpha and leaves transparent pixels untouched', () => {
    const img = makeImage(24, 24, (x, y) => {
      if (x === 0 && y === 0) return [7, 9, 11, 0];
      return [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255];
    });
    const out = crosshatch(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
    expect(out.data[0]).toBe(7);
    expect(out.data[1]).toBe(9);
    expect(out.data[2]).toBe(11);
  });

  it('is deterministic', () => {
    const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = crosshatch(build());
    const b = crosshatch(build());
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
