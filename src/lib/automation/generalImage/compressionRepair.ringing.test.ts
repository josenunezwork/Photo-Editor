import { describe, expect, it } from 'vitest';
import {
  edgeDistanceCalls, edgeDistancePasses, lumaEdgeDistances, lumaEdgeDistancesCalls, measureAxes, measureBleed,
  measureCompressionArtefacts, measureRinging, measureRingingCalls, propagateDistance, propagateDistanceCalls,
  propagateDistancePair, propagateDistancePairCalls, repairCompressionArtefacts, toPlanes, type CompressionArtefactReport,
  type Planes,
} from './compressionRepair';
import type { Raster } from './layerProgramTypes';

// Main's toPlanes, propagateDistance, lumaEdgeDistances and measureRinging (before the one-step seed, the paired
// propagation and the hoisted ringing loop), kept verbatim as oracles.
const STRONG_EDGE = 32, LUMA_EDGE = 24, BLEED_BAND = 3, RING_BAND = 4, MIN_BLEED = 0.4, MIN_BLEED_SAMPLES = 32;

function oracleToPlanes(image: Raster): Planes {
  const { width, height, data } = image;
  const n = width * height;
  const y = new Float32Array(n), cb = new Float32Array(n), cr = new Float32Array(n), opaque = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const r = data[i * 4]!, g = data[i * 4 + 1]!, b = data[i * 4 + 2]!;
    y[i] = 0.299 * r + 0.587 * g + 0.114 * b;
    cb[i] = -0.168736 * r - 0.331264 * g + 0.5 * b;
    cr[i] = 0.5 * r - 0.418688 * g - 0.081312 * b;
    opaque[i] = data[i * 4 + 3] === 255 ? 1 : 0;
  }
  return { width, height, y, cb, cr, opaque };
}

function oraclePropagate(dist: Uint8Array, width: number, height: number): void {
  const last = width - 1;
  let left = dist[0]!;
  for (let x = 1; x < width; x += 1) {
    const cur = dist[x]!, c = left + 1;
    if (c < cur) { dist[x] = c; left = c; } else left = cur;
  }
  for (let yy = 1; yy < height; yy += 1) {
    const row = yy * width, up = row - width;
    let u = dist[up]!, ur = width > 1 ? dist[up + 1]! : 255;
    let m = u < ur ? u : ur;
    let cur = dist[row]!;
    if (m + 1 < cur) { cur = m + 1; dist[row] = cur; }
    left = cur;
    let ul = u;
    u = ur;
    for (let x = 1; x < last; x += 1) {
      ur = dist[up + x + 1]!;
      m = left < ul ? left : ul;
      if (u < m) m = u;
      if (ur < m) m = ur;
      cur = dist[row + x]!;
      if (m + 1 < cur) { cur = m + 1; dist[row + x] = cur; }
      left = cur;
      ul = u;
      u = ur;
    }
    if (last >= 1) {
      m = left < ul ? left : ul;
      if (u < m) m = u;
      cur = dist[row + last]!;
      if (m + 1 < cur) dist[row + last] = m + 1;
    }
  }
  const bottom = (height - 1) * width;
  let right = dist[bottom + last]!;
  for (let x = last - 1; x >= 0; x -= 1) {
    const cur = dist[bottom + x]!, c = right + 1;
    if (c < cur) { dist[bottom + x] = c; right = c; } else right = cur;
  }
  for (let yy = height - 2; yy >= 0; yy -= 1) {
    const row = yy * width, down = row + width;
    let d = dist[down + last]!, dl = width > 1 ? dist[down + last - 1]! : 255;
    let m = d < dl ? d : dl;
    let cur = dist[row + last]!;
    if (m + 1 < cur) { cur = m + 1; dist[row + last] = cur; }
    right = cur;
    let dr = d;
    d = dl;
    for (let x = last - 1; x > 0; x -= 1) {
      dl = dist[down + x - 1]!;
      m = right < dr ? right : dr;
      if (d < m) m = d;
      if (dl < m) m = dl;
      cur = dist[row + x]!;
      if (m + 1 < cur) { cur = m + 1; dist[row + x] = cur; }
      right = cur;
      dr = d;
      d = dl;
    }
    if (last >= 1) {
      m = right < dr ? right : dr;
      if (d < m) m = d;
      cur = dist[row]!;
      if (m + 1 < cur) dist[row] = m + 1;
    }
  }
}

function oracleLumaEdgeDistances(planes: Planes): { strong: Uint8Array; luma: Uint8Array } {
  const { width, height, y, opaque } = planes;
  const n = width * height;
  const strong = new Uint8Array(n).fill(RING_BAND + 3), luma = new Uint8Array(n).fill(BLEED_BAND + 1);
  let up = new Float64Array(width), down = new Float64Array(width);
  for (let yy = 0; yy < height; yy += 1) {
    const row = yy * width;
    if (yy + 1 < height) {
      for (let x = 0; x < width; x += 1) {
        const j = row + x;
        down[x] = opaque[j] && opaque[j + width] ? Math.abs(y[j + width]! - y[j]!) : 0;
      }
    } else {
      down.fill(0);
    }
    let left = 0;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const right = x + 1 < width && opaque[i] && opaque[i + 1] ? Math.abs(y[i + 1]! - y[i]!) : 0;
      if (opaque[i]) {
        const step = Math.max(left, right, up[x]!, down[x]!);
        if (step >= STRONG_EDGE) strong[i] = 0;
        if (step >= LUMA_EDGE) luma[i] = 0;
      }
      left = right;
    }
    const swap = up; up = down; down = swap;
  }
  oraclePropagate(strong, width, height);
  oraclePropagate(luma, width, height);
  return { strong, luma };
}

function oracleMeasureRinging(planes: Planes, strong: Uint8Array): number {
  const { width, height, y, opaque } = planes;
  let halo = 0, haloCount = 0, flat = 0, flatCount = 0;
  for (let yy = 1; yy < height - 1; yy += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const i = yy * width + x;
      if (!opaque[i]) continue;
      const d = strong[i]!;
      if (d === 0 || d === 1) continue;
      if (!opaque[i - 1] || !opaque[i + 1] || !opaque[i - width] || !opaque[i + width]) continue;
      const lap = Math.abs(4 * y[i]! - y[i - 1]! - y[i + 1]! - y[i - width]! - y[i + width]!);
      if (d <= RING_BAND) { halo += lap; haloCount += 1; } else { flat += lap; flatCount += 1; }
    }
  }
  if (haloCount < 32 || flatCount < 32) return 1;
  return (halo / haloCount + 1) / (flat / flatCount + 1);
}

/** Main's measure() report: the unchanged helpers (measureAxes, measureBleed) plus the oracles above. */
function oracleReport(image: Raster): CompressionArtefactReport {
  const planes = oracleToPlanes(image);
  const axes = measureAxes(planes);
  const grid = axes[0].phase !== null && axes[1].phase !== null;
  const { strong, luma } = oracleLumaEdgeDistances(planes);
  const ringing = oracleMeasureRinging(planes, strong);
  const bleed = measureBleed(planes, luma);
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

/** 8x8 blocks at the given phase with a hard edge that rings (the edgeFuse/edgePeel tests' cell). */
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

/** A hard luma edge along `angle` degrees (0 = vertical step across x, 90 = across y) with ringing beside it. */
function edged(width: number, height: number, angle: number, alpha?: (x: number, y: number) => number): Raster {
  const t = (angle * Math.PI) / 180, cx = width / 2, cy = height / 2;
  return raster(width, height, (x, y) => {
    const s = (x - cx) * Math.cos(t) + (y - cy) * Math.sin(t);
    let v = s >= 0 ? 190 : 60;
    const d = Math.abs(s);
    if (d >= 1.5 && d <= 4.5) v += (Math.round(d) & 1 ? 11 : -11);
    return [v, v - 20, v + 15, alpha ? alpha(x, y) : 255];
  });
}

function noise(width: number, height: number, seed: number, amplitude: number): Raster {
  const r = rng(seed);
  return raster(width, height, () => {
    const v = 128 + (r() - 0.5) * amplitude;
    return [v + (r() - 0.5) * 30, v, v - (r() - 0.5) * 30, 255];
  });
}

const imageCases: Array<[string, Raster]> = [
  ['flat', raster(37, 29, () => [120, 120, 120, 255])],
  ['hard edge 0 degrees', edged(61, 47, 0)],
  ['hard edge 45 degrees', edged(61, 47, 45)],
  ['hard edge 90 degrees', edged(61, 47, 90)],
  ['8x8 block ringing (phase 2)', blocked(131, 109, 2, 55)],
  ['8x8 block ringing (phase 0, width 97)', blocked(97, 83, 0, 9)],
  ['noise (strong)', noise(53, 41, 3, 120)],
  ['noise (weak)', noise(50, 38, 4, 12)],
  ['transparent source', raster(45, 39, () => [200, 30, 30, 0])],
  ['partly transparent edge', edged(73, 59, 30, (x, y) => ((x * 7 + y * 3) % 11 === 0 || x < 6 ? 0 : (x > 66 ? 128 : 255)))],
  ['1x1', raster(1, 1, () => [10, 200, 30, 255])],
  ['1xN', edged(1, 41, 90)],
  ['Nx1', edged(41, 1, 0)],
  ['2x2', raster(2, 2, (x, y) => [x * 200, y * 200, 0, 255])],
  ['width 5 (not a multiple of 4)', edged(5, 23, 0)],
  ['width 13 (not a multiple of 4)', blocked(13, 31, 3, 21)],
];

const same = (a: ArrayLike<number>, b: ArrayLike<number>) => a.length === b.length
  && Array.prototype.every.call(a, (v: number, i: number) => Object.is(v, b[i]));

describe('measure()\'s helpers equal main\'s byte for byte', () => {
  for (const [name, image] of imageCases) {
    it(name, () => {
      const planes = toPlanes(image), main = oracleToPlanes(image);
      for (const key of ['y', 'cb', 'cr', 'opaque'] as const) expect(same(planes[key], main[key])).toBe(true);
      const ours = lumaEdgeDistances(planes), theirs = oracleLumaEdgeDistances(main);
      expect(Array.from(ours.strong)).toEqual(Array.from(theirs.strong));
      expect(Array.from(ours.luma)).toEqual(Array.from(theirs.luma));
      expect(Object.is(measureRinging(planes, ours.strong), oracleMeasureRinging(main, theirs.strong))).toBe(true);
      const report = measureCompressionArtefacts(image), mainReport = oracleReport(image);
      expect(report).toEqual(mainReport);
      for (const key of ['blockiness', 'ringing', 'chromaBleed'] as const) expect(Object.is(report[key], mainReport[key])).toBe(true);
    });
  }

  it('the cases are not vacuous: seeds, every distance, halo and flat ringing samples, and a detected grid', () => {
    const ringing = blocked(131, 109, 2, 55);
    const { strong, luma } = oracleLumaEdgeDistances(oracleToPlanes(ringing));
    expect(new Set(strong).size).toBe(RING_BAND + 4);
    expect(new Set(luma).size).toBe(BLEED_BAND + 2);
    expect(oracleReport(ringing).ringing).toBeGreaterThan(1.5);
    expect(oracleReport(ringing).gridPhase).toEqual({ x: 2, y: 2 });
    expect(oracleReport(edged(61, 47, 45)).ringing).not.toBe(1);
  });
});

describe('propagateDistancePair equals two propagateDistance calls byte for byte', () => {
  const sizes: Array<[number, number]> = [[1, 1], [2, 2], [1, 13], [13, 1], [5, 3], [3, 5], [17, 11], [29, 23], [33, 2], [2, 33]];
  for (const [w, h] of sizes) {
    it(`${w}x${h}`, () => {
      for (const [densityA, densityB, capA, capB] of [[0, 1, 6, 3], [0.02, 0.3, 6, 3], [0.1, 0.01, 0, 4], [1, 0, 1, 6]] as const) {
        const r = rng(w * 131 + h * 7 + capA);
        const a = new Uint8Array(w * h).map(() => (r() < densityA ? 0 : capA + 1));
        const b = new Uint8Array(w * h).map(() => (r() < densityB ? 0 : capB + 1));
        const a2 = a.slice(), b2 = b.slice();
        propagateDistancePair(a, b, w, h);
        oraclePropagate(a2, w, h);
        oraclePropagate(b2, w, h);
        expect([Array.from(a), Array.from(b)]).toEqual([Array.from(a2), Array.from(b2)]);
        const sep = a2.slice();
        propagateDistance(sep, w, h);
        expect(Array.from(sep)).toEqual(Array.from(a2));
      }
    });
  }
});

function fnv(data: Uint8Array): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < data.length; i += 1) { h ^= data[i]!; h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, '0');
}

describe('measure() and the dering repair path reach every changed function', () => {
  const ringing = blocked(131, 109, 2, 55);

  it('measure() runs the one-step seed, the paired propagation and the ringing loop once each', () => {
    const counts = () => [lumaEdgeDistancesCalls.count, propagateDistancePairCalls.count, measureRingingCalls.count,
      propagateDistanceCalls.count, edgeDistancePasses.count];
    const before = counts();
    measureCompressionArtefacts(ringing);
    // propagateDistanceCalls and edgeDistancePasses keep main's 2 and 4 for measure()'s two planes.
    expect(counts().map((v, i) => v - before[i]!)).toEqual([1, 1, 1, 2, 4]);
  });

  it('the dering repair reaches them through measure() and its bytes equal main\'s', () => {
    const fused = lumaEdgeDistancesCalls.count, pair = propagateDistancePairCalls.count, ring = measureRingingCalls.count;
    const single = edgeDistanceCalls.count;
    const repaired = repairCompressionArtefacts(ringing);
    expect([lumaEdgeDistancesCalls.count - fused, propagateDistancePairCalls.count - pair, measureRingingCalls.count - ring,
      edgeDistanceCalls.count - single]).toEqual([1, 1, 1, 1]);
    // FNV-1a of main's repairCompressionArtefacts on this cell (also pinned by the edgePeel test).
    expect(fnv(repaired.data)).toBe('aea03c13');
  });
});
