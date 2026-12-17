import { describe, expect, it } from 'vitest';
import {
  edgeDistance, measureAxes, measureAxesCalls, measureBleed, measureBleedCalls, measureCompressionArtefacts,
  repairCompressionArtefacts, toPlanes, type AxisPhase, type Planes,
} from './compressionRepair';
import type { Raster } from './layerProgramTypes';

// The per-axis column walk and closure-based bleed this replaced, kept verbatim as oracles.
const STRUCTURE_STEP = 24, MIN_PHASE_SAMPLES = 64, MIN_PHASE_RATIO = 1.25, MIN_PHASE_EXCESS = 0.4;
const CHROMA_STEP = 2, BLEED_BAND = 3, LUMA_EDGE = 24, MIN_BLEED = 0.4, MIN_BLEED_SAMPLES = 32;

function oracleMeasureAxis(planes: Planes, horizontal: boolean): AxisPhase {
  const { width, height, y, opaque } = planes;
  const sums = new Float64Array(8), counts = new Uint32Array(8);
  const step = horizontal ? 1 : width;
  const length = horizontal ? width : height;
  const lines = horizontal ? height : width;
  const lineStep = horizontal ? width : 1;
  for (let line = 0; line < lines; line += 1) {
    const base = line * lineStep;
    for (let t = 2; t < length - 1; t += 1) {
      const i = base + t * step;
      if (!opaque[i - 2 * step] || !opaque[i - step] || !opaque[i] || !opaque[i + step]) continue;
      const d0 = Math.abs(y[i]! - y[i - step]!);
      const dl = Math.abs(y[i - step]! - y[i - 2 * step]!);
      const dr = Math.abs(y[i + step]! - y[i]!);
      if (d0 >= STRUCTURE_STEP || dl >= STRUCTURE_STEP || dr >= STRUCTURE_STEP) continue;
      sums[t & 7]! += d0;
      counts[t & 7]! += 1;
    }
  }
  const means = Array.from(sums, (sum, phase) => sum / Math.max(1, counts[phase]!));
  const peak = means.indexOf(Math.max(...means));
  let others = 0;
  for (let phase = 0; phase < 8; phase += 1) if (phase !== peak) others += means[phase]!;
  others /= 7;
  const ratio = (means[peak]! + 0.5) / (others + 0.5);
  const excess = means[peak]! - others;
  const enough = counts.every(count => count >= MIN_PHASE_SAMPLES);
  return { phase: enough && ratio >= MIN_PHASE_RATIO && excess >= MIN_PHASE_EXCESS ? peak : null, ratio, excess };
}

function oracleChromaStep(planes: Planes, i: number, x: number, yy: number): number {
  const { width, height, cb, cr, opaque } = planes;
  let best = 0;
  const probe = (j: number) => {
    if (!opaque[j]) return;
    best = Math.max(best, Math.abs(cb[i]! - cb[j]!), Math.abs(cr[i]! - cr[j]!));
  };
  if (x > 0) probe(i - 1);
  if (x + 1 < width) probe(i + 1);
  if (yy > 0) probe(i - width);
  if (yy + 1 < height) probe(i + width);
  return best;
}

function oracleMeasureBleed(planes: Planes, lumaEdges: Uint8Array): { score: number; samples: number } {
  const { width, height, opaque } = planes;
  let on = 0, off = 0, samples = 0;
  for (let yy = 0; yy < height; yy += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = yy * width + x;
      if (!opaque[i] || lumaEdges[i]! > BLEED_BAND) continue;
      const g = oracleChromaStep(planes, i, x, yy);
      if (g < CHROMA_STEP) continue;
      samples += 1;
      if (lumaEdges[i] === 0) on += g; else off += g;
    }
  }
  return { score: on + off > 0 ? off / (on + off) : 0, samples };
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}

const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

function raster(width: number, height: number, rgb: (x: number, y: number) => [number, number, number],
  alpha: (x: number, y: number) => number = () => 255): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let yy = 0; yy < height; yy += 1) for (let x = 0; x < width; x += 1) {
    const [r, g, b] = rgb(x, yy);
    const i = (yy * width + x) * 4;
    data[i] = clamp(r); data[i + 1] = clamp(g); data[i + 2] = clamp(b); data[i + 3] = alpha(x, yy);
  }
  return { width, height, data };
}

/** Smooth ground plus a per-block luma offset on a `size` grid starting at `phase`, with mild noise. */
function blocked(width: number, height: number, phase: number, size: number, amp: number, seed: number): Raster {
  const r = rng(seed);
  const cols = Math.ceil((width + size) / size), offsets = Array.from({ length: cols * Math.ceil((height + size) / size) }, () => (r() - 0.5) * amp);
  return raster(width, height, (x, y) => {
    const o = offsets[Math.floor((y - phase + size) / size) * cols + Math.floor((x - phase + size) / size)]!;
    const base = 70 + 90 * (x / width) + 30 * Math.sin(y / 11) + o + (r() - 0.5);
    return [base + 6, base, base - 6];
  });
}

const cases: Array<[string, Raster]> = (() => {
  const r = rng(11);
  const out: Array<[string, Raster]> = [
    ['clean gradient', raster(96, 80, (x, y) => [40 + x, 60 + y, 90])],
    ['flat', raster(64, 48, () => [128, 128, 128])],
    ['noise', raster(61, 47, () => [r() * 255, r() * 255, r() * 255])],
    ['low noise', raster(72, 72, () => { const v = 120 + r() * 6; return [v, v + 2, v - 2]; })],
  ];
  for (let phase = 0; phase < 8; phase += 1) out.push([`8x8 blocking at phase ${phase}`, blocked(120, 104, phase, 8, 10, 100 + phase)]);
  out.push(['8x8 blocking, size not divisible by 8', blocked(117, 91, 3, 8, 12, 7)]);
  out.push(['16x16 chroma blocking with luma edges', raster(128, 96, (x, y) => {
    const cb = ((x >> 4) + (y >> 4)) % 3 * 9 - 9, edge = x > 63 ? 90 : 0;
    return [100 + edge + cb, 100 + edge, 100 + edge - cb];
  })]);
  out.push(['chroma bleeding beside a luma edge', raster(80, 64, (x, y) => {
    const d = x - 40;
    const luma = d >= 0 ? 200 : 40, tint = Math.abs(d) <= 3 ? 30 - Math.abs(d) * 5 : 0;
    return [luma + tint, luma - tint, luma + ((y >> 3) & 1) * 3];
  })]);
  out.push(['blocking with transparent holes', (() => {
    const base = blocked(96, 88, 5, 8, 10, 3);
    const data = new Uint8Array(base.data);
    for (let yy = 0; yy < 88; yy += 1) for (let x = 0; x < 96; x += 1) {
      if ((x - 30) ** 2 + (yy - 40) ** 2 < 150 || (x > 60 && x < 80 && yy > 10 && yy < 30) || r() < 0.02) data[(yy * 96 + x) * 4 + 3] = 0;
    }
    return { width: 96, height: 88, data };
  })()]);
  out.push(['half-transparent alpha is not opaque', raster(40, 40, (x, y) => [x * 6, y * 6, 100], (x, y) => ((x + y) % 5 ? 255 : 254))]);
  out.push(['1 x N', blocked(1, 203, 2, 8, 14, 5)]);
  out.push(['N x 1', blocked(203, 1, 6, 8, 14, 6)]);
  out.push(['2 x N', blocked(2, 77, 1, 8, 14, 8)]);
  out.push(['N x 3', blocked(77, 3, 4, 8, 14, 9)]);
  out.push(['1 x 1', raster(1, 1, () => [5, 5, 5])]);
  out.push(['3 x 3', raster(3, 3, (x, y) => [x * 40, y * 40, 7])]);
  return out;
})();

function oracleReportFields(image: Raster) {
  const planes = toPlanes(image);
  const axes = [oracleMeasureAxis(planes, true), oracleMeasureAxis(planes, false)] as const;
  const grid = axes[0].phase !== null && axes[1].phase !== null;
  const bleed = oracleMeasureBleed(planes, edgeDistance(planes, planes.y, LUMA_EDGE, BLEED_BAND));
  const bleedRepair = bleed.samples >= MIN_BLEED_SAMPLES && bleed.score >= MIN_BLEED;
  return {
    detected: grid || bleedRepair,
    gridPhase: grid ? { x: axes[0].phase, y: axes[1].phase } : { x: null, y: null },
    blockiness: (axes[0].ratio + axes[1].ratio) / 2,
    chromaBleed: bleed.score,
  };
}

describe('measureAxes and measureBleed equal main\'s measureAxis and measureBleed exactly', () => {
  for (const [name, image] of cases) {
    it(name, () => {
      const planes = toPlanes(image);
      const before = measureAxesCalls.fallback;
      expect(measureAxes(planes)).toEqual([oracleMeasureAxis(planes, true), oracleMeasureAxis(planes, false)]);
      expect(measureAxesCalls.fallback).toBe(before);
      for (const threshold of [LUMA_EDGE, 32]) for (const cap of [0, BLEED_BAND, 6]) {
        const edges = edgeDistance(planes, planes.y, threshold, cap);
        expect(measureBleed(planes, edges)).toEqual(oracleMeasureBleed(planes, edges));
      }
      const { ringing: _ringing, ...report } = measureCompressionArtefacts(image);
      expect(report).toEqual(oracleReportFields(image));
    });
  }

  it('the blocked cells really measure each grid phase (the oracle is not vacuous)', () => {
    for (let phase = 0; phase < 8; phase += 1) {
      expect(measureCompressionArtefacts(blocked(120, 104, phase, 8, 10, 100 + phase)).gridPhase).toEqual({ x: phase, y: phase });
    }
    const bleeding = toPlanes(cases.find(([name]) => name.startsWith('chroma bleeding'))![1]);
    expect(oracleMeasureBleed(bleeding, edgeDistance(bleeding, bleeding.y, LUMA_EDGE, BLEED_BAND)).samples).toBeGreaterThan(0);
  });

  it('a frame past the exact-sum bound falls back to the per-axis walk and still matches', () => {
    const width = 2 ** 26 / STRUCTURE_STEP + 1, image = blocked(Math.ceil(width), 1, 0, 8, 14, 4);
    const planes = toPlanes(image);
    const before = measureAxesCalls.fallback;
    expect(measureAxes(planes)).toEqual([oracleMeasureAxis(planes, true), oracleMeasureAxis(planes, false)]);
    expect(measureAxesCalls.fallback - before).toBe(1);
  });

  it('the production entries reach both helpers once per measurement', () => {
    const image = blocked(120, 104, 3, 8, 10, 42);
    const axes = measureAxesCalls.count, bleed = measureBleedCalls.count;
    measureCompressionArtefacts(image);
    expect([measureAxesCalls.count - axes, measureBleedCalls.count - bleed]).toEqual([1, 1]);
    const repaired = repairCompressionArtefacts(image);
    expect([measureAxesCalls.count - axes, measureBleedCalls.count - bleed]).toEqual([2, 2]);
    expect(repaired).not.toBe(image);
  });
});
