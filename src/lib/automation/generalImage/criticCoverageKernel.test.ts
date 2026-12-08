import { describe, expect, it } from 'vitest';
import { coverReviewChanges, coverReviewChangesWithRemainder, pixelRectToNormRect } from './criticCoverageKernel';
import type { CropPair, PixelRect, Raster } from './layerProgramTypes';

function crop(raster: Raster, roi: PixelRect): CropPair['before'] {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let row = 0; row < roi.height; row++) {
    const from = ((roi.y + row) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(from, from + roi.width * 4), row * roi.width * 4);
  }
  return { width: roi.width, height: roi.height, data, roi };
}

function pair(before: Raster, after: Raster, id: string, reason: CropPair['reason'], roi: PixelRect): CropPair {
  return {
    id, layerId: reason === 'control' ? '__global__' : 'edit', roi, reason, score: 1,
    normRect: pixelRectToNormRect(roi, before.width, before.height),
    before: crop(before, roi), after: crop(after, roi),
  };
}

function paint(raster: Raster, x: number, y: number, side: number, grey: number): void {
  for (let row = y; row < y + side; row++) {
    for (let col = x; col < x + side; col++) raster.data[(row * raster.width + col) * 4] = grey;
  }
}

describe('coverReviewChanges when the change needs more tiles than the ranked crops leave room for', () => {
  it('keeps the top-priority crop and the control crop, and every coverage crop stays native 1:1 (at most 512 px a side)', () => {
    const width = 2048, height = 2048;
    const before: Raster = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    const after: Raster = { ...before, data: before.data.slice() };
    // One strong region the ranker puts first, plus faint specks spread over the whole frame.
    paint(after, 400, 400, 120, 0);
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 4; gx++) paint(after, 40 + gx * 500, 40 + gy * 500, 6, 240);
    }
    const top = pair(before, after, 'crop-1', 'peak-change', { x: 370, y: 370, width: 180, height: 180 });
    const seam = pair(before, after, 'crop-2', 'seam-ring', { x: 390, y: 390, width: 40, height: 40 });
    const control = pair(before, after, 'crop-3', 'control', { x: 1200, y: 1200, width: 128, height: 128 });
    const ranked = [top, seam, control];
    const limit = 6;
    const crops = coverReviewChanges(before, after, ranked, limit, 'edit');
    expect(crops.length).toBeLessThanOrEqual(limit);
    expect(crops.map(crop => crop.id)).toContain(top.id);
    expect(crops.map(crop => crop.id)).toContain(control.id);
    const coverage = crops.filter(crop => crop.id.startsWith('coverage-'));
    expect(coverage).toHaveLength(4);
    const inside = (crop: CropPair, x: number, y: number) => x >= crop.roi.x && y >= crop.roi.y
      && x < crop.roi.x + crop.roi.width && y < crop.roi.y + crop.roi.height;
    for (const crop of coverage) {
      // A review pair of two panels fits the 1024 px preview without downscaling only at <= 512 px a side.
      expect(crop.roi.width).toBeLessThanOrEqual(512);
      expect(crop.roi.height).toBeLessThanOrEqual(512);
      expect(crop.before.width).toBe(crop.roi.width);
      expect(crop.after.height).toBe(crop.roi.height);
      let changedInside = 0;
      for (let y = crop.roi.y; y < crop.roi.y + crop.roi.height; y++) {
        for (let x = crop.roi.x; x < crop.roi.x + crop.roi.width; x++) if (before.data[(y * width + x) * 4] !== after.data[(y * width + x) * 4]) changedInside++;
      }
      expect(changedInside).toBeGreaterThan(0);
    }
    // Capped tiles keep their densest window, so the strong block and the first specks are still shown 1:1.
    const covered = (x: number, y: number) => crops.filter(crop => crop.reason !== 'control').some(crop => inside(crop, x, y));
    expect(covered(400, 400)).toBe(true);
    expect(covered(40, 40)).toBe(true);
  });

  it('gives every slot to coverage when only one is available', () => {
    const width = 256, height = 256;
    const before: Raster = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    const after: Raster = { ...before, data: before.data.slice() };
    paint(after, 10, 10, 8, 0);
    paint(after, 200, 200, 8, 0);
    const ranked = [
      pair(before, after, 'crop-1', 'peak-change', { x: 0, y: 0, width: 40, height: 40 }),
      pair(before, after, 'crop-2', 'control', { x: 100, y: 0, width: 64, height: 64 }),
    ];
    const crops = coverReviewChanges(before, after, ranked, 1, 'edit');
    expect(crops).toHaveLength(1);
    expect(crops[0]!.reason).toBe('peak-change');
    expect(crops[0]!.roi.x).toBeLessThanOrEqual(10);
    expect(crops[0]!.roi.x + crops[0]!.roi.width).toBeGreaterThanOrEqual(208);
  });
});

describe('spare slots go to the changes a capped coverage tile dropped', () => {
  // 2048 x 400 with 3 slots gives 683 px wide tiles: a change spanning 650 px is capped to one 512 px window.
  const scene = () => {
    const width = 2048, height = 400;
    const before: Raster = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    const after: Raster = { ...before, data: before.data.slice() };
    paint(after, 30, 180, 20, 0);
    paint(after, 640, 180, 20, 0);
    return { before, after };
  };
  const shows = (crops: readonly CropPair[], x: number, y: number) => crops.some(crop => x >= crop.roi.x && y >= crop.roi.y
    && x < crop.roi.x + crop.roi.width && y < crop.roi.y + crop.roi.height);

  it('adds a second window so both ends are shown 1:1, never over the limit or 512 px', () => {
    const { before, after } = scene();
    const result = coverReviewChangesWithRemainder(before, after, [], 3, 'edit');
    expect(result.crops).toHaveLength(2);
    expect(result.crops.length).toBeLessThanOrEqual(3);
    for (const crop of result.crops) { expect(crop.roi.width).toBeLessThanOrEqual(512); expect(crop.roi.height).toBeLessThanOrEqual(512); }
    expect(shows(result.crops, 35, 185)).toBe(true);
    expect(shows(result.crops, 645, 185)).toBe(true);
    expect(result.uncovered).toEqual([]);
    expect(new Set(result.crops.map(crop => crop.id)).size).toBe(2);
  });

  it('with no spare slot the output is the single capped window and the dropped end is reported', () => {
    const { before, after } = scene();
    const result = coverReviewChangesWithRemainder(before, after, [], 1, 'edit');
    expect(result.crops).toHaveLength(1);
    // Same single crop main returns, and the end it cut off is listed for the review text.
    expect(shows(result.crops, 35, 185) !== shows(result.crops, 645, 185)).toBe(true);
    expect(result.uncovered).toHaveLength(1);
    expect(result.uncovered[0]!.changedPixels).toBe(400);
    const tight = coverReviewChangesWithRemainder(before, after, [pair(before, after, 'r', 'control', { x: 1500, y: 0, width: 64, height: 64 })], 2, 'edit');
    expect(tight.crops.length).toBeLessThanOrEqual(2);
    expect(coverReviewChanges(before, after, [], 3, 'edit')).toEqual(coverReviewChangesWithRemainder(before, after, [], 3, 'edit').crops);
  });

  it('a scene with no capped tile is unchanged and reports nothing uncovered', () => {
    const { before, after } = scene();
    const result = coverReviewChangesWithRemainder(before, after, [], 4, 'edit');
    expect(result.uncovered).toEqual([]);
    expect(result.crops).toHaveLength(2);
  });
});

describe('the re-tile branch reports the changes its capped tiles dropped', () => {
  // 2048 x 1024, limit 3 with three ranked crops: no room for full coverage, so the change is re-tiled into two
  // 1024 px columns beside the reserved top crop; the left column's change spans 900 px and is cut to one 512 px window.
  const scene = () => {
    const width = 2048, height = 1024;
    const before: Raster = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    const after: Raster = { ...before, data: before.data.slice() };
    for (let x = 60; x < 960; x += 60) paint(after, x, 500, 12, 0);
    paint(after, 1500, 200, 40, 0);
    const ranked = [
      pair(before, after, 'crop-1', 'peak-change', { x: 1480, y: 180, width: 80, height: 80 }),
      pair(before, after, 'crop-2', 'seam-ring', { x: 1490, y: 190, width: 60, height: 60 }),
      pair(before, after, 'crop-3', 'protected-detail', { x: 1495, y: 195, width: 50, height: 50 }),
    ];
    return { before, after, ranked };
  };

  it('returns the crops main returns plus a non-empty uncovered list naming the cut-off specks', () => {
    const { before, after, ranked } = scene();
    const result = coverReviewChangesWithRemainder(before, after, ranked, 3, 'edit');
    expect(result.crops).toEqual(coverReviewChanges(before, after, ranked, 3, 'edit'));
    expect(result.crops.map(crop => crop.id)).toEqual(['crop-1', 'coverage-1']);
    expect(result.crops[1]!.roi.width).toBeLessThanOrEqual(512);
    expect(result.uncovered).toHaveLength(1);
    const [gap] = result.uncovered;
    const shown = result.crops[1]!.roi;
    // Every speck left of or right of the 512 px window is listed; together 15 specks of 144 px were painted.
    let dropped = 0;
    for (let x = 60; x < 960; x += 60) if (x + 12 <= shown.x || x >= shown.x + shown.width) dropped += 144;
    expect(dropped).toBeGreaterThan(0);
    expect(gap!.changedPixels).toBe(dropped);
    expect(gap!.roi.y).toBe(500);
    expect(gap!.roi.height).toBe(12);
    console.info(`re-tile uncovered: crops=${result.crops.length} window=x${shown.x}+${shown.width} uncovered=${JSON.stringify(result.uncovered)}`);
  });

  it('reports nothing when no re-tiled box is capped', () => {
    const { before, after, ranked } = scene();
    const small: Raster = { ...after, data: before.data.slice() };
    paint(small, 300, 500, 12, 0);
    paint(small, 1500, 200, 40, 0);
    expect(coverReviewChangesWithRemainder(before, small, ranked, 3, 'edit').uncovered).toEqual([]);
  });
});
