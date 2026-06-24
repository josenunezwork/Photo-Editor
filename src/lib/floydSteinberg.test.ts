import { describe, expect, it } from 'vitest';

import { floydSteinbergDither, type DitherImage } from './floydSteinberg';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): DitherImage {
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

function distinctColors(img: DitherImage): Set<number> {
  const set = new Set<number>();
  for (let i = 0; i < img.width * img.height; i += 1) {
    set.add((img.data[i * 4] << 16) | (img.data[i * 4 + 1] << 8) | img.data[i * 4 + 2]);
  }
  return set;
}

describe('floydSteinbergDither', () => {
  it('outputs only palette colours (≤ requested count)', () => {
    const img = makeImage(48, 48, (x, y) => [(x * 5) % 256, (y * 5) % 256, ((x + y) * 3) % 256, 255]);
    const out = floydSteinbergDither(img, { colors: 8 });
    expect(distinctColors(out).size).toBeLessThanOrEqual(8);
  });

  it('reproduces a gradient as a stipple of two colours (both appear)', () => {
    // A horizontal gray ramp dithered to 2 colours should use both, mixed spatially.
    const img = makeImage(32, 8, (x) => {
      const v = Math.round((x / 31) * 255);
      return [v, v, v, 255];
    });
    const out = floydSteinbergDither(img, { colors: 2 });
    const colors = distinctColors(out);
    expect(colors.size).toBe(2);
    // Error diffusion should mix the two within a single mid-tone row (not a hard split).
    const midRow = 4;
    const rowColors = new Set<number>();
    for (let x = 8; x < 24; x += 1) {
      const i = midRow * 32 + x;
      rowColors.add((out.data[i * 4] << 16) | (out.data[i * 4 + 1] << 8) | out.data[i * 4 + 2]);
    }
    expect(rowColors.size).toBe(2); // both palette colours stippled across the mid-tones
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(24, 24, (x, y) => [(x * 9) % 256, (y * 9) % 256, 120, x % 2 ? 128 : 255]);
    const out = floydSteinbergDither(img, { colors: 6 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic', () => {
    const build = () => makeImage(30, 24, (x, y) => [(x * 7) % 256, (y * 7) % 256, ((x * y) % 200) + 30, 255]);
    const a = floydSteinbergDither(build(), { colors: 8 });
    const b = floydSteinbergDither(build(), { colors: 8 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
