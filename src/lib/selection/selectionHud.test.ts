import { describe, expect, it } from 'vitest';

import { CLIPBOARD_SELECTION_COPY } from '@/lib/clipboard/clipboardImage';
import { createSelectionFromMask } from '@/model/Selection';

import {
  selectionBoundsFootprintPercent,
  selectionHudActionLabel,
  selectionHudActionTooltip,
  selectionHudEmptySummary,
  selectionHudSummary,
  selectionStatusCopyText,
} from './selectionHud';

describe('selection HUD helpers', () => {
  it('summarizes selection bounds compactly', () => {
    expect(selectionHudSummary({ x: 4, y: 8, w: 120, h: 64 }, 0)).toBe('120 × 64 px');
  });

  it('includes rounded feathering when present', () => {
    expect(selectionHudSummary({ x: 0, y: 0, w: 12, h: 18 }, 2.6)).toBe('12 × 18 px · feather 3 px');
  });

  it('can include the selection bounds canvas footprint', () => {
    expect(selectionHudSummary({ x: 4, y: 8, w: 80, h: 40 }, 2.6, { width: 100, height: 100 })).toBe(
      '80 × 40 px · box 32% of canvas · feather 3 px',
    );
  });

  // The figure divides the bounding box's area by the canvas area, so for any
  // selection that is not a rectangle it overstates what the next command acts
  // on -- and contradicts the weighted coverage `selectionStatusCopyText`
  // prints one button away on the same HUD.
  it('names the figure as the bounding box, not the selected area', () => {
    const summary = selectionHudSummary({ x: 4, y: 8, w: 80, h: 40 }, 0, { width: 100, height: 100 });

    expect(summary).toContain('box 32% of canvas');
    expect(summary).not.toMatch(/(?<!box )32% canvas/);
  });

  it('formats tiny selection footprints without rounding them to zero', () => {
    expect(selectionBoundsFootprintPercent({ x: 0, y: 0, w: 1, h: 1 }, { width: 200, height: 200 })).toBe('<0.1%');
    expect(selectionBoundsFootprintPercent({ x: 0, y: 0, w: 31, h: 40 }, { width: 100, height: 100 })).toBe('12%');
    expect(selectionBoundsFootprintPercent({ x: 0, y: 0, w: 9996, h: 1 }, { width: 10000, height: 1 })).toBe('100%');
  });

  it('labels quick actions and includes shortcuts in tooltips', () => {
    expect(selectionHudActionLabel('copy')).toBe(CLIPBOARD_SELECTION_COPY.action);
    expect(selectionHudActionLabel('deselect')).toBe('Deselect');
    expect(selectionHudActionLabel('fit')).toBe('Fit selection in view');
    expect(selectionHudActionLabel('invert')).toBe('Invert selection');
    expect(selectionHudActionTooltip('copy')).toBe(CLIPBOARD_SELECTION_COPY.action);
    expect(selectionHudActionTooltip('fit')).toBe('Fit selection in view');
    expect(selectionHudActionTooltip('deselect', 'Cmd+D')).toBe('Deselect (Cmd+D)');
    expect(selectionHudActionTooltip('invert', 'Shift+Cmd+I')).toBe('Invert selection (Shift+Cmd+I)');
  });

  it('formats no-selection status for handoff copy', () => {
    expect(selectionStatusCopyText(null)).toBe('No active selection');
  });

  it('keeps an all-zero selection distinct from an absent selection', () => {
    const empty = createSelectionFromMask(2, 2, new Float32Array(4));
    const summary = selectionHudEmptySummary();

    expect(summary).toBe('Empty selection · edits change nothing. Deselect to edit the whole layer.');
    expect(summary).toContain(selectionHudActionLabel('deselect'));
    expect(selectionStatusCopyText(empty)).toBe(['Selection: empty', 'No pixels will be affected'].join('\n'));
  });

  it('formats selection bounds, feather, and weighted coverage for handoff copy', () => {
    const selection = createSelectionFromMask(2, 2, new Float32Array([1, 0.5, 0, 1]), 2.6);

    expect(selectionStatusCopyText(selection)).toBe(
      [
        'Selection: active',
        'Canvas: 2 × 2 px',
        'Bounds: x 0, y 0, 2 × 2 px',
        'Feather: 3 px',
        'Coverage: 2.5 px weighted (62.5%)',
      ].join('\n'),
    );
  });

  it('reports tiny, near-full, boundary, and full coverage percentages honestly', () => {
    const maskForPixels = (fullCount: number, partialWeight = 0): Float32Array => {
      const data = new Float32Array(100 * 100);
      data.fill(1, 0, fullCount);
      if (partialWeight > 0 && fullCount < data.length) {
        data[fullCount] = partialWeight;
      }
      return data;
    };

    const onePixel = createSelectionFromMask(100, 100, maskForPixels(1));
    expect(selectionStatusCopyText(onePixel)).toContain('Coverage: 1 px weighted (<0.1%)');

    const tenthPercent = createSelectionFromMask(100, 100, maskForPixels(10));
    expect(selectionStatusCopyText(tenthPercent)).toContain('Coverage: 10 px weighted (0.1%)');

    const oneDecimal = createSelectionFromMask(100, 100, maskForPixels(1234));
    expect(selectionStatusCopyText(oneDecimal)).toContain('Coverage: 1234 px weighted (12.3%)');

    const roundsToWhole = createSelectionFromMask(100, 100, maskForPixels(1204));
    expect(selectionStatusCopyText(roundsToWhole)).toContain('Coverage: 1204 px weighted (12%)');

    const exactWhole = createSelectionFromMask(100, 100, maskForPixels(5000));
    expect(selectionStatusCopyText(exactWhole)).toContain('Coverage: 5000 px weighted (50%)');

    const ninetyNinePointNine = createSelectionFromMask(100, 100, maskForPixels(9990));
    expect(selectionStatusCopyText(ninetyNinePointNine)).toContain('Coverage: 9990 px weighted (99.9%)');

    const nearFull = createSelectionFromMask(100, 100, maskForPixels(9996));
    expect(selectionStatusCopyText(nearFull)).toContain('Coverage: 9996 px weighted (>99.9%)');

    const nearFullFeathered = createSelectionFromMask(100, 100, maskForPixels(9999, 0.5));
    expect(selectionStatusCopyText(nearFullFeathered)).toContain('Coverage: 9999.5 px weighted (>99.9%)');

    const full = createSelectionFromMask(100, 100, maskForPixels(10000));
    expect(selectionStatusCopyText(full)).toContain('Coverage: 10000 px weighted (100%)');
  });
});
