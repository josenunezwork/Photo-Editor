import { describe, expect, it } from 'vitest';

import { stipple } from './stipple';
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

describe('stipple', () => {
  it('leaves a pure white image blank (no dots)', () => {
    const img = makeImage(48, 32, () => [255, 255, 255, 255]);
    const out = stipple(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(255);
      expect(out.data[p * 4 + 1]).toBe(255);
      expect(out.data[p * 4 + 2]).toBe(255);
    }
  });

  it('places more ink in darker regions', () => {
    const img = makeImage(96, 48, (x) => {
      const v = x < 48 ? 40 : 220; // dark left, light right
      return [v, v, v, 255];
    });
    const out = stipple(img, { seed: 3 });
    const leftInk = countInk(out, 0, 48);
    const rightInk = countInk(out, 48, 96);
    expect(leftInk).toBeGreaterThan(rightInk * 2);
    expect(leftInk).toBeGreaterThan(0);
  });

  it('renders dark-on-white stipple art (ink dots over a white paper)', () => {
    const img = makeImage(64, 48, () => [90, 90, 90, 255]);
    const out = stipple(img, { seed: 5 });
    let white = 0;
    let ink = 0;
    for (let p = 0; p < out.width * out.height; p += 1) {
      const v = out.data[p * 4];
      if (v === 255) white += 1;
      else if (v < 128) ink += 1;
    }
    expect(ink).toBeGreaterThan(0); // some dots
    expect(white).toBeGreaterThan(ink); // paper background dominates
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(40, 40, (x, y) => [(x * 6) % 256, (y * 6) % 256, 120, x % 2 ? 128 : 255]);
    const out = stipple(img, { seed: 9 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('does not seed dots in fully-transparent regions (even if dark)', () => {
    // Fully transparent but with dark hidden RGB — would previously read as max density.
    const img = makeImage(48, 32, () => [0, 0, 0, 0]);
    const out = stipple(img, { seed: 2 });
    let ink = 0;
    for (let p = 0; p < out.width * out.height; p += 1) {
      if (out.data[p * 4] < 128) ink += 1;
    }
    expect(ink).toBe(0);
  });

  it('is deterministic for a fixed seed', () => {
    const build = () => makeImage(56, 40, (x, y) => [(x * 5) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = stipple(build(), { seed: 11 });
    const b = stipple(build(), { seed: 11 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
