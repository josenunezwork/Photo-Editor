import { describe, expect, it } from 'vitest';

import { clampSizedRectWithinBounds, constrainedRectFromPoints, fixedSizeRect, moveRectWithinBounds, resizeRectFromHandle, snapRectToPixels } from './rect';

describe('constrainedRectFromPoints', () => {
  it('creates a freeform normalized rectangle from two points', () => {
    expect(constrainedRectFromPoints({ x: 10, y: 20 }, { x: 4, y: 32 })).toEqual({ x: 4, y: 20, w: 6, h: 12 });
  });

  it('expands from center when requested', () => {
    expect(constrainedRectFromPoints({ x: 10, y: 10 }, { x: 14, y: 12 }, { fromCenter: true })).toEqual({
      x: 6,
      y: 8,
      w: 8,
      h: 4,
    });
  });

  it('constrains to a square using the dominant drag axis', () => {
    expect(constrainedRectFromPoints({ x: 0, y: 0 }, { x: 8, y: 3 }, { square: true })).toEqual({ x: 0, y: 0, w: 8, h: 8 });
    expect(constrainedRectFromPoints({ x: 0, y: 0 }, { x: 3, y: 8 }, { square: true })).toEqual({ x: 0, y: 0, w: 8, h: 8 });
  });

  it('preserves drag direction while constraining aspect ratio', () => {
    expect(constrainedRectFromPoints({ x: 20, y: 20 }, { x: 4, y: 14 }, { aspectRatio: 16 / 9 })).toEqual({
      x: 4,
      y: 11,
      w: 16,
      h: 9,
    });
  });

  it('supports portrait-friendly ratios', () => {
    expect(constrainedRectFromPoints({ x: 0, y: 0 }, { x: 4, y: 12 }, { aspectRatio: 2 / 3 })).toEqual({
      x: 0,
      y: 0,
      w: 8,
      h: 12,
    });
  });
});

describe('moveRectWithinBounds', () => {
  it('moves a rectangle while preserving size inside bounds', () => {
    expect(moveRectWithinBounds({ x: 10, y: 8, w: 20, h: 12 }, 6, -3, { width: 80, height: 60 })).toEqual({
      x: 16,
      y: 5,
      w: 20,
      h: 12,
    });
  });

  it('clamps movement at document edges', () => {
    expect(moveRectWithinBounds({ x: 10, y: 8, w: 20, h: 12 }, -50, 90, { width: 80, height: 60 })).toEqual({
      x: 0,
      y: 48,
      w: 20,
      h: 12,
    });
  });

  it('supports coarse keyboard nudges without changing crop size', () => {
    expect(moveRectWithinBounds({ x: 12, y: 18, w: 30, h: 20 }, 10, 10, { width: 80, height: 60 })).toEqual({
      x: 22,
      y: 28,
      w: 30,
      h: 20,
    });
  });
});

describe('clampSizedRectWithinBounds', () => {
  it('keeps an edited rectangle inside bounds without changing valid size', () => {
    expect(clampSizedRectWithinBounds({ x: 70, y: 55, w: 20, h: 12 }, { width: 80, height: 60 })).toEqual({
      x: 60,
      y: 48,
      w: 20,
      h: 12,
    });
  });

  it('clamps oversized edited dimensions to the document', () => {
    expect(clampSizedRectWithinBounds({ x: 12, y: 9, w: 120, h: 90 }, { width: 80, height: 60 })).toEqual({
      x: 0,
      y: 0,
      w: 80,
      h: 60,
    });
  });
});

describe('fixedSizeRect', () => {
  it('anchors an exact-size rect with its top-left at the click point', () => {
    expect(fixedSizeRect({ x: 12, y: 18 }, 30, 20, { width: 200, height: 150 })).toEqual({
      x: 12,
      y: 18,
      w: 30,
      h: 20,
    });
  });

  it('nudges the anchor inward so the fixed size fits inside bounds', () => {
    expect(fixedSizeRect({ x: 190, y: 140 }, 30, 20, { width: 200, height: 150 })).toEqual({
      x: 170,
      y: 130,
      w: 30,
      h: 20,
    });
  });

  it('clamps a negative anchor to the top-left corner', () => {
    expect(fixedSizeRect({ x: -50, y: -10 }, 40, 25, { width: 200, height: 150 })).toEqual({
      x: 0,
      y: 0,
      w: 40,
      h: 25,
    });
  });

  it('shrinks a fixed size larger than the document to fit', () => {
    expect(fixedSizeRect({ x: 20, y: 20 }, 400, 300, { width: 200, height: 150 })).toEqual({
      x: 0,
      y: 0,
      w: 200,
      h: 150,
    });
  });
});

describe('whole-pixel marquee boxes', () => {
  const bounds = { width: 400, height: 300 };

  it('places a fixed size on whole pixels when the click is between them', () => {
    expect(fixedSizeRect({ x: 12.6, y: 18.4 }, 200, 200, bounds)).toEqual({ x: 13, y: 18, w: 200, h: 200 });
    expect(fixedSizeRect({ x: 399.7, y: -3.2 }, 200, 200, bounds)).toEqual({ x: 200, y: 0, w: 200, h: 200 });
  });

  it('rounds position and size, so a square stays square and matches the size shown while dragging', () => {
    expect(snapRectToPixels({ x: 10.4, y: 10.6, w: 20.3, h: 20.3 }, bounds)).toEqual({ x: 10, y: 11, w: 20, h: 20 });
    expect(snapRectToPixels({ x: 10, y: 8, w: 12, h: 6 }, bounds)).toEqual({ x: 10, y: 8, w: 12, h: 6 });
  });

  it('keeps the box on the photo and flush with an edge it was dragged to', () => {
    expect(snapRectToPixels({ x: 3.5, y: 2.5, w: 396.5, h: 297.5 }, bounds)).toEqual({ x: 3, y: 2, w: 397, h: 298 });
    expect(snapRectToPixels({ x: 0, y: 0, w: 400, h: 300 }, bounds)).toEqual({ x: 0, y: 0, w: 400, h: 300 });
    expect(snapRectToPixels({ x: 5.2, y: 5.2, w: 0.3, h: 40 }, bounds).w).toBe(0);
  });
});

describe('resizeRectFromHandle', () => {
  it('resizes from a freeform corner handle', () => {
    expect(resizeRectFromHandle({ x: 10, y: 10, w: 40, h: 30 }, 6, -4, 'se')).toEqual({
      x: 10,
      y: 10,
      w: 46,
      h: 26,
    });
  });

  it('normalizes when resizing across the opposite edge', () => {
    expect(resizeRectFromHandle({ x: 10, y: 10, w: 40, h: 30 }, 55, 0, 'w')).toEqual({
      x: 50,
      y: 10,
      w: 15,
      h: 30,
    });
  });

  it('keeps corner resizing on the requested aspect ratio', () => {
    expect(resizeRectFromHandle(
      { x: 10, y: 10, w: 40, h: 30 },
      20,
      4,
      'se',
      { aspectRatio: 1 },
    )).toEqual({
      x: 10,
      y: 10,
      w: 60,
      h: 60,
    });
  });

  it('clamps resized rectangles to bounds', () => {
    expect(resizeRectFromHandle(
      { x: 10, y: 10, w: 40, h: 30 },
      80,
      50,
      'se',
      { bounds: { width: 70, height: 45 } },
    )).toEqual({
      x: 10,
      y: 10,
      w: 60,
      h: 35,
    });
  });

  it('preserves locked aspect ratio when corner or edge handles drag past bounds', () => {
    const se = resizeRectFromHandle(
      { x: 20, y: 20, w: 60, h: 60 },
      40,
      40,
      'se',
      { aspectRatio: 1, bounds: { width: 100, height: 90 } },
    );
    expect(se).toEqual({ x: 20, y: 20, w: 70, h: 70 });

    const nw = resizeRectFromHandle(
      { x: 20, y: 30, w: 60, h: 45 },
      -50,
      -50,
      'nw',
      { aspectRatio: 4 / 3, bounds: { width: 100, height: 90 } },
    );
    expect(nw.x).toBeGreaterThanOrEqual(0);
    expect(nw.y).toBeGreaterThanOrEqual(0);
    expect(nw.x + nw.w).toBeCloseTo(80, 6);
    expect(nw.y + nw.h).toBeCloseTo(75, 6);
    expect(nw.w / nw.h).toBeCloseTo(4 / 3, 6);

    const east = resizeRectFromHandle(
      { x: 20, y: 20, w: 60, h: 60 },
      30,
      0,
      'e',
      { aspectRatio: 1, bounds: { width: 100, height: 100 } },
    );
    expect(east).toEqual({ x: 20, y: 10, w: 80, h: 80 });

    const south = resizeRectFromHandle(
      { x: 10, y: 20, w: 40, h: 40 },
      0,
      80,
      's',
      { aspectRatio: 16 / 9, bounds: { width: 100, height: 100 } },
    );
    expect(south.x).toBeGreaterThanOrEqual(0);
    expect(south.x + south.w).toBeLessThanOrEqual(100 + 1e-6);
    expect(south.y).toBe(20);
    expect(south.y + south.h).toBeLessThanOrEqual(100 + 1e-6);
    expect(south.w / south.h).toBeCloseTo(16 / 9, 6);
  });

  it('keeps at least minSize inside bounds when dragging a handle past the opposite boundary', () => {
    const bounds = { width: 100, height: 100 };
    expect(resizeRectFromHandle({ x: 90, y: 10, w: 10, h: 10 }, 20, 0, 'w', { bounds, minSize: 1 })).toEqual({
      x: 99,
      y: 10,
      w: 1,
      h: 10,
    });
    expect(resizeRectFromHandle({ x: 0, y: 10, w: 10, h: 10 }, -20, 0, 'e', { bounds, minSize: 1 })).toEqual({
      x: 0,
      y: 10,
      w: 1,
      h: 10,
    });
    expect(resizeRectFromHandle({ x: 10, y: 90, w: 10, h: 10 }, 0, 20, 'n', { bounds, minSize: 1 })).toEqual({
      x: 10,
      y: 99,
      w: 10,
      h: 1,
    });
    expect(resizeRectFromHandle({ x: 10, y: 0, w: 10, h: 10 }, 0, -20, 's', { bounds, minSize: 1 })).toEqual({
      x: 10,
      y: 0,
      w: 10,
      h: 1,
    });
  });
});
