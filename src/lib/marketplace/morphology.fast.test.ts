// The interval-cover `dilate`/`erode` and the skip-empty-column `squaredDistanceTransformInto` must give the same bytes
// as the Felzenszwalb-Huttenlocher versions they replaced. `legacy` below is a frozen copy of those (main f886e38c88).
import { describe, expect, it } from 'vitest';

import { dilate, erode, squaredDistanceTransformInto } from './morphology';

const legacy = (() => {
  function sdt(sites: Uint8Array, width: number, height: number): Float64Array {
    const INF = 1e20;
    const out = new Float64Array(width * height);
    const n = Math.max(width, height);
    const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
    const pass = (length: number): void => {
      let k = 0;
      v[0] = 0; z[0] = -INF; z[1] = INF;
      for (let q = 1; q < length; q += 1) {
        let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
        while (s <= z[k]!) { k -= 1; s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!); }
        k += 1; v[k] = q; z[k] = s; z[k + 1] = INF;
      }
      k = 0;
      for (let q = 0; q < length; q += 1) { while (z[k + 1]! < q) k += 1; d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!; }
    };
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) f[y] = sites[y * width + x] ? 0 : INF;
      pass(height);
      for (let y = 0; y < height; y += 1) out[y * width + x] = d[y]!;
    }
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) f[x] = out[y * width + x]!;
      pass(width);
      for (let x = 0; x < width; x += 1) out[y * width + x] = d[x]! >= INF / 2 ? Infinity : d[x]!;
    }
    return out;
  }
  function bounds(mask: Uint8Array, width: number, height: number, margin: number) {
    let minX = width, minY = height, maxX = -1, maxY = -1;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (!mask[y * width + x]) continue;
      minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    if (maxX < 0) return null;
    const x0 = Math.max(0, minX - margin), y0 = Math.max(0, minY - margin);
    return { x: x0, y: y0, width: Math.min(width, maxX + margin + 1) - x0, height: Math.min(height, maxY + margin + 1) - y0 };
  }
  function copy(mask: Uint8Array): Uint8Array { const out = new Uint8Array(mask.length); for (let i = 0; i < mask.length; i += 1) out[i] = mask[i] ? 1 : 0; return out; }
  function dilateOld(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
    if (radius <= 0) return copy(mask);
    const out = new Uint8Array(mask.length), limit = radius * radius;
    const b = bounds(mask, width, height, Math.ceil(radius));
    if (!b) return out;
    const sites = new Uint8Array(Math.max(0, b.width * b.height));
    for (let y = 0; y < b.height; y += 1) for (let x = 0; x < b.width; x += 1) sites[y * b.width + x] = mask[(b.y + y) * width + b.x + x]!;
    const distance = sdt(sites, b.width, b.height);
    for (let y = 0; y < b.height; y += 1) for (let x = 0; x < b.width; x += 1) out[(b.y + y) * width + b.x + x] = distance[y * b.width + x]! <= limit ? 1 : 0;
    return out;
  }
  function erodeOld(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
    if (radius <= 0) return copy(mask);
    const out = new Uint8Array(mask.length), limit = radius * radius;
    const b = bounds(mask, width, height, 1);
    if (!b) return out;
    const outside = new Uint8Array(b.width * b.height);
    for (let y = 0; y < b.height; y += 1) for (let x = 0; x < b.width; x += 1) outside[y * b.width + x] = mask[(b.y + y) * width + b.x + x] ? 0 : 1;
    const distance = sdt(outside, b.width, b.height);
    for (let cy = 0; cy < b.height; cy += 1) for (let cx = 0; cx < b.width; cx += 1) {
      const x = b.x + cx, y = b.y + cy, i = y * width + x, frame = Math.min(x + 1, width - x, y + 1, height - y);
      out[i] = mask[i] && distance[cy * b.width + cx]! > limit && frame * frame > limit ? 1 : 0;
    }
    return out;
  }
  function intoOld(sites: Uint8Array, width: number, height: number): Int32Array {
    const d = sdt(sites, width, height), out = new Int32Array(width * height);
    for (let i = 0; i < d.length; i += 1) out[i] = d[i] === Infinity ? 2147483647 : d[i]!;
    return out;
  }
  return { dilate: dilateOld, erode: erodeOld, into: intoOld };
})();

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s / 4294967296; };
}

type Case = { name: string; mask: Uint8Array; width: number; height: number };

function cases(): Case[] {
  const out: Case[] = [];
  const rand = rng(20261211);
  const sizes: Array<[number, number]> = [[1, 1], [1, 9], [9, 1], [7, 5], [13, 17], [31, 23], [45, 61], [97, 33]];
  for (const [width, height] of sizes) {
    const n = width * height;
    out.push({ name: `empty ${width}x${height}`, mask: new Uint8Array(n), width, height });
    out.push({ name: `full ${width}x${height}`, mask: new Uint8Array(n).fill(1), width, height });
    for (const density of [0.003, 0.05, 0.4, 0.93]) {
      const mask = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) mask[i] = rand() < density ? (rand() < 0.5 ? 1 : 200) : 0;
      out.push({ name: `random ${density} ${width}x${height}`, mask, width, height });
    }
    // Edge-touching blob: a filled ellipse clipped by the right and bottom edges, with a hole.
    const blob = new Uint8Array(n);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const dx = (x - width * 0.8) / Math.max(1, width * 0.5), dy = (y - height * 0.9) / Math.max(1, height * 0.6);
      const hx = (x - width * 0.7) / Math.max(1, width * 0.1), hy = (y - height * 0.7) / Math.max(1, height * 0.1);
      blob[y * width + x] = dx * dx + dy * dy < 1 && hx * hx + hy * hy > 1 ? 1 : 0;
    }
    out.push({ name: `edge blob ${width}x${height}`, mask: blob, width, height });
    const single = new Uint8Array(n); single[Math.floor(n / 2)] = 1;
    out.push({ name: `single ${width}x${height}`, mask: single, width, height });
    const corner = new Uint8Array(n); corner[0] = 1; corner[n - 1] = 1;
    out.push({ name: `corners ${width}x${height}`, mask: corner, width, height });
  }
  return out;
}

const RADII = [...Array.from({ length: 65 }, (_, r) => r), -3, 0.5, 1.5, 2.25, 7.9, 12.01, 1000, Infinity, NaN];

function firstDiff(a: Uint8Array | Int32Array, b: Uint8Array | Int32Array): number {
  if (a.length !== b.length) return -2;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return i;
  return -1;
}

describe('morphology fast paths match the frozen FH versions byte for byte', () => {
  const all = cases();

  it('dilate, every radius 0..64 plus fractional, huge, Infinity, NaN and negative', () => {
    let compared = 0;
    for (const c of all) for (const radius of RADII) {
      const diff = firstDiff(dilate(c.mask, c.width, c.height, radius), legacy.dilate(c.mask, c.width, c.height, radius));
      if (diff !== -1) throw new Error(`dilate ${c.name} r=${radius} differs at ${diff}`);
      compared += 1;
    }
    console.log(`dilate frozen-copy cases compared: ${compared}`);
    expect(compared).toBe(all.length * RADII.length);
  });

  it('erode, every radius 0..64 plus fractional, huge, Infinity, NaN and negative', () => {
    let compared = 0;
    for (const c of all) for (const radius of RADII) {
      const diff = firstDiff(erode(c.mask, c.width, c.height, radius), legacy.erode(c.mask, c.width, c.height, radius));
      if (diff !== -1) throw new Error(`erode ${c.name} r=${radius} differs at ${diff}`);
      compared += 1;
    }
    console.log(`erode frozen-copy cases compared: ${compared}`);
    expect(compared).toBe(all.length * RADII.length);
  });

  it('squaredDistanceTransformInto, into a dirty larger buffer', () => {
    let compared = 0;
    for (const c of all) {
      const out = new Int32Array(c.width * c.height + 3).fill(-7);
      squaredDistanceTransformInto(c.mask, c.width, c.height, out);
      const diff = firstDiff(out.subarray(0, c.width * c.height), legacy.into(c.mask, c.width, c.height));
      if (diff !== -1) throw new Error(`squaredDistanceTransformInto ${c.name} differs at ${diff}`);
      expect(Array.from(out.subarray(c.width * c.height))).toEqual([-7, -7, -7]);
      compared += 1;
    }
    expect(compared).toBe(all.length);
  });

  it('a large sparse frame (wider than tall, one-pixel marks near the edges)', () => {
    const width = 401, height = 157, mask = new Uint8Array(width * height), rand = rng(7);
    for (let k = 0; k < 40; k += 1) mask[Math.floor(rand() * mask.length)] = 1;
    mask[0] = 1; mask[width - 1] = 1; mask[(height - 1) * width] = 1;
    for (const radius of [1, 3, 9, 25, 64, 150]) {
      expect(firstDiff(dilate(mask, width, height, radius), legacy.dilate(mask, width, height, radius))).toBe(-1);
      const inv = mask.map(v => (v ? 0 : 1));
      expect(firstDiff(erode(inv, width, height, radius), legacy.erode(inv, width, height, radius))).toBe(-1);
    }
    expect(firstDiff(squaredDistanceTransformInto(mask, width, height, new Int32Array(width * height)), legacy.into(mask, width, height))).toBe(-1);
  });
});
