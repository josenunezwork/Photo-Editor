import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { delaunay, LOW_POLY_WORKING_EDGE, lowPoly, type Point } from './lowPoly';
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
    // Every input pixel is unique, and a facet takes the colour of one pixel (its centroid), so a pixel the
    // renderer covered differs from its input except at that centroid. A hole keeps its input colour.
    const img = makeImage(80, 80, (x, y) => [x * 3, y * 3, 100, 255]);
    const out = lowPoly(img, { cellSize: 20, seed: 3 });
    let kept = 0;
    for (let i = 0; i < out.width * out.height; i += 1) {
      if (out.data[i * 4] === img.data[i * 4] && out.data[i * 4 + 1] === img.data[i * 4 + 1]) kept += 1;
    }
    expect(kept).toBeLessThan(out.width * out.height * 0.05);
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

  it('keeps images at or below LOW_POLY_WORKING_EDGE bit-identical to pre-cap output', () => {
    expect(LOW_POLY_WORKING_EDGE).toBe(1600);
    const width = 1600;
    const height = 1067;
    const data = new Uint8ClampedArray(width * height * 4);
    let s = 202 >>> 0;
    for (let i = 0; i < data.length; i += 4) {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      data[i] = (s >>> 24) & 0xff;
      data[i + 1] = (s >>> 16) & 0xff;
      data[i + 2] = (s >>> 8) & 0xff;
      data[i + 3] = (s & 15) === 0 ? 0 : 255;
    }
    const out = lowPoly({ width, height, data }, { cellSize: 40, jitter: 0.5, edgePoints: 1, seed: 1 });
    const sha = createHash('sha256').update(out.data).digest('hex');
    expect(sha).toBe('dea1766e0adf7c2a6bc3e2786631192998154aced367958ff7129818af4b99f7');
  });

  it('bounds triangulation above LOW_POLY_WORKING_EDGE while rendering sharp full-res facets on 3200x2400', () => {
    const width = 3200;
    const height = 2400;
    // Unique RGB per pixel block on a smooth gradient + crisp step so raw/unpainted pixels are detectable
    // and unique flat-facet colours reflect the bounded triangle count.
    const data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      const gy = (y * 255) / (height - 1);
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        data[i] = Math.round((x * 255) / (width - 1));
        data[i + 1] = Math.round(gy);
        data[i + 2] = x < width / 2 ? 40 : 210;
        data[i + 3] = (x === 0 && y === 0) ? 0 : 255;
      }
    }
    const out = lowPoly({ width, height, data }, { cellSize: 80, jitter: 0.5, edgePoints: 1, seed: 5 });
    expect(out.width).toBe(width);
    expect(out.height).toBe(height);
    // Transparent corner stays untouched.
    expect(out.data[3]).toBe(0);

    // Count distinct facet colours across the full 3200x2400 frame.
    // On a 1600x1200 working grid at cellSize=80, grid cells = 20x15 = 300 (~600 points, ~1200 triangles),
    // far below the ~4800 triangles an uncapped 3200x2400 mesh would produce.
    const colours = new Set<number>();
    for (let p = 1; p < width * height; p += 1) {
      const i = p * 4;
      colours.add((out.data[i]! << 16) | (out.data[i + 1]! << 8) | out.data[i + 2]!);
    }
    expect(colours.size).toBeGreaterThan(100);
    expect(colours.size).toBeLessThan(1800);

    // Full-resolution hull coverage: last row and last column are painted by flat facets (matching a neighbour).
    const key = (x: number, y: number) => {
      const i = (y * width + x) * 4;
      return (out.data[i]! << 16) | (out.data[i + 1]! << 8) | out.data[i + 2]!;
    };
    let edgeFlat = 0;
    for (let x = 1; x < width; x += 1) {
      if (key(x, height - 1) === key(x - 1, height - 1) || key(x, height - 1) === key(x, height - 2)) {
        edgeFlat += 1;
      }
    }
    expect(edgeFlat).toBeGreaterThan(width * 0.95);
  });
});
