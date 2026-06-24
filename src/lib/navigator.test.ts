import { describe, expect, it } from 'vitest';

import { navigatorRecenterPan, navigatorThumb, navigatorViewRect } from './navigator';

describe('navigatorThumb', () => {
  it('fits a landscape document into the minimap, centered, preserving aspect', () => {
    const thumb = navigatorThumb(1600, 1000, 200, 150);
    expect(thumb.scale).toBeCloseTo(0.125, 5); // limited by width: 200/1600
    expect(thumb.w).toBeCloseTo(200, 5);
    expect(thumb.h).toBeCloseTo(125, 5);
    expect(thumb.x).toBeCloseTo(0, 5);
    expect(thumb.y).toBeCloseTo(12.5, 5); // (150 - 125) / 2
  });

  it('returns an empty thumb for degenerate dimensions', () => {
    expect(navigatorThumb(0, 100, 200, 150)).toEqual({ x: 0, y: 0, w: 0, h: 0, scale: 0 });
  });
});

describe('navigatorViewRect', () => {
  const thumb = navigatorThumb(1000, 1000, 100, 100); // scale 0.1, full box

  it('covers the whole thumbnail when the entire document is visible', () => {
    const rect = navigatorViewRect(thumb, 500, 500, { zoom: 0.5, panX: 0, panY: 0 });
    expect(rect).toEqual({ x: 0, y: 0, w: 100, h: 100 });
  });

  it('shows a sub-rectangle when zoomed in', () => {
    // zoom 1, pan 0: only the top-left 500×500 of the 1000×1000 doc is visible.
    const rect = navigatorViewRect(thumb, 500, 500, { zoom: 1, panX: 0, panY: 0 });
    expect(rect.x).toBeCloseTo(0, 5);
    expect(rect.w).toBeCloseTo(50, 5);
    expect(rect.h).toBeCloseTo(50, 5);
  });

  it('clamps the rectangle to the thumbnail when the view extends past the document', () => {
    const rect = navigatorViewRect(thumb, 2000, 2000, { zoom: 0.5, panX: 0, panY: 0 });
    expect(rect.x).toBeCloseTo(0, 5);
    expect(rect.w).toBeCloseTo(100, 5);
    expect(rect.h).toBeCloseTo(100, 5);
  });
});

describe('navigatorRecenterPan', () => {
  const thumb = navigatorThumb(1000, 1000, 100, 100);

  it('centers the view on the clicked document point', () => {
    const pan = navigatorRecenterPan(thumb, 50, 50, 500, 500, { zoom: 1, panX: 0, panY: 0 });
    // Click at thumb center → doc (500,500); pan so it lands at canvas center (250,250).
    expect(pan.panX).toBe(-250);
    expect(pan.panY).toBe(-250);
  });

  it('keeps the prior pan for a degenerate thumb', () => {
    const pan = navigatorRecenterPan({ x: 0, y: 0, w: 0, h: 0, scale: 0 }, 10, 10, 500, 500, { zoom: 1, panX: 7, panY: 9 });
    expect(pan).toEqual({ panX: 7, panY: 9 });
  });
});
