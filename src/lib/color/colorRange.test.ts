import { describe, expect, it } from 'vitest';

import {
  clampColorRangeFeather,
  clampColorRangeThreshold,
  colorRangeReference,
} from './colorRange';

describe('colorRangeReference', () => {
  it('parses six-digit and three-digit hex, with or without a hash', () => {
    expect(colorRangeReference('#3b82f6')).toEqual({ b: 246, g: 130, r: 59 });
    expect(colorRangeReference('3b82f6')).toEqual({ b: 246, g: 130, r: 59 });
    expect(colorRangeReference('#f0a')).toEqual({ b: 170, g: 0, r: 255 });
    expect(colorRangeReference('  #FFFFFF  ')).toEqual({ b: 255, g: 255, r: 255 });
  });

  it('falls back to opaque black on unparseable input', () => {
    expect(colorRangeReference('')).toEqual({ b: 0, g: 0, r: 0 });
    expect(colorRangeReference('rgb(1,2,3)')).toEqual({ b: 0, g: 0, r: 0 });
    expect(colorRangeReference('#12345')).toEqual({ b: 0, g: 0, r: 0 });
  });
});

describe('colorRange clamps', () => {
  it('rounds and bounds the threshold to the 0-255 UI scale', () => {
    expect(clampColorRangeThreshold(15.4)).toBe(15);
    expect(clampColorRangeThreshold(-9)).toBe(0);
    expect(clampColorRangeThreshold(999)).toBe(255);
    expect(clampColorRangeThreshold(Number.NaN)).toBe(0);
  });

  it('rounds and bounds the feather radius', () => {
    expect(clampColorRangeFeather(2.6)).toBe(3);
    expect(clampColorRangeFeather(-4)).toBe(0);
    expect(clampColorRangeFeather(9999)).toBe(256);
    expect(clampColorRangeFeather(Number.POSITIVE_INFINITY)).toBe(0);
  });
});
