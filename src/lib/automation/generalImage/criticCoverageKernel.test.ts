import { describe, expect, it } from 'vitest';
import { coverReviewChanges, pixelRectToNormRect } from './criticCoverageKernel';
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
  it('keeps the top-priority crop and the control crop, and still covers every changed pixel', () => {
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
    const covering = crops.filter(crop => crop.reason !== 'control');
    const inside = (crop: CropPair, x: number, y: number) => x >= crop.roi.x && y >= crop.roi.y
      && x < crop.roi.x + crop.roi.width && y < crop.roi.y + crop.roi.height;
    let changed = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const o = (y * width + x) * 4;
        if (before.data[o] === after.data[o]) continue;
        changed += 1;
        if (!covering.some(crop => inside(crop, x, y))) throw new Error(`changed pixel ${x},${y} is not covered`);
      }
    }
    expect(changed).toBe(120 * 120 + 16 * 36);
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
