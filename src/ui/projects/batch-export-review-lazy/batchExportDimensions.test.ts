import { describe, expect, it } from 'vitest';
import { exportResizeDimensions } from '@/lib/export/exportOptions';
import { DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportLongEdgePreset } from '@/lib/library/batchExportSettings';
import { plannedBatchExportOutput, summarizeBatchExportOutput } from './batchExportDimensions';

const settings = (longEdgePreset: BatchExportLongEdgePreset, customLongEdgePx = 2048) => ({
  ...DEFAULT_BATCH_EXPORT_SETTINGS, longEdgePreset, customLongEdgePx,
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
