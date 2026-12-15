import { describe, expect, it } from 'vitest';
import { exportResizeDimensions } from '@/lib/export/exportOptions';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportLongEdgePreset } from '@/lib/library/batchExportSettings';
import { dimensionText } from '@/lib/shell/copyFormat';
import { plannedBatchExportOutput, summarizeBatchExportOutput } from './batchExportDimensions';
import { batchExportOutputHelp, BATCH_EXPORT_DIMENSIONS_COPY as COPY } from './batchExportDimensionsCopy';
import { BATCH_EXPORT_REVIEW_COPY as REVIEW_COPY } from './batchExportReviewCopy';

const settings = (longEdgePreset: BatchExportLongEdgePreset, customLongEdgePx = 2048) => ({
  ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset, customLongEdgePx,
});

describe('batchExportOutputHelp', () => {
  it('uses singular grammar and omits smaller-than text at the threshold', () => {
    const summary = summarizeBatchExportOutput([{ width: 2048, height: 1536 }], longEdge, saved);
    const help = batchExportOutputHelp(summary, REVIEW_COPY.longEdgeHelp);
    expect(help).toBe(COPY.native(1, 2048, 1536, 2048));
    expect(help).toMatch(/^1 photo stays/u);
    expect(help).not.toContain('smaller than');
  });

  it('describes the square canvas and distinguishes reduced and padded photos', () => {
    const summary = summarizeBatchExportOutput([nativeSize, { width: 4000, height: 3000 }], square, saved);
    const help = batchExportOutputHelp(summary, REVIEW_COPY.squareHelp);
    expect(help).toContain(`All 2 export at ${dimensionText(2048, 2048)}`);
    expect(help).toContain('1 reduced, padded');
    expect(help).toContain('photos never enlarged');
  });

  it('caps the mixed summary at three sizes and counts all the other photos', () => {
    const summary = summarizeBatchExportOutput([
      nativeSize, nativeSize, { width: 2048, height: 1536 }, { width: 4000, height: 3000 },
      { width: 1200, height: 1000 }, { width: 1400, height: 1000 },
    ], longEdge, saved);
    const help = batchExportOutputHelp(summary, REVIEW_COPY.longEdgeHelp);
    expect(help).toContain('6 photos export at 4 sizes');
    expect(help).toContain(`2 at ${dimensionText(1000, 1000)}`);
    expect(help).toContain(`2 at ${dimensionText(2048, 1536)}`);
    expect(help).toContain(`1 at ${dimensionText(1200, 1000)}`);
    expect(help).not.toContain(dimensionText(1400, 1000));
    expect(help).toContain('1 photo at another size');
    expect(help).toContain('1 reduced');
  });

  it('keeps static help for an empty scope and any unknown size', () => {
    for (const photos of [[], [nativeSize, { width: NaN, height: 2048 }]]) {
      const summary = summarizeBatchExportOutput(photos, longEdge, saved);
      expect(batchExportOutputHelp(summary, REVIEW_COPY.longEdgeHelp)).toBe(COPY.unverified(REVIEW_COPY.longEdgeHelp));
    }
  });
});
const longEdge = settings('2048');
const square = settings('square');
const nativeSize = Object.freeze({ width: 1000, height: 1000 });
const saved = { originalsUnknown: false };

describe('plannedBatchExportOutput', () => {
  it.each([[1000, 1000], [2048, 1536]])('keeps %i × %i native at or below 2048', (width, height) => {
    expect(plannedBatchExportOutput(width, height, longEdge)).toStrictEqual({ width, height, outcome: 'unchanged' });
  });

  it.each([[4000, 3000, 2048, 1536], [3000, 4000, 1536, 2048]])(
    'reduces %i × %i to %i × %i without changing orientation', (width, height, outputWidth, outputHeight) => {
      expect(plannedBatchExportOutput(width, height, longEdge)).toStrictEqual({
        width: outputWidth, height: outputHeight, resize: { mode: 'long-edge', value: 2048 }, outcome: 'reduced',
      });
    },
  );

  it('uses export rounding for odd custom dimensions', () => {
    const resize = { mode: 'long-edge', value: 1500 } as const;
    const output = plannedBatchExportOutput(3001, 1999, settings('custom', 1500));
    expect(output).toStrictEqual({ width: 1500, height: 999, resize, outcome: 'reduced' });
    expect(output).toMatchObject(exportResizeDimensions(3001, 1999, resize));
  });

  it.each([1000, 500])('pads a 1000 × %i photo without enlarging the photo', height => {
    expect(plannedBatchExportOutput(1000, height, square)).toStrictEqual({
      width: 2048, height: 2048, padToSquare: 2048, outcome: 'padded',
    });
  });

  it('preserves the square option for reduced rectangles, reduced squares and matching squares', () => {
    const canvas = { width: 2048, height: 2048, padToSquare: 2048 };
    const resize = { mode: 'long-edge', value: 2048 } as const;
    expect(plannedBatchExportOutput(4000, 3000, square)).toStrictEqual({ ...canvas, resize, outcome: 'reduced-and-padded' });
    expect(plannedBatchExportOutput(4000, 4000, square)).toStrictEqual({ ...canvas, resize, outcome: 'reduced' });
    expect(plannedBatchExportOutput(2048, 2048, square)).toStrictEqual({ ...canvas, outcome: 'unchanged' });
  });

  it('leaves Full at the native dimensions', () => {
    expect(plannedBatchExportOutput(3000, 4000, settings('full')))
      .toStrictEqual({ width: 3000, height: 4000, outcome: 'unchanged' });
  });
});

describe('summarizeBatchExportOutput', () => {
  it('counts invalid sizes as unknown and omits them from the buckets', () => {
    const invalid = [0, NaN, Infinity, -1, 1000.5, Number.MAX_SAFE_INTEGER + 1];
    const refs = [nativeSize, ...invalid.flatMap(value => [
      { ...nativeSize, width: value }, { ...nativeSize, height: value },
    ])];
    expect(summarizeBatchExportOutput(refs, longEdge, saved)).toStrictEqual({
      total: 13, known: 1, unknown: 12, target: 2048,
      outcomes: { unchanged: 1, reduced: 0, padded: 0, 'reduced-and-padded': 0 },
      buckets: [{ ...nativeSize, count: 1 }],
    });
  });

  it('does not verify originals from saved dimensions', () => {
    expect(summarizeBatchExportOutput([nativeSize], longEdge, { originalsUnknown: true })).toStrictEqual({
      total: 1, known: 0, unknown: 1, target: 2048,
      outcomes: { unchanged: 0, reduced: 0, padded: 0, 'reduced-and-padded': 0 }, buckets: [],
    });
  });

  it('summarizes the supplied scope, preserving orientation and counts at each size', () => {
    const photos = Object.freeze(Array.from({ length: 301 }, () => nativeSize));
    for (const refs of [photos, photos.slice(0, 3), []]) {
      const count = refs.length;
      expect(summarizeBatchExportOutput(refs, longEdge, saved)).toStrictEqual({
        total: count, known: count, unknown: 0, target: 2048,
        outcomes: { unchanged: count, reduced: 0, padded: 0, 'reduced-and-padded': 0 },
        buckets: count ? [{ ...nativeSize, count }] : [],
      });
    }
    const summary = summarizeBatchExportOutput([
      { width: 4000, height: 3000 }, { width: 3000, height: 4000 }, nativeSize,
    ], longEdge, saved);
    expect(summary.buckets).toEqual([
      { ...nativeSize, count: 1 }, { width: 1536, height: 2048, count: 1 }, { width: 2048, height: 1536, count: 1 },
    ]);
    expect(summary.outcomes).toEqual({ unchanged: 1, reduced: 2, padded: 0, 'reduced-and-padded': 0 });
  });
});

describe('a photo longer than the format allows', () => {
  it('is reduced to a size WebP can save, and left alone in the other formats and in lossless WebP', () => {
    const webp = { ...settings('full'), format: 'webp' as const };
    expect(plannedBatchExportOutput(16_384, 1000, webp)).toMatchObject({ width: 16_383, outcome: 'reduced', formatLimited: true });
    expect(plannedBatchExportOutput(16_384, 1000, { ...webp, quality: 100 })).toEqual({ width: 16_384, height: 1000, outcome: 'unchanged' });
    expect(plannedBatchExportOutput(16_384, 1000, settings('full'))).toEqual({ width: 16_384, height: 1000, outcome: 'unchanged' });
  });
});
