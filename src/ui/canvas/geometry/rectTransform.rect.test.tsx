import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { RectResizeHandle } from '@/lib/rect';

import {
  clampRectToDocument,
  cropCursorClass,
  cropHandlePoint,
  cropTurnCursor,
  hitCropTarget,
  layerRect,
  normalizedRect,
  rectCenter,
  rectHasArea,
  rotateAround,
  shapeDragHasExtent,
  shapeDragRect,
  snappedRotation,
  stepPlacementDrag,
  turningCursorClass,
  type RectDragKind,
} from './rectTransform';

describe('axis-aligned rectangle geometry', () => {
  it('normalizes reversed points and forwards square, center, and aspect constraints', () => {
    expect(normalizedRect({ x: 10, y: 20 }, { x: -5, y: 4 }, false, false)).toEqual({
      x: -5, y: 4, w: 15, h: 16,
    });
    expect(normalizedRect({ x: 10, y: 20 }, { x: 30, y: 25 }, true, false)).toEqual({
      x: 10, y: 20, w: 20, h: 20,
    });
    expect(normalizedRect({ x: 10, y: 10 }, { x: 14, y: 12 }, false, true)).toEqual({
      x: 6, y: 8, w: 8, h: 4,
    });
    expect(normalizedRect({ x: 0, y: 0 }, { x: 3, y: 4 }, false, false, 2)).toEqual({
      x: 0, y: 0, w: 8, h: 4,
    });
  });

  it('reads displayed layer geometry rather than canonical source dimensions', () => {
    const layer = createRasterLayer({
      id: 'scaled-layer',
      name: 'Scaled',
      width: 80,
      height: 40,
      offset: { x: 12, y: -7 },
      sourceSize: { w: 320, h: 200 },
    });

    const rect = layerRect(layer);
    expect(rect).toEqual({ x: 12, y: -7, w: 80, h: 40 });
    expect(rect).not.toBe(layer.offset);
  });

  it('finds the arithmetic center and rotates points counterclockwise around it', () => {
    const center = rectCenter({ x: -10, y: 4, w: 6, h: 8 });
    expect(center).toEqual({ x: -7, y: 8 });

    const rotated = rotateAround({ x: -5, y: 8 }, center, Math.PI / 2);
    expect(rotated.x).toBeCloseTo(-7, 12);
    expect(rotated.y).toBeCloseTo(10, 12);
    expect(rotateAround({ x: 2, y: 3 }, { x: 7, y: 9 }, 0)).toEqual({ x: 2, y: 3 });
  });

  it('snaps shifted rotation to 15-degree steps without changing free rotation', () => {
    const degrees = (value: number) => value * Math.PI / 180;

    expect(snappedRotation(degrees(22), false)).toBe(degrees(22));
    expect(snappedRotation(degrees(22), true)).toBeCloseTo(degrees(15), 12);
    expect(snappedRotation(degrees(23), true)).toBeCloseTo(degrees(30), 12);
    expect(snappedRotation(degrees(-23), true)).toBeCloseTo(degrees(-30), 12);
  });

  it('clamps both endpoints to the document and normalizes a reversed rectangle', () => {
    const document = createDocument({ name: 'Bounds', width: 100, height: 80 });
    const input = { x: 120, y: 70, w: -150, h: 30 };

    expect(clampRectToDocument(input, document)).toEqual({ x: 0, y: 70, w: 100, h: 10 });
    expect(input).toEqual({ x: 120, y: 70, w: -150, h: 30 });
  });

  it('requires at least one pixel of width and height', () => {
    expect(rectHasArea({ x: 0, y: 0, w: 1, h: 1 })).toBe(true);
    expect(rectHasArea({ x: 0, y: 0, w: 0.999, h: 1 })).toBe(false);
    expect(rectHasArea({ x: 0, y: 0, w: 1, h: 0 })).toBe(false);
    expect(rectHasArea({ x: 0, y: 0, w: -2, h: 4 })).toBe(false);
  });
});

describe('Shape tool drag box', () => {
  it('normalizes closed kinds and keeps a line signed from the press point', () => {
    expect(shapeDragRect('ellipse', { x: 50, y: 80 }, { x: 20, y: 20 }, false, false)).toEqual({ x: 20, y: 20, w: 30, h: 60 });
    expect(shapeDragRect('line', { x: 20, y: 80 }, { x: 50, y: 20 }, false, false)).toEqual({ x: 20, y: 80, w: 30, h: -60 });
  });

  it('combines a Shift snap with an Alt centre without losing the direction', () => {
    // Up and to the left, snapped to the 45° diagonal, then mirrored through the press point.
    expect(shapeDragRect('line', { x: 50, y: 50 }, { x: 30, y: 26 }, true, true)).toEqual({ x: 74, y: 74, w: -48, h: -48 });
  });

  it('counts a line by its length and a closed shape by its area', () => {
    expect(shapeDragHasExtent('line', { x: 10, y: 10, w: -40, h: 0 })).toBe(true);
    expect(shapeDragHasExtent('line', { x: 10, y: 10, w: 0.5, h: -0.5 })).toBe(false);
    expect(shapeDragHasExtent('rect', { x: 10, y: 10, w: 40, h: 0 })).toBe(false);
  });
});

describe('crop handles', () => {
  const rect = { x: 100, y: 80, w: 100, h: 60 };
  const handles: readonly RectResizeHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

  it('places all eight handles at the matching corners and edge midpoints', () => {
    expect(handles.map((handle) => cropHandlePoint(rect, handle))).toEqual([
      { x: 100, y: 80 },
      { x: 150, y: 80 },
      { x: 200, y: 80 },
      { x: 200, y: 110 },
      { x: 200, y: 140 },
      { x: 150, y: 140 },
      { x: 100, y: 140 },
      { x: 100, y: 110 },
    ]);
  });

  it('prioritizes resize handles, then the body, and rejects points outside', () => {
    expect(hitCropTarget(rect, { x: 100, y: 80 }, 1)).toBe('nw');
    expect(hitCropTarget(rect, { x: 200, y: 110 }, 1)).toBe('e');
    expect(hitCropTarget(rect, { x: 150, y: 110 }, 1)).toBe('move');
    expect(hitCropTarget(rect, { x: 250, y: 200 }, 1)).toBeNull();
  });

  it('scales its hit radius with zoom so handles retain their screen size', () => {
    expect(hitCropTarget(rect, { x: 108, y: 88 }, 1)).toBe('nw');
    expect(hitCropTarget(rect, { x: 108, y: 88 }, 4)).toBe('move');
  });

  it('grabs a corner from 10 screen px away at every zoom', () => {
    for (const zoom of [0.5, 1, 8]) {
      expect(hitCropTarget(rect, { x: 200 + 10 / zoom, y: 140 + 10 / zoom }, zoom)).toBe('se');
    }
  });

  it('resizes from anywhere along a side, inside or just outside the box', () => {
    // 120 is 30 px from the top midpoint and 20 px from the corner.
    expect(hitCropTarget(rect, { x: 120, y: 76 }, 1)).toBe('n');
    expect(hitCropTarget(rect, { x: 120, y: 84 }, 1)).toBe('n');
    expect(hitCropTarget(rect, { x: 180, y: 144 }, 1)).toBe('s');
    expect(hitCropTarget(rect, { x: 96, y: 95 }, 1)).toBe('w');
    expect(hitCropTarget(rect, { x: 204, y: 125 }, 1)).toBe('e');
    expect(hitCropTarget(rect, { x: 120, y: 90 }, 1)).toBe('move');
    expect(hitCropTarget(rect, { x: 120, y: 70 }, 1)).toBeNull();
  });

  it('maps every crop gesture to its directional cursor', () => {
    const expected: ReadonlyArray<[RectDragKind | null, string | null]> = [
      ['move', 'cursor-crop-move'],
      ['n', 'cursor-crop-ns'],
      ['s', 'cursor-crop-ns'],
      ['e', 'cursor-crop-ew'],
      ['w', 'cursor-crop-ew'],
      ['ne', 'cursor-crop-nesw'],
      ['sw', 'cursor-crop-nesw'],
      ['nw', 'cursor-crop-nwse'],
      ['se', 'cursor-crop-nwse'],
      ['draw', 'cursor-crosshair'],
      [null, null],
    ];

    for (const [target, cursor] of expected) {
      expect(cropCursorClass(target)).toBe(cursor);
    }
  });

  it('turns with the arrow that faces the way the photo goes, as Free Transform does', () => {
    const photo = { width: 400, height: 200 };
    const corners = [{ x: 0, y: 0 }, { x: 400, y: 0 }, { x: 400, y: 200 }, { x: 0, y: 200 }] as const;
    const points = [{ x: 500, y: 100 }, { x: 200, y: 300 }, { x: -100, y: 100 }, { x: 200, y: -100 }];
    const cursors = points.map((point) => cropCursorClass(cropTurnCursor(point, photo)));
    expect(cursors).toEqual(points.map((point) => turningCursorClass([...corners], point)));
    expect(new Set(cursors).size).toBe(4);
  });
});

describe('stepPlacementDrag (hx-vectoredit)', () => {
  const base = { shiftKey: false, altKey: false };

  it('slides a rectangle with Space held and resumes sizing from the moved corner', () => {
    const start = { x: 10, y: 10 };
    const sized = stepPlacementDrag({ ...base, kind: 'rect', start, current: start, rect: normalizedRect(start, start, false, false), nextDocPoint: { x: 50, y: 40 }, spacePressed: false });
    expect(sized.rect).toEqual({ x: 10, y: 10, w: 40, h: 30 });

    const slid = stepPlacementDrag({ ...base, kind: 'rect', ...sized, nextDocPoint: { x: 70, y: 45 }, spacePressed: true });
    expect(slid.start).toEqual({ x: 30, y: 15 });
    expect(slid.rect).toEqual({ x: 30, y: 15, w: 40, h: 30 });

    const resumed = stepPlacementDrag({ ...base, kind: 'rect', ...slid, nextDocPoint: { x: 80, y: 55 }, spacePressed: false });
    expect(resumed.rect).toEqual({ x: 30, y: 15, w: 50, h: 40 });
  });

  it('keeps a line rect signed while it slides', () => {
    const start = { x: 0, y: 100 };
    const rect = shapeDragRect('line', start, { x: 40, y: 60 }, false, false);
    expect(rect.h).toBeLessThan(0);
    const slid = stepPlacementDrag({ ...base, kind: 'line', start, current: { x: 40, y: 60 }, rect, nextDocPoint: { x: 45, y: 70 }, spacePressed: true });
    expect(slid.rect).toEqual({ x: rect.x + 5, y: rect.y + 10, w: rect.w, h: rect.h });
  });

  it('slides a text box the same way', () => {
    const start = { x: 0, y: 0 };
    const rect = normalizedRect(start, { x: 20, y: 10 }, false, false);
    const slid = stepPlacementDrag({ ...base, kind: 'text', start, current: { x: 20, y: 10 }, rect, nextDocPoint: { x: 25, y: 12 }, spacePressed: true });
    expect(slid).toEqual({ start: { x: 5, y: 2 }, current: { x: 25, y: 12 }, rect: { x: 5, y: 2, w: 20, h: 10 } });
  });
});
