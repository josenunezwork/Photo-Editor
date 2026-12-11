import { beforeEach, describe, expect, it } from 'vitest';
import {
  coverageRemainderMergeStats, coverReviewChangesWithRemainder, pixelRectToNormRect, type ReviewCropPair,
} from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster } from './layerProgramTypes';

// Synthetic scenes only (no photo data). A 3584 x 1024 frame splits into seven 512 x 1024 coverage tiles for seven
// slots; tile 0 holds two changes ~900 px apart, so its coverage box is capped to the denser one and the other stays
// uncovered while every slot is in use.

const WIDTH = 3584, HEIGHT = 1024, SLOTS = 7;

function flat(): Raster {
  const data = new Uint8Array(WIDTH * HEIGHT * 4).fill(200);
  for (let i = 3; i < data.length; i += 4) data[i] = 255;
  return { width: WIDTH, height: HEIGHT, data };
}

function fillRect(raster: Raster, rect: PixelRect): void {
  for (let y = rect.y; y < rect.y + rect.height; y++) {
    for (let x = rect.x; x < rect.x + rect.width; x++) {
      const o = (y * raster.width + x) * 4;
      raster.data[o] = 30; raster.data[o + 1] = 60; raster.data[o + 2] = 90;
    }
  }
}

function changedOutside(before: Raster, after: Raster, crops: readonly CropPair[]): number {
  let outside = 0;
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const o = (y * WIDTH + x) * 4;
      if (before.data[o] === after.data[o]) continue;
      if (!crops.some(c => c.reason !== 'control' && x >= c.roi.x && y >= c.roi.y && x < c.roi.x + c.roi.width && y < c.roi.y + c.roi.height)) outside++;
    }
  }
  return outside;
}

/** Eight changed regions: tile 0 has a dense one near its bottom-right corner and a sparse one at its top-left. */
function scene(neighbourX: number, neighbourY = 880): Readonly<{ before: Raster; after: Raster; neighbour: PixelRect }> {
  const before = flat(), after = flat();
  fillRect(after, { x: 440, y: 880, width: 60, height: 60 }); // tile 0, dense (kept by the cap)
  fillRect(after, { x: 20, y: 20, width: 8, height: 8 }); // tile 0, sparse (dropped by the cap)
  const neighbour = { x: neighbourX, y: neighbourY, width: 20, height: 20 }; // tile 1
  fillRect(after, neighbour);
  for (let tile = 2; tile < 7; tile++) fillRect(after, { x: tile * 512 + 246, y: 500, width: 20, height: 20 });
  return { before, after, neighbour };
}

beforeEach(() => { coverageRemainderMergeStats.calls = 0; coverageRemainderMergeStats.covered = 0; });

describe('coverReviewChangesWithRemainder remainder merge', () => {
  it('merges the nearest crop pair into a 1:1 union and spends the freed slot on the uncovered change', () => {
    const { before, after } = scene(530);
    const result = coverReviewChangesWithRemainder(before, after, [], SLOTS, 'layer-1');
    expect(coverageRemainderMergeStats).toEqual({ calls: 1, covered: 1 });
    expect(result.uncovered).toEqual([]);
    expect(result.crops).toHaveLength(SLOTS);
    expect(changedOutside(before, after, result.crops)).toBe(0);
    for (const crop of result.crops) {
      expect(crop.roi.width).toBeLessThanOrEqual(512);
      expect(crop.roi.height).toBeLessThanOrEqual(512);
      expect(crop.before.width).toBe(crop.roi.width);
      expect(crop.after.height).toBe(crop.roi.height);
    }
    expect(new Set(result.crops.map(crop => crop.id)).size).toBe(SLOTS);
  });

  it('returns the unmerged result unchanged when no pair fits a 1:1 union (counter: the merge ran and gave up)', () => {
    // Tile 1's change sits high (y 20) and tile 0's low (y 880): every union of two coverage boxes exceeds 512 px.
    const { before, after } = scene(700, 20);
    const result = coverReviewChangesWithRemainder(before, after, [], SLOTS, 'layer-1');
    expect(coverageRemainderMergeStats).toEqual({ calls: 1, covered: 0 });
    expect(result.crops.map(crop => crop.id)).toEqual(['coverage-1', 'coverage-2', 'coverage-3', 'coverage-4', 'coverage-5', 'coverage-6', 'coverage-7']);
    // Main's result exactly: tile 0 capped to its dense change, tile 1's box untouched, the sparse change listed.
    expect(result.crops.slice(0, 2).map(crop => crop.roi)).toEqual([{ x: 424, y: 864, width: 92, height: 76 }, { x: 684, y: 4, width: 52, height: 52 }]);
    expect(result.uncovered).toEqual([{ roi: { x: 20, y: 20, width: 8, height: 8 }, changedPixels: 64 }]);
  });

  it('never merges a crop carrying a difference panel, so a near ranked difference crop leaves main\'s result', () => {
    const { before, after, neighbour } = scene(530);
    const roi = { x: neighbour.x - 16, y: neighbour.y - 16, width: neighbour.width + 32, height: neighbour.height + 32 };
    const diff: ReviewCropPair = {
      id: 'crop-1-diff', layerId: 'layer-1', roi, normRect: pixelRectToNormRect(roi, WIDTH, HEIGHT), reason: 'peak-change', score: 1,
      before: { width: 1, height: 1, data: new Uint8Array(3), roi }, after: { width: 1, height: 1, data: new Uint8Array(3), roi },
      difference: { width: 1, height: 1, data: new Uint8Array(3), roi },
    };
    const result = coverReviewChangesWithRemainder(before, after, [diff], SLOTS, 'layer-1');
    expect(coverageRemainderMergeStats).toEqual({ calls: 1, covered: 0 });
    expect(result.crops[0]).toBe(diff);
    expect(result.uncovered).toHaveLength(1);
  });

  it('does not run when nothing is uncovered', () => {
    const { before, after } = scene(530);
    fillRect(before, { x: 20, y: 20, width: 8, height: 8 }); // the sparse spot is unchanged now: tile 0 fits one box
    const result = coverReviewChangesWithRemainder(before, after, [], SLOTS, 'layer-1');
    expect(coverageRemainderMergeStats).toEqual({ calls: 0, covered: 0 });
    expect(result.uncovered).toEqual([]);
  });
});
