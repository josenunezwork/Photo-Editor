import { describe, expect, it } from 'vitest';
import { findUnchangedTargetComponents, rankCropsWithOptions, unchangedTargetLabelStats } from './criticCoverageKernel';
import type { PixelRect, Raster, ResolvedMatte } from './layerProgramTypes';

// Synthetic pixels only. The unchanged-target labelling moved from a per-pixel flood fill to row runs + union-find;
// its candidates (order included) must stay equal to main's flood fill, copied here verbatim as the oracle.

const MAX_TILE = 512;
const MIN_MARGIN = 16;
const RANK_MIN_CROP_SIDE = 64;
const RANK_STRONG_DELTA = 6;
const RANK_SKIPPED_FRACTION = 0.08;

function oracleClamp(box: PixelRect, width: number, height: number, pad = MIN_MARGIN): PixelRect {
  const targetW = Math.min(width, Math.min(MAX_TILE, Math.max(RANK_MIN_CROP_SIDE, box.width + pad * 2)));
  const targetH = Math.min(height, Math.min(MAX_TILE, Math.max(RANK_MIN_CROP_SIDE, box.height + pad * 2)));
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const x = Math.max(0, Math.min(width - targetW, Math.round(cx - targetW / 2)));
  const y = Math.max(0, Math.min(height - targetH, Math.round(cy - targetH / 2)));
  return Object.freeze({ x, y, width: targetW, height: targetH });
}

function oracleFind(matte: ResolvedMatte, active: Uint8Array, delta: Uint8Array, width: number, height: number, layerId: string) {
  const x0 = Math.max(0, matte.roi.x);
  const y0 = Math.max(0, matte.roi.y);
  const x1 = Math.min(width, matte.roi.x + matte.roi.width);
  const y1 = Math.min(height, matte.roi.y + matte.roi.height);
  const rw = x1 - x0;
  const rh = y1 - y0;
  if (rw < 1 || rh < 1) return [];
  const visited = new Uint8Array(rw * rh);
  const stack = new Int32Array(rw * rh);
  const results: { layerId: string; roi: PixelRect; reason: string; tier: number; score: number }[] = [];
  for (let seed = 0; seed < rw * rh; seed += 1) {
    if (!active[seed] || visited[seed]) continue;
    visited[seed] = 1;
    let top = 0;
    stack[top++] = seed;
    let area = 0;
    let changed = 0;
    let minX = rw;
    let minY = rh;
    let maxX = -1;
    let maxY = -1;
    while (top > 0) {
      const idx = stack[--top]!;
      const ly = Math.floor(idx / rw);
      const lx = idx - ly * rw;
      area += 1;
      if (lx < minX) minX = lx;
      if (lx > maxX) maxX = lx;
      if (ly < minY) minY = ly;
      if (ly > maxY) maxY = ly;
      if (delta[(y0 + ly) * width + x0 + lx]! >= RANK_STRONG_DELTA) changed += 1;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = ly + dy;
        if (ny < 0 || ny >= rh) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = lx + dx;
          if (nx < 0 || nx >= rw) continue;
          const next = ny * rw + nx;
          if (active[next] && !visited[next]) {
            visited[next] = 1;
            stack[top++] = next;
          }
        }
      }
    }
    if (area < 16) continue;
    const changedFraction = changed / area;
    if (changedFraction < RANK_SKIPPED_FRACTION) {
      const compBox = { x: x0 + minX, y: y0 + minY, width: maxX - minX + 1, height: maxY - minY + 1 };
      results.push({ layerId, roi: oracleClamp(compBox, width, height), reason: 'unchanged-target', tier: 4, score: area * (1 - changedFraction) * 20 });
    }
  }
  return results;
}

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

const matteAt = (roi: PixelRect): ResolvedMatte => ({ roi, alpha: new Uint8Array(0), band: new Uint8Array(0), reliable: true });

interface Scene { name: string; width: number; height: number; roi: PixelRect; active: Uint8Array; delta: Uint8Array }

/** `paint(lx, ly)` decides `active` over the clipped box; delta is low noise with `changedAt` strong pixels. */
function scene(name: string, width: number, height: number, roi: PixelRect, paint: (lx: number, ly: number) => boolean, changedAt: (x: number, y: number) => boolean = () => false): Scene {
  const x0 = Math.max(0, roi.x), y0 = Math.max(0, roi.y);
  const rw = Math.max(0, Math.min(width, roi.x + roi.width) - x0), rh = Math.max(0, Math.min(height, roi.y + roi.height) - y0);
  const active = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y += 1) for (let x = 0; x < rw; x += 1) if (paint(x, y)) active[y * rw + x] = 1;
  const delta = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) delta[y * width + x] = changedAt(x, y) ? 40 : (x * 7 + y * 3) % 6;
  return { name, width, height, roi, active, delta };
}

function scenes(): Scene[] {
  const out: Scene[] = [];
  const full = { x: 0, y: 0, width: 80, height: 60 };
  out.push(scene('one blob', 80, 60, { x: 10, y: 8, width: 50, height: 40 }, (x, y) => (x - 25) ** 2 + (y - 20) ** 2 < 300));
  out.push(scene('one blob partly changed', 80, 60, { x: 10, y: 8, width: 50, height: 40 }, (x, y) => (x - 25) ** 2 + (y - 20) ** 2 < 300, (x, y) => x < 20 && y < 16));
  out.push(scene('many small blobs', 96, 72, { x: 0, y: 0, width: 96, height: 72 }, (x, y) => x % 9 < 5 && y % 7 < 4));
  out.push(scene('many blobs half changed', 96, 72, { x: 0, y: 0, width: 96, height: 72 }, (x, y) => x % 9 < 5 && y % 7 < 4, (x, y) => ((x / 9) | 0) % 2 === 0));
  out.push(scene('ring with hole', 80, 60, full, (x, y) => { const d = (x - 40) ** 2 + (y - 30) ** 2; return d < 600 && d > 150; }));
  out.push(scene('diagonal-only contact', 40, 40, { x: 0, y: 0, width: 40, height: 40 }, (x, y) => (x < 10 && y < 10) || (x >= 10 && x < 20 && y >= 10 && y < 20) || (x >= 21 && y >= 21)));
  out.push(scene('staircase diagonal', 40, 40, { x: 0, y: 0, width: 40, height: 40 }, (x, y) => x === y || x === y + 1 || (x === 39 - y)));
  out.push(scene('u shape joins late', 50, 40, { x: 0, y: 0, width: 50, height: 40 }, (x, y) => (x < 6 || (x >= 40 && x < 46)) || (y >= 30 && x < 46)));
  out.push(scene('w shape many merges', 60, 30, { x: 0, y: 0, width: 60, height: 30 }, (x, y) => x % 10 < 2 || y >= 26));
  for (const [nm, r] of [
    ['top-left corner', { x: -5, y: -5, width: 30, height: 30 }],
    ['top-right corner', { x: 60, y: -3, width: 30, height: 30 }],
    ['bottom-left corner', { x: -2, y: 40, width: 30, height: 30 }],
    ['bottom-right corner', { x: 55, y: 35, width: 40, height: 40 }],
    ['left edge', { x: -10, y: 10, width: 30, height: 30 }],
    ['right edge', { x: 60, y: 10, width: 30, height: 30 }],
    ['top edge', { x: 20, y: -10, width: 30, height: 30 }],
    ['bottom edge', { x: 20, y: 45, width: 30, height: 30 }],
  ] as const) out.push(scene(`blob on ${nm}`, 80, 60, r, (x, y) => (x + y) % 11 !== 0));
  out.push(scene('box fully off frame', 80, 60, { x: 100, y: 10, width: 20, height: 20 }, () => true));
  out.push(scene('1xN', 1, 64, { x: 0, y: 0, width: 1, height: 64 }, (_x, y) => y % 25 < 20));
  out.push(scene('Nx1', 64, 1, { x: 0, y: 0, width: 64, height: 1 }, x => x % 25 < 20));
  out.push(scene('1x1 frame', 1, 1, { x: 0, y: 0, width: 1, height: 1 }, () => true));
  out.push(scene('empty matte', 80, 60, full, () => false));
  out.push(scene('full matte', 80, 60, full, () => true));
  out.push(scene('full matte changed', 80, 60, full, () => true, (x, y) => (x + y) % 10 === 0));
  out.push(scene('checkerboard', 33, 31, { x: 0, y: 0, width: 33, height: 31 }, (x, y) => (x + y) % 2 === 0));
  out.push(scene('sparse checker', 33, 31, { x: 0, y: 0, width: 33, height: 31 }, (x, y) => x % 2 === 0 && y % 2 === 0));
  for (let s = 1; s <= 12; s += 1) {
    const r = rng(s), p = 0.3 + 0.04 * s;
    const w = 40 + s * 7, h = 30 + s * 5;
    const bits = Array.from({ length: w * h }, () => r() < p);
    const ch = Array.from({ length: w * h }, () => r() < 0.05);
    out.push(scene(`random ${s} p=${p.toFixed(2)}`, w, h, { x: s % 3 - 1, y: s % 4 - 1, width: w, height: h }, (x, y) => bits[y * w + x]!, (x, y) => ch[y * w + x]!));
  }
  return out;
}

describe('findUnchangedTargetComponents run labelling', () => {
  it('equals main flood fill (candidates and order) on synthetic mattes', () => {
    let compared = 0;
    let nonEmpty = 0;
    for (const sc of scenes()) {
      const matte = matteAt(sc.roi);
      const want = oracleFind(matte, sc.active, sc.delta, sc.width, sc.height, 'L');
      const got = findUnchangedTargetComponents(matte, sc.active, sc.delta, sc.width, sc.height, 'L');
      expect(got, sc.name).toEqual(want);
      compared += 1;
      if (want.length) nonEmpty += 1;
    }
    expect(compared).toBe(38);
    expect(nonEmpty, `non-empty scenes ${nonEmpty}`).toBeGreaterThan(20);
  });

  it('the production ranker reaches the labelling once per matte', () => {
    const width = 96, height = 80, N = width * height;
    const before: Raster = { width, height, data: new Uint8Array(N * 4) };
    for (let i = 0; i < N; i += 1) { before.data[i * 4] = (i * 13) % 251; before.data[i * 4 + 1] = (i * 7) % 241; before.data[i * 4 + 2] = 90; before.data[i * 4 + 3] = 255; }
    const after: Raster = { width, height, data: before.data.slice() };
    for (let y = 50; y < 70; y += 1) for (let x = 60; x < 90; x += 1) after.data[(y * width + x) * 4] = 255;
    const mk = (roi: PixelRect): ResolvedMatte => ({ roi, alpha: new Uint8Array(roi.width * roi.height).fill(255), band: new Uint8Array(roi.width * roi.height), reliable: true });
    const mattes = [{ layerId: 'a', matte: mk({ x: 4, y: 4, width: 30, height: 30 }) }, { layerId: 'b', matte: mk({ x: 58, y: 48, width: 34, height: 24 }) }];
    const callsBefore = unchangedTargetLabelStats.calls;
    const pairs = rankCropsWithOptions(before, after, mattes, 4);
    expect(unchangedTargetLabelStats.calls - callsBefore).toBe(2);
    expect(pairs.some(p => p.reason === 'unchanged-target')).toBe(true);
  });
});
