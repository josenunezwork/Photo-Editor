import { describe, expect, it } from 'vitest';

import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import { exportOutputDimensions } from './exportOptions';
import {
  exportScaleForSide, exportSideRange, exportSizeLimits, fitExportScale, fitExportSize, largestExportSquare, longestExportSide,
  type ExportSizeEncoding,
} from './exportSizeLimits';

const PNG: ExportSizeEncoding = { formats: ['png'] };
const WEBP: ExportSizeEncoding = { formats: ['webp'], quality: 0.82 };
/** The check the encoder itself makes, so this test cannot agree with the rule by sharing its code. */
const saves = (width: number, height: number, side = 32_767) => {
  try { checkedRgba8BufferByteLength(width, height); return Math.max(width, height) <= side; } catch { return false; }
};
const SHAPES: Array<[string, (side: number) => number]> = [
  ['square', (side) => side],
  ['3:2', (side) => Math.max(1, Math.round(side * 2 / 3))],
  ['16:9', (side) => Math.max(1, Math.round(side * 9 / 16))],
  ['40:1', (side) => Math.max(1, Math.round(side / 40))],
  ['1 px strip', () => 1],
];

describe('the size an export can be', () => {
  it.each(SHAPES.flatMap(([name, other]) => [PNG, WEBP].map((encoding) => [name, encoding.formats[0]!, other, encoding] as const)))(
    'never lets a field hold a size that cannot be saved: every side from 1 to 32767, %s, %s', (_name, _format, other, encoding) => {
      const problems: string[] = [];
      const sideLimit = longestExportSide(encoding);
      for (let side = 1; side <= 32_767; side += 1) {
        const height = other(side);
        const limits = exportSizeLimits(side, height, encoding);
        if (!limits) {
          if (saves(side, height)) problems.push(`${side}: refused, but the photo can be read`);
          continue;
        }
        const at = (scale: number) => exportOutputDimensions(side, height, { scale });
        const fits = (scale: number) => { const size = at(scale); return saves(size.width, size.height, sideLimit); };
        // The limit is the last step that saves, not merely one that does.
        const next = Math.round(limits.maxScale * 10_000 + 1) / 10_000;
        if (!fits(limits.maxScale) || (next <= 8 && fits(next))) problems.push(`${side}: ${limits.maxScale} is not the largest`);
        if (!fits(limits.minScale)) problems.push(`${side}: the smallest size does not save`);
        for (const [axis, source] of [['width', side], ['height', height]] as const) {
          const range = exportSideRange(source, limits);
          for (const value of [range.min, range.max]) {
            // A field moved to its limit must show that limit, or the note beside it is false.
            const shown = at(exportScaleForSide(source, value, limits))[axis];
            if (shown !== value) problems.push(`${side} ${axis}: the note says ${value}, the field shows ${shown}`);
          }
          const middle = Math.round((range.min + range.max) / 2);
          for (const value of [range.max, range.max - 1, middle]) {
            if (value >= range.min && !fits(exportScaleForSide(source, value, limits))) problems.push(`${side} ${axis}: ${value} cannot be saved`);
          }
        }
        for (const scale of [0.25, 0.5, 1, 1.5, 2, 3, 4, 8]) {
          if (!fits(fitExportScale(scale, limits))) problems.push(`${side}: ${scale}x cannot be saved`);
        }
      }
      expect(problems.slice(0, 5)).toEqual([]);
    }, 60_000);

  it('answers the cases that used to disagree', () => {
    const side = (width: number, height: number) => exportSideRange(width, exportSizeLimits(width, height, PNG)!);
    expect(side(20_000, 500).max).toBeLessThanOrEqual(32_767);
    expect(side(1200, 800)).toEqual({ min: 12, max: 9600 });
    const { width, height } = exportOutputDimensions(4000, 3000, { scale: exportSizeLimits(4000, 3000, PNG)!.maxScale });
    expect([width, height]).toEqual([13_377, 10_033]);
    expect(saves(width, height)).toBe(true);
  });

  it('knows the square, the WebP side limit and a photo too large to read', () => {
    expect(largestExportSquare(PNG)).toBe(11_585);
    expect(saves(11_585, 11_585)).toBe(true);
    expect(saves(11_586, 11_586)).toBe(false);
    expect(longestExportSide({ formats: ['png', 'webp'], quality: 0.9 })).toBe(16_383);
    expect(longestExportSide({ formats: ['webp'], quality: 1 })).toBe(16_384);
    expect(exportSizeLimits(16_384, 16_384, PNG)).toBeNull();
    expect(exportSizeLimits(null, 10, PNG)).toBeNull();
  });
});

describe('a stored size nobody reviewed', () => {
  it('passes a size that can be saved through untouched, so its file stays the same', () => {
    for (const asked of [{ scale: 1 / 3, squareSize: 2000 }, { scale: 20, squareSize: 2000 }, { scale: 0.123_456 }, { scale: 8 }]) {
      const fitted = fitExportSize(100, 80, asked, PNG);
      expect(fitted).toEqual(asked);
    }
  });

  it('reduces one that cannot, and says to what', () => {
    expect(fitExportSize(1200, 800, { scale: 20_000 / 1200, squareSize: 20_000 }, PNG)).toEqual({
      scale: 11_585 / 1200, squareSize: 11_585, reducedTo: { width: 11_585, height: 11_585 },
    });
    expect(fitExportSize(4000, 3000, { scale: 8 }, PNG)).toEqual({ scale: 3.3443, reducedTo: { width: 13_377, height: 10_033 } });
  });
});
