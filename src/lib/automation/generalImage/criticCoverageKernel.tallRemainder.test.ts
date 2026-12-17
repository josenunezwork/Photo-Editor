import { beforeEach, describe, expect, it } from 'vitest';
import {
  coverageRemainderMergeStats, coverageRemainderSplitStats, coverReviewChangesWithRemainder, pixelRectToNormRect, type ReviewCropPair,
} from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster } from './layerProgramTypes';

// Synthetic scenes only (no photo data). A 1000 x 1000 frame with five slots: two ranked crops and a control crop,
// then two coverage columns (500 x 1000). The left column holds a dense middle band and two thin strips at its top
// and bottom; its coverage box is capped to the middle band, so the strips stay uncovered as one 460 x 952 remainder
// that no single 1:1 window shows and the pair merge alone cannot cover.

const SIZE = 1000, SLOTS = 5;

function flat(): Raster {
  const data = new Uint8Array(SIZE * SIZE * 4).fill(200);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width: SIZE, height: SIZE, data };
}

function fillRect(raster: Raster, rect: PixelRect): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const o = (y * raster.width + x) * 4;
      raster.data[o] = 30; raster.data[o + 1] = 60; raster.data[o + 2] = 90;
    }
  }
}

/** A ranked crop; `difference` gives it a difference panel, which no merge or split may take. */
function crop(id: string, roi: PixelRect, reason: CropPair['reason'] = 'peak-change', difference = false): ReviewCropPair {
  const rgb = { width: roi.width, height: roi.height, data: new Uint8Array(roi.width * roi.height * 4), roi };
  return {
    id, layerId: 'layer-1', roi, normRect: pixelRectToNormRect(roi, SIZE, SIZE), reason, score: 1, before: rgb, after: rgb,
    ...(difference ? { difference: rgb } : {}),
  };
}

function changedOutside(before: Raster, after: Raster, crops: readonly CropPair[]): number {
  let outside = 0;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      const o = (y * SIZE + x) * 4;
      if (before.data[o] === after.data[o]) continue;
      if (!crops.some(c => c.reason !== 'control' && x >= c.roi.x && y >= c.roi.y && x < c.roi.x + c.roi.width && y < c.roi.y + c.roi.height)) outside++;
    }
  }
  return outside;
}

/**
 * `bottomOnly` drops the top strip, so the remainder is one short 460 x 8 band; `difference` gives the two ranked
 * crops difference panels, so no pair can merge (the two coverage columns are too far apart to merge either).
 */
function scene(bottomOnly = false, difference = false): Readonly<{ before: Raster; after: Raster; ranked: CropPair[] }> {
  const a = { x: 560, y: 60, width: 100, height: 100 }, b = { x: 700, y: 60, width: 100, height: 100 };
  const before = flat(), after = flat();
  fillRect(after, { x: 24, y: 440, width: 460, height: 120 }); // left column, dense band (kept by the cap)
  if (!bottomOnly) fillRect(after, { x: 24, y: 32, width: 460, height: 8 }); // left column, top strip
  fillRect(after, { x: 24, y: 976, width: 460, height: 8 }); // left column, bottom strip
  fillRect(after, { x: 800, y: 900, width: 20, height: 20 }); // right column, small change
  fillRect(after, { x: a.x + 40, y: a.y + 40, width: 20, height: 20 });
  fillRect(after, { x: b.x + 40, y: b.y + 40, width: 20, height: 20 });
  const ranked = [crop('crop-1', a, 'peak-change', difference), crop('crop-2', b, 'peak-change', difference)];
  return { before, after, ranked: [...ranked, crop('crop-3', { x: 0, y: 0, width: 16, height: 16 }, 'control')] };
}

beforeEach(() => {
  coverageRemainderMergeStats.calls = 0; coverageRemainderMergeStats.covered = 0;
  coverageRemainderSplitStats.calls = 0; coverageRemainderSplitStats.covered = 0;
});

describe('coverReviewChangesWithRemainder tall-remainder split', () => {
  it('covers a 460 x 952 remainder with two 1:1 tiles when the slots are full and one merge frees a slot', () => {
    const { before, after, ranked } = scene();
    const result = coverReviewChangesWithRemainder(before, after, ranked, SLOTS, 'layer-1');
    expect(coverageRemainderMergeStats).toEqual({ calls: 1, covered: 0 });
    expect(coverageRemainderSplitStats).toEqual({ calls: 1, covered: 1 });
    expect(result.uncovered).toEqual([]);
    expect(result.crops).toHaveLength(SLOTS);
    expect(changedOutside(before, after, result.crops)).toBe(0);
    for (const pair of result.crops) {
      expect(pair.roi.width).toBeLessThanOrEqual(512);
      expect(pair.roi.height).toBeLessThanOrEqual(512);
      expect(pair.before.width).toBe(pair.roi.width);
      expect(pair.after.height).toBe(pair.roi.height);
    }
    // The control crop is kept as is; the ranked pair became one union crop; the left column became two tiles.
    expect(result.crops.find(pair => pair.reason === 'control')).toBe(ranked[2]);
    expect(result.crops[0]!.roi).toEqual({ x: 560, y: 60, width: 240, height: 100 });
    expect(result.crops.slice(-2).map(pair => pair.roi)).toEqual([
      { x: 8, y: 32, width: 492, height: 492 }, { x: 8, y: 492, width: 492, height: 492 },
    ]);
    expect(new Set(result.crops.map(pair => pair.id)).size).toBe(SLOTS);
  });

  it('returns main\'s result unchanged when no merge frees a slot (counter: the split ran and gave up)', () => {
    const { before, after, ranked } = scene(false, true);
    const result = coverReviewChangesWithRemainder(before, after, ranked, SLOTS, 'layer-1');
    expect(coverageRemainderSplitStats).toEqual({ calls: 1, covered: 0 });
    expect(result.crops.map(pair => pair.id)).toEqual(['crop-1', 'crop-2', 'crop-3', 'coverage-1', 'coverage-2']);
    expect(result.crops.slice(0, 3)).toEqual(ranked);
    expect(result.crops[0]).toBe(ranked[0]);
    expect(result.uncovered).toEqual([{ roi: { x: 24, y: 32, width: 460, height: 952 }, changedPixels: 2 * 460 * 8 }]);
  });

  it('does not run when the remainder fits one window (the merge covers it)', () => {
    const { before, after, ranked } = scene(true);
    const result = coverReviewChangesWithRemainder(before, after, ranked, SLOTS, 'layer-1');
    expect(coverageRemainderMergeStats).toEqual({ calls: 1, covered: 1 });
    expect(coverageRemainderSplitStats).toEqual({ calls: 0, covered: 0 });
    expect(result.uncovered).toEqual([]);
  });

  it('does not run when a short remainder has no merge', () => {
    const { before, after, ranked } = scene(true, true);
    const result = coverReviewChangesWithRemainder(before, after, ranked, SLOTS, 'layer-1');
    expect(coverageRemainderMergeStats).toEqual({ calls: 1, covered: 0 });
    expect(coverageRemainderSplitStats).toEqual({ calls: 0, covered: 0 });
    expect(result.uncovered).toEqual([{ roi: { x: 24, y: 976, width: 460, height: 8 }, changedPixels: 460 * 8 }]);
  });
});
