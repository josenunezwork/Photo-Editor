/**
 * Neither the Healing brush's patch construction nor its clone baseline maps
 * pixels through a per-pixel `strokeToSourceSample` helper anymore. Pinned
 * here: the patch `healPixelsFromStroke` hands to `healRegion`, and the healed
 * bytes it returns, are byte-equal to a frozen copy of the per-pixel
 * construction it replaced, across sample spaces, layer geometries, source
 * edges, alpha holes and dab sizes, with zero per-pixel sample helper calls.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PixelBuffer } from '@/lib/export/encode';
import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import {
  beginBrushStroke,
  extendBrushStroke,
  strokeCoverageAt,
  strokeDirtyRect,
  type BrushStroke,
} from '@/tools/paint/brush';
import * as heal from '@/tools/paint/heal';

import { clonePixelsFromStroke, cloneWalkRegionReads, healPatchBuilds, healPixelsFromStroke, strokeSourceSampleCalls } from './strokeSamples';

type Geometry = Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> & { quad?: Layer['quad'] };
type Space = 'document' | 'layer';
interface Point { x: number; y: number }

vi.mock('@/tools/paint/heal', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/tools/paint/heal')>();
  return { ...actual, healRegion: vi.fn(actual.healRegion) };
});

afterEach(() => { vi.mocked(heal.healRegion).mockClear(); });

// ── frozen copy of main's per-pixel patch construction (strokeSamples.ts before this change) ──

function oracleSample(x: number, y: number, offset: Point, space: Space, geometry: Geometry | null, width: number, height: number): { sx: number; sy: number } | null {
  const point = space === 'document' && geometry
    ? (() => { const p = sourceToDocumentPoint(geometry, { x: x + 0.5, y: y + 0.5 }); return { x: p.x + offset.x, y: p.y + offset.y }; })()
    : { x: x + offset.x, y: y + offset.y };
  const sx = Math.floor(point.x) - 0;
  const sy = Math.floor(point.y) - 0;
  return sx < 0 || sy < 0 || sx >= width || sy >= height ? null : { sx, sy };
}

interface Patch { srcPatch: Uint8ClampedArray; dstPatch: Uint8ClampedArray; holeMask: Uint8Array; patchW: number; patchH: number; px0: number; py0: number }

function oraclePatch(stroke: BrushStroke, source: PixelBuffer, destination: PixelBuffer, offset: Point, space: Space, geometry: Geometry | null): Patch {
  const covered = strokeDirtyRect(stroke)!;
  const px0 = Math.max(0, covered.x - 6);
  const py0 = Math.max(0, covered.y - 6);
  const patchW = Math.min(stroke.width, covered.x + covered.w + 6) - px0;
  const patchH = Math.min(stroke.height, covered.y + covered.h + 6) - py0;
  const srcPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const dstPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const holeMask = new Uint8Array(patchW * patchH);
  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    for (let x = 0; x < patchW; x += 1) {
      const lx = px0 + x;
      const di = (y * patchW + x) * 4;
      const o = (ly * destination.width + lx) * 4;
      const d = [destination.data[o] ?? 0, destination.data[o + 1] ?? 0, destination.data[o + 2] ?? 0, destination.data[o + 3] ?? 0];
      for (let c = 0; c < 4; c += 1) dstPatch[di + c] = d[c]!;
      const sample = oracleSample(lx, ly, offset, space, geometry, source.width, source.height);
      const so = sample ? (sample.sy * source.width + sample.sx) * 4 : -1;
      for (let c = 0; c < 4; c += 1) srcPatch[di + c] = sample ? source.data[so + c] ?? 0 : d[c]!;
      if (strokeCoverageAt(stroke, lx, ly) > 0) holeMask[y * patchW + x] = 1;
    }
  }
  return { srcPatch, dstPatch, holeMask, patchW, patchH, px0, py0 };
}

function oracleHeal(stroke: BrushStroke, source: PixelBuffer, destination: PixelBuffer, offset: Point, space: Space, geometry: Geometry | null): { out: Uint8Array; patch: Patch } {
  const out = clonePixelsFromStroke(stroke, source, offset, space, geometry);
  const patch = oraclePatch(stroke, source, destination, offset, space, geometry);
  const healed = heal.healRegion(patch.srcPatch, patch.dstPatch, patch.holeMask, patch.patchW, patch.patchH, { cap: 320 });
  for (let y = 0; y < patch.patchH; y += 1) {
    for (let x = 0; x < patch.patchW; x += 1) {
      if (!patch.holeMask[y * patch.patchW + x]) continue;
      const di = (y * patch.patchW + x) * 4;
      const oi = ((patch.py0 + y) * stroke.width + patch.px0 + x) * 4;
      if ((out[oi + 3] ?? 0) === 0) continue;
      for (let c = 0; c < 3; c += 1) out[oi + c] = healed[di + c] ?? out[oi + c]!;
    }
  }
  return { out, patch };
}

// ── synthetic cells ──

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function layer(width: number, height: number, seed: number, base: number, alpha: (x: number, y: number) => number = () => 255): PixelBuffer {
  const r = rng(seed);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    data[i] = base + r() * 60; data[i + 1] = base + r() * 40 + x % 7; data[i + 2] = base + r() * 50 + y % 5; data[i + 3] = alpha(x, y);
  }
  return { width, height, data };
}

/** A stroke with a plain Float32Array coverage over `inside`. */
function flatStroke(width: number, height: number, inside: (x: number, y: number) => number): BrushStroke {
  const coverage = new Float32Array(width * height);
  let x0 = width; let y0 = height; let x1 = -1; let y1 = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const value = inside(x, y);
    if (value <= 0) continue;
    coverage[y * width + x] = value;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return {
    width, height, documentOffset: { x: 0, y: 0 }, rotation: 0, displaySize: { w: width, h: height }, coverage,
    last: { x: 0, y: 0, pressure: 1 }, distanceSinceLastDab: 0, bounds: x1 < 0 ? null : { x0, y0, x1, y1 },
  };
}

const discStroke = (side: number, diameter: number) => flatStroke(side, side, (x, y) =>
  Math.hypot(x - side / 2, y - side / 2) <= diameter / 2 ? 0.25 + ((x * 7 + y * 3) % 4) / 4 : 0);

interface Cell { stroke: () => BrushStroke; offset: Point; space: Space; geometry: Geometry | null; sourceAlpha?: (x: number, y: number) => number }

const scaled: Geometry = { offset: { x: 5.25, y: -3.5 }, rotation: 0, size: { w: 96, h: 72 }, sourceSize: { w: 64, h: 48 } };
const rotated: Geometry = { offset: { x: -2.75, y: 4.125 }, rotation: 0.37, size: { w: 80, h: 60 }, sourceSize: { w: 64, h: 48 } };
const quad: Geometry = {
  offset: { x: 0, y: 0 }, rotation: 0, size: { w: 64, h: 48 }, sourceSize: { w: 64, h: 48 },
  quad: { corners: [{ x: 3, y: 1 }, { x: 70, y: 6 }, { x: 60, y: 50 }, { x: -4, y: 44 }] },
};
const midDisc = () => flatStroke(64, 48, (x, y) => (Math.hypot(x - 30.5, y - 22) < 13 ? 1 : 0));

const CELLS: Record<string, Cell> = {
  'identity transform': { stroke: midDisc, offset: { x: 0, y: 0 }, space: 'layer', geometry: null },
  'integer sample offset': { stroke: midDisc, offset: { x: 9, y: -7 }, space: 'layer', geometry: null },
  'fractional sample offset': { stroke: midDisc, offset: { x: 3.4999999, y: -2.5 }, space: 'layer', geometry: null },
  'negative fractional sample offset': { stroke: midDisc, offset: { x: -0.0000001, y: -11.75 }, space: 'layer', geometry: null },
  'document space without geometry': { stroke: midDisc, offset: { x: 1.5, y: 2.25 }, space: 'document', geometry: null },
  'scaled and translated layer geometry': { stroke: midDisc, offset: { x: -6.3, y: 1.8 }, space: 'document', geometry: scaled },
  'rotated layer geometry': { stroke: midDisc, offset: { x: 2.2, y: -4.9 }, space: 'document', geometry: rotated },
  'perspective quad geometry': { stroke: midDisc, offset: { x: -1.5, y: 0.5 }, space: 'document', geometry: quad },
  'source near the left edge': { stroke: midDisc, offset: { x: -22.5, y: 0 }, space: 'layer', geometry: null },
  'source near the right edge': { stroke: midDisc, offset: { x: 21.5, y: 0.5 }, space: 'layer', geometry: null },
  'source near the top edge': { stroke: midDisc, offset: { x: 0.25, y: -17.5 }, space: 'layer', geometry: null },
  'source near the bottom edge': { stroke: midDisc, offset: { x: 0, y: 16.75 }, space: 'layer', geometry: null },
  'document source straddling a corner': { stroke: midDisc, offset: { x: 20, y: -15 }, space: 'document', geometry: scaled },
  'stroke against the frame corner': { stroke: () => flatStroke(40, 30, (x, y) => (x < 9 && y < 7 ? 1 : 0)), offset: { x: -2.5, y: -1.5 }, space: 'layer', geometry: null },
  'alpha holes': { stroke: midDisc, offset: { x: 1.5, y: -1.5 }, space: 'layer', geometry: null, sourceAlpha: (x, y) => ((x + y) % 5 === 0 || (x > 25 && x < 31) ? 0 : 255) },
  '1xN dab': { stroke: () => flatStroke(30, 60, (x, y) => (x === 14 && y > 10 && y < 50 ? 1 : 0)), offset: { x: 0.5, y: 3 }, space: 'layer', geometry: null },
  '2x2 dab': { stroke: () => flatStroke(20, 20, (x, y) => (x >= 9 && x < 11 && y >= 9 && y < 11 ? 1 : 0)), offset: { x: -1.25, y: 0.75 }, space: 'layer', geometry: null },
  'production sparse-backed stroke': {
    stroke: () => {
      const options = { size: 40, hardness: 60, opacity: 100, flow: 80, spacing: 25, kind: 'brush' as const };
      const stroke = beginBrushStroke(160, 120, { x: 0, y: 0 }, { x: 50, y: 40, pressure: 1 }, options, null);
      extendBrushStroke(stroke, { x: 110, y: 80, pressure: 0.7 }, options, null);
      return stroke;
    },
    offset: { x: 7.5, y: -5.25 }, space: 'layer', geometry: null,
  },
  '511 px dab': { stroke: () => discStroke(600, 511), offset: { x: 0, y: 0 }, space: 'layer', geometry: null },
};

function coveredCount(stroke: BrushStroke): number {
  let count = 0;
  for (let y = 0; y < stroke.height; y += 1) for (let x = 0; x < stroke.width; x += 1) if (strokeCoverageAt(stroke, x, y) > 0) count += 1;
  return count;
}

function equalBytes(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

describe('healPixelsFromStroke patch construction', () => {
  for (const [name, cell] of Object.entries(CELLS)) {
    it(`hands the solve the same patch and returns the same bytes: ${name}`, () => {
      const stroke = cell.stroke();
      const source = layer(stroke.width, stroke.height, 7, 120, cell.sourceAlpha);
      const destination = layer(stroke.width, stroke.height, 9, 40, (x, y) => 150 + ((x * 3 + y) % 100));

      const builds = healPatchBuilds.count;
      const walkReads = cloneWalkRegionReads.count;
      const calls = strokeSourceSampleCalls.count;
      const healMock = vi.mocked(heal.healRegion);
      healMock.mockClear();
      const branch = healPixelsFromStroke(stroke, source, destination, cell.offset, cell.space, cell.geometry);
      // Both `cloneWalk` and `buildHealPatch` now hoist transforms and read
      // coverage by region, so zero per-pixel sample helper calls run.
      expect(healPatchBuilds.count).toBe(builds + 1);
      expect(cloneWalkRegionReads.count).toBe(walkReads + 1);
      expect(strokeSourceSampleCalls.count - calls).toBe(0);
      expect(coveredCount(stroke)).toBeGreaterThan(0);
      expect(healMock).toHaveBeenCalledTimes(1);
      const [srcPatch, dstPatch, holeMask, patchW, patchH] = healMock.mock.calls[0]!;

      const oracle = oracleHeal(stroke, source, destination, cell.offset, cell.space, cell.geometry);
      expect([patchW, patchH]).toEqual([oracle.patch.patchW, oracle.patch.patchH]);
      expect(equalBytes(dstPatch, oracle.patch.dstPatch)).toBe(true);
      expect(equalBytes(srcPatch, oracle.patch.srcPatch)).toBe(true);
      expect(equalBytes(holeMask, oracle.patch.holeMask)).toBe(true);
      expect(equalBytes(branch, oracle.out)).toBe(true);
    });
  }

  it('the edge cells really sample out of bounds and the quad cell really maps through the quad', () => {
    // Guards against a cell that silently degenerates to the in-bounds identity case.
    for (const name of ['source near the left edge', 'source near the right edge', 'source near the top edge', 'source near the bottom edge', 'document source straddling a corner']) {
      const cell = CELLS[name]!;
      const stroke = cell.stroke();
      const patch = oraclePatch(stroke, layer(stroke.width, stroke.height, 7, 120), layer(stroke.width, stroke.height, 9, 40), cell.offset, cell.space, cell.geometry);
      let outside = 0;
      for (let y = 0; y < patch.patchH; y += 1) for (let x = 0; x < patch.patchW; x += 1) {
        if (!oracleSample(patch.px0 + x, patch.py0 + y, cell.offset, cell.space, cell.geometry, stroke.width, stroke.height)) outside += 1;
      }
      expect(outside, name).toBeGreaterThan(0);
      expect(outside, name).toBeLessThan(patch.patchW * patch.patchH);
    }
    const q = sourceToDocumentPoint(quad, { x: 10.5, y: 10.5 });
    const plain = sourceToDocumentPoint({ ...quad, quad: undefined }, { x: 10.5, y: 10.5 });
    expect(q).not.toEqual(plain);
  });
});
