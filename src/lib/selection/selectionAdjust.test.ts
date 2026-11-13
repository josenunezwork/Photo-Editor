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

  it('states only the grow result, clipped to the document', () => {
    expect(selectionAdjustSummary({
      documentHeight: 64,
      documentWidth: 100,
      kind: 'grow',
      radius: 12,
      selectionBounds: bounds,
    })).toBe('100 × 64 px at x 0, y 0');
  });

  it('summarizes shrink bounds and possible empty output', () => {
    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'shrink',
      radius: 6,
      selectionBounds: bounds,
    })).toBe('68 × 28 px at x 18, y 16');

    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'shrink',
      radius: 24,
      selectionBounds: bounds,
    })).toBe('May empty the selection');
  });

  it('labels feather and border as outer bounds guides', () => {
    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'feather',
      radius: 10.4,
      selectionBounds: bounds,
    })).toBe('Outer guide 100 × 60 px at x 2, y 0');

    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'border',
      radius: 8,
      selectionBounds: bounds,
    })).toBe('Outer guide 96 × 56 px at x 4, y 2');
  });

  it('summarizes zero-radius adjustments as unchanged', () => {
    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'grow',
      radius: 0,
      selectionBounds: bounds,
    })).toBe('Unchanged');
    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'border',
      radius: 0,
      selectionBounds: bounds,
    })).toBe('Empty selection');
  });
});
