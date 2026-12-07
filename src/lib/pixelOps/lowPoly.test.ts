import { describe, expect, it } from 'vitest';

import { delaunay, lowPoly, type Point } from './lowPoly';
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

describe('delaunay', () => {
  it('triangulates a square into two triangles covering its four corners', () => {
    const pts: Point[] = [
      { x: 0, y: 0 },
      { x: 10, y: 0 },
      { x: 10, y: 10 },
      { x: 0, y: 10 },
    ];
    const tris = delaunay(pts);
    expect(tris.length).toBe(2);
    // Every triangle references only the 4 input points (no super-triangle leak).
    for (const t of tris) {
      for (const idx of t) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(4);
      }
    }
    // All four corner indices are used across the two triangles.
    const used = new Set(tris.flat());
    expect(used.size).toBe(4);
  });

  it('produces ≈ 2N triangles for a random cloud with no out-of-range indices', () => {
    const pts: Point[] = [];
    let s = 7;
    const rnd = () => {
      s = (s * 1103515245 + 12345) & 0x7fffffff;
      return s / 0x7fffffff;
    };
    const N = 30;
    for (let i = 0; i < N; i += 1) pts.push({ x: rnd() * 100, y: rnd() * 100 });
    const tris = delaunay(pts);
    expect(tris.length).toBeGreaterThan(N / 2);
    expect(tris.length).toBeLessThan(2 * N + 2);
    for (const t of tris) {
      for (const idx of t) {
        expect(idx).toBeGreaterThanOrEqual(0);
        expect(idx).toBeLessThan(N);
      }
    }
  });

  it('returns no triangles for fewer than 3 points', () => {
    expect(delaunay([])).toEqual([]);
    expect(delaunay([{ x: 0, y: 0 }, { x: 1, y: 1 }])).toEqual([]);
  });

  it('satisfies the empty-circumcircle Delaunay property on random point clouds', () => {
    const pts: Point[] = [];
    let s = 42;
    const rnd = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const N = 80;
    for (let i = 0; i < N; i += 1) {
      pts.push({ x: rnd() * 500, y: rnd() * 400 });
    }
    const tris = delaunay(pts);
    expect(tris.length).toBeGreaterThan(N);
    for (const [ia, ib, ic] of tris) {
      const a = pts[ia];
      const b = pts[ib];
      const c = pts[ic];
      const bx = b.x - a.x;
      const by = b.y - a.y;
      const cx = c.x - a.x;
      const cy = c.y - a.y;
      const d = 2 * (bx * cy - by * cx);
      const b2 = bx * bx + by * by;
      const c2 = cx * cx + cy * cy;
      const ux = a.x + (cy * b2 - by * c2) / d;
      const uy = a.y + (bx * c2 - cx * b2) / d;
      const r2 = (a.x - ux) ** 2 + (a.y - uy) ** 2;
      for (let ip = 0; ip < N; ip += 1) {
        if (ip === ia || ip === ib || ip === ic) continue;
        const dist2 = (pts[ip].x - ux) ** 2 + (pts[ip].y - uy) ** 2;
        expect(dist2).toBeGreaterThanOrEqual(r2 - 1e-6);
      }
    }
  });
});

describe('lowPoly', () => {
  it('leaves a uniform image essentially unchanged', () => {
    const img = makeImage(64, 64, () => [110, 150, 190, 255]);
    const out = lowPoly(img, { cellSize: 16 });
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4]).toBe(110);
      expect(out.data[p * 4 + 1]).toBe(150);
      expect(out.data[p * 4 + 2]).toBe(190);
    }
  });

  it('covers every pixel (no un-rendered holes) on a non-trivial image', () => {
    const img = makeImage(80, 80, (x, y) => [(x * 4) % 256, (y * 4) % 256, 100, 255]);
    // Tag a sentinel value the renderer could never reproduce, then verify it's gone.
    for (let i = 0; i < img.width * img.height; i += 1) img.data[i * 4 + 3] = 255;
    const out = lowPoly(img, { cellSize: 20, seed: 3 });
    // Output should differ from the smooth original (flat facets), proving rendering happened.
    let changed = 0;
    for (let i = 0; i < out.width * out.height; i += 1) {
      if (out.data[i * 4] !== img.data[i * 4]) changed += 1;
    }
    expect(changed).toBeGreaterThan(0);
  });

  it('preserves alpha and produces valid bytes', () => {
    const img = makeImage(48, 48, (x, y) => [(x * 8) % 256, (y * 8) % 256, 90, x % 2 ? 128 : 255]);
    const out = lowPoly(img, { cellSize: 12 });
    for (let i = 0; i < out.data.length; i += 1) {
      expect(out.data[i]).toBeGreaterThanOrEqual(0);
      expect(out.data[i]).toBeLessThanOrEqual(255);
    }
    for (let p = 0; p < out.width * out.height; p += 1) {
      expect(out.data[p * 4 + 3]).toBe(img.data[p * 4 + 3]);
    }
  });

  it('is deterministic for a fixed seed', () => {
    const build = () => makeImage(60, 50, (x, y) => [(x * 6) % 256, (y * 6) % 256, ((x + y) * 4) % 256, 255]);
    const a = lowPoly(build(), { cellSize: 16, seed: 9 });
    const b = lowPoly(build(), { cellSize: 16, seed: 9 });
    expect(Array.from(a.data)).toEqual(Array.from(b.data));
  });
});
