import { describe, expect, it } from 'vitest';

import { canny, type CannyImage } from './canny';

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

function makeImage(
  width: number,
  height: number,
  fill: (x: number, y: number) => [number, number, number, number],
): CannyImage {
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

describe('canny', () => {
  it('finds no edges in a uniform image', () => {
    const img = makeImage(24, 24, () => [120, 120, 120, 255]);
    const out = canny(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(0);
    }
  });

  it('detects a step edge as a thin connected white line near the boundary', () => {
    const W = 40;
    const H = 24;
    const boundary = 20;
    const img = makeImage(W, H, (x) => {
      const v = x < boundary ? 40 : 210;
      return [v, v, v, 255];
    });
    const out = canny(img);

    // Flat interior regions have no edges.
    expect(out.data[(12 * W + 4) * 4]).toBe(0);
    expect(out.data[(12 * W + 36) * 4]).toBe(0);

    // There is an edge near the boundary, and it is thin (only a couple of columns).
    let whiteNearBoundary = 0;
    let whiteTotal = 0;
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        if (out.data[(y * W + x) * 4] === 255) {
          whiteTotal += 1;
          if (Math.abs(x - boundary) <= 2) whiteNearBoundary += 1;
        }
      }
    }
    expect(whiteNearBoundary).toBeGreaterThan(0);
    // Essentially all the detected edge sits in the 5-column band around the boundary.
    expect(whiteNearBoundary).toBeGreaterThanOrEqual(whiteTotal - 2);
  });

  it('produces a strictly binary (0 or 255) edge map', () => {
    const img = makeImage(32, 32, (x, y) => [(x * 9) % 256, (y * 11) % 256, ((x + y) * 5) % 256, 255]);
    const out = canny(img);
    for (let p = 0; p < out.width * out.height; p += 1) {
      const v = out.data[p * 4];
      expect(v === 0 || v === 255).toBe(true);
      expect(out.data[p * 4 + 1]).toBe(v);
      expect(out.data[p * 4 + 2]).toBe(v);
    }
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(28, 28, (x, y) => [(x * 9) % 256, (y * 9) % 256, 100, x % 2 ? 128 : 255]);
    const out = canny(img);
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('does not blank to white when strong edges dominate faint texture (threshold floor)', () => {
    // A single very strong edge sets a large maxMag; faint ±1 noise everywhere
    // fills histogram bin 0 → the high threshold could resolve to 0, which (before
    // the floor) labelled every pixel an edge and blanked the layer to white.
    const rnd = mulberry32(123);
    const W = 96;
    const H = 64;
    const img = makeImage(W, H, (x) => {
      const base = x < 48 ? 18 : 236;
      const v = base + Math.round((rnd() - 0.5) * 2);
      return [v, v, v, 255];
    });
    const out = canny(img);
    let white = 0;
    for (let p = 0; p < W * H; p += 1) {
      const v = out.data[p * 4];
      expect(v === 0 || v === 255).toBe(true); // still strictly binary
      if (v === 255) white += 1;
    }
    expect(white).toBeGreaterThan(0); // the strong edge is still detected
    expect(white).toBeLessThan(W * H * 0.5); // NOT a blanked-to-white layer
  });

  it('is deterministic', () => {
    const build = () => makeImage(40, 30, (x, y) => [(x * 6) % 256, (y * 7) % 256, ((x + y) * 4) % 256, 255]);
    const a = canny(build());
    const b = canny(build());
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
