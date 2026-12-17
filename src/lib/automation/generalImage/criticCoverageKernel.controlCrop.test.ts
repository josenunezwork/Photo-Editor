import { describe, expect, it } from 'vitest';
import { controlEnergyStats, criticKernelReductionStats, rankCropsWithOptions, sampleResolvedMatteBuffer } from './criticCoverageKernel';
import type { PixelRect, Raster, ResolvedMatte } from './layerProgramTypes';

// Synthetic pixels only. The control crop's luma edge-energy plane of `before` is memoised per source buffer; the
// control box must stay equal to the pre-memo findControlCrop (copied here verbatim from main as the oracle), fed
// the same delta / matte inputs the ranker builds.

function oracleIou(a: PixelRect, b: PixelRect): number {
  const ix = Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
  const inter = ix * iy;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}
function oracleFindControlCrop(before: Uint8Array, delta: Uint8Array, insideAnyMatte: Uint8Array, width: number, height: number, existing: readonly PixelRect[]): PixelRect | null {
  const winW = Math.min(width, Math.min(256, Math.max(64, Math.floor(width / 2))));
  const winH = Math.min(height, Math.min(256, Math.max(64, Math.floor(height / 2))));
  if (winW < 16 || winH < 16) return null;
  const N = width * height;
  const blocked = new Uint8Array(N);
  const edgeEnergy = new Float32Array(N);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      if (insideAnyMatte[i] || delta[i]! > 2) {
        blocked[i] = 1;
      } else if (x > 0 && y > 0 && x < width - 1 && y < height - 1) {
        const o = i * 4, ox = (i + 1) * 4, oy = (i + width) * 4;
        const lum = 0.299 * before[o]! + 0.587 * before[o + 1]! + 0.114 * before[o + 2]!;
        const lx = 0.299 * before[ox]! + 0.587 * before[ox + 1]! + 0.114 * before[ox + 2]!;
        const ly = 0.299 * before[oy]! + 0.587 * before[oy + 1]! + 0.114 * before[oy + 2]!;
        edgeEnergy[i] = Math.abs(lum - lx) + Math.abs(lum - ly);
      }
    }
  }
  const stride = width + 1;
  const blockedInt = new Int32Array((width + 1) * (height + 1));
  const energyInt = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let bRow = 0, eRow = 0;
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      bRow += blocked[i]!;
      eRow += edgeEnergy[i]!;
      blockedInt[(y + 1) * stride + x + 1] = blockedInt[y * stride + x + 1]! + bRow;
      energyInt[(y + 1) * stride + x + 1] = energyInt[y * stride + x + 1]! + eRow;
    }
  }
  const step = Math.max(16, Math.floor(Math.min(winW, winH) / 4));
  let bestScore = -1;
  let bestRect: PixelRect | null = null;
  for (let y = 0; y <= height - winH; y += step) {
    for (let x = 0; x <= width - winW; x += step) {
      const bSum = blockedInt[(y + winH) * stride + x + winW]! - blockedInt[y * stride + x + winW]! - blockedInt[(y + winH) * stride + x]! + blockedInt[y * stride + x]!;
      if (bSum > 0) continue;
      const candidate: PixelRect = { x, y, width: winW, height: winH };
      if (existing.some(rect => oracleIou(rect, candidate) > 0.25)) continue;
      const eSum = energyInt[(y + winH) * stride + x + winW]! - energyInt[y * stride + x + winW]! - energyInt[(y + winH) * stride + x]! + energyInt[y * stride + x]!;
      const score = 1 + eSum;
      if (score > bestScore) { bestScore = score; bestRect = candidate; }
    }
  }
  return bestRect;
}

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
}
type Px = [number, number, number, number];
function image(width: number, height: number, paint: (x: number, y: number, next: () => number) => Px): Uint8Array {
  const next = rng(width * 131 + height), data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(paint(x, y, next), (y * width + x) * 4);
  return data;
}
function withPatch(before: Raster, patch: PixelRect, colour: Px): Raster {
  const data = before.data.slice();
  for (let y = patch.y; y < patch.y + patch.height; y++) for (let x = patch.x; x < patch.x + patch.width; x++) {
    if (x >= 0 && y >= 0 && x < before.width && y < before.height) data.set(colour, (y * before.width + x) * 4);
  }
  return { width: before.width, height: before.height, data };
}
function matteOver(roi: PixelRect): ResolvedMatte {
  return { roi, alpha: new Uint8Array(roi.width * roi.height).fill(255), band: new Uint8Array(roi.width * roi.height), reliable: true };
}

type Scene = { before: Raster; after: Raster; mattes: { layerId: string; matte: ResolvedMatte }[] };
function scene(width: number, height: number, paint: (x: number, y: number, next: () => number) => Px, patch: PixelRect, matte = false): Scene {
  const before: Raster = { width, height, data: image(width, height, paint) };
  return { before, after: withPatch(before, patch, [20, 220, 40, 255]), mattes: matte ? [{ layerId: 'L1', matte: matteOver(patch) }] : [] };
}
const scenes: () => Record<string, Scene> = () => ({
  flat: scene(320, 240, () => [128, 128, 128, 255], { x: 40, y: 40, width: 30, height: 30 }),
  hardEdge: scene(300, 260, (x, y) => (x > 150 && y > 60 && y < 200 ? [250, 10, 10, 255] : [5, 5, 240, 255]), { x: 20, y: 20, width: 24, height: 24 }, true),
  noise: scene(280, 280, (_x, _y, next) => [Math.floor(next() * 256), Math.floor(next() * 256), Math.floor(next() * 256), 255], { x: 200, y: 30, width: 40, height: 40 }),
  transparent: scene(260, 200, (x, y, next) => [x * 5 % 256, y * 3 % 256, Math.floor(next() * 256), 0], { x: 100, y: 80, width: 30, height: 20 }),
  frameEdgePatch: scene(330, 250, (x, y) => [(x * 7 + y) % 256, (y * 3) % 256, 90, 255], { x: 300, y: 0, width: 30, height: 40 }, true),
  frameEdgeCorner: scene(256, 256, (x, y, next) => [x % 256, y % 256, Math.floor(next() * 30), 255], { x: 0, y: 226, width: 30, height: 30 }),
  oneByN: scene(1, 300, (_x, y) => [y % 256, y % 256, y % 256, 255], { x: 0, y: 100, width: 1, height: 20 }),
  nByOne: scene(300, 1, x => [x % 256, 0, 0, 255], { x: 100, y: 0, width: 20, height: 1 }),
  narrow: scene(70, 400, (x, y) => [(x * 11) % 256, (y * 5) % 256, 60, 255], { x: 10, y: 300, width: 20, height: 30 }),
});

// The ranker's delta and `alpha > 0` matte mask, rebuilt here from the inputs.
function rankerInputs(s: Scene): { delta: Uint8Array; inside: Uint8Array } {
  const { width, height } = s.before, N = width * height, b = s.before.data, a = s.after.data;
  const delta = new Uint8Array(N), inside = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const o = i * 4;
    delta[i] = Math.max(Math.abs(b[o]! - a[o]!), Math.abs(b[o + 1]! - a[o + 1]!), Math.abs(b[o + 2]! - a[o + 2]!), Math.abs(b[o + 3]! - a[o + 3]!));
  }
  for (const { matte } of s.mattes) for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (sampleResolvedMatteBuffer(matte.alpha, matte.roi, x, y, width, height) > 0) inside[y * width + x] = 1;
  }
  return { delta, inside };
}
function expectOracleControl(name: string, s: Scene, k: number): void {
  const pairs = rankCropsWithOptions(s.before, s.after, s.mattes, k);
  const controlAt = pairs.findIndex(p => p.reason === 'control');
  const anomalies = (controlAt >= 0 ? pairs.slice(0, controlAt) : pairs).map(p => p.roi);
  const { delta, inside } = rankerInputs(s);
  const asked = pairs.length > 0 && anomalies.length < k;
  const want = asked ? oracleFindControlCrop(s.before.data, delta, inside, s.before.width, s.before.height, anomalies) : null;
  const got = controlAt >= 0 ? pairs[controlAt]!.roi : null;
  if (controlAt < 0 && asked) {
    // A missing control means the ranker found none and back-filled anomalies; the oracle must agree.
    expect(pairs.length, name).toBeGreaterThan(0);
    expect(oracleFindControlCrop(s.before.data, delta, inside, s.before.width, s.before.height, anomalies), name).toBeNull();
    return;
  }
  expect(got === null ? null : { ...got }, name).toEqual(want);
}

describe('control crop edge-energy memo', () => {
  it('picks the same control box as the pre-memo findControlCrop on every synthetic pair, first and repeat turn', () => {
    let controls = 0;
    for (const [name, s] of Object.entries(scenes())) {
      for (const k of [2, 4]) {
        for (let turn = 0; turn < 2; turn++) expectOracleControl(`${name} k=${k} turn ${turn}`, s, k);
        if (rankCropsWithOptions(s.before, s.after, s.mattes, k).some(p => p.reason === 'control')) controls++;
      }
    }
    // The control path is really reached (not every scene returning no crops).
    expect(controls).toBeGreaterThanOrEqual(8);
  });

  it('a second review turn on the same source computes one delta pass and 0 energy planes; a mutated or new buffer recomputes', () => {
    const stats = controlEnergyStats as typeof controlEnergyStats | undefined;
    expect(stats, 'controlEnergyStats counter').toBeDefined();
    const s = scenes().noise;
    const review = () => JSON.stringify(rankCropsWithOptions(s.before, s.after, s.mattes, 4));
    let e = { ...controlEnergyStats }, d = criticKernelReductionStats.deltaPasses;
    const first = review();
    expect(first).toContain('"control"');
    expect(criticKernelReductionStats.deltaPasses - d).toBe(1);
    expect(controlEnergyStats.computed - e.computed).toBe(1);

    e = { ...controlEnergyStats }; d = criticKernelReductionStats.deltaPasses;
    const second = review();
    expect(criticKernelReductionStats.deltaPasses - d).toBe(1);
    expect(controlEnergyStats.computed - e.computed).toBe(0);
    expect(controlEnergyStats.memoHits - e.memoHits).toBe(1);
    expect(second).toBe(first);

    // In-place mutation of `before` (outside the patch, so the control choice can move) misses and stays oracle-equal.
    for (let y = 150; y < 260; y++) for (let x = 20; x < 260; x++) s.before.data[(y * s.before.width + x) * 4] = 0;
    for (let y = 150; y < 260; y++) for (let x = 20; x < 260; x++) s.after.data[(y * s.before.width + x) * 4] = 0;
    e = { ...controlEnergyStats };
    expectOracleControl('mutated', s, 4);
    expect(controlEnergyStats.computed - e.computed).toBe(1);

    // A different buffer with equal bytes recomputes and agrees.
    const copy: Scene = { ...s, before: { ...s.before, data: s.before.data.slice() } };
    e = { ...controlEnergyStats };
    expect(JSON.stringify(rankCropsWithOptions(copy.before, copy.after, copy.mattes, 4))).toBe(JSON.stringify(rankCropsWithOptions(s.before, s.after, s.mattes, 4)));
    expect(controlEnergyStats.computed - e.computed).toBe(1);
  });
});
