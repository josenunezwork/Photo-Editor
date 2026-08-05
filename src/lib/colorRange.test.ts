import { describe, expect, it } from 'vitest';

import {
  COLOR_RANGE_CRITERION_OPTIONS,
  COLOR_RANGE_MODE_OPTIONS,
  clampColorRangeFeather,
  clampColorRangeThreshold,
  colorRangeReference,
  colorRangeSummary,
  type ColorRangeSettings,
} from './colorRange';

const settings: ColorRangeSettings = {
  antialias: true,
  color: '#3b82f6',
  criterion: 'composite',
  feather: 0,
  mode: 'replace',
  threshold: 15,
};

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

describe('colorRangeSummary', () => {
  it('reports combine mode, criterion, threshold, edge, and the matched footprint', () => {
    expect(colorRangeSummary({
      documentHeight: 200,
      documentWidth: 300,
      previewBounds: { h: 40, w: 60, x: 10, y: 20 },
      settings,
    })).toBe('New · Composite ≤ 15 · Smooth · Matches 60 × 40 px at x 10, y 20');
  });

  it('adds the feather radius only when it is set', () => {
    expect(colorRangeSummary({
      documentHeight: 200,
      documentWidth: 300,
      previewBounds: { h: 1, w: 1, x: 0, y: 0 },
      settings: { ...settings, antialias: false, feather: 4, mode: 'add' },
    })).toBe('Add · Composite ≤ 15 · Hard · Feather 4 px · Matches 1 × 1 px at x 0, y 0');
  });

  it('says so when nothing matches yet and when there is no document', () => {
    expect(colorRangeSummary({
      documentHeight: 200,
      documentWidth: 300,
      previewBounds: null,
      settings,
    })).toContain('Nothing matches yet');
    expect(colorRangeSummary({
      documentHeight: null,
      documentWidth: null,
      previewBounds: null,
      settings,
    })).toContain('No document');
  });

  it('labels every criterion and combine mode the dialog can offer', () => {
    for (const option of COLOR_RANGE_CRITERION_OPTIONS) {
      expect(colorRangeSummary({
        documentHeight: 10,
        documentWidth: 10,
        previewBounds: null,
        settings: { ...settings, criterion: option.value },
      })).toContain(option.label + ' ≤ 15');
    }

    for (const option of COLOR_RANGE_MODE_OPTIONS) {
      expect(colorRangeSummary({
        documentHeight: 10,
        documentWidth: 10,
        previewBounds: null,
        settings: { ...settings, mode: option.value },
      }).startsWith(option.label)).toBe(true);
    }
  });
});
