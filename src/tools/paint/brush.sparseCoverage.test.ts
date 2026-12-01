import { describe, expect, it } from 'vitest';

import {
  filterTileRectsByCoverage,
  STROKE_HISTORY_SUBTILE_SIZE,
  tightenTileRectsByCoverage,
  tileRectsForDirtyRect,
} from '@/engine/gl/rawTextureTileSnapshot';
import { createSelectionFromMask } from '@/model/Selection';

import {
  beginBrushStroke,
  coverageToTextureBytesRegion,
  extendBrushStroke,
  forkBrushStroke,
  readStrokeCoverageRegion,
  strokeCoverageAt,
  strokeCoverageSource,
  strokeDirtyRect,
  strokeHasCoverage,
  type BrushOptions,
} from './brush';

function brushOptions(overrides: Partial<BrushOptions> = {}): BrushOptions {
  return {
    size: 28,
    hardness: 75,
    opacity: 100,
    flow: 65,
    spacing: 25,
    kind: 'brush',
    ...overrides,
  };
}

describe('sparse tile-paged brush coverage at 48 MP', () => {
  it('encodes regional coverage and prunes tiles at 8000x6000 without allocating a flat 48M Float32Array', () => {
    const opts = brushOptions();
    const sparse = beginBrushStroke(8000, 6000, { x: 0, y: 0 }, { x: 250, y: 250, pressure: 0.8 }, opts, null);
    extendBrushStroke(sparse, { x: 540, y: 530, pressure: 1 }, opts, null);

    // Dense reference on a 1024x1024 canvas initialized with the exact same local geometry,
    // materialized to a flat Float32Array to cross-check byte-exact equivalence.
    const denseRef = beginBrushStroke(512, 512, { x: 0, y: 0 }, { x: 120, y: 120, pressure: 0.8 }, opts, null);
    extendBrushStroke(denseRef, { x: 280, y: 270, pressure: 1 }, opts, null);
    const sparseSame = beginBrushStroke(8000, 6000, { x: 0, y: 0 }, { x: 120, y: 120, pressure: 0.8 }, opts, null);
    extendBrushStroke(sparseSame, { x: 280, y: 270, pressure: 1 }, opts, null);

    expect(strokeHasCoverage(sparse)).toBe(true);
    const reader = strokeCoverageSource(sparseSame);
    expect(reader instanceof Float32Array).toBe(false);

    const rect = strokeDirtyRect(sparseSame);
    expect(rect).toEqual(strokeDirtyRect(denseRef));
    expect(rect).not.toBeNull();

    const sparseBytes = coverageToTextureBytesRegion(reader, sparseSame.width, rect!);
    const denseBytes = coverageToTextureBytesRegion(denseRef.coverage, denseRef.width, rect!);
    expect(Array.from(sparseBytes)).toEqual(Array.from(denseBytes));

    const sparseRects = filterTileRectsByCoverage(
      tileRectsForDirtyRect(rect!, sparseSame.width, sparseSame.height),
      reader,
      sparseSame.width,
    );
    const denseRects = filterTileRectsByCoverage(
      tileRectsForDirtyRect(rect!, denseRef.width, denseRef.height),
      denseRef.coverage,
      denseRef.width,
    );
    expect(sparseRects).toEqual(denseRects);

    const sparseTight = tightenTileRectsByCoverage(
      filterTileRectsByCoverage(
        tileRectsForDirtyRect(rect!, sparseSame.width, sparseSame.height, STROKE_HISTORY_SUBTILE_SIZE),
        reader,
        sparseSame.width,
      ),
      reader,
      sparseSame.width,
    );
    const denseTight = tightenTileRectsByCoverage(
      filterTileRectsByCoverage(
        tileRectsForDirtyRect(rect!, denseRef.width, denseRef.height, STROKE_HISTORY_SUBTILE_SIZE),
        denseRef.coverage,
        denseRef.width,
      ),
      denseRef.coverage,
      denseRef.width,
    );
    expect(sparseTight).toEqual(denseTight);
    const tightArea = sparseTight.reduce((acc, item) => acc + item.width * item.height, 0);
    const coarseArea = sparseRects.reduce((acc, item) => acc + item.width * item.height, 0);
    expect(tightArea).toBeLessThan(coarseArea);
  });

  it('shares sparse tiles across symmetry forks and preserves identity if flat coverage is accessed', () => {
    const opts = brushOptions({ size: 16 });
    const primary = beginBrushStroke(8000, 6000, { x: 0, y: 0 }, { x: 400, y: 300, pressure: 1 }, opts, null);
    const mirror = forkBrushStroke(primary, { x: 7600, y: 5700, pressure: 1 }, opts, null);

    expect(strokeCoverageAt(primary, 400, 300)).toBeGreaterThan(0);
    expect(strokeCoverageAt(primary, 7600, 5700)).toBeGreaterThan(0);
    expect(strokeCoverageAt(mirror, 400, 300)).toBe(strokeCoverageAt(primary, 400, 300));
    expect(strokeCoverageAt(primary, 4000, 3000)).toBe(0);

    // Explicitly test small-canvas materialization equivalence with forkBrushStroke.
    const mediumPrimary = beginBrushStroke(1024, 1024, { x: 0, y: 0 }, { x: 100, y: 100, pressure: 1 }, opts, null);
    const mediumMirror = forkBrushStroke(mediumPrimary, { x: 900, y: 900, pressure: 1 }, opts, null);
    expect(mediumPrimary.coverage).toBe(mediumMirror.coverage);
    expect(mediumPrimary.coverage[100 * 1024 + 100]).toBeGreaterThan(0);
    expect(mediumPrimary.coverage[900 * 1024 + 900]).toBeGreaterThan(0);
  });

  it('clips sparse strokes against an active selection identically to dense strokes', () => {
    const mask = new Float32Array(1024 * 1024);
    for (let y = 80; y < 120; y += 1) {
      for (let x = 80; x < 100; x += 1) {
        mask[y * 1024 + x] = 0.5;
      }
    }
    const selection = createSelectionFromMask(1024, 1024, mask, 0);
    const opts = brushOptions({ size: 24, flow: 100 });
    const sparse = beginBrushStroke(1024, 1024, { x: 0, y: 0 }, { x: 100, y: 100, pressure: 1 }, opts, selection);

    expect(strokeHasCoverage(sparse)).toBe(true);
    expect(strokeCoverageAt(sparse, 95, 100)).toBeGreaterThan(0);
    expect(strokeCoverageAt(sparse, 105, 100)).toBe(0);
  });
});

describe('readStrokeCoverageRegion', () => {
  function expectRegionMatches(stroke: ReturnType<typeof beginBrushStroke>, rect: { x: number; y: number; w: number; h: number }, region: Float32Array): void {
    expect(region.length).toBe(rect.w * rect.h);
    for (let row = 0; row < rect.h; row += 1) {
      for (let col = 0; col < rect.w; col += 1) {
        expect(region[row * rect.w + col]).toBe(strokeCoverageAt(stroke, rect.x + col, rect.y + row));
      }
    }
  }

  it('copies sparse tile coverage across tile seams without materializing a flat buffer', () => {
    const opts = brushOptions({ size: 90 });
    const stroke = beginBrushStroke(1500, 1100, { x: 0, y: 0 }, { x: 230, y: 240, pressure: 1 }, opts, null);
    extendBrushStroke(stroke, { x: 300, y: 290, pressure: 1 }, opts, null);
    // Straddles the 256 px tile seams at x = 256 and y = 256, and reaches past the canvas edge.
    const rects = [
      { x: 180, y: 190, w: 170, h: 150 },
      { x: 1450, y: 1050, w: 80, h: 80 },
      { x: -5, y: -5, w: 12, h: 9 },
    ];
    const scratch = new Float32Array(200_000).fill(7);
    for (const rect of rects) expectRegionMatches(stroke, rect, readStrokeCoverageRegion(stroke, rect, scratch));
    expect(strokeCoverageSource(stroke)).not.toBeInstanceOf(Float32Array);
  });

  it('copies flat coverage on a small canvas', () => {
    const opts = brushOptions({ size: 30 });
    const stroke = beginBrushStroke(200, 160, { x: 0, y: 0 }, { x: 60, y: 70, pressure: 1 }, opts, null);
    extendBrushStroke(stroke, { x: 130, y: 90, pressure: 1 }, opts, null);
    const rect = { x: 40, y: 50, w: 110, h: 60 };
    expectRegionMatches(stroke, rect, readStrokeCoverageRegion(stroke, rect));
  });
});
