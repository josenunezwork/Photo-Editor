import { describe, expect, it } from 'vitest';

import { createSelectionFromMask, createSelectionFromNormalizedMask, growSelection, shrinkSelection } from '@/model/Selection';
import { dimensionText } from '@/lib/shell/copyFormat';
import { refinementMask } from './refinementMask';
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
    })).toBe('100 × 62 px at x 0, y 0');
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
      kind: 'feather',
      radius: 8,
      selectionBounds: bounds,
    })).toBe('Outer guide 94 × 54 px at x 5, y 3');

    expect(selectionAdjustSummary({
      documentHeight: 100,
      documentWidth: 120,
      kind: 'border',
      radius: 8,
      selectionBounds: bounds,
    })).toBe('Outer guide 107 × 65 px at x 0, y 0');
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

  it('reports the bounds growSelection really produces when the selection sits near the top-left edge', () => {
    const width = 60, height = 50;
    for (const start of [{ x: 3, y: 2 }, { x: 0, y: 0 }, { x: 40, y: 30 }]) {
      const data = new Float32Array(width * height);
      for (let y = start.y; y < start.y + 10; y += 1) data.fill(1, y * width + start.x, y * width + start.x + 12);
      const source = createSelectionFromNormalizedMask(width, height, data);
      const grown = growSelection(source, 8).bounds!;
      expect(selectionAdjustSummary({
        documentHeight: height, documentWidth: width, kind: 'grow', radius: 8, selectionBounds: source.bounds,
      })).toBe(dimensionText(grown.w, grown.h) + ' at x ' + grown.x.toString() + ', y ' + grown.y.toString());
    }
  });

  it('keeps a shrink summary on the edges the edge-locked shrink does not move', () => {
    const width = 60, height = 50;
    const rects = [
      { x: 0, y: 0, w: width, h: height },
      { x: 0, y: 10, w: 30, h: 20 },
      { x: 20, y: 0, w: 40, h: 50 },
      { x: 35, y: 28, w: 25, h: 22 },
      { x: 10, y: 10, w: 30, h: 20 },
    ];
    for (const rect of rects) {
      const data = new Float32Array(width * height);
      for (let y = rect.y; y < rect.y + rect.h; y += 1) data.fill(1, y * width + rect.x, y * width + rect.x + rect.w);
      const source = createSelectionFromNormalizedMask(width, height, data);
      for (const radius of [4, 14]) {
        const shrunk = shrinkSelection(source, radius, true).bounds;
        expect(selectionAdjustSummary({
          documentHeight: height, documentWidth: width, kind: 'shrink', radius, selectionBounds: source.bounds,
        }), JSON.stringify({ rect, radius })).toBe(shrunk
          ? dimensionText(shrunk.w, shrunk.h) + ' at x ' + shrunk.x.toString() + ', y ' + shrunk.y.toString()
          : 'May empty the selection');
      }
    }
  });

  it('matches real refinementMask bounds for feather and border across radii and edge positions', () => {
    const width = 120;
    const height = 100;
    const rects = [
      { x: 40, y: 30, w: 40, h: 30 },
      { x: 0, y: 0, w: 40, h: 30 },
      { x: 0, y: 0, w: width, h: height },
    ];
    const radii = [1, 3, 8, 10.4, 25];

    for (const rect of rects) {
      const data = new Float32Array(width * height);
      for (let y = rect.y; y < rect.y + rect.h; y += 1) {
        data.fill(1, y * width + rect.x, y * width + rect.x + rect.w);
      }
      const source = createSelectionFromMask(width, height, data);

      for (const kind of ['feather', 'border'] as const) {
        for (const radius of radii) {
          const refined = refinementMask(source, kind, radius).bounds;
          const expected = refined
            ? 'Outer guide ' + dimensionText(refined.w, refined.h) + ' at x ' + refined.x.toString() + ', y ' + refined.y.toString()
            : 'May empty the selection';

          expect(selectionAdjustSummary({
            documentHeight: height,
            documentWidth: width,
            kind,
            radius,
            selectionBounds: source.bounds,
          }), JSON.stringify({ kind, radius, rect })).toBe(expected);
        }
      }
    }
  });

  it('matches real border bounds when three edges lie on the document boundary', () => {
    const width = 120;
    const height = 100;
    const rects = [
      { x: 0, y: 0, w: width, h: 30 },
      { x: 0, y: 70, w: width, h: 30 },
      { x: 0, y: 0, w: 40, h: height },
      { x: 80, y: 0, w: 40, h: height },
    ];

    for (const rect of rects) {
      const data = new Float32Array(width * height);
      for (let y = rect.y; y < rect.y + rect.h; y += 1) {
        data.fill(1, y * width + rect.x, y * width + rect.x + rect.w);
      }
      const source = createSelectionFromMask(width, height, data);

      for (const radius of [1, 8, 25]) {
        const refined = refinementMask(source, 'border', radius).bounds;
        const expected = refined
          ? 'Outer guide ' + dimensionText(refined.w, refined.h) + ' at x ' + refined.x.toString() + ', y ' + refined.y.toString()
          : 'May empty the selection';

        expect(selectionAdjustSummary({
          documentHeight: height,
          documentWidth: width,
          kind: 'border',
          radius,
          selectionBounds: source.bounds,
        }), JSON.stringify({ radius, rect })).toBe(expected);
      }
    }
  });
});
