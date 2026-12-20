import { describe, expect, it } from 'vitest';

import { createSelectionFromMask } from '@/model/Selection';
import {
  beginBrushStroke,
  combinedStrokeDirtyRect,
  extendBrushStroke,
  forkBrushStroke,
  strokeCoverageAt,
  strokeDirtyRect,
  strokeHasCoverage,
  type BrushOptions,
} from './brush';
import { mirrorSourceSamples } from './symmetry';

function brushOptions(overrides: Partial<BrushOptions> = {}): BrushOptions {
  return {
    size: 10,
    hardness: 100,
    opacity: 100,
    flow: 100,
    spacing: 25,
    kind: 'brush',
    ...overrides,
  };
}

describe('brush, pencil and eraser edge cases at document boundaries', () => {
  it('clips a stroke dragged outside all four edges and back into the document without NaN or OOB bounds', () => {
    const stroke = beginBrushStroke(
      32,
      24,
      { x: 0, y: 0 },
      { x: 0, y: 0, pressure: 1 },
      brushOptions({ size: 8, hardness: 50 }),
      null,
    );

    extendBrushStroke(stroke, { x: -20, y: -15, pressure: 1 }, brushOptions({ size: 8, hardness: 50 }), null);
    extendBrushStroke(stroke, { x: 50, y: 12, pressure: 1 }, brushOptions({ size: 8, hardness: 50 }), null);
    extendBrushStroke(stroke, { x: 31, y: 23, pressure: 1 }, brushOptions({ size: 8, hardness: 50 }), null);
    extendBrushStroke(stroke, { x: 31, y: 40, pressure: 1 }, brushOptions({ size: 8, hardness: 50 }), null);

    const dirty = strokeDirtyRect(stroke);
    expect(dirty).not.toBeNull();
    expect(dirty!.x).toBeGreaterThanOrEqual(0);
    expect(dirty!.y).toBeGreaterThanOrEqual(0);
    expect(dirty!.x + dirty!.w).toBeLessThanOrEqual(32);
    expect(dirty!.y + dirty!.h).toBeLessThanOrEqual(24);
    expect(strokeHasCoverage(stroke)).toBe(true);
    expect(strokeCoverageAt(stroke, 0, 0)).toBeGreaterThan(0);
    expect(strokeCoverageAt(stroke, 31, 23)).toBeGreaterThan(0);
    expect(strokeCoverageAt(stroke, -1, 0)).toBe(0);
    expect(strokeCoverageAt(stroke, 32, 0)).toBe(0);
    expect(strokeCoverageAt(stroke, 0, 24)).toBe(0);
    for (let i = 0; i < stroke.coverage.length; i += 1) {
      const value = stroke.coverage[i]!;
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
    }
  });

  it('handles a 1x1 document with pencil, brush and eraser without overflowing bounds', () => {
    for (const kind of ['brush', 'pencil', 'eraser'] as const) {
      const stroke = beginBrushStroke(
        1,
        1,
        { x: 0, y: 0 },
        { x: 0.5, y: 0.5, pressure: 1 },
        brushOptions({ size: 1, kind }),
        null,
      );
      expect(strokeHasCoverage(stroke), kind).toBe(true);
      expect(strokeDirtyRect(stroke), kind).toEqual({ x: 0, y: 0, w: 1, h: 1 });
      expect(strokeCoverageAt(stroke, 0, 0), kind).toBe(1);
    }
  });

  it('handles a very large brush size at the document corner and clamps bounds to the drawable', () => {
    const stroke = beginBrushStroke(
      16,
      12,
      { x: 0, y: 0 },
      { x: 0, y: 0, pressure: 1 },
      brushOptions({ size: 5000, hardness: 80 }),
      null,
    );

    expect(strokeHasCoverage(stroke)).toBe(true);
    expect(strokeDirtyRect(stroke)).toEqual({ x: 0, y: 0, w: 16, h: 12 });
    expect(strokeCoverageAt(stroke, 15, 11)).toBeGreaterThan(0);
  });

  it('handles zero flow and zero brush size safely without producing invalid coverage', () => {
    const zeroFlow = beginBrushStroke(
      16,
      16,
      { x: 0, y: 0 },
      { x: 8, y: 8, pressure: 1 },
      brushOptions({ size: 10, flow: 0 }),
      null,
    );
    expect(strokeHasCoverage(zeroFlow)).toBe(false);
    expect(strokeCoverageAt(zeroFlow, 8, 8)).toBe(0);

    const zeroSize = beginBrushStroke(
      16,
      16,
      { x: 0, y: 0 },
      { x: 8.5, y: 8.5, pressure: 1 },
      brushOptions({ size: 0, spacing: 0, kind: 'pencil' }),
      null,
    );
    expect(strokeHasCoverage(zeroSize)).toBe(true);
    expect(strokeCoverageAt(zeroSize, 8, 8)).toBe(1);
  });

  it('clips symmetry mirror strokes that cross past the document edge on an offset layer', () => {
    const layer = {
      offset: { x: 10, y: 0 },
      rotation: 0,
      size: { w: 20, h: 20 },
      sourceSize: { w: 20, h: 20 },
    };
    const options = brushOptions({ size: 4, kind: 'pencil' });
    const initial = { x: 2, y: 10, pressure: 1 };
    const primary = beginBrushStroke(20, 20, layer.offset, initial, options, null, layer);
    const mirrors = mirrorSourceSamples(layer, 20, 20, initial, 'vertical').map((sample) =>
      forkBrushStroke(primary, sample, options, null),
    );

    const combined = combinedStrokeDirtyRect([primary, ...mirrors]);
    expect(combined).not.toBeNull();
    expect(combined!.x).toBeGreaterThanOrEqual(0);
    expect(combined!.x + combined!.w).toBeLessThanOrEqual(20);
    expect(strokeCoverageAt(primary, 2, 10)).toBe(1);
  });
});

describe('deferred GPU brush strokes under non-rectangular selections', () => {
  // DEFECT: src/tools/paint/brush.ts:1058-1064 (`recordDeferredStandardDab`) only checks
  // `dabRectTouchesSelection` (the selection's bounding box) before setting
  // `backing.hasNonZero = true`. When a dab lands in an unselected hole inside a
  // non-rectangular selection's bounding box, actual coverage is 0 everywhere (even after
  // CPU rasterization), yet `strokeHasCoverage(stroke)` permanently returns `true` —
  // contradicting the non-deferred CPU path.
  it.fails('reports empty coverage when a deferred dab lands inside selection.bounds but misses every selected pixel', () => {
    const width = 64;
    const height = 64;
    // Two disjoint selected corners give selection.bounds = { x: 0, y: 0, w: 64, h: 64 },
    // leaving the centre (32, 32) completely unselected.
    const mask = new Float32Array(width * height);
    mask[0] = 1;
    mask[(height - 1) * width + (width - 1)] = 1;
    const selection = createSelectionFromMask(width, height, mask);

    const cpuStroke = beginBrushStroke(
      width,
      height,
      { x: 0, y: 0 },
      { x: 32, y: 32, pressure: 1 },
      brushOptions({ size: 8, deferCpuRaster: false }),
      selection,
    );
    const deferredStroke = beginBrushStroke(
      width,
      height,
      { x: 0, y: 0 },
      { x: 32, y: 32, pressure: 1 },
      brushOptions({ size: 8, deferCpuRaster: true }),
      selection,
    );

    // Sanity check: both strokes actually paint zero pixels.
    expect(cpuStroke.coverage.some((v) => v > 0)).toBe(false);
    expect(deferredStroke.coverage.some((v) => v > 0)).toBe(false);

    // CPU path correctly reports empty; deferred path falsely reports non-empty coverage.
    expect(strokeHasCoverage(cpuStroke)).toBe(false);
    expect(strokeHasCoverage(deferredStroke)).toBe(false);
  });
});
