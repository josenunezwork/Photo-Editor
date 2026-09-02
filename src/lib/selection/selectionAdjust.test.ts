import { describe, expect, it } from 'vitest';

import { selectionAdjustSummary } from './selectionAdjust';

const bounds = { h: 40, w: 80, x: 12, y: 10 };

describe('selectionAdjustSummary', () => {
  it('explains when there is no active selection', () => {
    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'grow',
      radius: 8,
      selectionBounds: null,
    })).toBe('No active selection');
  });

  it('summarizes grow bounds clipped to the document', () => {
    expect(selectionAdjustSummary({
      documentHeight: 64,
      documentWidth: 100,
      kind: 'grow',
      radius: 12,
      selectionBounds: bounds,
    })).toBe('80 x 40 px at x 12, y 10 -> 100 x 64 px at x 0, y 0 · Grow 12 px');
  });

  it('summarizes shrink bounds and possible empty output', () => {
    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'shrink',
      radius: 6,
      selectionBounds: bounds,
    })).toBe('80 x 40 px at x 12, y 10 -> 68 x 28 px at x 18, y 16 · Shrink 6 px');

    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'shrink',
      radius: 24,
      selectionBounds: bounds,
    })).toBe('80 x 40 px at x 12, y 10 -> may empty selection · Shrink 24 px');
  });

  it('labels feather and border as outer bounds guides', () => {
    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'feather',
      radius: 10.4,
      selectionBounds: bounds,
    })).toBe('80 x 40 px at x 12, y 10 -> outer guide 100 x 60 px at x 2, y 0 · Feather 10 px');

    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'border',
      radius: 8,
      selectionBounds: bounds,
    })).toBe('80 x 40 px at x 12, y 10 -> outer guide 96 x 56 px at x 4, y 2 · Border 8 px');
  });

  it('summarizes zero-radius adjustments as unchanged', () => {
    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'grow',
      radius: 0,
      selectionBounds: bounds,
    })).toBe('80 x 40 px at x 12, y 10 -> unchanged · Grow 0 px');
  });
});
