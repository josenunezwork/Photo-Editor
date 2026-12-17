/**
 * The Healing brush's clone baseline walks only the coverage extent (the stroke's
 * dirty rect united with a scan of its coverage buffer), not every pixel of the
 * drawable. Pinned here: `healPixelsFromStroke` returns bytes equal to a verbatim
 * copy of main's version (below) on synthetic cells — a 63 px dab on a 3000x2000
 * layer, dabs at each layer edge, a symmetry fork whose sibling paints outside the
 * primary's bounds, scaled/translated geometry, a fractional offset, alpha holes,
 * 1xN and 2x2 — and the per-pixel coverage reads it makes equal the extent's area.
 *
 * `HEAL_CLONE_BENCH=1` adds the main-vs-branch timing table at 63/255/511 px.
 */
import { describe, expect, it, vi } from 'vitest';

import type { PixelBuffer as ExportPixelBuffer } from '@/lib/export/encode';
import { prepareSourceToDocumentPoint, sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import {
  beginBrushStroke,
  forkBrushStroke,
  readStrokeCoverageRegion,
  strokeCoverageAt,
  strokeDirtyRect,
  type BrushStroke,
  type StrokeDirtyRect,
} from '@/tools/paint/brush';
import { healRegion } from '@/tools/paint/heal';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

import { cloneWalkRegionReads, healPixelsFromStroke } from './strokeSamples';

const reads = vi.hoisted(() => ({ on: false, count: 0 }));

vi.mock('@/tools/paint/brush', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/tools/paint/brush')>();
  return {
    ...actual,
    strokeCoverageAt: (stroke: BrushStroke, x: number, y: number) => {
      if (reads.on) reads.count += 1;
      return actual.strokeCoverageAt(stroke, x, y);
    },
  };
});

const oraclePhase = { clone: 0, patch: 0, solve: 0 };

// ── verbatim copy of main's strokeSamples.ts (4a60fc8e8d): strokeToSourceSample,
// clonePixelsFromStroke, buildHealPatch, healPixelsFromStroke; renamed, counters
// dropped, phase timers added ──

function strokeToSourceSample(
  x: number,
  y: number,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
  sourceWidth: number,
  sourceHeight: number,
  sourceOrigin: LocalPoint = { x: 0, y: 0 },
): { sx: number; sy: number } | null {
  const sourcePoint = sampleSpace === 'document' && layerGeometry
    ? (() => {
        const destinationPoint = sourceToDocumentPoint(layerGeometry, { x: x + 0.5, y: y + 0.5 });
        return {
          x: destinationPoint.x + sampleOffset.x,
          y: destinationPoint.y + sampleOffset.y,
        };
      })()
    : { x: x + sampleOffset.x, y: y + sampleOffset.y };
  const sx = Math.floor(sourcePoint.x) - sourceOrigin.x;
  const sy = Math.floor(sourcePoint.y) - sourceOrigin.y;

  if (sx < 0 || sy < 0 || sx >= sourceWidth || sy >= sourceHeight) {
    return null;
  }

  return { sx, sy };
}
/**
 * Coverage-scaled source sample for a stroke.
 *
 * With no `rect` this visits and allocates the whole drawable — `stroke.width *
 * stroke.height * 4` bytes, 64 MiB on a 4096² layer — which is what
 * {@link healPixelsFromStroke} needs, because its membrane solve indexes the
 * result with the full `stroke.width` stride.
 *
 * With a `rect` it visits only that rectangle and returns a tightly packed
 * `rect.w * rect.h * 4` buffer, ready to hand to `applyImageRegion` without a
 * second packing copy. `out`, when given, must be exactly that length; it is
 * zeroed first, because pixels the stroke does not cover must read as
 * transparent and a reused buffer still holds the previous frame's rect.
 */
function oracleClonePixelsFromStroke(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer' = 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null = null,
  rect: StrokeDirtyRect | null = null,
  out: Uint8Array | null = null,
  sourceOrigin: LocalPoint = { x: 0, y: 0 },
): Uint8Array {
  const originX = rect?.x ?? 0;
  const originY = rect?.y ?? 0;
  const width = rect?.w ?? stroke.width;
  const height = rect?.h ?? stroke.height;
  const data = out ?? new Uint8Array(width * height * 4);
  // A fresh allocation is already zero; a reused one still holds the previous
  // frame's rect, at a different origin and stride.
  out?.fill(0);

  for (let row = 0; row < height; row += 1) {
    const y = originY + row;

    for (let column = 0; column < width; column += 1) {
      const x = originX + column;
      const coverage = strokeCoverageAt(stroke, x, y);

      if (coverage <= 0) {
        continue;
      }

      const sample = strokeToSourceSample(x, y, sampleOffset, sampleSpace, layerGeometry, source.width, source.height, sourceOrigin);

      if (!sample) {
        continue;
      }

      const sourceOffset = (sample.sy * source.width + sample.sx) * 4;
      const targetOffset = (row * width + column) * 4;
      data[targetOffset] = source.data[sourceOffset] ?? 0;
      data[targetOffset + 1] = source.data[sourceOffset + 1] ?? 0;
      data[targetOffset + 2] = source.data[sourceOffset + 2] ?? 0;
      data[targetOffset + 3] = Math.round((source.data[sourceOffset + 3] ?? 0) * coverage);
    }
  }

  return data;
}
const UNPROJECTABLE_COORDINATE = -1e9;

/**
 * The heal membrane's inputs over `patch`: destination pixels, the source sampled
 * at every patch pixel (ignoring coverage, so the boundary ring has real source
 * values; destination where the sample is out of bounds, so the correction there
 * is neutral) and the covered-pixel hole mask.
 *
 * Byte-equal to sampling each pixel through {@link strokeToSourceSample}: the
 * document map is `prepareSourceToDocumentPoint`, which keeps the point helpers'
 * arithmetic order, and the per-pixel coordinate is still computed from the
 * pixel centre (never stepped), so floors at the source edge land the same way.
 * Only per-dab and per-row work is hoisted. `destination` lines up with the stroke.
 */
function buildHealPatch(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  destination: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
  patch: StrokeDirtyRect,
): { srcPatch: Uint8ClampedArray; dstPatch: Uint8ClampedArray; holeMask: Uint8Array } {
  const { x: px0, y: py0, w: patchW, h: patchH } = patch;
  const srcPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const dstPatch = new Uint8ClampedArray(patchW * patchH * 4);
  const holeMask = new Uint8Array(patchW * patchH);
  const coverage = readStrokeCoverageRegion(stroke, patch);
  const mapPoint = sampleSpace === 'document' && layerGeometry ? prepareSourceToDocumentPoint(layerGeometry) : null;
  const mapped = { x: 0, y: 0 };
  const offsetX = sampleOffset.x;
  const offsetY = sampleOffset.y;
  const sourceWidth = source.width;
  const sourceHeight = source.height;
  const sourceData = source.data;
  const destinationData = destination.data;

  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    const rowStart = y * patchW;
    // Destination row: a straight copy (`?? 0` past a short buffer = the zeros already there).
    const destinationRow = (ly * destination.width + px0) * 4;
    dstPatch.set(destinationData.subarray(destinationRow, destinationRow + patchW * 4), rowStart * 4);
    // Layer space: the sample row depends on y alone.
    const layerSy = Math.floor(ly + offsetY);

    for (let x = 0; x < patchW; x += 1) {
      const lx = px0 + x;
      const i = rowStart + x;
      const di = i * 4;
      let sx: number;
      let sy: number;
      if (mapPoint) {
        if (!mapPoint(lx + 0.5, ly + 0.5, mapped)) {
          mapped.x = UNPROJECTABLE_COORDINATE;
          mapped.y = UNPROJECTABLE_COORDINATE;
        }
        sx = Math.floor(mapped.x + offsetX);
        sy = Math.floor(mapped.y + offsetY);
      } else {
        sx = Math.floor(lx + offsetX);
        sy = layerSy;
      }
      if (sx < 0 || sy < 0 || sx >= sourceWidth || sy >= sourceHeight) {
        srcPatch[di] = dstPatch[di]!;
        srcPatch[di + 1] = dstPatch[di + 1]!;
        srcPatch[di + 2] = dstPatch[di + 2]!;
        srcPatch[di + 3] = dstPatch[di + 3]!;
      } else {
        const sourceOffset = (sy * sourceWidth + sx) * 4;
        srcPatch[di] = sourceData[sourceOffset] ?? 0;
        srcPatch[di + 1] = sourceData[sourceOffset + 1] ?? 0;
        srcPatch[di + 2] = sourceData[sourceOffset + 2] ?? 0;
        srcPatch[di + 3] = sourceData[sourceOffset + 3] ?? 0;
      }
      if (coverage[i]! > 0) holeMask[i] = 1;
    }
  }

  return { srcPatch, dstPatch, holeMask };
}
/** Long-edge cap (px) for the per-continue heal membrane solve, bounding cost on long strokes. */
const HEAL_SOLVE_CAP = 320;
/** Extra ring (px) of destination boundary added around the stroke's covered rect for the solve. */
const HEAL_BOUNDARY_MARGIN = 6;
/**
 * Gradient-domain healing brush: like {@link clonePixelsFromStroke} but the RGB
 * of the covered pixels is reconstructed so that source *texture* is kept while
 * the *tone* blends into the destination (the pre-stroke layer content) at the
 * stroke boundary — a seamless repair. Alpha stays coverage-scaled source alpha,
 * so compositing matches the clone path exactly. The Poisson solve runs on the
 * covered bounding rect plus a small boundary margin, capped in resolution.
 */
function oracleHealPixelsFromStroke(
  stroke: BrushStroke,
  source: ExportPixelBuffer,
  destination: ExportPixelBuffer,
  sampleOffset: LocalPoint,
  sampleSpace: 'document' | 'layer',
  layerGeometry: Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'> | null,
): Uint8Array {
  // Baseline: covered pixels carry raw source RGB + coverage-scaled source alpha.
  let t = performance.now();
  const output = oracleClonePixelsFromStroke(stroke, source, sampleOffset, sampleSpace, layerGeometry);
  oraclePhase.clone += performance.now() - t;

  const covered = strokeDirtyRect(stroke);
  // Destination must line up with the stroke buffer (both are active-layer source space).
  if (!covered || destination.width !== stroke.width || destination.height !== stroke.height) {
    return output;
  }

  // Expand the covered rect by a boundary ring so the membrane has fixed
  // destination-tone pixels to blend toward.
  const px0 = Math.max(0, covered.x - HEAL_BOUNDARY_MARGIN);
  const py0 = Math.max(0, covered.y - HEAL_BOUNDARY_MARGIN);
  const px1 = Math.min(stroke.width, covered.x + covered.w + HEAL_BOUNDARY_MARGIN);
  const py1 = Math.min(stroke.height, covered.y + covered.h + HEAL_BOUNDARY_MARGIN);
  const patchW = px1 - px0;
  const patchH = py1 - py0;
  if (patchW < 3 || patchH < 3) {
    return output;
  }

  t = performance.now();
  const { srcPatch, dstPatch, holeMask } = buildHealPatch(
    stroke, source, destination, sampleOffset, sampleSpace, layerGeometry, { x: px0, y: py0, w: patchW, h: patchH },
  );

  oraclePhase.patch += performance.now() - t;
  t = performance.now();
  const healed = healRegion(srcPatch, dstPatch, holeMask, patchW, patchH, { cap: HEAL_SOLVE_CAP });
  oraclePhase.solve += performance.now() - t;

  // Write the healed RGB back into the covered output pixels; keep the
  // coverage-scaled alpha computed by the clone baseline.
  for (let y = 0; y < patchH; y += 1) {
    const ly = py0 + y;
    for (let x = 0; x < patchW; x += 1) {
      if (!holeMask[y * patchW + x]) {
        continue;
      }
      const lx = px0 + x;
      const di = (y * patchW + x) * 4;
      const oi = (ly * stroke.width + lx) * 4;
      // Only override where the clone baseline actually placed a source sample.
      if ((output[oi + 3] ?? 0) === 0) {
        continue;
      }
      output[oi] = healed[di] ?? output[oi];
      output[oi + 1] = healed[di + 1] ?? output[oi + 1];
      output[oi + 2] = healed[di + 2] ?? output[oi + 2];
    }
  }

  return output;
}

// ── synthetic cells ──

type Geometry = Pick<Layer, 'offset' | 'rotation' | 'size' | 'sourceSize'>;

function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
}

function layer(width: number, height: number, seed: number, base: number, alpha: (x: number, y: number) => number = () => 255): ExportPixelBuffer {
  const r = rng(seed);
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = (y * width + x) * 4;
    data[i] = base + r() * 60; data[i + 1] = base + r() * 40 + x % 7; data[i + 2] = base + r() * 50 + y % 5; data[i + 3] = alpha(x, y);
  }
  return { width, height, data };
}

/** A plain Float32Array stroke; `bounds` may be given to understate the coverage. */
function flatStroke(width: number, height: number, inside: (x: number, y: number) => number, bounds?: BrushStroke['bounds']): BrushStroke {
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
    last: { x: 0, y: 0, pressure: 1 }, distanceSinceLastDab: 0, bounds: bounds !== undefined ? bounds : x1 < 0 ? null : { x0, y0, x1, y1 },
  };
}

const brush = (size: number) => ({ size, hardness: 60, opacity: 100, flow: 80, spacing: 25, kind: 'brush' as const });

/** One production dab (sparse-backed above 512²). */
function dab(width: number, height: number, x: number, y: number, size: number): BrushStroke {
  return beginBrushStroke(width, height, { x: 0, y: 0 }, { x, y, pressure: 1 }, brush(size), null);
}

const BIG_W = 3000;
const BIG_H = 2000;
let big: { source: ExportPixelBuffer; destination: ExportPixelBuffer } | null = null;
function bigLayers(): { source: ExportPixelBuffer; destination: ExportPixelBuffer } {
  big ??= { source: layer(BIG_W, BIG_H, 11, 120), destination: layer(BIG_W, BIG_H, 12, 40) };
  return big;
}

interface Cell {
  stroke: () => BrushStroke;
  layers: (stroke: BrushStroke) => { source: ExportPixelBuffer; destination: ExportPixelBuffer };
  offset: LocalPoint;
  space: 'document' | 'layer';
  geometry: Geometry | null;
}

const onBig = () => bigLayers();
const small = (alpha?: (x: number, y: number) => number) => (stroke: BrushStroke) => ({
  source: layer(stroke.width, stroke.height, 21, 110, alpha),
  destination: layer(stroke.width, stroke.height, 22, 50),
});
const scaled: Geometry = { offset: { x: 5.25, y: -3.5 }, rotation: 0, size: { w: 450, h: 300 }, sourceSize: { w: 300, h: 200 } };

const CELLS: Record<string, Cell> = {
  '63 px dab on 3000x2000': { stroke: () => dab(BIG_W, BIG_H, 1500.3, 1000.7, 63), layers: onBig, offset: { x: 40, y: -25 }, space: 'layer', geometry: null },
  'dab at the left edge': { stroke: () => dab(BIG_W, BIG_H, 3, 900, 63), layers: onBig, offset: { x: 60, y: 0 }, space: 'layer', geometry: null },
  'dab at the right edge': { stroke: () => dab(BIG_W, BIG_H, BIG_W - 2, 1200, 63), layers: onBig, offset: { x: -60, y: 5 }, space: 'layer', geometry: null },
  'dab at the top edge': { stroke: () => dab(BIG_W, BIG_H, 700, 1, 63), layers: onBig, offset: { x: 0, y: 70 }, space: 'layer', geometry: null },
  'dab at the bottom edge': { stroke: () => dab(BIG_W, BIG_H, 2100, BIG_H - 4, 63), layers: onBig, offset: { x: 3, y: -80 }, space: 'layer', geometry: null },
  'dab at the corner, source off the layer': { stroke: () => dab(BIG_W, BIG_H, 0, 0, 63), layers: onBig, offset: { x: -10, y: -10 }, space: 'layer', geometry: null },
  'symmetry fork, primary (sibling paints outside its bounds)': {
    stroke: () => { const primary = dab(BIG_W, BIG_H, 500, 500, 63); forkBrushStroke(primary, { x: 2500, y: 1500, pressure: 1 }, brush(63), null); return primary; },
    layers: onBig, offset: { x: 30, y: 30 }, space: 'layer', geometry: null,
  },
  'symmetry fork, sibling': {
    stroke: () => { const primary = dab(BIG_W, BIG_H, 500, 500, 63); return forkBrushStroke(primary, { x: 2500, y: 1500, pressure: 1 }, brush(63), null); },
    layers: onBig, offset: { x: -30, y: 30 }, space: 'layer', geometry: null,
  },
  'flat buffer with coverage outside its bounds': {
    stroke: () => flatStroke(200, 150, (x, y) => (Math.hypot(x - 40, y - 40) < 12 || Math.hypot(x - 160, y - 110) < 9 ? 0.75 : 0), { x0: 28, y0: 28, x1: 52, y1: 52 }),
    layers: small(), offset: { x: 5, y: 3 }, space: 'layer', geometry: null,
  },
  'scaled and translated layer geometry': { stroke: () => dab(300, 200, 150.5, 90.25, 41), layers: small(), offset: { x: -6.3, y: 1.8 }, space: 'document', geometry: scaled },
  'fractional sample offset': { stroke: () => dab(300, 200, 120, 100, 37), layers: small(), offset: { x: 3.4999999, y: -2.5 }, space: 'layer', geometry: null },
  'alpha holes': { stroke: () => dab(300, 200, 150, 100, 45), layers: small((x, y) => ((x + y) % 5 === 0 || (x > 140 && x < 147) ? 0 : 255)), offset: { x: 1.5, y: -1.5 }, space: 'layer', geometry: null },
  '1xN dab': { stroke: () => flatStroke(30, 60, (x, y) => (x === 14 && y > 10 && y < 50 ? 1 : 0)), layers: small(), offset: { x: 0.5, y: 3 }, space: 'layer', geometry: null },
  '2x2 dab': { stroke: () => flatStroke(20, 20, (x, y) => (x >= 9 && x < 11 && y >= 9 && y < 11 ? 1 : 0)), layers: small(), offset: { x: -1.25, y: 0.75 }, space: 'layer', geometry: null },
  'empty stroke': { stroke: () => flatStroke(40, 30, () => 0), layers: small(), offset: { x: 0, y: 0 }, space: 'layer', geometry: null },
  'destination size mismatch': {
    stroke: () => dab(120, 90, 60, 45, 21),
    layers: (stroke) => ({ source: layer(stroke.width, stroke.height, 31, 100), destination: layer(stroke.width - 1, stroke.height, 32, 40) }),
    offset: { x: 2, y: 2 }, space: 'layer', geometry: null,
  },
};

/** Bounding rect of every covered pixel, from one scan of the whole buffer. */
function scannedCoverage(stroke: BrushStroke): StrokeDirtyRect | null {
  const coverage = readStrokeCoverageRegion(stroke, { x: 0, y: 0, w: stroke.width, h: stroke.height });
  let x0 = Infinity; let y0 = Infinity; let x1 = -1; let y1 = -1;
  for (let y = 0; y < stroke.height; y += 1) for (let x = 0; x < stroke.width; x += 1) {
    if ((coverage[y * stroke.width + x] ?? 0) <= 0) continue;
    x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y);
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function union(a: StrokeDirtyRect | null, b: StrokeDirtyRect | null): StrokeDirtyRect | null {
  if (!a) return b;
  if (!b) return a;
  const x = Math.min(a.x, b.x); const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function firstDifference(a: Uint8Array, b: Uint8Array): number {
  if (a.length !== b.length) return -2;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return i;
  return -1;
}

describe('healPixelsFromStroke clone baseline', () => {
  const visited: Record<string, string> = {};

  for (const [name, cell] of Object.entries(CELLS)) {
    it(`${name}: byte-equal to main, walking only the coverage extent`, () => {
      const stroke = cell.stroke();
      const { source, destination } = cell.layers(stroke);
      const scanned = scannedCoverage(stroke);
      const dirty = strokeDirtyRect(stroke);
      const extent = union(dirty, scanned);
      const expected = oracleHealPixelsFromStroke(stroke, source, destination, cell.offset, cell.space, cell.geometry);
      const startRegionCalls = cloneWalkRegionReads.count;
      const startRegionPixels = cloneWalkRegionReads.pixels;
      reads.count = 0;
      reads.on = true;
      const actual = healPixelsFromStroke(stroke, source, destination, cell.offset, cell.space, cell.geometry);
      reads.on = false;
      const area = extent ? extent.w * extent.h : 0;
      const regionCalls = cloneWalkRegionReads.count - startRegionCalls;
      const regionPixels = cloneWalkRegionReads.pixels - startRegionPixels;
      const outside = Boolean(scanned && dirty && extent!.w * extent!.h !== dirty.w * dirty.h);
      visited[name] = `${regionPixels} of ${stroke.width * stroke.height} (${reads.count} per-pixel reads)${outside ? ' (coverage outside dirty rect)' : ''}`;
      expect(firstDifference(actual, expected)).toBe(-1);
      if (stroke.width === BIG_W && !outside) expect(regionPixels).toBeLessThan(stroke.width * stroke.height / 1000);
      expect(actual.length).toBe(stroke.width * stroke.height * 4);
      // Production cloneWalk reads coverage once per extent via readStrokeCoverageRegion
      // (zero per-pixel strokeCoverageAt WeakMap/Map lookups).
      expect(reads.count).toBe(0);
      expect(regionCalls).toBe(area > 0 ? 1 : 0);
      expect(regionPixels).toBe(area);
    });
  }

  it('the fork cells really put coverage outside the primary stroke\'s own bounds', () => {
    const primary = dab(BIG_W, BIG_H, 500, 500, 63);
    forkBrushStroke(primary, { x: 2500, y: 1500, pressure: 1 }, brush(63), null);
    const dirty = strokeDirtyRect(primary)!;
    const coverage = readStrokeCoverageRegion(primary, { x: 2400, y: 1400, w: 200, h: 200 });
    expect(dirty.x + dirty.w).toBeLessThan(600);
    expect(coverage.some((value) => value > 0)).toBe(true);
  });

  it('reports visited pixels per cell', () => {
    // eslint-disable-next-line no-console
    console.log(`heal clone walk, coverage reads per cell:\n${Object.entries(visited).map(([k, v]) => `  ${k}: ${v}`).join('\n')}`);
    expect(Object.keys(visited).length).toBe(Object.keys(CELLS).length);
  });
});

describe.skipIf(!process.env.HEAL_CLONE_BENCH)('heal clone bench (HEAL_CLONE_BENCH=1)', () => {
  it('63/255/511 px on 3000x2000, median of 5 interleaved', () => {
    const { source, destination } = bigLayers();
    const median = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;
    const lines: string[] = ['| dab | main total ms | main clone ms | main patch ms | main solve ms | branch total ms | branch clone ms |', '|---|---|---|---|---|---|---|'];
    for (const size of [63, 255, 511]) {
      const stroke = dab(BIG_W, BIG_H, 1500, 1000, size);
      const main: number[] = []; const mainClone: number[] = []; const mainPatch: number[] = []; const mainSolve: number[] = [];
      const branch: number[] = []; const branchClone: number[] = [];
      healPixelsFromStroke(stroke, source, destination, { x: 40, y: 30 }, 'layer', null);
      for (let run = 0; run < 5; run += 1) {
        oraclePhase.clone = 0; oraclePhase.patch = 0; oraclePhase.solve = 0;
        let t = performance.now();
        oracleHealPixelsFromStroke(stroke, source, destination, { x: 40, y: 30 }, 'layer', null);
        main.push(performance.now() - t);
        mainClone.push(oraclePhase.clone); mainPatch.push(oraclePhase.patch); mainSolve.push(oraclePhase.solve);
        t = performance.now();
        healPixelsFromStroke(stroke, source, destination, { x: 40, y: 30 }, 'layer', null);
        const total = performance.now() - t;
        branch.push(total);
        // Branch clone share = branch total minus the unchanged patch + solve of this run.
        branchClone.push(Math.max(0, total - oraclePhase.patch - oraclePhase.solve));
      }
      lines.push(`| ${size} | ${median(main).toFixed(1)} | ${median(mainClone).toFixed(1)} | ${median(mainPatch).toFixed(1)} | ${median(mainSolve).toFixed(1)} | ${median(branch).toFixed(1)} | ${median(branchClone).toFixed(1)} |`);
    }
    // eslint-disable-next-line no-console
    console.log(lines.join('\n'));
    expect(lines.length).toBe(5);
  }, 120_000);
});
