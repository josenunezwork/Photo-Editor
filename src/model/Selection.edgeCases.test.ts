import { describe, expect, it } from 'vitest';

import {
  borderSelection,
  boundsFromMask,
  combineSelections,
  createEmptySelection,
  createFullSelection,
  createSelectionFromMask,
  featherSelection,
  featherSelectionFast,
  growSelection,
  rasterizeEllipse,
  rasterizePolygon,
  rasterizeRectangle,
  selectionValueAt,
  shrinkSelection,
} from '@/model/Selection';
import {
  buildSelectionBlockSummary,
  ensureSelectionBlockSummary,
  getSelectionBlockSummary,
} from '@/model/selectionBlockSummary';
import {
  pressMovesSelection,
  selectionMoveDelta,
  translateSelectionMask,
} from '@/ui/canvas/hooks/gestureGeometry';

describe('Selection rasterization edge cases (zero, 1x1, negative, outside, bowtie)', () => {
  it.fails(
    'rasterizeEllipse with zero width or zero height should produce an empty selection like rasterizeRectangle',
    () => {
      // Zero-width ellipse aligned near pixel center: rx is clamped up to 0.0001 instead of returning empty.
      const zeroWidthNoAA = rasterizeEllipse(
        { x: 10.5 - 0.0001, y: 4, w: 0, h: 12 },
        { width: 20, height: 20, antialias: false },
      );
      expect(zeroWidthNoAA.bounds).toBeNull();

      const zeroWidthAA = rasterizeEllipse(
        { x: 10.25, y: 10.25, w: 0, h: 10 },
        { width: 20, height: 20, antialias: true },
      );
      expect(zeroWidthAA.bounds).toBeNull();

      const zeroHeightNoAA = rasterizeEllipse(
        { x: 4, y: 10.5 - 0.0001, w: 12, h: 0 },
        { width: 20, height: 20, antialias: false },
      );
      expect(zeroHeightNoAA.bounds).toBeNull();
    },
  );

  it('rasterizeRectangle handles zero-size, negative dimensions, completely off-canvas, and 1x1 canvas', () => {
    expect(rasterizeRectangle({ x: 5, y: 5, w: 0, h: 10 }, { width: 20, height: 20 }).bounds).toBeNull();
    expect(rasterizeRectangle({ x: 5, y: 5, w: 10, h: 0 }, { width: 20, height: 20 }).bounds).toBeNull();
    expect(rasterizeRectangle({ x: -20, y: -20, w: 10, h: 10 }, { width: 20, height: 20 }).bounds).toBeNull();
    expect(rasterizeRectangle({ x: 25, y: 25, w: 10, h: 10 }, { width: 20, height: 20 }).bounds).toBeNull();

    // Negative width/height normalizes corners cleanly.
    const reversed = rasterizeRectangle({ x: 10, y: 10, w: -4, h: -3 }, { width: 20, height: 20, antialias: false });
    expect(reversed.bounds).toEqual({ x: 6, y: 7, w: 4, h: 3 });

    // 1x1 canvas with full rect.
    const tiny = rasterizeRectangle({ x: 0, y: 0, w: 1, h: 1 }, { width: 1, height: 1, antialias: true });
    expect(tiny.bounds).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(selectionValueAt(tiny, 0, 0)).toBe(1);
  });

  it('rasterizePolygon handles fewer than 3 points, collinear points, off-canvas, and self-intersecting bowtie', () => {
    expect(rasterizePolygon([], { width: 20, height: 20 }).bounds).toBeNull();
    expect(rasterizePolygon([{ x: 1, y: 1 }, { x: 10, y: 10 }], { width: 20, height: 20 }).bounds).toBeNull();
    expect(
      rasterizePolygon([{ x: 2, y: 5 }, { x: 8, y: 5 }, { x: 14, y: 5 }], { width: 20, height: 20 }).bounds,
    ).toBeNull();
    expect(
      rasterizePolygon([{ x: -10, y: -10 }, { x: -2, y: -10 }, { x: -5, y: -2 }], { width: 20, height: 20 }).bounds,
    ).toBeNull();

    // Bowtie polygon: left and right triangles filled; center crossing vertex has 0 area.
    const bowtie = rasterizePolygon(
      [{ x: 2, y: 2 }, { x: 18, y: 18 }, { x: 18, y: 2 }, { x: 2, y: 18 }],
      { width: 20, height: 20, antialias: false },
    );
    expect(selectionValueAt(bowtie, 4, 10)).toBe(1);
    expect(selectionValueAt(bowtie, 15, 10)).toBe(1);
    expect(selectionValueAt(bowtie, 10, 4)).toBe(0);
    expect(selectionValueAt(bowtie, 10, 16)).toBe(0);
  });
});

describe('Selection feather, grow, shrink, border, and block-summary consistency', () => {
  it('handles 0, negative, and oversized radii on grow, shrink, border, and feather without crashing', () => {
    const patch = rasterizeRectangle({ x: 8, y: 8, w: 4, h: 4 }, { width: 24, height: 24, antialias: false });

    // Radius 0 and negative radius are identity clones.
    expect(Array.from(growSelection(patch, 0).data)).toEqual(Array.from(patch.data));
    expect(Array.from(growSelection(patch, -5).data)).toEqual(Array.from(patch.data));
    expect(Array.from(shrinkSelection(patch, 0).data)).toEqual(Array.from(patch.data));
    expect(Array.from(featherSelection(patch, 0).data)).toEqual(Array.from(patch.data));
    expect(Array.from(featherSelectionFast(patch, -3).data)).toEqual(Array.from(patch.data));

    // Oversized grow saturates the entire canvas; oversized shrink empties an interior selection.
    const hugeGrow = growSelection(patch, 500);
    expect(hugeGrow.bounds).toEqual({ x: 0, y: 0, w: 24, h: 24 });
    expect(selectionValueAt(hugeGrow, 0, 0)).toBe(1);
    expect(selectionValueAt(hugeGrow, 23, 23)).toBe(1);

    const hugeShrink = shrinkSelection(patch, 500, true);
    expect(hugeShrink.bounds).toBeNull();

    // Full selection shrunk with edgeLock=true stays full; with edgeLock=false becomes empty.
    const full = createFullSelection(16, 16);
    expect(shrinkSelection(full, 5, true).bounds).toEqual({ x: 0, y: 0, w: 16, h: 16 });
    expect(shrinkSelection(full, 5, false).bounds).toEqual({ x: 5, y: 5, w: 6, h: 6 });

    // Border on full selection with edge-locked shrink is empty because grow == shrink == full.
    expect(borderSelection(full, 3, false).bounds).toBeNull();

    // Oversized fast feather (sigma >= 7 -> radius >= 25) on a 24x24 canvas produces valid 0..1 mask and exact bounds.
    const bigFeather = featherSelectionFast(patch, 40, true);
    expect(bigFeather.bounds).toEqual(boundsFromMask(24, 24, bigFeather.data));
    for (const v of bigFeather.data) {
      expect(Number.isFinite(v) && v >= 0 && v <= 1).toBe(true);
    }
  });

  it('keeps feathered add/subtract/intersect block summaries consistent with exact >= 0.5 classification', () => {
    const a = createSelectionFromMask(16, 16, new Float32Array(256).fill(0.3));
    const b = createSelectionFromMask(16, 16, new Float32Array(256).fill(0.3));
    ensureSelectionBlockSummary(a);
    ensureSelectionBlockSummary(b);

    // 0.3 + 0.3 = 0.6 >= 0.5: both inputs had OUTSIDE block summaries, combined must become INSIDE!
    const added = combineSelections(a, b, 'add', 16, 16)!;
    const attachedAdd = getSelectionBlockSummary(added);
    const exactAdd = buildSelectionBlockSummary(added.width, added.height, added.data, added.bounds);
    expect(attachedAdd?.states).toEqual(exactAdd.states);

    // 0.7 - 0.3 = 0.4 < 0.5: prev was INSIDE, combined must become OUTSIDE!
    const c = createSelectionFromMask(16, 16, new Float32Array(256).fill(0.7));
    ensureSelectionBlockSummary(c);
    const subbed = combineSelections(c, b, 'subtract', 16, 16)!;
    const attachedSub = getSelectionBlockSummary(subbed);
    const exactSub = buildSelectionBlockSummary(subbed.width, subbed.height, subbed.data, subbed.bounds);
    expect(attachedSub?.states).toEqual(exactSub.states);

    // Empty combine returns empty summary matching exact.
    const empty = createEmptySelection(16, 16);
    const inter = combineSelections(c, empty, 'intersect', 16, 16)!;
    expect(inter.bounds).toBeNull();
    expect(getSelectionBlockSummary(inter)?.states).toEqual(
      buildSelectionBlockSummary(16, 16, inter.data, null).states,
    );
  });

  it('translateSelectionMask and selectionMoveDelta clamp whole-pixel moves to canvas bounds without clipping or wrapping', () => {
    const sel = rasterizeRectangle({ x: 10, y: 10, w: 6, h: 4 }, { width: 20, height: 20, antialias: false });
    expect(pressMovesSelection({ selection: sel, point: { x: 12, y: 12 }, shiftKey: false, altKey: false, mode: 'replace' })).toBe(true);
    expect(pressMovesSelection({ selection: sel, point: { x: 12, y: 12 }, shiftKey: true, altKey: false, mode: 'replace' })).toBe(false);
    expect(pressMovesSelection({ selection: sel, point: { x: 12, y: 12 }, shiftKey: false, altKey: false, mode: 'add' })).toBe(false);

    // Dragging way past bottom-right clamps so bounds stop flush at (14, 16, 6, 4).
    const clampedRight = selectionMoveDelta(sel, { x: 12, y: 12 }, { x: 200, y: 200 });
    expect(clampedRight).toEqual({ x: 4, y: 6 });
    const moved = translateSelectionMask(sel, clampedRight);
    expect(moved.bounds).toEqual({ x: 14, y: 16, w: 6, h: 4 });
    expect(selectionValueAt(moved, 19, 19)).toBe(1);
    expect(selectionValueAt(moved, 10, 10)).toBe(0);

    // Zero delta returns the exact same object.
    expect(translateSelectionMask(sel, { x: 0, y: 0 })).toBe(sel);
  });
});
