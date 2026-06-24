import { describe, expect, it } from 'vitest';

import { solveLaplaceFill, type PoissonImage } from './poisson';

function makeImage(width: number, height: number, fill: (x: number, y: number) => [number, number, number, number]): PoissonImage {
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

function rectMask(width: number, height: number, rx: number, ry: number, rw: number, rh: number): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = ry; y < ry + rh; y += 1) {
    for (let x = rx; x < rx + rw; x += 1) {
      mask[y * width + x] = 1;
    }
  }
  return mask;
}

describe('solveLaplaceFill', () => {
  it('returns an unchanged copy when there is no hole', () => {
    const img = makeImage(8, 8, () => [40, 80, 120, 255]);
    const out = solveLaplaceFill(img, new Uint8Array(64));
    expect(out.data).not.toBe(img.data);
    expect(Array.from(out.data)).toEqual(Array.from(img.data));
  });

  it('fills a hole in a constant field with that constant (harmonic of a constant boundary)', () => {
    const img = makeImage(20, 20, () => [90, 90, 90, 255]);
    const mask = rectMask(20, 20, 7, 7, 6, 6);
    const out = solveLaplaceFill(img, mask);
    for (let y = 7; y < 13; y += 1) {
      for (let x = 7; x < 13; x += 1) {
        const i = (y * 20 + x) * 4;
        expect(out.data[i]).toBeGreaterThanOrEqual(89);
        expect(out.data[i]).toBeLessThanOrEqual(91);
      }
    }
  });

  it('reconstructs a linear horizontal ramp (harmonic = linear for a linear boundary)', () => {
    // Red ramps 0..190 left→right; a hole in the middle should fill to the ramp.
    const W = 40;
    const H = 12;
    const img = makeImage(W, H, (x) => {
      const v = Math.round((x / (W - 1)) * 190);
      return [v, v, v, 255];
    });
    const mask = rectMask(W, H, 12, 3, 16, 6); // interior hole, boundary stays the ramp
    const out = solveLaplaceFill(img, mask, { iterations: 800 });
    // Sample the hole center; expected ≈ the ramp value at that column.
    const cx = 20;
    const cy = 6;
    const expected = Math.round((cx / (W - 1)) * 190);
    const got = out.data[(cy * W + cx) * 4];
    expect(Math.abs(got - expected)).toBeLessThanOrEqual(6);
  });

  it('monotonically interpolates between two different boundary values', () => {
    // Left half dark, right half bright; a hole straddling the seam should grade smoothly.
    const W = 30;
    const H = 10;
    const img = makeImage(W, H, (x) => (x < W / 2 ? [20, 20, 20, 255] : [200, 200, 200, 255]));
    const mask = rectMask(W, H, 8, 2, 14, 6);
    const out = solveLaplaceFill(img, mask, { iterations: 600 });
    const row = 5;
    const left = out.data[(row * W + 9) * 4];
    const mid = out.data[(row * W + 15) * 4];
    const right = out.data[(row * W + 20) * 4];
    expect(left).toBeLessThan(mid);
    expect(mid).toBeLessThan(right);
  });

  it('leaves known pixels untouched and preserves alpha of hole pixels', () => {
    const img = makeImage(16, 16, (x, y) => {
      const inHole = x >= 6 && x < 10 && y >= 6 && y < 10;
      return [50, 100, 150, inHole ? 128 : 255];
    });
    const mask = rectMask(16, 16, 6, 6, 4, 4);
    const out = solveLaplaceFill(img, mask);
    for (let y = 0; y < 16; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        const i = (y * 16 + x) * 4;
        if (!mask[y * 16 + x]) {
          expect(out.data[i]).toBe(img.data[i]);
        } else {
          expect(out.data[i + 3]).toBe(128); // alpha preserved
        }
      }
    }
  });

  it('is deterministic and produces valid bytes', () => {
    const build = () => makeImage(24, 24, (x, y) => [(x * 8) % 256, (y * 8) % 256, ((x + y) * 4) % 256, 255]);
    const mask = rectMask(24, 24, 8, 8, 8, 8);
    const a = solveLaplaceFill(build(), mask, { iterations: 200 });
    const b = solveLaplaceFill(build(), mask, { iterations: 200 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
    for (let i = 0; i < a.data.length; i += 1) {
      expect(a.data[i]).toBeGreaterThanOrEqual(0);
      expect(a.data[i]).toBeLessThanOrEqual(255);
    }
  });
});
