import { describe, expect, it } from 'vitest';

import type { TextContent } from '@/model/Layer';
import { alphaPixelsToSelection, centeredTextPosition, fittedTextFontSize, fittedTextFontSizeForBounds, textPositionForBoundsCenter } from './textSelection';

describe('alphaPixelsToSelection', () => {
  it('converts RGBA alpha coverage into a selection mask', () => {
    const pixels = new Uint8Array([
      0, 0, 0, 0,
      0, 0, 0, 128,
      0, 0, 0, 255,
      0, 0, 0, 64,
    ]);

    const selection = alphaPixelsToSelection(2, 2, pixels);

    expect(selection.data[0]).toBe(0);
    expect(selection.data[1]).toBeCloseTo(128 / 255);
    expect(selection.data[2]).toBe(1);
    expect(selection.data[3]).toBeCloseTo(64 / 255);
    expect(selection.bounds).toEqual({ x: 0, y: 0, w: 2, h: 2 });
  });

  it('throws for mismatched pixel buffers', () => {
    expect(() => alphaPixelsToSelection(2, 2, new Uint8Array(15))).toThrow('Text pixel buffer size does not match its dimensions.');
  });
});

describe('centeredTextPosition', () => {
  const text: TextContent = {
    align: 'left',
    bold: false,
    color: '#ffffff',
    content: 'Center me',
    fontFamily: 'Inter',
    fontSize: 24,
    italic: false,
    letterSpacing: 0,
    lineHeight: 1.25,
    x: 30,
    y: 40,
  };

  it('moves the rendered text bounds to the document center', () => {
    expect(centeredTextPosition(text, 200, 100, { x: 40, y: 20, w: 60, h: 20 })).toEqual({
      x: 60,
      y: 60,
    });
  });

  it('can center only one axis', () => {
    const bounds = { x: 40, y: 20, w: 60, h: 20 };

    expect(centeredTextPosition(text, 200, 100, bounds, 'horizontal')).toEqual({ x: 60, y: 40 });
    expect(centeredTextPosition(text, 200, 100, bounds, 'vertical')).toEqual({ x: 30, y: 60 });
  });

  it('moves rendered text bounds to an arbitrary target center', () => {
    expect(textPositionForBoundsCenter(text, { x: 40, y: 20, w: 60, h: 20 }, 140, 32)).toEqual({
      x: 100,
      y: 42,
    });
  });
});

describe('fittedTextFontSize', () => {
  it('scales and clamps font size to fit a target width', () => {
    expect(fittedTextFontSize(40, 200, 100, 6, 400)).toBe(20);
    expect(fittedTextFontSize(40, 20, 1000, 6, 400)).toBe(400);
    expect(fittedTextFontSize(40, 200, 1, 6, 400)).toBe(6);
  });

  it('keeps the current size for unusable bounds', () => {
    expect(fittedTextFontSize(40, 0, 100, 6, 400)).toBe(40);
    expect(fittedTextFontSize(40, 100, 0, 6, 400)).toBe(40);
  });
});

describe('fittedTextFontSizeForBounds', () => {
  it('scales by the tighter target dimension', () => {
    expect(fittedTextFontSizeForBounds(40, { x: 0, y: 0, w: 200, h: 50 }, { x: 0, y: 0, w: 1000, h: 75 }, 6, 400)).toBe(60);
    expect(fittedTextFontSizeForBounds(40, { x: 0, y: 0, w: 200, h: 50 }, { x: 0, y: 0, w: 300, h: 1000 }, 6, 400)).toBe(60);
  });

  it('clamps and preserves the current size for unusable bounds', () => {
    expect(fittedTextFontSizeForBounds(40, { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 1000, h: 1000 }, 6, 400)).toBe(400);
    expect(fittedTextFontSizeForBounds(40, { x: 0, y: 0, w: 0, h: 1 }, { x: 0, y: 0, w: 100, h: 100 }, 6, 400)).toBe(40);
    expect(fittedTextFontSizeForBounds(40, { x: 0, y: 0, w: 1, h: 1 }, { x: 0, y: 0, w: 100, h: 0 }, 6, 400)).toBe(40);
  });
});
