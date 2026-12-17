import { describe, expect, it } from 'vitest';

import { SQUARED_DISTANCE_NO_SITE, squaredDistanceTransform, squaredDistanceTransformInto } from './morphology';

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Brute-force private reference for the Float64 function (no site -> Infinity).
function brute(sites: Uint8Array, w: number, h: number): Float64Array {
  const pts: number[] = [];
  for (let i = 0; i < sites.length; i += 1) if (sites[i]) pts.push(i);
  const out = new Float64Array(w * h);
  for (let i = 0; i < out.length; i += 1) {
    let best = Infinity;
    const x = i % w, y = (i / w) | 0;
    for (const p of pts) { const dx = x - (p % w), dy = y - ((p / w) | 0); best = Math.min(best, dx * dx + dy * dy); }
    out[i] = best;
  }
  return out;
}

const SIZES: Array<[number, number]> = [[1, 1], [7, 5], [16, 16], [31, 9], [9, 40], [48, 37]];

function makeMask(kind: number, w: number, h: number, r: () => number): Uint8Array {
  const m = new Uint8Array(w * h);
  if (kind === 0) return m;
  if (kind === 1) return m.fill(1);
  if (kind === 2) { m[Math.floor(r() * m.length)] = 1; return m; }
  if (kind === 3) { const y = Math.floor(r() * h); for (let x = 0; x < w; x += 1) m[y * w + x] = 1; return m; }
  if (kind === 4) { const x = Math.floor(r() * w); for (let y = 0; y < h; y += 1) m[y * w + x] = 1; return m; }
  const p = 0.02 + r() * 0.3;
  for (let i = 0; i < m.length; i += 1) m[i] = r() < p ? 1 : 0;
  return m;
}

describe('squaredDistanceTransformInto', () => {
  it('matches the Float64 transform on 200 seeded masks; the sentinel marks exactly the Infinity entries', () => {
    let cases = 0, sentinels = 0;
    for (let i = 0; i < 200; i += 1) {
      const r = rng(1000 + i), [w, h] = SIZES[i % SIZES.length]!;
      const mask = makeMask(i % 6, w, h, r);
      const f64 = squaredDistanceTransform(mask, w, h);
      const i32 = squaredDistanceTransformInto(mask, w, h, new Int32Array(w * h));
      expect(f64).toEqual(brute(mask, w, h));
      for (let k = 0; k < f64.length; k += 1) {
        if (f64[k] === Infinity) { expect(i32[k]).toBe(SQUARED_DISTANCE_NO_SITE); sentinels += 1; } else expect(i32[k]).toBe(f64[k]);
      }
      cases += 1;
    }
    expect(cases).toBe(200);
    expect(sentinels).toBeGreaterThan(0);
  });

  it('writes into the given buffer and returns it; a larger buffer is accepted', () => {
    const out = new Int32Array(100);
    const mask = new Uint8Array(12).fill(0); mask[0] = 1;
    expect(squaredDistanceTransformInto(mask, 4, 3, out)).toBe(out);
    expect(out[11]).toBe(9 + 4);
  });

  it('rejects frames whose largest squared distance would not fit, and short outputs, without wrapping', () => {
    expect(() => squaredDistanceTransformInto(new Uint8Array(1), 50000, 50000, new Int32Array(1))).toThrow(RangeError);
    expect(() => squaredDistanceTransformInto(new Uint8Array(4), 2, 2, new Int32Array(3))).toThrow(RangeError);
  });

  it('keeps the Float64 no-site result as Infinity', () => {
    expect(Array.from(squaredDistanceTransform(new Uint8Array(6), 3, 2))).toEqual([Infinity, Infinity, Infinity, Infinity, Infinity, Infinity]);
  });

  it('uses 4 bytes per pixel instead of 8', () => {
    expect(new Int32Array(12_000_000).byteLength).toBe(48_000_000);
    expect(squaredDistanceTransform(new Uint8Array(4), 2, 2).byteLength).toBe(32);
  });
});
