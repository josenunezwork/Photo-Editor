import { describe, expect, it } from 'vitest';

import { rasterizeEllipse, rasterizeRectangle } from '@/model/Selection';

import {
  cancelledCropDragRect, isZoomClick, lassoPressIsClick, pressMovesSelection, selectionMoveDelta,
  translateSelectionMask, wheelSidewaysPan,
} from './gestureGeometry';

const size = { width: 40, height: 30, antialias: true } as const;

describe('selection carry geometry', () => {
  it('moves only for a plain press inside the selection in replace mode', () => {
    const selection = rasterizeRectangle({ x: 10, y: 8, w: 12, h: 6 }, size);
    const press = { selection, point: { x: 15, y: 10 }, shiftKey: false, altKey: false, mode: 'replace' };
    expect(pressMovesSelection(press)).toBe(true);
    expect(pressMovesSelection({ ...press, point: { x: 30, y: 20 } })).toBe(false);
    expect(pressMovesSelection({ ...press, shiftKey: true })).toBe(false);
    expect(pressMovesSelection({ ...press, altKey: true })).toBe(false);
    expect(pressMovesSelection({ ...press, mode: 'add' })).toBe(false);
    expect(pressMovesSelection({ ...press, selection: null })).toBe(false);
  });

  it('shifts every mask value exactly and keeps feather and size', () => {
    const selection = { ...rasterizeEllipse({ x: 6, y: 5, w: 14, h: 9 }, size), feather: 2 };
    const delta = selectionMoveDelta(selection, { x: 10, y: 10 }, { x: 17.4, y: 3.6 });
    expect(delta).toEqual({ x: 7, y: -5 });
    const moved = translateSelectionMask(selection, delta);
    expect(moved).not.toBe(selection);
    expect(moved.feather).toBe(2);
    expect(moved.bounds).toEqual({ x: selection.bounds!.x + 7, y: selection.bounds!.y - 5, w: selection.bounds!.w, h: selection.bounds!.h });
    for (let y = 0; y < 30; y += 1) {
      for (let x = 0; x < 40; x += 1) {
        const from = x - 7 >= 0 && y + 5 < 30 ? selection.data[(y + 5) * 40 + (x - 7)] : 0;
        expect(moved.data[y * 40 + x]).toBe(from);
      }
    }
    // The source mask is History's "before"; it must not be written.
    expect(selection.data.some((value) => value > 0)).toBe(true);
    expect(translateSelectionMask(selection, { x: 0, y: 0 })).toBe(selection);
  });

  it('clamps the carry so nothing is clipped at the photo edge', () => {
    const selection = rasterizeRectangle({ x: 10, y: 8, w: 12, h: 6 }, size);
    expect(selectionMoveDelta(selection, { x: 0, y: 0 }, { x: 500, y: 500 })).toEqual({ x: 18, y: 16 });
    expect(selectionMoveDelta(selection, { x: 0, y: 0 }, { x: -500, y: -500 })).toEqual({ x: -10, y: -8 });
  });

  it('reads a lasso press that stayed within 3 screen px as a click', () => {
    const jitter = [{ x: 10, y: 10 }, { x: 10.5, y: 10 }, { x: 10.5, y: 10.5 }, { x: 10, y: 10.5 }];
    expect(lassoPressIsClick(jitter, 2)).toBe(true);
    expect(lassoPressIsClick(jitter, 8)).toBe(false);
    expect(lassoPressIsClick([{ x: 0, y: 0 }, { x: 50, y: 50 }], 1)).toBe(true);
  });
});

describe('wheel, zoom click and crop cancel', () => {
  const wheel = (init: Partial<Parameters<typeof wheelSidewaysPan>[0]>) =>
    wheelSidewaysPan({ deltaX: 0, deltaY: 0, shiftKey: false, ctrlKey: false, metaKey: false, ...init });

  it('zooms (null) for a plain vertical wheel and for any Ctrl or Cmd wheel', () => {
    expect(wheel({ deltaY: 100 })).toBeNull();
    expect(wheel({ deltaX: 3, deltaY: 100 })).toBeNull();
    expect(wheel({ deltaX: 90, ctrlKey: true })).toBeNull();
    expect(wheel({ deltaY: 90, shiftKey: true, metaKey: true })).toBeNull();
  });

  it('pans for Shift+wheel on either axis and for a mostly sideways delta', () => {
    expect(wheel({ deltaY: 40, shiftKey: true })).toBe(40);
    expect(wheel({ deltaX: -25, deltaY: 40, shiftKey: true })).toBe(-25);
    expect(wheel({ deltaX: 30, deltaY: -4 })).toBe(30);
  });

  it('separates a zoom click from a framing drag at 4 screen px', () => {
    expect(isZoomClick({ x: 10, y: 10 }, { x: 12, y: 12 })).toBe(true);
    expect(isZoomClick({ x: 10, y: 10 }, { x: 14, y: 10 })).toBe(false);
  });

  it('returns the box a crop drag started from, or none for a first box', () => {
    expect(cancelledCropDragRect({ baseRect: { x: 4, y: 5, w: 20, h: 10 } })).toEqual({ x: 4, y: 5, w: 20, h: 10 });
    expect(cancelledCropDragRect({ baseRect: { x: 4, y: 5, w: 0, h: 0 } })).toBeNull();
  });
});
