import { describe, expect, it } from 'vitest';

import { createDocument } from './Document';
import { cropLayoutFrames, flipLayoutFrames, layoutFrameColumns, normalizeLayoutFrames, rotateLayoutFrames90, shiftLayoutFramesForCanvas } from './LayoutFrame';

describe('layout frames', () => {
  it('normalizes frames independently without changing document pixels or dimensions', () => {
    const document = createDocument({
      name: 'Campaign', width: 1200, height: 628,
      layoutFrames: [{ id: 'hero', name: 'Hero', x: -10, y: 30, width: 4000, height: 700, columns: 40, gutter: -3, margin: { top: 90, right: 90, bottom: 90, left: 90 }, safeArea: { top: 80, right: 80, bottom: 80, left: 80 }, visible: true }],
    });
    expect(document.width).toBe(1200);
    expect(document.layoutFrames[0]).toMatchObject({ x: 0, y: 30, width: 1200, height: 598, columns: 24, gutter: 0 });
  });

  it('drops duplicate ids and clamps insets to half the frame', () => {
    const frames = normalizeLayoutFrames([
      { id: 'one', name: 'One', x: 0, y: 0, width: 100, height: 60, columns: 2, gutter: 8, margin: { top: 999, right: 999, bottom: 999, left: 999 }, safeArea: { top: 999, right: 999, bottom: 999, left: 999 }, visible: true },
      { id: 'one', name: 'Duplicate', x: 0, y: 0, width: 100, height: 60, columns: 1, gutter: 0, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true },
    ], { w: 100, h: 60 });
    expect(frames).toHaveLength(1);
    expect(frames[0]?.margin).toEqual({ top: 30, right: 50, bottom: 30, left: 50 });
  });

  it('maps frame origins and insets through crop, resize, flips, and quarter turns', () => {
    const frame = { id: 'social', name: 'Social', x: 10, y: 20, width: 80, height: 40, columns: 2, gutter: 10, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 5, right: 6, bottom: 7, left: 8 }, visible: true };
    expect(shiftLayoutFramesForCanvas([frame], { x: 5, y: 7 }, { w: 120, h: 100 })[0]).toMatchObject({ x: 15, y: 27 });
    expect(cropLayoutFrames([frame], { x: 5, y: 10, w: 100, h: 80 })[0]).toMatchObject({ x: 5, y: 10 });
    expect(flipLayoutFrames([frame], 'horizontal', { w: 100, h: 80 })[0]).toMatchObject({ x: 10, margin: { left: 2, right: 4 }, safeArea: { left: 6, right: 8 } });
    expect(rotateLayoutFrames90([frame], true, { w: 100, h: 80 })[0]).toMatchObject({ x: 20, y: 10, width: 40, height: 80, margin: { top: 4, right: 1, bottom: 2, left: 3 } });
  });

  it('intersects crop frames, drops outside frames, and exposes positive grid rectangles', () => {
    const frame = { id: 'crop', name: 'Crop', x: 10, y: 10, width: 80, height: 40, columns: 2, gutter: 12, margin: { top: 4, right: 8, bottom: 4, left: 8 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true };
    expect(cropLayoutFrames([frame, { ...frame, id: 'outside', x: 200 }], { x: 20, y: 0, w: 50, h: 50 })).toEqual([expect.objectContaining({ x: 0, y: 10, width: 50, height: 40 })]);
    expect(layoutFrameColumns(normalizeLayoutFrames([frame], { w: 100, h: 100 })[0]!)).toEqual([
      expect.objectContaining({ x: 18, y: 14, width: 26, height: 32 }),
      expect.objectContaining({ x: 56, y: 14, width: 26, height: 32 }),
    ]);
    expect(shiftLayoutFramesForCanvas([{ ...frame, x: 110 }], { x: 0, y: 0 }, { w: 100, h: 50 })).toEqual([]);
  });

  it('keeps every grid rectangle within the exact content rect, including fractional columns', () => {
    const frame = normalizeLayoutFrames([{
      id: 'content', name: 'Content', x: 10, y: 8, width: 31, height: 20, columns: 4, gutter: 7,
      margin: { top: 3, right: 5, bottom: 4, left: 6 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true,
    }], { w: 100, h: 100 })[0]!;
    const columns = layoutFrameColumns(frame);
    const contentLeft = frame.x + frame.margin.left;
    const contentRight = frame.x + frame.width - frame.margin.right;
    const contentTop = frame.y + frame.margin.top;
    const contentBottom = frame.y + frame.height - frame.margin.bottom;
    expect(columns).toHaveLength(frame.columns);
    expect(columns.every((column) => column.x >= contentLeft && column.x + column.width <= contentRight && column.y >= contentTop && column.y + column.height <= contentBottom)).toBe(true);
  });

  it('preserves the exact intersected frame data for crop-history callers', () => {
    const frame = { id: 'history', name: 'History', x: 40, y: 10, width: 30, height: 20, columns: 1, gutter: 0, margin: { top: 1, right: 2, bottom: 3, left: 4 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true };
    expect(cropLayoutFrames([frame], { x: 50, y: 0, w: 20, h: 30 })).toEqual([expect.objectContaining({ x: 0, y: 10, width: 20, height: 20, margin: frame.margin })]);
  });

  it('keeps a 1px content box with 24 columns finite and contained without inventing pixels', () => {
    const frame = normalizeLayoutFrames([{ id: 'narrow', name: 'Narrow', x: 0, y: 0, width: 1, height: 1, columns: 24, gutter: 999, margin: { top: 0, right: 0, bottom: 0, left: 0 }, safeArea: { top: 0, right: 0, bottom: 0, left: 0 }, visible: true }], { w: 1, h: 1 })[0]!;
    const columns = layoutFrameColumns(frame);
    expect(columns).toHaveLength(24);
    expect(columns.every((column) => Number.isFinite(column.x) && column.width > 0 && column.x >= 0 && column.x + column.width <= 1 + 1e-9)).toBe(true);
  });
});
