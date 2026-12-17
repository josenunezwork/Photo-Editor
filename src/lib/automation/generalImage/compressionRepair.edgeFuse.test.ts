import { describe, expect, it } from 'vitest';
import {
  edgeDistanceCalls, edgeDistancePasses, lumaEdgeDistances, lumaEdgeDistancesCalls, measureAxes, measureBleed,
  measureCompressionArtefacts, repairCompressionArtefacts, toPlanes, type Planes,
} from './compressionRepair';
import type { Raster } from './layerProgramTypes';

// Main's per-threshold edgeDistance, laplacian and measureRinging (before the fused seed), kept verbatim as oracles.
const STRONG_EDGE = 32, LUMA_EDGE = 24, BLEED_BAND = 3, RING_BAND = 4, MIN_BLEED = 0.4, MIN_BLEED_SAMPLES = 32;

function oracleEdgeDistance(planes: Planes, plane: Float32Array, threshold: number, cap: number): Uint8Array {
  const { width, height, opaque } = planes;
  const n = width * height;
  const dist = new Uint8Array(n).fill(cap + 1);
  for (let yy = 0; yy < height; yy += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = yy * width + x;
      if (!opaque[i]) continue;
      const v = plane[i]!;
      const step = Math.max(
        x > 0 && opaque[i - 1] ? Math.abs(v - plane[i - 1]!) : 0,
        x + 1 < width && opaque[i + 1] ? Math.abs(plane[i + 1]! - v) : 0,
        yy > 0 && opaque[i - width] ? Math.abs(v - plane[i - width]!) : 0,
        yy + 1 < height && opaque[i + width] ? Math.abs(plane[i + width]! - v) : 0,
      );
      if (step >= threshold) dist[i] = 0;
    }
  }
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
  return dist;
}

function oracleLaplacian(planes: Planes, i: number): number | null {
  const { width, y, opaque } = planes;
  if (!opaque[i - 1] || !opaque[i + 1] || !opaque[i - width] || !opaque[i + width]) return null;
  return Math.abs(4 * y[i]! - y[i - 1]! - y[i + 1]! - y[i - width]! - y[i + width]!);
}

function oracleMeasureRinging(planes: Planes, strong: Uint8Array): number {
  const { width, height, opaque } = planes;
  let halo = 0, haloCount = 0, flat = 0, flatCount = 0;
  for (let yy = 1; yy < height - 1; yy += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = yy * width + x;
      if (!opaque[i]) continue;
      const d = strong[i]!;
      if (d === 0 || d === 1) continue;
      const lap = oracleLaplacian(planes, i);
      if (lap === null) continue;
      if (d <= RING_BAND) { halo += lap; haloCount += 1; } else { flat += lap; flatCount += 1; }
    }
  }
  if (haloCount < 32 || flatCount < 32) return 1;
  return (halo / haloCount + 1) / (flat / flatCount + 1);
}

/** Main's measure() report: unchanged helpers (toPlanes, measureAxes, measureBleed) plus the oracles above. */
function oracleReport(image: Raster) {
  const planes = toPlanes(image);
  const axes = measureAxes(planes);
  const grid = axes[0].phase !== null && axes[1].phase !== null;
  const ringing = oracleMeasureRinging(planes, oracleEdgeDistance(planes, planes.y, STRONG_EDGE, RING_BAND + 2));
  const bleed = measureBleed(planes, oracleEdgeDistance(planes, planes.y, LUMA_EDGE, BLEED_BAND));
  const bleedRepair = bleed.samples >= MIN_BLEED_SAMPLES && bleed.score >= MIN_BLEED;
  return {
    detected: grid || bleedRepair,
    gridPhase: grid ? { x: axes[0].phase, y: axes[1].phase } : { x: null, y: null },
    blockiness: (axes[0].ratio + axes[1].ratio) / 2,
    ringing,
    chromaBleed: bleed.score,
  };
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

function raster(width: number, height: number, pixel: (x: number, y: number) => readonly [number, number, number, number]): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = pixel(x, y), i = (y * width + x) * 4;
    for (let c = 0; c < 4; c += 1) data[i + c] = Math.max(0, Math.min(255, Math.round(p[c]!)));
  }
  return { width, height, data };
}

/** 8x8 blocks whose seams sit at x, y ≡ phase (mod 8), each block a flat offset, with a hard edge that rings. */
function blocked(width: number, height: number, phase: number, seed: number, edge = true): Raster {
  const r = rng(seed);
  const offsets = Array.from({ length: 64 * 64 }, () => r() * 16 - 8);
  const cut = (width * 0.55) | 0;
  return raster(width, height, (x, y) => {
    const bx = Math.floor((x - phase + 64) / 8), by = Math.floor((y - phase + 64) / 8);
    let v = 90 + offsets[(by % 64) * 64 + (bx % 64)]!;
    if (edge) {
      if (x >= cut) v += 90;
      const d = Math.abs(x - cut);
      if (d >= 2 && d <= 4) v += (x & 1 ? 9 : -9);
    }
    return [v + 18, v, v - 14, 255];
  });
}

const imageCases: Array<[string, Raster]> = (() => {
  const r = rng(11);
  const noise = Array.from({ length: 67 * 53 * 3 }, () => r() * 255);
  const alphaMask = Array.from({ length: 77 * 59 }, () => (r() < 0.7 ? 255 : r() < 0.5 ? 0 : 254));
  const cases: Array<[string, Raster]> = [
    ['clean gradient', raster(83, 61, (x, y) => [x * 2, y * 3, 100, 255])],
    ['flat', raster(41, 37, () => [120, 120, 120, 255])],
    ['noise', raster(67, 53, (x, y) => { const i = (y * 67 + x) * 3; return [noise[i]!, noise[i + 1]!, noise[i + 2]!, 255]; })],
    ['hard edge with ringing, no grid', raster(101, 77, (x) => {
      const d = Math.abs(x - 50);
      const v = (x >= 50 ? 200 : 40) + (d >= 2 && d <= 4 ? (x & 1 ? 12 : -12) : 0);
      return [v, v, v, 255];
    })],
    ['chroma bleeding beside a luma edge', raster(96, 72, (x) => {
      const right = x >= 48, near = Math.abs(x - 48) <= 2;
      return right ? [210, 60, near ? 140 : 60, 255] : [40, 40, near ? 120 : 40, 255];
    })],
    ['transparent', raster(45, 39, (x, y) => [x * 5, y * 6, 30, 0])],
    ['partly opaque over blocking', (() => {
      const base = blocked(77, 59, 5, 21);
      const data = new Uint8Array(base.data);
      for (let i = 0; i < 77 * 59; i += 1) data[i * 4 + 3] = alphaMask[i]!;
      return { width: 77, height: 59, data };
    })()],
    ['1 x N', raster(1, 97, (_x, y) => [y % 13 === 4 ? 250 : 10, 40, 40, 255])],
    ['N x 1', raster(97, 1, x => [x % 11 === 2 ? 250 : 10, 40, 40, 255])],
    ['1 x 1', raster(1, 1, () => [9, 9, 9, 255])],
    ['2 x 3', raster(2, 3, (x, y) => [x * 200, y * 90, 10, 255])],
  ];
  for (let phase = 0; phase < 8; phase += 1) cases.push([`8x8 blocking at phase ${phase} (131 x 109)`, blocked(131, 109, phase, 100 + phase)]);
  cases.push(['8x8 blocking without an edge (125 x 99)', blocked(125, 99, 3, 77, false)]);
  return cases;
})();

function planesOf(width: number, height: number, value: (x: number, y: number) => number, opaque: (x: number, y: number) => boolean): Planes {
  const n = width * height;
  const y = new Float32Array(n), o = new Uint8Array(n);
  for (let yy = 0; yy < height; yy += 1) for (let x = 0; x < width; x += 1) {
    y[yy * width + x] = value(x, yy);
    o[yy * width + x] = opaque(x, yy) ? 1 : 0;
  }
  return { width, height, y, cb: new Float32Array(n), cr: new Float32Array(n), opaque: o };
}

const yes = () => true;
const planeCases: Array<[string, Planes]> = [
  ...imageCases.map(([name, image]) => [name, toPlanes(image)] as [string, Planes]),
  ...[23.999, 24, 28, 31.999, 32, 33].map(step => [`luma step of exactly ${step}`,
    planesOf(37, 29, (x, y) => ((x >= 18) !== (y >= 14) ? 60 + step : 60), yes)] as [string, Planes]),
  ['steps of 24 and 32 beside transparent pixels', planesOf(43, 31, (x) => (x % 7) * 8, (x, y) => (x * 7 + y * 3) % 5 !== 0)],
];

describe('lumaEdgeDistances equals main\'s two edgeDistance calls byte for byte', () => {
  for (const [name, planes] of planeCases) {
    it(name, () => {
      const { strong, luma } = lumaEdgeDistances(planes);
      expect(Array.from(strong)).toEqual(Array.from(oracleEdgeDistance(planes, planes.y, STRONG_EDGE, RING_BAND + 2)));
      expect(Array.from(luma)).toEqual(Array.from(oracleEdgeDistance(planes, planes.y, LUMA_EDGE, BLEED_BAND)));
      // The seed planes: a zero is a seed in both, and cap 0 is the bare seed indicator.
      expect(Array.from(strong, v => (v === 0 ? 0 : 1))).toEqual(Array.from(oracleEdgeDistance(planes, planes.y, STRONG_EDGE, 0)));
      expect(Array.from(luma, v => (v === 0 ? 0 : 1))).toEqual(Array.from(oracleEdgeDistance(planes, planes.y, LUMA_EDGE, 0)));
    });
  }

  it('the exact-step cells really sit on both sides of both thresholds (the oracle is not vacuous)', () => {
    const seeds = (step: number, threshold: number) => {
      const planes = planesOf(37, 29, (x, y) => ((x >= 18) !== (y >= 14) ? 60 + step : 60), yes);
      return oracleEdgeDistance(planes, planes.y, threshold, 0).some(v => v === 0);
    };
    expect([seeds(23.999, 24), seeds(24, 24), seeds(31.999, 32), seeds(32, 32), seeds(28, 32), seeds(28, 24)])
      .toEqual([false, true, false, true, false, true]);
  });
});

/** FNV-1a over the repaired bytes, captured from main's repairCompressionArtefacts on the same cells. */
function fnv(data: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i += 1) { h ^= data[i]!; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

const MAIN_REPAIR: Record<string, string> = {
  'clean gradient': 'identity d7b1c5b2',
  'flat': 'identity 6a2b9f70',
  'noise': 'identity 80ca20ed',
  'hard edge with ringing, no grid': 'identity d9cfe2e0',
  'chroma bleeding beside a luma edge': 'changed 725da3e5',
  'transparent': 'identity b4e70a55',
  'partly opaque over blocking': 'changed ea067c4d',
  '1 x N': 'identity 0f87356e',
  'N x 1': 'identity 941bd07e',
  '1 x 1': 'identity c7f9665f',
  '2 x 3': 'identity 428274d9',
  '8x8 blocking at phase 0 (131 x 109)': 'changed 060948b7',
  '8x8 blocking at phase 1 (131 x 109)': 'changed b3e955cd',
  '8x8 blocking at phase 2 (131 x 109)': 'changed 19fdc528',
  '8x8 blocking at phase 3 (131 x 109)': 'changed 3ebe4cc2',
  '8x8 blocking at phase 4 (131 x 109)': 'changed ca19fbff',
  '8x8 blocking at phase 5 (131 x 109)': 'changed 1bcb7a80',
  '8x8 blocking at phase 6 (131 x 109)': 'changed 6737ec85',
  '8x8 blocking at phase 7 (131 x 109)': 'changed 01180b3a',
  '8x8 blocking without an edge (125 x 99)': 'changed 118dcb42',
};

describe('measure() and repair equal main on every cell', () => {
  for (const [name, image] of imageCases) {
    it(name, () => {
      expect(measureCompressionArtefacts(image)).toEqual(oracleReport(image));
      const repaired = repairCompressionArtefacts(image);
      expect(`${repaired === image ? 'identity' : 'changed'} ${fnv(repaired.data)}`).toBe(MAIN_REPAIR[name]);
    });
  }

  it('the cells exercise ringing, grid and bleed repair (the oracle is not vacuous)', () => {
    const reports = imageCases.map(([, image]) => measureCompressionArtefacts(image));
    expect(reports.filter(report => report.gridPhase.x !== null).length).toBeGreaterThanOrEqual(8);
    expect(reports.some(report => report.ringing >= 1.5 && report.gridPhase.x !== null)).toBe(true);
    expect(reports.some(report => report.chromaBleed >= MIN_BLEED)).toBe(true);
    expect(Object.values(MAIN_REPAIR).filter(value => value.startsWith('changed')).length).toBeGreaterThanOrEqual(8);
  });

  it('the production entries reach the fused helper once per measurement and the per-plane helper never from it', () => {
    const image = blocked(131, 109, 2, 55);
    const fused = lumaEdgeDistancesCalls.count, single = edgeDistanceCalls.count, passes = edgeDistancePasses.count;
    measureCompressionArtefacts(image);
    expect([lumaEdgeDistancesCalls.count - fused, edgeDistanceCalls.count - single, edgeDistancePasses.count - passes])
      .toEqual([1, 0, 4]);
    const before = edgeDistanceCalls.count;
    const repaired = repairCompressionArtefacts(image);
    expect(repaired).not.toBe(image);
    expect(lumaEdgeDistancesCalls.count - fused).toBe(2);
    // The repair passes keep the per-plane helper: this cell measures ringing, so dering calls it once.
    expect(measureCompressionArtefacts(image).ringing).toBeGreaterThanOrEqual(1.5);
    expect(edgeDistanceCalls.count - before).toBe(1);
  });
});
