import { describe, expect, it } from 'vitest';

import { dilate, erode, nearestSiteIndex, siteBounds, squaredDistanceTransform } from './morphology';

// Private copies of the transform, `dilate` and `erode` as they were before the two-sweep column pass and the cropped
// erosion (main at cfb25a7e1ed1). The new code must reproduce them exactly, element for element.
function referenceTransform(sites: Uint8Array, width: number, height: number): Float64Array {
  const INF = 1e20;
  const out = new Float64Array(width * height);
  const n = Math.max(width, height);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
  const pass = (length: number): void => {
    let k = 0;
    v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < length; q += 1) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) {
        k -= 1;
        s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      }
      k += 1; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q += 1) {
      while (z[k + 1]! < q) k += 1;
      d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!;
    }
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

function referenceDilate(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return Uint8Array.from(mask, (value) => (value ? 1 : 0));
  const out = new Uint8Array(mask.length), limit = radius * radius;
  const bounds = siteBounds(mask, width, height, Math.ceil(radius));
  if (!bounds) return out;
  const sites = new Uint8Array(bounds.width * bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    const from = (bounds.y + y) * width + bounds.x;
    sites.set(mask.subarray(from, from + bounds.width), y * bounds.width);
  }
  const distance = referenceTransform(sites, bounds.width, bounds.height);
  for (let y = 0; y < bounds.height; y += 1) {
    const from = y * bounds.width, to = (bounds.y + y) * width + bounds.x;
    for (let x = 0; x < bounds.width; x += 1) out[to + x] = distance[from + x]! <= limit ? 1 : 0;
  }
  return out;
}

function referenceErode(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (radius <= 0) return Uint8Array.from(mask, (value) => (value ? 1 : 0));
  const outside = new Uint8Array(mask.length);
  for (let i = 0; i < mask.length; i += 1) outside[i] = mask[i] ? 0 : 1;
  const distance = referenceTransform(outside, width, height);
  const out = new Uint8Array(mask.length), limit = radius * radius;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, frame = Math.min(x + 1, width - x, y + 1, height - y);
      out[i] = mask[i] && distance[i]! > limit && frame * frame > limit ? 1 : 0;
    }
  }
  return out;
}

// `nearestSiteIndex` as it was before the boundary-only seed (main at b5d78ff435): every site starts the frontier.
function referenceNearestSiteIndex(sites: Uint8Array, width: number, height: number, maxSteps: number): Int32Array {
  const nearest = new Int32Array(sites.length).fill(-1);
  let frontier: number[] = [];
  for (let i = 0; i < sites.length; i += 1) if (sites[i]) { nearest[i] = i; frontier.push(i); }
  for (let step = 0; step < maxSteps && frontier.length; step += 1) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (nearest[j] === -1) { nearest[j] = nearest[i]!; next.push(j); }
        }
      }
    }
    frontier = next;
  }
  return nearest;
}

/** Seeded LCG in [0, 1). */
function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const KINDS = ['empty', 'sparse', 'half', 'full', 'row', 'column', 'edge', 'blob'] as const;

function makeMask(index: number): { mask: Uint8Array; width: number; height: number; kind: string } {
  const random = rng(0x9e3779b9 ^ Math.imul(index + 1, 2654435761));
  // Every 50th case is the largest size; the rest are spread over 1..257 by 1..193 with a bias toward small frames.
  const width = index % 50 === 0 ? 257 : 1 + Math.floor(random() ** 2 * 257);
  const height = index % 50 === 0 ? 193 : 1 + Math.floor(random() ** 2 * 193);
  const kind = KINDS[index % KINDS.length]!;
  const mask = new Uint8Array(width * height);
  const at = (x: number, y: number): void => { mask[y * width + x] = 1; };
  if (kind === 'sparse') for (let i = 0; i < mask.length; i += 1) mask[i] = random() < 0.01 ? 1 : 0;
  if (kind === 'half') for (let i = 0; i < mask.length; i += 1) mask[i] = random() < 0.5 ? 1 : 0;
  if (kind === 'full') mask.fill(1);
  if (kind === 'row') { const y = Math.floor(random() * height); for (let x = 0; x < width; x += 1) if (random() < 0.7) at(x, y); }
  if (kind === 'column') { const x = Math.floor(random() * width); for (let y = 0; y < height; y += 1) if (random() < 0.7) at(x, y); }
  if (kind === 'edge') {
    for (let x = 0; x < width; x += 1) { if (random() < 0.3) at(x, 0); if (random() < 0.3) at(x, height - 1); }
    for (let y = 0; y < height; y += 1) { if (random() < 0.3) at(0, y); if (random() < 0.3) at(width - 1, y); }
  }
  if (kind === 'blob') {
    // A product-shaped mask: a filled ellipse with holes, placed anywhere (often touching the frame).
    const cx = random() * width, cy = random() * height, rx = 1 + random() * width / 2, ry = 1 + random() * height / 2;
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1 && random() > 0.02) at(x, y);
    }
  }
  return { mask, width, height, kind };
}

function firstDifference(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) return -2;
  for (let i = 0; i < a.length; i += 1) if (!Object.is(a[i], b[i])) return i;
  return -1;
}

describe('morphology exactness against the pre-sweep implementation', () => {
  it('the distance transform, dilate and erode are bit-identical on 2,000 seeded masks', () => {
    const radii = [0, 1, 2.5, 7, 40];
    const seen = new Map<string, number>();
    let transformElements = 0, infinite = 0, finite = 0;
    for (let index = 0; index < 2000; index += 1) {
      const { mask, width, height, kind } = makeMask(index);
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      const got = squaredDistanceTransform(mask, width, height), want = referenceTransform(mask, width, height);
      const at = firstDifference(got, want);
      expect(at, `transform ${kind} ${width}x${height} case ${index} at ${at}`).toBe(-1);
      transformElements += got.length;
      for (const value of got) if (value === Infinity) infinite += 1; else finite += 1;
      for (const radius of radii) {
        expect(firstDifference(dilate(mask, width, height, radius), referenceDilate(mask, width, height, radius)), `dilate ${kind} ${width}x${height} r${radius} case ${index}`).toBe(-1);
        expect(firstDifference(erode(mask, width, height, radius), referenceErode(mask, width, height, radius)), `erode ${kind} ${width}x${height} r${radius} case ${index}`).toBe(-1);
      }
    }
    // The sweep reaches both outcomes: Infinity (site-less frames) and finite distances.
    expect(infinite).toBeGreaterThan(0);
    expect(finite).toBeGreaterThan(0);
    expect(transformElements).toBe(infinite + finite);
    expect([...seen.keys()].sort()).toEqual([...KINDS].sort());
    console.info(`morphology.exact: 2000 masks, ${transformElements} transform elements (${infinite} Infinity), kinds ${JSON.stringify(Object.fromEntries(seen))}`);
  }, 300_000);

  it('a site-less column next to a site column keeps exact finite row values', () => {
    // The trap: the old column pass left 1e20 + (q - v)^2 in a site-less column; the row pass must still read exact values.
    const width = 3, height = 200, mask = new Uint8Array(width * height);
    mask[150 * width + 2] = 1;
    const got = squaredDistanceTransform(mask, width, height);
    expect(firstDifference(got, referenceTransform(mask, width, height))).toBe(-1);
    expect(got[0]).toBe(4 + 150 * 150);
  });

  it('nearestSiteIndex gives the same index for every pixel as the all-sites seed on 200 seeded masks', () => {
    const seen = new Map<string, number>();
    let elements = 0, claimed = 0, tieSensitive = 0;
    const check = (mask: Uint8Array, width: number, height: number, label: string): void => {
      for (const steps of [0, 1, 3, 16]) {
        const got = nearestSiteIndex(mask, width, height, steps), want = referenceNearestSiteIndex(mask, width, height, steps);
        expect(firstDifference(got, want), `${label} ${width}x${height} steps ${steps}`).toBe(-1);
        elements += got.length;
        for (let i = 0; i < got.length; i += 1) if (got[i]! >= 0 && got[i] !== i) claimed += 1;
      }
    };
    for (let index = 0; index < 200; index += 1) {
      const { mask, width, height, kind } = makeMask(index);
      seen.set(kind, (seen.get(kind) ?? 0) + 1);
      check(mask, width, height, `${kind} case ${index}`);
    }
    // Hand-built traps: one-pixel holes inside a solid block touching three frame edges, and a checkerboard where
    // every non-site pixel has several equidistant sites (ties broken by scan order).
    const width = 40, height = 30, holes = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < 30; x += 1) holes[y * width + x] = 1;
    for (const [x, y] of [[5, 5], [12, 20], [0, 14], [29, 0], [17, 29]] as const) holes[y * width + x] = 0;
    check(holes, width, height, 'holes');
    const board = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) board[y * width + x] = (x + y) % 2;
    check(board, width, height, 'checkerboard');
    for (let i = 0; i < board.length; i += 1) if (!board[i]) tieSensitive += 1;
    expect(claimed).toBeGreaterThan(0);
    expect([...seen.keys()].sort()).toEqual([...KINDS].sort());
    console.info(`nearestSiteIndex exact: 202 masks x 4 step limits, ${elements} elements, ${claimed} claimed by a neighbour, ${tieSensitive} tie pixels`);
  }, 120_000);
});
