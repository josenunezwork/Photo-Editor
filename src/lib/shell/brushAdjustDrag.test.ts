import { describe, expect, it } from 'vitest';

import { brushAdjustAxis, brushAdjustPatch, startsBrushAdjust, type BrushAdjustOptions } from './brushAdjustDrag';

const options: BrushAdjustOptions = {
  brushHardness: 80, brushSize: 48, brushTipId: null, eraserTipId: null, healAutomatic: true, healHardness: 80, liquifySize: 120, quickSelectSize: 60,
};
const press = { altKey: true, button: 0, ctrlKey: true, metaKey: false, pointerType: 'mouse' };

describe('startsBrushAdjust', () => {
  it('takes Ctrl+Alt with the main button or Alt with the right one, and no other press', () => {
    expect(startsBrushAdjust(press)).toBe(true);
    expect(startsBrushAdjust({ ...press, button: 2, ctrlKey: false })).toBe(true);
    // Alt alone samples a color or sets a source; Ctrl alone is the Mac right click.
    expect(startsBrushAdjust({ ...press, ctrlKey: false })).toBe(false);
    expect(startsBrushAdjust({ ...press, altKey: false })).toBe(false);
    expect(startsBrushAdjust({ ...press, altKey: false, ctrlKey: false, button: 2 })).toBe(false);
    expect(startsBrushAdjust({ ...press, metaKey: true })).toBe(false);
    expect(startsBrushAdjust({ ...press, pointerType: 'touch' })).toBe(false);
  });
});

describe('brushAdjustAxis', () => {
  it('waits out the slop, then keeps to the main direction', () => {
    expect(brushAdjustAxis('brush', options, 2, 2)).toBeNull();
    expect(brushAdjustAxis('brush', options, 10, 4)).toBe('size');
    expect(brushAdjustAxis('brush', options, 4, -10)).toBe('hardness');
  });

  it('never offers hardness where the tool has none', () => {
    expect(brushAdjustAxis('pencil', options, 0, 20)).toBe('size');
    expect(brushAdjustAxis('liquify', options, 0, 20)).toBe('size');
    expect(brushAdjustAxis('brush', { ...options, brushTipId: 'starter:chalk' }, 0, 20)).toBe('size');
  });
});

describe('brushAdjustPatch', () => {
  it('moves the ring edge exactly as far as the pointer at any zoom', () => {
    for (const zoom of [0.25, 1, 4]) {
      const next = brushAdjustPatch('brush', options, 'size', 20, 0, zoom).brushSize!;
      expect((next - options.brushSize) * zoom / 2).toBeCloseTo(20);
    }
  });

  it('hardens upward and softens downward', () => {
    expect(brushAdjustPatch('eraser', options, 'hardness', 0, -20, 1)).toEqual({ brushHardness: 90 });
    expect(brushAdjustPatch('eraser', options, 'hardness', 0, 400, 1)).toEqual({ brushHardness: 0 });
  });

  it('stays inside each tool’s own slider and writes only that tool’s option', () => {
    expect(brushAdjustPatch('brush', options, 'size', 5000, 0, 1)).toEqual({ brushSize: 1000 });
    expect(brushAdjustPatch('brush', options, 'size', -5000, 0, 1)).toEqual({ brushSize: 1 });
    expect(brushAdjustPatch('liquify', options, 'size', 5000, 0, 1)).toEqual({ liquifySize: 512 });
    expect(brushAdjustPatch('quickSelect', options, 'size', 5000, 0, 1)).toEqual({ quickSelectSize: 1000 });
    expect(brushAdjustPatch('heal', options, 'hardness', 0, 400, 1)).toEqual({ healHardness: 80 });
    expect(brushAdjustPatch('heal', options, 'hardness', 0, -400, 1)).toEqual({ healHardness: 95 });
    expect(brushAdjustPatch('heal', options, 'size', 5000, 0, 1).brushSize).toBeLessThan(1000);
  });
});
