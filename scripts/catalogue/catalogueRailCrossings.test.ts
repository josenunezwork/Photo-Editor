import { expect, it } from 'vitest';
import { MAX_RAIL_CROP_AREA } from '@/lib/automation/generalImage/sources/railExtrusion';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { outsideWrites } from '../engine-eval/removalMaskAtlas';
import { extrudeCatalogueCrossings } from './catalogueRailCrossings';

const width = 421, height = 329;
const patch = { x: 115, y: 84, width: 360, height: 294 };

function scene(scaleX: number, scaleY: number, endsEarly = false, completeDraft = false) {
  const w = Math.ceil(width * scaleX), h = Math.ceil(height * scaleY);
  const permission = new Uint8Array(w * h);
  const protectedPixels = new Uint8Array(w * h);
  const matteAlpha = new Uint8Array(w * h);
  const source: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4) };
  const truth = { ...source, data: source.data.slice() };
  const draft = { ...source, data: source.data.slice() };
  const section = (v: number) => 106 * Math.exp(-((v + 5) ** 2) / 6)
    - 66 * Math.exp(-((v - 1) ** 2) / 8) + 45 * Math.exp(-((v - 8) ** 2) / 5);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = (x + 0.5) / scaleX - 0.5;
      const py = (y + 0.5) / scaleY - 0.5;
      const acrossRail = Math.round(py - 100);
      const acrossUpright = Math.round((px - 250 + (py - 230) / 4) / Math.hypot(1, 1/4));
      const onRail = px < 220 && (!endsEarly || px <= 120);
      const onUpright = py > 162 && !endsEarly;
      const tone = Math.round(104 + (onRail ? section(acrossRail) : 0) + (onUpright ? section(acrossUpright) : 0));
      const blocked = (px >= 90 && px < 151 && py >= 78 && py < 126)
        || (py >= 212 && py < 255 && px >= 220 && px < 279)
        || (py >= 162 && py < 207 && px >= 345 && px < 382);
      const protectedPrint = blocked && px >= 109 && px < 114 && py >= 97 && py < 104;
      const partialPermission = blocked && px >= 121 && px < 123 && py >= 88 && py < 115;
      const transparent = blocked && px >= 129 && px < 132 && py >= 96 && py < 103;
      const pixel = y * w + x;
      const coverage = transparent ? 122 : 255;
      const neutral = [tone, tone + 4, tone - 6, coverage];
      const red = [215, 30, 80, coverage];
      permission[pixel] = partialPermission ? 127 : blocked && !protectedPrint ? 255 : 0;
      matteAlpha[pixel] = permission[pixel]!;
      protectedPixels[pixel] = protectedPrint ? 255 : 0;
      source.data.set(blocked ? red : neutral, pixel * 4);
      truth.data.set(protectedPrint || partialPermission || transparent ? red : neutral, pixel * 4);
      draft.data.set(completeDraft ? truth.data.subarray(pixel * 4, pixel * 4 + 4)
        : permission[pixel] === 255 && !transparent ? [104, 108, 98, coverage]
        : source.data.subarray(pixel * 4, pixel * 4 + 4), pixel * 4);
    }
  }
  const roi = { x: 36, y: 24, width: patch.width, height: patch.height };
  const alpha = new Uint8Array(roi.width * roi.height);
  if (scaleX === 1 && scaleY === 1) {
    for (let y = 0; y < roi.height; y++) {
      const start = (roi.y + y) * w + roi.x;
      alpha.set(matteAlpha.subarray(start, start + roi.width), y * roi.width);
    }
  }
  const matte: ResolvedMatte = { roi, alpha, band: new Uint8Array(alpha.length), reliable: true, edge: 'bounded' };
  return { source, draft, truth, matte, permission, protectedPixels };
}

function maskedError(result: Raster, truth: Raster, permission: Uint8Array) {
  let error = 0;
  for (let i = 0; i < permission.length; i++) {
    if (permission[i] !== 255) continue;
    for (let c = 0; c < 3; c++) error += Math.abs(result.data[4 * i + c]! - truth.data[4 * i + c]!);
  }
  return error;
}

it('fits independent rail and slanted upright crossings in one oversized matte with a third flat zone', () => {
  const work = scene(1, 1);
  const native = scene(1.67, 1.53);
  expect(work.matte.alpha.length).toBeGreaterThan(MAX_RAIL_CROP_AREA);
  const repaired = extrudeCatalogueCrossings({ ...work, working: work.source, native });
  expect(repaired.metrics.fitCalls).toBeGreaterThanOrEqual(2);
  expect(repaired.metrics.maxWindowPixels).toBeLessThanOrEqual(MAX_RAIL_CROP_AREA);
  expect(repaired.metrics.crossingsExtruded).toBeGreaterThanOrEqual(2);
  const originalRails = repaired.measurePreview(work.draft);
  expect(originalRails.witnessed).toBeGreaterThanOrEqual(2);
  expect(originalRails.minEnergyRetention).toBeLessThan(0.9);
  expect(repaired.measurePreview(repaired.preview).minEnergyRetention).toBeGreaterThanOrEqual(0.9);
  for (const [grid, raster] of [[work, repaired.preview], [native, repaired.result]] as const) {
    const limit = grid.permission.map((value, i) => value === 255 && grid.source.data[4 * i + 3] === 255 ? 255 : 0);
    expect(outsideWrites(grid.draft, raster, limit)).toBe(0);
    expect(raster.data.filter((_, i) => i % 4 === 3)).toEqual(grid.source.data.filter((_, i) => i % 4 === 3));
    expect(maskedError(raster, grid.truth, limit)).toBeLessThan(0.5 * maskedError(grid.draft, grid.truth, limit));
    const flat = Math.floor(grid.source.height * 184 / height) * grid.source.width + Math.floor(grid.source.width * 356 / width);
    expect(raster.data.slice(4 * flat, 4 * flat + 4)).toEqual(grid.draft.data.slice(4 * flat, 4 * flat + 4));
  }
});

it.each([true, false])('preserves the draft when the rail is one-sided (%s) or already complete', endsEarly => {
  const work = scene(1, 1, endsEarly, !endsEarly);
  const outcome = extrudeCatalogueCrossings({ ...work, working: work.source });
  expect(outcome.metrics.fitCalls).toBeGreaterThan(0);
  if (!endsEarly) expect(outcome.metrics.existingFill).toBeGreaterThan(0);
  expect(outcome.metrics.crossingsExtruded).toBe(0);
  expect(outcome.result).toBe(work.draft);
});

function addShelf(target: ReturnType<typeof scene>, sx: number, sy: number) {
  const stops = [];
  for (let y = Math.ceil(90 * sy); y < 110 * sy; y++) for (let x = Math.ceil(92 * sx); x < 149 * sx; x++) {
    const p = y * target.source.width + x;
    if (target.permission[p] !== 255 || target.source.data[p * 4 + 3] !== 255) continue;
    const luma = x < 119 * sx && y >= 95 * sy && y <= 104 * sy ? 218 : 104;
    target.draft.data.set([luma, luma, luma], p * 4);
    target.source.data.set([215, 30, 80].map(channel => Math.round(channel * 0.6 + luma * 0.4)), p * 4);
    stops.push(p);
  }
  return stops;
}

it('stops a fitted rail strip at an intact interior shelf edge witnessed through the ink', () => {
  const work = scene(1, 1, false, true);
  addShelf(work, 1, 1);
  const outcome = extrudeCatalogueCrossings({ ...work, working: work.source });
  expect(outcome.metrics.interiorEndpoints).toBeGreaterThan(0);
  expect(outcome.result.data).toEqual(work.draft.data);
});

it('checks the native shelf endpoint separately when it is only visible on the native grid', () => {
  const work = scene(1, 1);
  const native = scene(1.67, 1.53);
  const stops = addShelf(native, 1.67, 1.53);
  const outcome = extrudeCatalogueCrossings({ ...work, working: work.source, native });
  expect(outcome.metrics.interiorEndpoints).toBe(0);
  expect(outcome.metrics.nativeInteriorEndpoints).toBeGreaterThan(0);
  expect(outcome.metrics.previewChanged).toBeGreaterThan(0);
  expect(stops.every(p => outcome.result.data[4 * p] === native.draft.data[4 * p])).toBe(true);
});
