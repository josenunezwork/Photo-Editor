import { describe, expect, it } from 'vitest';
import {
  edgeDistanceCalls, measureCompressionArtefacts, propagateDistance, propagateDistanceCalls, repairCompressionArtefacts,
} from './compressionRepair';
import type { Raster } from './layerProgramTypes';

/** Main's propagateDistance (before the peeled edges), kept verbatim as the oracle. */
function oraclePropagate(dist: Uint8Array, width: number, height: number): void {
  for (let yy = 0; yy < height; yy += 1) {
    const row = yy * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      let v = dist[i]!;
      if (v === 0) continue;
      if (x > 0) v = Math.min(v, dist[i - 1]! + 1);
      if (yy > 0) {
        v = Math.min(v, dist[i - width]! + 1);
        if (x > 0) v = Math.min(v, dist[i - width - 1]! + 1);
        if (x + 1 < width) v = Math.min(v, dist[i - width + 1]! + 1);
      }
      dist[i] = v;
    }
  }
  for (let yy = height - 1; yy >= 0; yy -= 1) {
    const row = yy * width;
    for (let x = width - 1; x >= 0; x -= 1) {
      const i = row + x;
      let v = dist[i]!;
      if (v === 0) continue;
      if (x + 1 < width) v = Math.min(v, dist[i + 1]! + 1);
      if (yy + 1 < height) {
        v = Math.min(v, dist[i + width]! + 1);
        if (x > 0) v = Math.min(v, dist[i + width - 1]! + 1);
        if (x + 1 < width) v = Math.min(v, dist[i + width + 1]! + 1);
      }
      dist[i] = v;
    }
  }
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function seeded(width: number, height: number, cap: number, seeds: (x: number, y: number) => boolean): Uint8Array {
  const dist = new Uint8Array(width * height).fill(cap + 1);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) if (seeds(x, y)) dist[y * width + x] = 0;
  return dist;
}

type Case = [string, number, number, (x: number, y: number) => boolean];
const sizes: Array<[number, number]> = [[1, 1], [2, 2], [1, 13], [13, 1], [5, 3], [3, 5], [17, 11], [29, 23], [64, 9], [33, 2], [2, 33]];
const cases: Case[] = [];
for (const [w, h] of sizes) {
  cases.push([`${w}x${h} empty`, w, h, () => false], [`${w}x${h} full`, w, h, () => true]);
  const spots: Array<[string, number, number]> = [
    ['top-left', 0, 0], ['top-right', w - 1, 0], ['bottom-left', 0, h - 1], ['bottom-right', w - 1, h - 1],
    ['top edge', w >> 1, 0], ['bottom edge', w >> 1, h - 1], ['left edge', 0, h >> 1], ['right edge', w - 1, h >> 1],
    ['centre', w >> 1, h >> 1],
  ];
  for (const [name, sx, sy] of spots) cases.push([`${w}x${h} single seed ${name}`, w, h, (x, y) => x === sx && y === sy]);
  for (const density of [0.01, 0.08, 0.4]) {
    const r = rng(w * 977 + h * 31 + Math.round(density * 1000));
    const bits = Array.from({ length: w * h }, () => r() < density);
    cases.push([`${w}x${h} random seeds ${density}`, w, h, (x, y) => bits[y * w + x]!]);
  }
}

describe('propagateDistance equals main\'s chessboard passes byte for byte', () => {
  for (const [name, w, h, seeds] of cases) {
    it(name, () => {
      for (const cap of [0, 1, 3, 4, 6]) {
        const ours = seeded(w, h, cap, seeds), theirs = seeded(w, h, cap, seeds);
        propagateDistance(ours, w, h);
        oraclePropagate(theirs, w, h);
        expect(Array.from(ours)).toEqual(Array.from(theirs));
      }
    });
  }

  it('the random cells reach every distance up to the cap (the oracle is not vacuous)', () => {
    const r = rng(5);
    const bits = Array.from({ length: 29 * 23 }, () => r() < 0.01);
    const dist = seeded(29, 23, 6, (x, y) => bits[y * 29 + x]!);
    oraclePropagate(dist, 29, 23);
    expect(new Set(dist).size).toBe(8);
  });
});

function raster(width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number, number]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = pixel(x, y), i = (y * width + x) * 4;
    for (let c = 0; c < 4; c += 1) data[i + c] = Math.max(0, Math.min(255, Math.round(p[c]!)));
  }
  return { width, height, data };
}

/** 8x8 blocks at the given phase with a hard edge that rings (the edgeFuse test's cell). */
function blocked(width: number, height: number, phase: number, seed: number): Raster {
  const r = rng(seed);
  const offsets = Array.from({ length: 64 * 64 }, () => r() * 16 - 8);
  const cut = (width * 0.55) | 0;
  return raster(width, height, (x, y) => {
    const bx = Math.floor((x - phase + 64) / 8), by = Math.floor((y - phase + 64) / 8);
    let v = 90 + offsets[(by % 64) * 64 + (bx % 64)]!;
    if (x >= cut) v += 90;
    const d = Math.abs(x - cut);
    if (d >= 2 && d <= 4) v += (x & 1 ? 9 : -9);
    return [v + 18, v, v - 14, 255];
  });
}

function fnv(data: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i += 1) { h ^= data[i]!; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

describe('every caller reaches the peeled pass and keeps main\'s bytes', () => {
  const ringing = blocked(131, 109, 2, 55);
  const bleeding = raster(96, 72, (x) => {
    const right = x >= 48, near = Math.abs(x - 48) <= 2;
    return right ? [210, 60, near ? 140 : 60, 255] : [40, 40, near ? 120 : 40, 255];
  });

  it('measure() runs it twice (both luma planes)', () => {
    const before = propagateDistanceCalls.count;
    const report = measureCompressionArtefacts(ringing);
    expect(propagateDistanceCalls.count - before).toBe(2);
    expect(report.ringing).toBeGreaterThanOrEqual(1.5);
    expect(report.gridPhase).toEqual({ x: 2, y: 2 });
  });

  it('dering runs it once on top of measure(), and the repair equals main', () => {
    const calls = propagateDistanceCalls.count, single = edgeDistanceCalls.count;
    const repaired = repairCompressionArtefacts(ringing);
    // measure (2) + dering's edgeDistance (1); this cell has no bleed, so debleed does not run.
    expect([propagateDistanceCalls.count - calls, edgeDistanceCalls.count - single]).toEqual([3, 1]);
    expect(fnv(repaired.data)).toBe(MAIN.ringing);
  });

  it('debleed runs it once on top of measure(), and the repair equals main', () => {
    expect(measureCompressionArtefacts(bleeding).gridPhase).toEqual({ x: null, y: null });
    const calls = propagateDistanceCalls.count, single = edgeDistanceCalls.count;
    const repaired = repairCompressionArtefacts(bleeding);
    expect([propagateDistanceCalls.count - calls, edgeDistanceCalls.count - single]).toEqual([3, 1]);
    expect(fnv(repaired.data)).toBe(MAIN.bleeding);
  });
});

/** FNV-1a of main's repairCompressionArtefacts output on the two cells above. */
const MAIN = { ringing: 'aea03c13', bleeding: '725da3e5' };
