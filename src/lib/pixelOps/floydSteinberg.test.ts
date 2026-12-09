import { describe, expect, it } from 'vitest';

import { medianCut } from '@/lib/medianCut';
import { floydSteinbergDither } from './floydSteinberg';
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

function distinctColors(img: RgbaImage): Set<number> {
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

  it('leaves fully-transparent pixels untouched and does not let them affect opaque output', () => {
    // Row: opaque gray, TRANSPARENT (with garbage RGB), opaque gray. The opaque
    // outputs must not depend on the transparent pixel's RGB, and the transparent
    // pixel must keep its original RGB.
    const mk = (transR: number) =>
      makeImage(3, 1, (x) => (x === 1 ? [transR, transR, transR, 0] : [128, 128, 128, 255]));
    const a = floydSteinbergDither(mk(0), { colors: 4 });
    const b = floydSteinbergDither(mk(255), { colors: 4 });
    // Transparent pixel keeps its original RGB in each case.
    expect([a.data[4], a.data[5], a.data[6]]).toEqual([0, 0, 0]);
    expect([b.data[4], b.data[5], b.data[6]]).toEqual([255, 255, 255]);
    // Opaque pixels (0 and 2) are identical regardless of the transparent RGB.
    expect([a.data[0], a.data[1], a.data[2]]).toEqual([b.data[0], b.data[1], b.data[2]]);
    expect([a.data[8], a.data[9], a.data[10]]).toEqual([b.data[8], b.data[9], b.data[10]]);
  });

  it('is deterministic', () => {
    const build = () => makeImage(30, 24, (x, y) => [(x * 7) % 256, (y * 7) % 256, ((x * y) % 200) + 30, 255]);
    const a = floydSteinbergDither(build(), { colors: 8 });
    const b = floydSteinbergDither(build(), { colors: 8 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });

  it('matches brute-force full-image Float32 error diffusion bit-for-bit across large palettes', () => {
    const img = makeImage(64, 48, (x, y) => [
      (x * 13 + y * 7) % 256,
      (x * 5 + y * 19 + 40) % 256,
      ((x ^ y) * 11) % 256,
      (x + y) % 17 === 0 ? 0 : 255,
    ]);
    for (const colors of [8, 32, 128, 256]) {
      const palette = medianCut(img, { colors }).palette;
      const n = img.width * img.height;
      const fr = new Float32Array(n);
      const fg = new Float32Array(n);
      const fb = new Float32Array(n);
      const ref = new Uint8ClampedArray(img.data);
      for (let i = 0; i < n; i += 1) {
        fr[i] = img.data[i * 4];
        fg[i] = img.data[i * 4 + 1];
        fb[i] = img.data[i * 4 + 2];
      }
      for (let y = 0; y < img.height; y += 1) {
        for (let x = 0; x < img.width; x += 1) {
          const i = y * img.width + x;
          if (img.data[i * 4 + 3] === 0) continue;
          let best = 0;
          let bestD = Infinity;
          for (let p = 0; p < palette.length; p += 1) {
            const dr = palette[p][0] - fr[i];
            const dg = palette[p][1] - fg[i];
            const db = palette[p][2] - fb[i];
            const d = dr * dr + dg * dg + db * db;
            if (d < bestD) { bestD = d; best = p; }
          }
          const [pr, pg, pb] = palette[best];
          ref[i * 4] = pr;
          ref[i * 4 + 1] = pg;
          ref[i * 4 + 2] = pb;
          const er = fr[i] - pr;
          const eg = fg[i] - pg;
          const eb = fb[i] - pb;
          const push = (idx: number, w: number) => {
            fr[idx] += (er * w) / 16;
            fg[idx] += (eg * w) / 16;
            fb[idx] += (eb * w) / 16;
          };
          if (x + 1 < img.width) push(i + 1, 7);
          if (y + 1 < img.height) {
            if (x > 0) push(i + img.width - 1, 3);
            push(i + img.width, 5);
            if (x + 1 < img.width) push(i + img.width + 1, 1);
          }
        }
      }
      const actual = floydSteinbergDither(img, { colors });
      expect(Array.from(actual.data)).toEqual(Array.from(ref));
    }
  });
});
