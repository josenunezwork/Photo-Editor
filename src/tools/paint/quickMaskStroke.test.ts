import { describe, expect, it } from 'vitest';

import { createSelectionFromMask } from '@/model/Selection';

import type { StrokeCoverageReader } from '@/engine/gl/rawTextureTileSnapshot';

import {
  beginBrushStroke,
  extendBrushStroke,
  isTiledStrokeCoverageReader,
  strokeCoverageSource,
  strokeDirtyRect,
  type BrushOptions,
  type TiledStrokeCoverageReader,
} from './brush';
import { composeQuickMaskSelection, composeQuickMaskValue } from './quickMaskStroke';

const W = 8;
const H = 4;

function coverageWith(entries: Record<number, number>): Float32Array {
  const coverage = new Float32Array(W * H);

  for (const [index, value] of Object.entries(entries)) {
    coverage[Number(index)] = value;
  }

  return coverage;
}

describe('composeQuickMaskValue', () => {
  it('pulls brush and pencil strokes toward the foreground gray', () => {
    expect(composeQuickMaskValue(0, 1, 1, 'brush', 1)).toBe(1);
    expect(composeQuickMaskValue(1, 1, 0, 'brush', 1)).toBe(0);
    expect(composeQuickMaskValue(0.25, 1, 0.75, 'pencil', 1)).toBeCloseTo(0.75, 6);
    expect(composeQuickMaskValue(0, 0.5, 1, 'brush', 1)).toBeCloseTo(0.5, 6);
    // Mid-gray paints partial coverage from either direction.
    expect(composeQuickMaskValue(0, 1, 0.5, 'brush', 1)).toBeCloseTo(0.5, 6);
    expect(composeQuickMaskValue(1, 1, 0.5, 'pencil', 1)).toBeCloseTo(0.5, 6);
  });

  it('erases toward zero regardless of the foreground', () => {
    expect(composeQuickMaskValue(1, 1, 1, 'eraser', 1)).toBe(0);
    expect(composeQuickMaskValue(0.8, 0.5, 0, 'eraser', 1)).toBeCloseTo(0.4, 6);
    expect(composeQuickMaskValue(0.8, 0, 1, 'eraser', 1)).toBeCloseTo(0.8, 6);
  });

  it('scales effective coverage by the opacity fraction', () => {
    expect(composeQuickMaskValue(0, 1, 1, 'brush', 0.5)).toBeCloseTo(0.5, 6);
    expect(composeQuickMaskValue(1, 1, 1, 'eraser', 0.25)).toBeCloseTo(0.75, 6);
    expect(composeQuickMaskValue(0, 1, 1, 'brush', 0)).toBe(0);
  });

  it('clamps runaway coverage-times-opacity products to 1', () => {
    expect(composeQuickMaskValue(0, 1, 1, 'brush', 2)).toBe(1);
    expect(composeQuickMaskValue(1, 4, 0, 'brush', 1)).toBe(0);
  });
});

describe('composeQuickMaskSelection', () => {
  it('treats a null base as an all-zero mask', () => {
    const selection = composeQuickMaskSelection(null, W, H, coverageWith({ 9: 1 }), 1, 'brush', 100, null);

    expect(selection).not.toBeNull();
    expect(selection?.data[9]).toBe(1);
    expect(selection?.data[8]).toBe(0);
    expect(selection?.bounds).toEqual({ x: 1, y: 1, w: 1, h: 1 });
  });

  it('returns null when nothing is nonzero, matching Select None semantics', () => {
    expect(composeQuickMaskSelection(null, W, H, new Float32Array(W * H), 1, 'brush', 100, null)).toBeNull();

    const base = createSelectionFromMask(W, H, coverageWith({ 5: 1 }));
    expect(composeQuickMaskSelection(base, W, H, coverageWith({ 5: 1 }), 1, 'eraser', 100, null)).toBeNull();
  });

  it('preserves fractional base values bit-exact outside the dirty rect and composes inside it', () => {
    const baseData = new Float32Array(W * H);
    baseData[0] = 0.12345678;
    baseData[9] = 0.5;
    baseData[27] = 0.87654321;
    const base = createSelectionFromMask(W, H, baseData);
    const exactOutside = base.data[0];
    const exactFarCorner = base.data[27];

    const selection = composeQuickMaskSelection(
      base,
      W,
      H,
      coverageWith({ 9: 1, 27: 1 }),
      1,
      'brush',
      100,
      { x: 1, y: 1, w: 1, h: 1 },
    );

    expect(selection).not.toBeNull();
    // Composed inside the rect (index 9 = x1,y1).
    expect(selection?.data[9]).toBe(1);
    // Coverage at index 27 is OUTSIDE the dirty rect: copied, never composed.
    expect(selection?.data[27]).toBe(exactFarCorner);
    expect(selection?.data[0]).toBe(exactOutside);
  });

  it('honors opacity scaling through the full compose', () => {
    const selection = composeQuickMaskSelection(null, W, H, coverageWith({ 4: 1 }), 1, 'brush', 50, null);

    expect(selection?.data[4]).toBeCloseTo(0.5, 6);
  });

  it('never mutates the base selection', () => {
    const baseData = new Float32Array(W * H);
    baseData[3] = 0.75;
    const base = createSelectionFromMask(W, H, baseData);
    const before = new Float32Array(base.data);

    composeQuickMaskSelection(base, W, H, coverageWith({ 3: 1, 4: 1 }), 0, 'brush', 100, null);
    expect([...base.data]).toEqual([...before]);
  });

  it('keeps the base feather on the composed selection', () => {
    const base = createSelectionFromMask(W, H, coverageWith({ 3: 1 }), 2.5);
    const selection = composeQuickMaskSelection(base, W, H, coverageWith({ 4: 1 }), 1, 'brush', 100, null);

    expect(selection?.feather).toBe(2.5);
  });

  it('clamps an overhanging dirty rect to the document', () => {
    const selection = composeQuickMaskSelection(
      null,
      W,
      H,
      coverageWith({ [W * H - 1]: 1 }),
      1,
      'brush',
      100,
      { x: W - 2, y: H - 2, w: 10, h: 10 },
    );

    expect(selection?.data[W * H - 1]).toBe(1);
    expect(selection?.bounds).toEqual({ x: W - 1, y: H - 1, w: 1, h: 1 });
  });

  it('rejects a coverage buffer that does not match the document size', () => {
    expect(() => composeQuickMaskSelection(null, W, H, new Float32Array(3), 1, 'brush', 100, null))
      .toThrowError(/does not match the document dimensions/);
  });

  it('returns a fresh selection object with recomputed bounds', () => {
    const base = createSelectionFromMask(W, H, coverageWith({ 0: 1 }));
    const selection = composeQuickMaskSelection(base, W, H, coverageWith({ 1: 1 }), 1, 'brush', 100, null);

    expect(selection).not.toBe(base);
    expect(selection?.data).not.toBe(base.data);
    expect(selection?.bounds).toEqual({ x: 0, y: 0, w: 2, h: 1 });
  });
});

describe('composeQuickMaskSelection tile fast path', () => {
  const SW = 6000;
  const SH = 4000;
  const options: BrushOptions = { size: 40, hardness: 75, opacity: 100, flow: 100, spacing: 25, kind: 'brush' };

  function sparseStroke() {
    const stroke = beginBrushStroke(SW, SH, { x: 0, y: 0 }, { x: 300, y: 300, pressure: 1 }, options, null);
    extendBrushStroke(stroke, { x: 900, y: 700, pressure: 1 }, options, null);
    extendBrushStroke(stroke, { x: 2600, y: 1900, pressure: 1 }, options, null);
    return stroke;
  }

  /** The same coverage with the tile walk hidden: forces the original per-pixel reference path. */
  function referenceReader(reader: StrokeCoverageReader): StrokeCoverageReader {
    return { width: reader.width, height: reader.height, coverageAt: (x, y) => reader.coverageAt(x, y) };
  }

  function baseSelection() {
    const data = new Float32Array(SW * SH);
    for (let y = 280; y < 340; y += 1) {
      for (let x = 250; x < 420; x += 1) data[y * SW + x] = 0.6;
    }
    return createSelectionFromMask(SW, SH, data, 0);
  }

  it.each([
    ['null base, white', null, 1, 'brush', 100],
    ['base, white', 'base', 1, 'brush', 100],
    ['base, mid gray, half opacity', 'base', 0.4, 'pencil', 50],
  ] as const)('is bit-identical to the per-pixel path: %s', (_name, baseKind, gray, kind, opacity) => {
    const stroke = sparseStroke();
    const reader = strokeCoverageSource(stroke);
    if (!isTiledStrokeCoverageReader(reader)) throw new Error('expected a tiled sparse reader');
    const base = baseKind === 'base' ? baseSelection() : null;
    const rect = strokeDirtyRect(stroke);

    const fast = composeQuickMaskSelection(base, SW, SH, reader, gray, kind, opacity, rect);
    const slow = composeQuickMaskSelection(base, SW, SH, referenceReader(reader), gray, kind, opacity, rect);

    expect(fast).not.toBeNull();
    expect(fast!.bounds).toEqual(slow!.bounds);
    let maxAbsDiff = 0;
    for (let i = 0; i < fast!.data.length; i += 1) {
      const d = Math.abs(fast!.data[i]! - slow!.data[i]!);
      if (d > maxAbsDiff) maxAbsDiff = d;
    }
    expect(maxAbsDiff).toBe(0);
  });

  it('visits only allocated tiles, not every pixel of the dirty rect', () => {
    const stroke = sparseStroke();
    const reader = strokeCoverageSource(stroke) as TiledStrokeCoverageReader;
    let tiles = 0;
    let coverageAtCalls = 0;
    const counting: TiledStrokeCoverageReader = {
      width: reader.width,
      height: reader.height,
      coverageAt: (x, y) => {
        coverageAtCalls += 1;
        return reader.coverageAt(x, y);
      },
      forEachAllocatedTile: (rect, visit) => reader.forEachAllocatedTile(rect, (...args) => {
        tiles += 1;
        visit(...args);
      }),
    };
    const rect = strokeDirtyRect(stroke)!;

    composeQuickMaskSelection(null, SW, SH, counting, 1, 'brush', 100, rect);

    expect(tiles).toBeGreaterThan(0);
    expect(tiles).toBeLessThan(Math.ceil(rect.w / 256) * Math.ceil(rect.h / 256) + 1);
    expect(coverageAtCalls).toBe(0);
  });

  it('keeps the full path for the eraser so bounds are rescanned exactly', () => {
    const base = baseSelection();
    const erase = beginBrushStroke(SW, SH, { x: 0, y: 0 }, { x: 330, y: 310, pressure: 1 }, { ...options, size: 400, hardness: 100, kind: 'eraser' }, null);
    const reader = strokeCoverageSource(erase);
    const result = composeQuickMaskSelection(base, SW, SH, reader, 1, 'eraser', 100, strokeDirtyRect(erase));
    expect(result).toBeNull();
  });

  it.each([
    ['black brush partial edge', 0, 'brush', 255, 310, 80, false],
    ['eraser partial edge', 1, 'eraser', 255, 310, 80, false],
    ['black brush interior only', 0, 'brush', 335, 310, 16, false],
    ['eraser full selection', 1, 'eraser', 330, 310, 400, true],
    ['black brush full selection', 0, 'brush', 330, 310, 400, true],
  ] as const)('handles %s on sparse tiled coverage without calling coverageAt and matches reference byte-for-byte', (_label, gray, kind, cx, cy, size, expectNull) => {
    const base = baseSelection();
    const stroke = beginBrushStroke(SW, SH, { x: 0, y: 0 }, { x: cx, y: cy, pressure: 1 }, { ...options, size, hardness: 100, kind }, null);
    const reader = strokeCoverageSource(stroke) as TiledStrokeCoverageReader;
    let coverageAtCalls = 0;
    const counting: TiledStrokeCoverageReader = {
      width: reader.width,
      height: reader.height,
      coverageAt: (x, y) => {
        coverageAtCalls += 1;
        return reader.coverageAt(x, y);
      },
      forEachAllocatedTile: (rect, visit) => reader.forEachAllocatedTile(rect, visit),
    };
    const rect = strokeDirtyRect(stroke);

    const fast = composeQuickMaskSelection(base, SW, SH, counting, gray, kind, 100, rect);
    const slow = composeQuickMaskSelection(base, SW, SH, referenceReader(reader), gray, kind, 100, rect);

    expect(coverageAtCalls).toBe(0);
    if (expectNull) {
      expect(fast).toBeNull();
      expect(slow).toBeNull();
      return;
    }
    expect(fast).not.toBeNull();
    expect(slow).not.toBeNull();
    expect(fast!.bounds).toEqual(slow!.bounds);
    let maxAbsDiff = 0;
    for (let i = 0; i < fast!.data.length; i += 1) {
      const d = Math.abs(fast!.data[i]! - slow!.data[i]!);
      if (d > maxAbsDiff) maxAbsDiff = d;
    }
    expect(maxAbsDiff).toBe(0);
  });

  it('returns null without calling coverageAt when shrinking an empty base', () => {
    const stroke = beginBrushStroke(SW, SH, { x: 0, y: 0 }, { x: 300, y: 300, pressure: 1 }, { ...options, kind: 'eraser' }, null);
    const reader = strokeCoverageSource(stroke) as TiledStrokeCoverageReader;
    let coverageAtCalls = 0;
    const counting: TiledStrokeCoverageReader = {
      width: reader.width,
      height: reader.height,
      coverageAt: (x, y) => {
        coverageAtCalls += 1;
        return reader.coverageAt(x, y);
      },
      forEachAllocatedTile: (rect, visit) => reader.forEachAllocatedTile(rect, visit),
    };
    expect(composeQuickMaskSelection(null, SW, SH, counting, 0, 'brush', 100, strokeDirtyRect(stroke))).toBeNull();
    expect(composeQuickMaskSelection(null, SW, SH, counting, 1, 'eraser', 100, strokeDirtyRect(stroke))).toBeNull();
    expect(coverageAtCalls).toBe(0);
  });
});
