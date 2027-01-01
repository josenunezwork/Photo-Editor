import { describe, expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import {
  buildLayerProgramOperationRaster,
  renderLayerProgramPublication,
  renderNativeLayerProgramPublication,
} from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { compositeBrandMarkChannel, measurePlacedArtworkGradientCorrelation } from '@/lib/automation/generalImage/logoPlacement';
import { ASSET_BOX_OUTSIDE_PART_COPY } from '@/lib/automation/generalImage/logoPlacementCopy';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { renderNativeAssetInspectionRect } from '@/lib/automation/generalImage/operationPlanRunner';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { cpuBudgetMs } from '@/test/cpuBudget';
import {
  executeMarkReplaceSandwich,
  replayContainAssetCrop,
  replayLocalMarkReplaceCrop,
  restoreLocalCleanPlateGrain,
  restoreVisibleCleanPlateGrain,
} from './assetSource';
import { proposeLayerCandidates, runLayerCompetition } from './compete';
import { fillMatchRing } from './fillSource';
import * as generatedDraftSelection from './generatedDraftSelection';
import * as paidPatchCompetition from './paidPatchCompetition';
import { runSource, runSourceWithContext } from './runSource';
import { clampCropToMatte, SourceUnavailableError, type GenerativeSourceRequest } from './types';

function panel(scale = 1) {
  const width = Math.round(112 * scale), height = Math.round(88 * scale);
  const corners: QuadCorners = [{ x: 17, y: 17 }, { x: 93, y: 26 }, { x: 87, y: 68 }, { x: 22, y: 75 }];
  const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
  const allowed = new Uint8Array(width * height);
  const data = new Uint8Array(allowed.length * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const pos = applyHomography(inverse, { x: (x + 0.5) * 112 / width, y: (y + 0.5) * 88 / height });
    if (pos && pos.x >= 0 && pos.x < 1 && pos.y >= 0 && pos.y < 1) allowed[i] = 255;
    const light = Math.round(82 + x / scale + (y % 2 ? 2 : -2));
    data.set(allowed[i] ? [light, light, light, 255] : [144, 65, 28, 255], i * 4);
  }
  const roi = { x: 0, y: 0, width, height };
  return { raster: { width, height, data, roi }, allowed };
}

const operation = { asset: 'supplied-graphic', fit: 'contain' } as const;

function grainPlate(ratio: number, amplitude = 5) {
  const width = 160, height = 128;
  const data = new Uint8Array(width * height * 4), plate = new Uint8Array(data.length);
  const oldMark = new Uint8Array(width * height), allowed = new Uint8Array(width * height).fill(255);
  let state = 1747;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    const noise = ((state / 0x100000000) * 2 - 1) * amplitude;
    const i = y * width + x;
    oldMark[i] = x >= 52 && x < 108 && y >= 44 && y < 84 ? 255 : 0;
    const value = Math.round(150 + noise), smooth = Math.round(150 + noise * (oldMark[i] ? ratio : 1));
    data.set([value, value, value, 255], i * 4);
    plate.set([smooth, smooth, smooth, 255], i * 4);
  }
  const roi = { x: 0, y: 0, width, height };
  return { source: { width, height, roi, data }, plate: { width, height, roi, data: plate }, oldMark, allowed };
}

function interiorGrain(crop: RgbCrop, mask: Uint8Array) {
  let energy = 0, count = 0;
  const w = crop.width;
  for (let y = 1; y < crop.height - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (![i, i - 1, i + 1, i - w, i + w].every(p => mask[p])) continue;
    const residual = crop.data[i * 4]! - (crop.data[(i - 1) * 4]! + crop.data[(i + 1) * 4]!
      + crop.data[(i - w) * 4]! + crop.data[(i + w) * 4]!) / 4;
    energy += residual * residual; count++;
  }
  return Math.sqrt(energy / count);
}

function visibleGrainPixels(crop: RgbCrop, plate: RgbCrop, oldMark: Uint8Array) {
  let count = 0;
  for (let i = 0; i < oldMark.length; i++) {
    const p = i * 4;
    const grey = crop.data[p] === crop.data[p + 1] && crop.data[p] === crop.data[p + 2];
    if (oldMark[i] && grey && crop.data[p] !== plate.data[p]) count++;
  }
  return count;
}

it('restores grain only on plate pixels the replacement ink leaves visible', () => {
  const f = grainPlate(0.15);
  const grained = restoreLocalCleanPlateGrain(f.source, f.plate, f.oldMark, f.allowed);
  const placed = f.plate.data.slice();
  const ink = new Uint8Array(f.oldMark.length);
  for (let y = 56; y < 72; y++) for (let x = 64; x < 96; x++) {
    ink[y * 160 + x] = 1;
    placed.set([144, 65, 28, 255], (y * 160 + x) * 4);
  }
  const before = placed.slice();
  const output = restoreVisibleCleanPlateGrain(f.source, f.plate, placed, f.oldMark, f.allowed);
  expect(placed).toEqual(before);
  let inkChanged = 0, visibleRestored = 0, visibleMismatch = 0, outside = 0;
  for (let i = 0; i < f.oldMark.length; i++) for (let c = 0; c < 4; c++) {
    const p = i * 4 + c;
    if (ink[i]) { if (output[p] !== placed[p]) inkChanged++; continue; }
    if (!f.oldMark[i]) { if (output[p] !== placed[p]) outside++; continue; }
    if (output[p] !== grained.data[p]) visibleMismatch++;
    if (output[p] !== placed[p]) visibleRestored++;
  }
  expect(inkChanged).toBe(0);
  expect(outside).toBe(0);
  expect(visibleMismatch).toBe(0);
  expect(visibleRestored).toBeGreaterThan(1000);
  const sufficient = grainPlate(0.66);
  const untouched = sufficient.plate.data.slice();
  expect(restoreVisibleCleanPlateGrain(sufficient.source, sufficient.plate, untouched, sufficient.oldMark, sufficient.allowed))
    .toBe(untouched);
});

it('restores only measurably deficient local plate grain without exterior writes or mutation', () => {
  const f = grainPlate(0.15), original = f.plate.data.slice();
  const before = interiorGrain(f.plate, f.oldMark) / interiorGrain(f.source, f.oldMark);
  const result = restoreLocalCleanPlateGrain(f.source, f.plate, f.oldMark, f.allowed);
  const after = interiorGrain(result, f.oldMark) / interiorGrain(f.source, f.oldMark);
  expect(before).toBeGreaterThan(0.1); expect(before).toBeLessThan(0.2);
  expect(after).toBeGreaterThanOrEqual(0.8); expect(after).toBeLessThanOrEqual(1.2);
  expect(f.plate.data).toEqual(original);
  let outside = 0;
  for (let i = 0; i < f.oldMark.length; i++) for (let c = 0; c < 4; c++) {
    if (!f.oldMark[i] && result.data[i * 4 + c] !== original[i * 4 + c]) outside++;
  }
  expect(outside).toBe(0);
  console.log(`restoreLocalCleanPlateGrain reached=1 changed=1 ratio=${before}→${after} outside=${outside}`);
});

it.each([{ ratio: 0.66, amplitude: 5 }, { ratio: 0, amplitude: 0.4 }])('leaves sufficient or absent grain byte-identical (%o)', ({ ratio, amplitude }) => {
  const f = grainPlate(ratio, amplitude);
  expect(restoreLocalCleanPlateGrain(f.source, f.plate, f.oldMark, f.allowed)).toBe(f.plate);
});

it('clamps restored grain when oldMark extends two pixels beyond effectiveAllowed', () => {
  const f = grainPlate(0.15);
  for (let y = 0; y < f.source.height; y++) f.allowed.fill(0, y * f.source.width + 104, (y + 1) * f.source.width);
  const result = restoreLocalCleanPlateGrain(f.source, f.plate, f.oldMark, f.allowed);
  let inside = 0, outside = 0, twoPixelsOutside = 0;
  for (let i = 0; i < f.oldMark.length; i++) {
    if (result.data[i * 4] === f.plate.data[i * 4]) continue;
    if (f.allowed[i]) inside++; else outside++;
    if (i % f.source.width === 106) twoPixelsOutside++;
  }
  console.log(`restoreLocalCleanPlateGrain boundary reached=1 inside=${inside} outside=${outside} twoPixelsOutside=${twoPixelsOutside}`);
  expect(inside).toBeGreaterThan(0);
  expect(outside).toBe(0); expect(twoPixelsOutside).toBe(0);
});

it.each(['donor', 'match-ring'] as const)('replays restored local grain identically for %s', async localMethod => {
  const f = grainPlate(0.15);
  for (let i = 0; i < f.oldMark.length; i++) if (f.oldMark[i]) f.source.data.set([210, 38, 32, 255], i * 4);
  const asset = wideGraphic(), ring = computeRing(f.allowed, 160, 128, 8);
  const live = await executeMarkReplaceSandwich({
    rgbCrop: f.source, asset, allowed: f.allowed, ring,
    markReplace: { oldMarkAlpha: f.oldMark, localMethod },
  });
  const cold = replayLocalMarkReplaceCrop({
    rgbCrop: f.source, fullPhoto: f.source, asset, allowed: f.allowed, ring, oldMarkAlpha: f.oldMark, localMethod,
  });
  // The returned plate stays smooth (it feeds placement and ink shading); grain shows only where
  // the plate stays visible, which on this grey fixture means grey pixels that differ from the plate.
  expect(live.cleanPlate.data).toEqual(live.localCleanPlate.data);
  expect(visibleGrainPixels(live.crop, live.cleanPlate, f.oldMark)).toBeGreaterThan(500);
  expect(cold?.data).toEqual(live.crop.data);
  console.log(`restoreLocalCleanPlateGrain replay=${localMethod} reached=2 active=2 exact=1`);
});

it('leaves worker remove-mark clean plates byte-identical', async () => {
  const f = grainPlate(0.15), asset = graphic(), ring = computeRing(f.allowed, 160, 128, 8);
  const result = await executeMarkReplaceSandwich({
    rgbCrop: f.source, asset, allowed: f.allowed, ring,
    markReplace: { oldMarkAlpha: f.oldMark, localMethod: 'remove-mark' },
    ctx: { runWorkerMarkRemoval: async () => f.plate },
  });
  const expected = clampCropToMatte(f.source, f.plate, f.oldMark, { preserveAlpha: true, linearBlend: true });
  expect(result.substrateSource).toBe('local-remove-mark');
  expect(result.cleanPlate.data).toEqual(expected.data);
});

it('tries the texture-capable worker removal before a flat fill when the donor is unverified', async () => {
  const f = grainPlate(0.15), asset = graphic(), ring = computeRing(f.allowed, 160, 128, 8);
  for (let i = 0; i < f.oldMark.length; i++) if (f.oldMark[i]) f.source.data.set([210, 38, 32, 255], i * 4);
  const donor = vi.fn(async () => { throw new SourceUnavailableError('inpaint:donor', 'No verified donor.'); });
  const textured = grainPlate(1).plate;
  const flat = fillMatchRing(f.source, f.oldMark, computeRing(f.oldMark, 160, 128, 8));
  const removal = vi.fn(async () => textured);
  const result = await executeMarkReplaceSandwich({
    rgbCrop: f.source, asset, allowed: f.allowed, ring,
    markReplace: { oldMarkAlpha: f.oldMark, localMethod: 'donor' },
    ctx: { runWorkerDonorInpaint: donor, runWorkerMarkRemoval: removal },
  });
  expect(removal).toHaveBeenCalledTimes(1);
  expect(result.substrateSource).toBe('local-remove-mark');
  expect(interiorGrain(result.cleanPlate, f.oldMark)).toBeGreaterThan(2 * interiorGrain(flat, f.oldMark) + 1);
});

it('replaces the whole matte, leaving no inward-ramped rim of the removed object', async () => {
  const width = 40, height = 40;
  const roi = { x: 0, y: 0, width, height };
  const base = new Uint8Array(width * height * 4);
  const plate = new Uint8Array(width * height * 4);
  const mark = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, inside = x >= 10 && x < 30 && y >= 10 && y < 30;
    const edge = Math.min(x - 10, 29 - x, y - 10, 29 - y);
    mark[i] = inside ? Math.min(255, 60 + edge * 60) : 0; // soft matte: ramps inward over the first 4 px
    base.set(inside ? [220, 30, 30, 255] : [60, 60, 60, 255], i * 4);
    plate.set([60, 60, 60, 255], i * 4);
  }
  const source = { width, height, roi, data: base }, textured = { width, height, roi, data: plate };
  const asset = graphic(), ring = computeRing(mark, width, height, 8);
  const result = await executeMarkReplaceSandwich({
    rgbCrop: source, asset, allowed: new Uint8Array(width * height).fill(255), ring,
    markReplace: { oldMarkAlpha: mark, localMethod: 'remove-mark' },
    ctx: { runWorkerMarkRemoval: async () => textured },
  });
  let leftover = 0;
  for (let i = 0; i < mark.length; i++) if (mark[i] && result.cleanPlate.data[i * 4] !== 60) leftover++;
  expect(leftover).toBe(0);
});

it('uses the flat ring fill only when the worker texture removal also refuses', async () => {
  const f = grainPlate(0.15), asset = graphic(), ring = computeRing(f.allowed, 160, 128, 8);
  for (let i = 0; i < f.oldMark.length; i++) if (f.oldMark[i]) f.source.data.set([210, 38, 32, 255], i * 4);
  const refuse = async () => { throw new SourceUnavailableError('op:remove-mark', 'refused'); };
  const removal = vi.fn(refuse);
  const result = await executeMarkReplaceSandwich({
    rgbCrop: f.source, asset, allowed: f.allowed, ring,
    markReplace: { oldMarkAlpha: f.oldMark, localMethod: 'remove-mark' },
    ctx: { runWorkerDonorInpaint: refuse, runWorkerMarkRemoval: removal },
  });
  expect(removal).toHaveBeenCalledTimes(1);
  expect(result.substrateSource).toBe('local-match-ring');
});

it.each(['local', 'paid'] as const)('passes pre-restoration plate bytes to both paid decisions (%s wins)', async winner => {
  const f = grainPlate(0.15);
  for (let i = 0; i < f.oldMark.length; i++) if (f.oldMark[i]) f.source.data.set([210, 38, 32, 255], i * 4);
  const oldRing = computeRing(f.oldMark, 160, 128, 8);
  const expected = clampCropToMatte(f.source, fillMatchRing(f.source, f.oldMark, oldRing), f.oldMark,
    { preserveAlpha: true, linearBlend: true });
  const needsInputs: Uint8Array[] = [], acceptInputs: Uint8Array[] = [], paidInputs: Uint8Array[] = [];
  const original = generatedDraftSelection.evaluateGeneratedVsLocalDraft;
  const needsSpy = vi.spyOn(paidPatchCompetition, 'measuredRemovalNeedsPaidPatch').mockImplementation(input => {
    needsInputs.push(input.incumbent.data.slice());
    return true;
  });
  const acceptSpy = vi.spyOn(generatedDraftSelection, 'evaluateGeneratedVsLocalDraft').mockImplementation(input => {
    acceptInputs.push(input.local.data.slice()); paidInputs.push(input.generated.data.slice());
    return { ...original(input), winner };
  });
  try {
    const result = await executeMarkReplaceSandwich({
      rgbCrop: f.source, asset: wideGraphic(), allowed: f.allowed, ring: computeRing(f.allowed, 160, 128, 8),
      markReplace: { oldMarkAlpha: f.oldMark, localMethod: 'match-ring', allowCleanPlateEscalation: true },
      ctx: { runGenerative: async () => f.plate },
    });
    expect(needsInputs).toEqual([expected.data]); expect(acceptInputs).toEqual([expected.data]);
    expect(result.localCleanPlate.data).toEqual(expected.data);
    if (winner === 'paid') {
      expect(result.substrateSource).toBe('paid-clean-plate');
      expect(result.cleanPlate.data).toEqual(paidInputs[0]);
      expect(visibleGrainPixels(result.crop, result.cleanPlate, f.oldMark)).toBe(0);
    } else {
      expect(result.substrateSource).toBe('local-match-ring');
      expect(result.cleanPlate.data).toEqual(expected.data);
      expect(visibleGrainPixels(result.crop, result.cleanPlate, f.oldMark)).toBeGreaterThan(500);
    }
    console.log(`restoreLocalCleanPlateGrain decision=${winner} needsPaidReached=${needsInputs.length} acceptReached=${acceptInputs.length}`);
  } finally { needsSpy.mockRestore(); acceptSpy.mockRestore(); }
});

/** A wide band leaves the old mark's top and bottom rows visible after contain fitting. */
function wideGraphic() {
  const width = 40, height = 4;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([144, 65, 28, 255], i);
  return { width, height, data };
}

function graphic(alpha = 255) {
  const width = 20, height = 12;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([144, 65, 28, alpha], i);
  return { width, height, data };
}

it.each([
  { left: 1500, top: 1500, right: 3500, bottom: 3500 },
  { left: 5100, top: 5100, right: 6100, bottom: 6100 },
])('refuses an explicit off-part mark on a 16 MP photo before touching pixels (%o)', async box => {
  const photoSize = { width: 4000, height: 4000 };
  const roi = { x: 1800, y: 1800, width: 400, height: 400 };
  const rgbCrop = { ...roi, roi, data: new Uint8Array(roi.width * roi.height * 4).fill(180) };
  for (let i = 3; i < rgbCrop.data.length; i += 4) rgbCrop.data[i] = 255;
  const original = rgbCrop.data.slice();
  const alpha = new Uint8Array(roi.width * roi.height).fill(255);
  const ring = new Uint8Array(alpha.length);
  const asset = graphic();
  const resolveAsset = vi.fn(() => asset);
  await expect(runSourceWithContext({ asset: 'seal', fit: 'mark', box }, rgbCrop, alpha, ring, {
    fullPhoto: { ...photoSize, data: new Uint8Array(0) }, resolveAsset,
  })).rejects.toMatchObject({ sourceKind: 'asset:box', message: ASSET_BOX_OUTSIDE_PART_COPY });
  expect(resolveAsset).not.toHaveBeenCalled();
  expect(() => replayContainAssetCrop({ rgbCrop, alpha, ring, asset, fit: 'mark', finish: 'print', insetPx: 2, box, photoSize }))
    .toThrow(SourceUnavailableError);
  expect(rgbCrop.data).toEqual(original);
});

it('places a box with 80% inside the actual target extent, retaining native replay parity', async () => {
  const width = 100, height = 100;
  const roi = { x: 0, y: 0, width, height };
  const rgbCrop = { width, height, roi, data: new Uint8Array(width * height * 4).fill(255) };
  const alpha = new Uint8Array(width * height);
  for (let y = 20; y < 80; y++) alpha.fill(255, y * width + 20, y * width + 80);
  const ring = new Uint8Array(alpha.length);
  const asset = graphic();
  const accepted = { left: 1500, top: 3000, right: 4000, bottom: 4800 };
  const outside = { left: 100, top: 3000, right: 3000, bottom: 4800 };
  const run = (box: typeof accepted) =>
    runSourceWithContext({ asset: 'seal', fit: 'mark', box }, rgbCrop, alpha, ring, { resolveAsset: () => asset });
  await expect(run(outside)).rejects.toMatchObject({ sourceKind: 'asset:box' });
  const placed = await run(accepted);
  expect(placed.data[(38 * width + 28) * 4]).toBeLessThan(255);
  expect(placed.data[(38 * width + 60) * 4]).toBe(255);
  const replayed = replayContainAssetCrop({
    rgbCrop, alpha, ring, asset, fit: 'mark', finish: 'print', insetPx: 2, box: accepted, photoSize: roi,
  });
  expect(replayed?.data).toEqual(placed.data);
});

it('preserves the rectangular contain path byte for byte', async () => {
  const width = 44, height = 30;
  const allowed = new Uint8Array(width * height);
  const ring = new Uint8Array(allowed.length).fill(255);
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: new Uint8Array(allowed.length * 4).fill(255) };
  const expected = crop.data.slice();
  for (let y = 3; y < 27; y++) for (let x = 2; x < 42; x++) {
    const pixel = y * width + x;
    allowed[pixel] = 255;
    ring[pixel] = 0;
    expected.set([144, 65, 28].map(channel => compositeBrandMarkChannel(255, channel, 1)), pixel * 4);
  }
  // Uniform artwork makes the legacy integer contain/resample result exact at every pixel.
  const result = await runSourceWithContext(operation, crop, allowed, ring, { resolveAsset: () => graphic() });
  expect(result.data).toEqual(expected);
});

it('uses the planar source during preview and cold native execution without changing protected bytes', async () => {
  const working = panel();
  const native = panel(2.15);
  const atlas: PartAtlas = {
    workingSize: working.raster, nativeSize: native.raster,
    listParts: () => ['panel'], listPicks: () => [], isReliable: () => true,
    getMask: (_ref, grid, roi) => {
      const { raster, allowed } = grid === 'working' ? working : native;
      if (!roi) return allowed;
      const mask = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const offset = (roi.y + y) * raster.width + roi.x;
        mask.set(allowed.subarray(offset, offset + roi.width), y * roi.width);
      }
      return mask;
    },
  };
  const program: LayerProgram = {
    programId: 'surface-art', sourceSha256: 'f'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], post: [], reframe: null,
    pre: [{ id: 'art', kind: 'patch', where: { part: 'panel' }, source: operation, detail: 'none' }],
  };
  let runs = 0, written = 0;
  for (const target of ['preview', 'native-keep'] as const) {
    const { raster, allowed } = target === 'preview' ? working : native;
    const result = await executeLayerProgram({
      program, atlas, target, workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(),
      runSource: (src, crop, alpha, ring) => {
        runs++;
        return runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => graphic() });
      },
    });
    const publication = renderLayerProgramPublication(raster, buildLayerProgramOperationRaster(result).programSteps!, allowed);
    expect(publication.after.data).toEqual(result.raster.data);
    const left = (Math.floor(raster.height * 0.52) * raster.width + Math.floor(raster.width * 0.32)) * 4;
    const right = left + Math.floor(raster.width * 0.34) * 4;
    expect(result.raster.data[right]).toBeGreaterThan(result.raster.data[left]! + 14);
    for (let i = 0; i < allowed.length; i++) {
      const p = i * 4;
      if (result.raster.data[p + 3] !== raster.data[p + 3]) throw new Error('Surface changed alpha.');
      if (result.raster.data[p] === raster.data[p] && result.raster.data[p + 1] === raster.data[p + 1]
        && result.raster.data[p + 2] === raster.data[p + 2]) continue;
      expect(allowed[i]).toBe(255);
      written++;
    }
  }
  expect(runs).toBe(2);
  expect(written).toBeGreaterThan(3_000);
  console.log(`assetSource reached=${runs} triggered=${runs} authorizedWrites=${written} outsideWrites=0`);
});

it('rejects even faint same-colour ink over an internal protected pixel at both scales', async () => {
  let rejected = 0;
  for (const scale of [1, 2.15]) {
    const { raster, allowed } = panel(scale);
    const protectedPixel = Math.floor(43 * scale) * raster.width + Math.floor(54 * scale);
    allowed[protectedPixel] = 0;
    raster.data.set([144, 65, 28, 255], protectedPixel * 4);
    const before = raster.data.slice();
    const outcome = await runSourceWithContext(operation, raster, allowed, new Uint8Array(allowed.length),
      { resolveAsset: () => graphic(1) }).catch((error: unknown) => error);
    expect(outcome instanceof Error ? outcome.message : 'rendered').toContain('overlaps protected pixels');
    expect(raster.data).toEqual(before);
    rejected++;
  }
  expect(rejected).toBe(2);
  console.log(`paintBrandMark scope reached=2 triggered=2 adversarialRejected=${rejected}`);
});

it('matches cold native execution byte for byte on retained native Keep for surface add and mark replace', async () => {
  const working = panel(1);
  const native = panel(2.15);
  const makeOldMark = (raster: RgbCrop, scale: number) => {
    const mask = new Uint8Array(raster.width * raster.height);
    const data = raster.data.slice();
    const x0 = Math.round(30 * scale), x1 = Math.round(52 * scale);
    const y0 = Math.round(32 * scale), y1 = Math.round(54 * scale);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * raster.width + x;
      mask[i] = 255;
      data.set([220, 45, 35, 255], i * 4);
    }
    return { raster: { ...raster, data }, mask };
  };
  const workingMarked = makeOldMark(working.raster, 1);
  const nativeMarked = makeOldMark(native.raster, 2.15);
  const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
    if (!roi) return mask;
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      const offset = (roi.y + y) * width + roi.x;
      out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
    }
    return out;
  };
  const atlas: PartAtlas = {
    workingSize: working.raster, nativeSize: native.raster,
    listParts: () => ['panel', 'old-mark'], listPicks: () => [], isReliable: () => true,
    getMask: (ref, grid, roi) => {
      if (!('part' in ref)) return null;
      const isWorking = grid === 'working';
      const width = isWorking ? working.raster.width : native.raster.width;
      const mask = ref.part === 'panel'
        ? (isWorking ? working.allowed : native.allowed)
        : (isWorking ? workingMarked.mask : nativeMarked.mask);
      return cropMask(mask, width, roi);
    },
  };
  const art = graphic();
  const run = (
    src: Parameters<typeof runSource>[0],
    crop: RgbCrop,
    alpha: Uint8Array,
    ring: Uint8Array,
    stage?: Parameters<Parameters<typeof executeLayerProgram>[0]['runSource']>[4],
  ) =>
    'asset' in src
      ? runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => art })
      : runSourceWithContext(src, crop, alpha, ring, { fullPhoto: stage?.raster });

  for (const mode of ['add', 'replace-match-ring', 'replace-donor'] as const) {
    const replace = mode !== 'add';
    const workingSource = replace ? workingMarked.raster : working.raster;
    const nativeSource = replace ? nativeMarked.raster : native.raster;
    const removeSource = mode === 'replace-donor' ? ({ inpaint: 'donor' } as const) : ({ fill: 'match-ring' } as const);
    const program: LayerProgram = {
      programId: `surface-${mode}`,
      sourceSha256: 'e'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], post: [], reframe: null,
      pre: [
        ...(replace ? [{ id: 'remove-old', kind: 'patch', where: { part: 'old-mark' }, source: removeSource, detail: 'none' } as const] : []),
        { id: 'insert', kind: 'patch', where: { part: 'panel' }, source: operation, detail: 'none' },
      ],
    };
    const draft = await executeLayerProgram({
      program, atlas, target: 'preview', workingSource, nativeSource,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: nativeSource, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const publication = await renderNativeLayerProgramPublication(
      nativeSource, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep', workingSource, nativeSource,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: nativeSource, alpha: native.allowed },
    });
    let mismatched = 0, maxDelta = 0, first = -1;
    for (let i = 0; i < publication.after.data.length; i++) {
      const delta = Math.abs(publication.after.data[i]! - cold.raster.data[i]!);
      if (delta > 0) {
        if (first < 0) first = i;
        mismatched++;
        maxDelta = Math.max(maxDelta, delta);
      }
    }
    expect({ mode, mismatched, maxDelta, first }).toEqual({ mode, mismatched: 0, maxDelta: 0, first: -1 });
    expect(publication.after.data).toEqual(cold.raster.data);
  }
});

it('refuses native Keep writes when a native-only protected pixel lies under the artwork', async () => {
  const working = panel(1);
  const native = panel(2.15);
  const protectedPixel = Math.floor(43 * 2.15) * native.raster.width + Math.floor(54 * 2.15);
  const nativeAllowed = native.allowed.slice();
  nativeAllowed[protectedPixel] = 0;
  const atlas: PartAtlas = {
    workingSize: working.raster, nativeSize: native.raster,
    listParts: () => ['panel'], listPicks: () => [], isReliable: () => true,
    getMask: (_ref, grid, roi) => {
      const width = grid === 'working' ? working.raster.width : native.raster.width;
      const mask = grid === 'working' ? working.allowed : nativeAllowed;
      if (!roi) return mask;
      const out = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const offset = (roi.y + y) * width + roi.x;
        out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
      }
      return out;
    },
  };
  const program: LayerProgram = {
    programId: 'native-protected', sourceSha256: 'd'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], post: [], reframe: null,
    pre: [{ id: 'insert', kind: 'patch', where: { part: 'panel' }, source: operation, detail: 'none' }],
  };
  const draft = await executeLayerProgram({
    program, atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(),
    runSource: (src, crop, alpha, ring) => runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => graphic() }),
    writePermissionMask: { size: native.raster, alpha: nativeAllowed },
  });
  const retained = buildLayerProgramOperationRaster(draft);
  const publication = await renderNativeLayerProgramPublication(
    native.raster, retained.programSteps!, AbortSignal.timeout(10_000), nativeAllowed,
  );
  expect(publication.after.data).toEqual(native.raster.data);
});

function buildMarkReplaceFixture(options: {
  readonly scale?: number;
  readonly stripedSubstrate?: boolean;
  readonly overlapProtected?: boolean;
} = {}) {
  const scale = options.scale ?? 1;
  const width = Math.round(144 * scale);
  const height = Math.round(112 * scale);
  const cleanData = new Uint8Array(width * height * 4);
  const allowed = new Uint8Array(width * height);
  const protectedMask = new Uint8Array(width * height);
  const oldMarkAlpha = new Uint8Array(width * height);

  const slotX0 = Math.round(18 * scale), slotX1 = Math.round(126 * scale);
  const slotY0 = Math.round(16 * scale), slotY1 = Math.round(96 * scale);
  const protX1 = Math.round(28 * scale), protY1 = Math.round(32 * scale);
  const oldX0 = Math.round(44 * scale), oldX1 = Math.round(88 * scale);
  const oldY0 = Math.round(26 * scale), oldY1 = Math.round(78 * scale);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const inSlot = x >= slotX0 && x < slotX1 && y >= slotY0 && y < slotY1;
      const inProtected = inSlot && x < protX1 && y < protY1;
      if (inProtected) protectedMask[i] = 255;
      else if (inSlot) allowed[i] = 255;

      // High-contrast 14-px horizontal rails cross both vertical faces of oldMark so local flat fills break
      // opposing boundary flux edges and measuredRemovalNeedsPaidPatch triggers deterministically.
      const stripePeriod = Math.max(2, Math.round(14 * scale));
      const stripeHalf = Math.max(1, Math.round(7 * scale));
      const baseTone = options.stripedSubstrate
        ? ((y % stripePeriod < stripeHalf) ? 55 : 180)
        : encodeLinear(Math.max(0.02, Math.min(0.95, 0.28 + (x / width - 0.5) * 0.08 + ((x + y) % 2 === 0 ? 0.008 : -0.008))));
      const tone = options.stripedSubstrate
        ? Math.max(0, Math.min(255, baseTone + ((x + y) % 2 === 0 ? 2 : -2)))
        : baseTone;
      cleanData.set([tone, tone, tone, 255], i * 4);
    }
  }

  const markedData = cleanData.slice();
  for (let y = oldY0; y < oldY1; y++) {
    for (let x = oldX0; x < oldX1; x++) {
      const i = y * width + x;
      oldMarkAlpha[i] = 255;
      if (options.stripedSubstrate) {
        // Semi-transparent promotional tint over crossing rails so source rails remain measurable
        // while flat local match-ring wipes out the opposing crossing edges.
        const p = i * 4;
        markedData[p] = Math.min(255, Math.round(cleanData[p]! * 0.8 + 44));
        markedData[p + 1] = Math.max(0, Math.round(cleanData[p + 1]! * 0.8 + 8));
        markedData[p + 2] = Math.max(0, Math.round(cleanData[p + 2]! * 0.8 + 8));
        markedData[p + 3] = 255;
      } else {
        // Bright red old badge baked over a uniform/gently-shaded substrate (locally removable).
        markedData.set([210, 38, 32, 255], i * 4);
      }
    }
  }
  if (options.overlapProtected) {
    oldMarkAlpha[Math.round(22 * scale) * width + Math.round(22 * scale)] = 255;
  }

  // Distinct crisp replacement mark (solid left pillar + top/bottom bars like a C) for strong glyph gradients.
  const artW = 36, artH = 20;
  const artData = new Uint8Array(artW * artH * 4);
  for (let y = 2; y < artH - 2; y++) {
    for (let x = 2; x < artW - 2; x++) {
      const stroke = x < 8 || y < 6 || y >= artH - 6 || (x >= 20 && x < 26);
      if (stroke) artData.set([36, 86, 164, 255], (y * artW + x) * 4);
    }
  }
  const placementCorners: QuadCorners = [
    { x: 34 * scale, y: 28 * scale },
    { x: 112 * scale, y: 32 * scale },
    { x: 108 * scale, y: 80 * scale },
    { x: 38 * scale, y: 76 * scale },
  ];
  const rgbCrop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: markedData };
  const cleanCrop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: cleanData };
  const ring = computeRing(allowed, width, height, 10);
  return {
    rgbCrop,
    cleanCrop,
    asset: { width: artW, height: artH, data: artData },
    allowed,
    protectedMask,
    oldMarkAlpha,
    ring,
    placementCorners,
  };
}

it('keeps clean local mark-replace strictly on-device at $0 without invoking generative clean-plate', async () => {
  const fixture = buildMarkReplaceFixture({ stripedSubstrate: false });
  const runGenerative = vi.fn(async (req: GenerativeSourceRequest) => req.rgbCrop);

  const result = await executeMarkReplaceSandwich({
    rgbCrop: fixture.rgbCrop,
    asset: fixture.asset,
    allowed: fixture.allowed,
    ring: fixture.ring,
    markReplace: {
      oldMarkAlpha: fixture.oldMarkAlpha,
      placementCorners: fixture.placementCorners,
      protectedMask: fixture.protectedMask,
      localMethod: 'donor',
      allowCleanPlateEscalation: true,
    },
    ctx: { runGenerative },
  });

  expect(runGenerative).not.toHaveBeenCalled();
  expect(result.substrateSource).toBe('local-donor');
  expect(result.counters).toEqual({
    reached: 1,
    needsPaidTriggered: 0,
    localCleanWins: 1,
    paidEscalated: 0,
    paidAccepted: 0,
    paidRejected: 0,
    clippedRefused: 0,
  });
  expect(result.artworkGradientCorrelation.correlation).toBeGreaterThanOrEqual(0.98);
  for (let i = 0; i < fixture.allowed.length; i++) {
    if (!fixture.allowed[i]) {
      expect(result.crop.data.subarray(i * 4, i * 4 + 4)).toEqual(fixture.rgbCrop.data.subarray(i * 4, i * 4 + 4));
    }
    expect(result.crop.data[i * 4 + 3]).toBe(fixture.rgbCrop.data[i * 4 + 3]);
  }
  console.log(
    `markReplace local-win reached=${result.counters.reached} triggered=${result.counters.needsPaidTriggered} paidEscalated=${result.counters.paidEscalated} gradCorr=${result.artworkGradientCorrelation.correlation.toFixed(4)}`,
  );
});

it('escalates only substrate recovery with clean-plate on measured local failure and pastes the exact RGBA asset deterministically', async () => {
  const fixture = buildMarkReplaceFixture({ stripedSubstrate: true });
  const seenRequests: GenerativeSourceRequest[] = [];
  // Return a realistic codec-smoothed + tone-shifted clean plate (no replacement logo rendered by the model).
  const runGenerative = vi.fn(async (req: GenerativeSourceRequest): Promise<RgbCrop> => {
    seenRequests.push(req);
    const shifted = fixture.cleanCrop.data.slice();
    for (let i = 0; i < req.alpha.length; i++) {
      if (!req.alpha[i]) continue;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        shifted[p + c] = encodeLinear(Math.min(1, SRGB8_TO_LINEAR[fixture.cleanCrop.data[p + c]!]! * 1.04));
      }
    }
    return { ...req.rgbCrop, data: shifted };
  });

  const result = await executeMarkReplaceSandwich({
    rgbCrop: fixture.rgbCrop,
    asset: fixture.asset,
    allowed: fixture.allowed,
    ring: fixture.ring,
    markReplace: {
      oldMarkAlpha: fixture.oldMarkAlpha,
      placementCorners: fixture.placementCorners,
      protectedMask: fixture.protectedMask,
      localMethod: 'match-ring',
      allowCleanPlateEscalation: true,
    },
    ctx: { runGenerative },
  });

  expect(runGenerative).toHaveBeenCalledTimes(1);
  expect(seenRequests[0]?.patchKind).toBe('clean-plate');
  expect(seenRequests[0]?.cropOnly).toBe(true);
  expect(seenRequests[0]?.refs).toEqual([]);
  expect(seenRequests[0]!.prompt.length).toBeLessThanOrEqual(400);
  expect(seenRequests[0]!.prompt).toContain('rebuild a blank, unmarked substrate');
  expect(result.substrateSource).toBe('paid-clean-plate');
  expect(result.counters).toMatchObject({
    reached: 1,
    needsPaidTriggered: 1,
    paidEscalated: 1,
    paidAccepted: 1,
    paidRejected: 0,
    clippedRefused: 0,
  });
  expect(result.usedRingGrain).toBe(true);
  expect(result.artworkGradientCorrelation.correlation).toBeGreaterThanOrEqual(0.98);

  // Measure improvement in old-mark substrate MAE vs the local match-ring clean plate.
  let localOldMae = 0, paidOldMae = 0, oldPixels = 0;
  for (let i = 0; i < fixture.oldMarkAlpha.length; i++) {
    if (!fixture.oldMarkAlpha[i]) continue;
    const p = i * 4;
    for (let c = 0; c < 3; c++) {
      localOldMae += Math.abs(result.localCleanPlate.data[p + c]! - fixture.cleanCrop.data[p + c]!);
      paidOldMae += Math.abs(result.cleanPlate.data[p + c]! - fixture.cleanCrop.data[p + c]!);
    }
    oldPixels++;
  }
  localOldMae /= oldPixels * 3;
  paidOldMae /= oldPixels * 3;
  expect(paidOldMae).toBeLessThan(localOldMae * 0.35);

  // Zero writes outside authorized or on protected pixels, zero alpha changes.
  for (let i = 0; i < fixture.allowed.length; i++) {
    if (!fixture.allowed[i] || fixture.protectedMask[i]) {
      expect(result.crop.data.subarray(i * 4, i * 4 + 4)).toEqual(fixture.rgbCrop.data.subarray(i * 4, i * 4 + 4));
    }
    expect(result.crop.data[i * 4 + 3]).toBe(fixture.rgbCrop.data[i * 4 + 3]);
  }

  // Adversarial check: verify a 2-px diagonal model-warped logo drops gradient correlation well below 0.98.
  const warped = result.crop.data.slice();
  for (let y = 2; y < fixture.rgbCrop.height; y++) {
    for (let x = 2; x < fixture.rgbCrop.width; x++) {
      const i = y * fixture.rgbCrop.width + x;
      const from = (y - 2) * fixture.rgbCrop.width + (x - 2);
      if (fixture.allowed[i]) warped.set(result.crop.data.subarray(from * 4, from * 4 + 4), i * 4);
    }
  }
  const warpedCorr = measurePlacedArtworkGradientCorrelation({
    placed: { width: fixture.rgbCrop.width, height: fixture.rgbCrop.height, data: warped },
    cleanPlate: result.cleanPlate,
    asset: fixture.asset,
    corners: result.corners,
    allowed: fixture.allowed,
    finish: 'decal',
    gamma: 0.75,
    shadeRange: [0.55, 1.35],
  });
  expect(warpedCorr.correlation).toBeLessThan(0.75);

  console.log(
    `markReplace clean-plate reached=1 triggered=1 paidAccepted=1 localOldMae=${localOldMae.toFixed(2)}→${paidOldMae.toFixed(2)} gradCorr=${result.artworkGradientCorrelation.correlation.toFixed(4)}`,
  );
});

it('rejects adversarial clean-plate returns and protected/person overlaps fail-closed at preview and native scales', async () => {
  let adversarialRejected = 0;

  // 1. Model echoes the old red mark unchanged -> vetoed, falls back to local clean plate.
  {
    const fixture = buildMarkReplaceFixture({ stripedSubstrate: true });
    const runGenerative = vi.fn(async (req: GenerativeSourceRequest) => ({
      ...req.rgbCrop,
      data: fixture.rgbCrop.data.slice(),
    }));
    const result = await executeMarkReplaceSandwich({
      rgbCrop: fixture.rgbCrop,
      asset: fixture.asset,
      allowed: fixture.allowed,
      ring: fixture.ring,
      markReplace: {
        oldMarkAlpha: fixture.oldMarkAlpha,
        placementCorners: fixture.placementCorners,
        protectedMask: fixture.protectedMask,
        localMethod: 'match-ring',
        allowCleanPlateEscalation: true,
      },
      ctx: { runGenerative },
    });
    expect(runGenerative).toHaveBeenCalledTimes(1);
    expect(result.substrateSource).toBe('local-match-ring');
    expect(result.counters.paidRejected).toBe(1);
    expect(result.counters.paidAccepted).toBe(0);
    adversarialRejected++;
  }

  // 2. Provider throws SourceUnavailableError -> degrades cleanly to local without losing the edit.
  {
    const fixture = buildMarkReplaceFixture({ stripedSubstrate: true });
    const runGenerative = vi.fn(async () => {
      throw new SourceUnavailableError('generative', 'Allowance cap reached.');
    });
    const out = await runSourceWithContext(
      { asset: 'brand-logo', fit: 'contain' },
      fixture.rgbCrop,
      fixture.allowed,
      fixture.ring,
      {
        resolveAsset: () => fixture.asset,
        runGenerative,
        markReplace: {
          oldMarkAlpha: fixture.oldMarkAlpha,
          placementCorners: fixture.placementCorners,
          protectedMask: fixture.protectedMask,
          localMethod: 'match-ring',
          allowCleanPlateEscalation: true,
        },
      },
    );
    expect(runGenerative).toHaveBeenCalledTimes(1);
    for (let i = 0; i < fixture.allowed.length; i++) {
      if (!fixture.allowed[i] || fixture.protectedMask[i]) {
        expect(out.data.subarray(i * 4, i * 4 + 4)).toEqual(fixture.rgbCrop.data.subarray(i * 4, i * 4 + 4));
      }
    }
    adversarialRejected++;
  }

  // 3. Old mark clipped by protected / person pixels -> refuses paid dispatch ($0) at both preview (1x) and native (2.15x) scales.
  for (const scale of [1, 2.15]) {
    const fixture = buildMarkReplaceFixture({ scale, stripedSubstrate: true, overlapProtected: true });
    const runGenerative = vi.fn(async (req: GenerativeSourceRequest) => req.rgbCrop);
    const result = await executeMarkReplaceSandwich({
      rgbCrop: fixture.rgbCrop,
      asset: fixture.asset,
      allowed: fixture.allowed,
      ring: fixture.ring,
      markReplace: {
        oldMarkAlpha: fixture.oldMarkAlpha,
        placementCorners: fixture.placementCorners,
        protectedMask: fixture.protectedMask,
        localMethod: 'match-ring',
        allowCleanPlateEscalation: true,
      },
      ctx: { runGenerative },
    });
    expect(runGenerative).not.toHaveBeenCalled();
    expect(result.counters.clippedRefused).toBe(1);
    expect(result.counters.paidEscalated).toBe(0);
    for (let i = 0; i < fixture.allowed.length; i++) {
      if (!fixture.allowed[i] || fixture.protectedMask[i]) {
        expect(result.crop.data.subarray(i * 4, i * 4 + 4)).toEqual(fixture.rgbCrop.data.subarray(i * 4, i * 4 + 4));
      }
    }
    adversarialRejected++;
  }

  // 4. Paid escalation disabled (allowCleanPlateEscalation omitted/false) -> zero paid calls even when local fails.
  {
    const fixture = buildMarkReplaceFixture({ stripedSubstrate: true });
    const runGenerative = vi.fn(async (req: GenerativeSourceRequest) => req.rgbCrop);
    const result = await executeMarkReplaceSandwich({
      rgbCrop: fixture.rgbCrop,
      asset: fixture.asset,
      allowed: fixture.allowed,
      ring: fixture.ring,
      markReplace: {
        oldMarkAlpha: fixture.oldMarkAlpha,
        placementCorners: fixture.placementCorners,
        protectedMask: fixture.protectedMask,
        localMethod: 'match-ring',
        allowCleanPlateEscalation: false,
      },
      ctx: { runGenerative },
    });
    expect(runGenerative).not.toHaveBeenCalled();
    expect(result.counters.needsPaidTriggered).toBe(1);
    expect(result.counters.paidEscalated).toBe(0);
    adversarialRejected++;
  }

  expect(adversarialRejected).toBe(5);
  console.log(`markReplace adversarial guards reached=5 triggered=5 adversarialRejected=${adversarialRejected}`);
});

it('matches cold native byte for byte on Ask Keep for flat contain, corner-inset, and preview/native surface-detection disagreement', async () => {
  const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
    if (!roi) return mask;
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      const offset = (roi.y + y) * width + roi.x;
      out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
    }
    return out;
  };
  const makeAsset = () => {
    const width = 48, height = 24;
    const data = new Uint8Array(width * height * 4);
    for (let y = 3; y < height - 3; y++) {
      for (let x = 3; x < width - 3; x++) {
        const ink = x < 18 || y < 9 || y >= height - 9 || (x >= 30 && x < 38);
        if (ink) data.set([26, 78, 172, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  };
  const makeRectScene = (width: number, height: number, scale: number) => {
    const data = new Uint8Array(width * height * 4);
    const allowed = new Uint8Array(width * height);
    const protect = new Uint8Array(width * height);
    const x0 = Math.round(16 * scale), y0 = Math.round(14 * scale);
    const x1 = Math.round(144 * scale), y1 = Math.round(114 * scale);
    const notchX = Math.round(28 * scale), notchY = Math.round(32 * scale);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const p = i * 4;
        const r = Math.min(240, 148 + ((x * 3 + y) % 19));
        const g = Math.min(240, 144 + ((x + y * 2) % 17));
        const b = Math.min(240, 138 + ((x * 2 + y * 3) % 15));
        data.set([r, g, b, 255], p);
        const inBox = x >= x0 && x < x1 && y >= y0 && y < y1;
        const inNotch = inBox && x < notchX && y < notchY;
        if (inBox && !inNotch) allowed[i] = 255;
        else if (inNotch) protect[i] = 255;
      }
    }
    return { raster: { width, height, data }, allowed, protect };
  };
  const art = makeAsset();
  const run = (src: Parameters<typeof runSource>[0], crop: RgbCrop, alpha: Uint8Array, ring: Uint8Array) =>
    runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => art });

  // 1. Flat contain and corner-inset placements both replay natively and match cold native byte-for-byte.
  for (const fit of ['contain', 'corner-inset'] as const) {
    const working = makeRectScene(160, 128, 1);
    const native = makeRectScene(240, 192, 1.5);
    const atlas: PartAtlas = {
      workingSize: working.raster,
      nativeSize: native.raster,
      listParts: () => ['slot', 'protected'],
      listPicks: () => [],
      isReliable: () => true,
      getMask: (ref, grid, roi) => {
        if (!('part' in ref)) return null;
        const scene = grid === 'working' ? working : native;
        const mask = ref.part === 'slot' ? scene.allowed : scene.protect;
        return cropMask(mask, scene.raster.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: `ask-flat-${fit}`,
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      post: [],
      reframe: null,
      pre: [{
        id: 'insert',
        kind: 'patch',
        where: { part: 'slot' },
        protect: { part: 'protected' },
        source: { asset: 'graphic', fit },
        detail: 'none',
      }],
    };
    const draft = await executeLayerProgram({
      program, atlas, target: 'preview',
      workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    expect(retained.programSteps?.[0]?.kind).toBe('masked-patch');
    if (retained.programSteps?.[0]?.kind === 'masked-patch') {
      expect(retained.programSteps[0].patch.nativeReplay?.kind).toBe('flat-asset');
    }
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep',
      workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    expect(publication.after.data).toEqual(cold.raster.data);
    for (let i = 0; i < native.allowed.length; i++) {
      const p = i * 4;
      expect(publication.after.data[p + 3]).toBe(native.raster.data[p + 3]);
      if (!native.allowed[i] || native.protect[i]) {
        expect(publication.after.data.subarray(p, p + 4)).toEqual(native.raster.data.subarray(p, p + 4));
      }
    }
  }

  // 2. Preview/native surface-detection disagreement in both directions matches cold native byte-for-byte.
  for (const direction of ['working-flat-native-tilted', 'working-tilted-native-flat'] as const) {
    const tilted = panel(direction === 'working-tilted-native-flat' ? 1 : 2);
    const flat = makeRectScene(
      direction === 'working-flat-native-tilted' ? 112 : 224,
      direction === 'working-flat-native-tilted' ? 88 : 176,
      direction === 'working-flat-native-tilted' ? 0.7 : 1.4,
    );
    const working = direction === 'working-flat-native-tilted'
      ? { raster: flat.raster, allowed: flat.allowed }
      : { raster: tilted.raster, allowed: tilted.allowed };
    const native = direction === 'working-flat-native-tilted'
      ? { raster: tilted.raster, allowed: tilted.allowed }
      : { raster: flat.raster, allowed: flat.allowed };
    const atlas: PartAtlas = {
      workingSize: working.raster,
      nativeSize: native.raster,
      listParts: () => ['slot'],
      listPicks: () => [],
      isReliable: () => true,
      getMask: (ref, grid, roi) => {
        if (!('part' in ref) || ref.part !== 'slot') return null;
        const scene = grid === 'working' ? working : native;
        return cropMask(scene.allowed, scene.raster.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: `ask-${direction}`,
      sourceSha256: 'b'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      post: [],
      reframe: null,
      pre: [{
        id: 'insert',
        kind: 'patch',
        where: { part: 'slot' },
        source: operation,
        detail: 'none',
      }],
    };
    const draft = await executeLayerProgram({
      program, atlas, target: 'preview',
      workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const expectedPreviewReplay = direction === 'working-flat-native-tilted' ? 'flat-asset' : 'surface-asset';
    if (retained.programSteps?.[0]?.kind === 'masked-patch') {
      expect(retained.programSteps[0].patch.nativeReplay?.kind).toBe(expectedPreviewReplay);
    }
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep',
      workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    // Must not silently drop the graphic to unedited source when native falls back to flat.
    expect(publication.after.data).not.toEqual(native.raster.data);
    expect(publication.after.data).toEqual(cold.raster.data);
    for (let i = 0; i < native.allowed.length; i++) {
      if (!native.allowed[i]) {
        const p = i * 4;
        expect(publication.after.data.subarray(p, p + 4)).toEqual(native.raster.data.subarray(p, p + 4));
      }
    }
  }

  // 3. Flat-asset replay never triggers surface-shading competition variants.
  {
    const flatScene = makeRectScene(96, 80, 0.55);
    const roi = { x: 0, y: 0, width: flatScene.raster.width, height: flatScene.raster.height };
    const ring = computeRing(flatScene.allowed, roi.width, roi.height, 8);
    const layer = {
      id: 'place-logo',
      kind: 'patch' as const,
      where: { part: 'slot' },
      source: { asset: 'graphic', fit: 'contain' as const },
      detail: 'none' as const,
    };
    const proposals = proposeLayerCandidates(layer);
    let renderedCount = 0;
    const result = await runLayerCompetition({
      layer,
      intent: 'Place the graphic.',
      baseRaster: flatScene.raster,
      matte: { roi, alpha: flatScene.allowed, band: ring, reliable: true },
      proposals,
      sharePreviews: false,
      runSource: (src, crop, alpha, r) => {
        renderedCount++;
        return runSourceWithContext(src, crop, alpha, r, { resolveAsset: () => art });
      },
    });
    expect(proposals.length).toBeGreaterThanOrEqual(2);
    expect(renderedCount).toBe(1);
    expect(result?.candidates.length).toBe(1);
    expect(result?.winner.nativeReplay?.kind).toBe('flat-asset');
  }

  // 4. Fail-closed mattePanel guard: an internal protected pixel inside a tilted matte panel
  // causes replayContainAssetCrop to return null instead of falling back to flat placement.
  {
    const native = panel(2);
    const protectedPixel = Math.floor(43 * 2) * native.raster.width + Math.floor(54 * 2);
    native.allowed[protectedPixel] = 0;
    const replayed = replayContainAssetCrop({
      rgbCrop: native.raster,
      alpha: native.allowed,
      ring: new Uint8Array(native.allowed.length),
      asset: graphic(1),
      fit: 'contain',
      finish: 'print',
      insetPx: 2,
    });
    expect(replayed).toBeNull();
  }
});

it('fits asset artwork into the writeScope-clamped region in preview, competition, and native Keep', async () => {
  const makeDoorScene = (scale: number) => {
    const width = Math.round(120 * scale);
    const height = Math.round(200 * scale);
    const data = new Uint8Array(width * height * 4);
    const door = new Uint8Array(width * height);
    const nearBox = new Uint8Array(width * height);
    const dX0 = Math.round(20 * scale), dX1 = Math.round(100 * scale);
    const dY0 = Math.round(10 * scale), dY1 = Math.round(190 * scale);
    const nX0 = Math.round(36 * scale), nX1 = Math.round(84 * scale);
    const nY0 = Math.round(132 * scale), nY1 = Math.round(156 * scale);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const inDoor = x >= dX0 && x < dX1 && y >= dY0 && y < dY1;
        const inNear = x >= nX0 && x < nX1 && y >= nY0 && y < nY1;
        const grain = ((x * 7 + y) % 11) - 5;
        // Dark outer frame around the door mimics cabinet seams and kickplate.
        const rgb = inDoor ? [112 + grain, 105 + grain, 102 + grain] : [45, 42, 40];
        data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
        if (inDoor) door[i] = 255;
        if (inNear) nearBox[i] = 255;
      }
    }
    return { raster: { width, height, data }, door, nearBox, nearRect: { x: nX0, y: nY0, width: nX1 - nX0, height: nY1 - nY0 } };
  };
  const makeWhiteLabel = () => {
    const width = 60, height = 30;
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = (y * width + x) * 4;
        const border = x < 2 || x >= width - 2 || y < 2 || y >= height - 2;
        const letter = y >= 10 && y < 20 && ((x >= 14 && x < 22) || (x >= 28 && x < 36) || (x >= 40 && x < 46));
        const v = border || letter ? 20 : 250;
        data.set([v, v, v, 255], i);
      }
    }
    return { width, height, data };
  };
  const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
    if (!roi) return mask;
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      const offset = (roi.y + y) * width + roi.x;
      out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
    }
    return out;
  };
  const working = makeDoorScene(1);
  const native = makeDoorScene(2);
  const label = makeWhiteLabel();
  const atlas: PartAtlas = {
    workingSize: working.raster,
    nativeSize: native.raster,
    listParts: () => ['door'],
    listPicks: () => [],
    isReliable: () => true,
    getMask: (_ref, grid, roi) => {
      const scene = grid === 'working' ? working : native;
      // Mirrors sceneModelBuilder: working returns the unclamped part mask while native-roi clamps by writeScope.
      const base = grid === 'working' ? scene.door : scene.nearBox;
      return cropMask(base, scene.raster.width, roi);
    },
    getWriteScope: () => (grid, roi) => {
      const scene = grid === 'working' ? working : native;
      return cropMask(scene.nearBox, scene.raster.width, roi);
    },
  };
  const program: LayerProgram = {
    programId: 'near-scoped-white-label',
    sourceSha256: 'c'.repeat(64),
    steerEpoch: 0,
    intent: [],
    queries: [],
    attempts: [],
    post: [],
    reframe: null,
    pre: [{
      id: 'place-label',
      kind: 'patch',
      where: { part: 'door' },
      source: { asset: 'logo', fit: 'contain' },
      detail: 'none',
    }],
  };
  const run = (src: Parameters<typeof runSource>[0], crop: RgbCrop, alpha: Uint8Array, ring: Uint8Array) =>
    runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => label });

  const assertWhiteLabelInsideNear = (raster: { width: number; height: number; data: Uint8Array }, scene: ReturnType<typeof makeDoorScene>) => {
    let bright = 0;
    let darkInk = 0;
    for (let y = 0; y < scene.raster.height; y++) {
      for (let x = 0; x < scene.raster.width; x++) {
        const i = y * scene.raster.width + x;
        const p = i * 4;
        if (!scene.nearBox[i]) {
          expect(raster.data.subarray(p, p + 4)).toEqual(scene.raster.data.subarray(p, p + 4));
          continue;
        }
        const lum = raster.data[p]!;
        if (lum >= 210) bright++;
        if (lum <= 60) darkInk++;
      }
    }
    expect(bright).toBeGreaterThan(scene.nearRect.width * scene.nearRect.height * 0.45);
    expect(darkInk).toBeGreaterThan(scene.nearRect.width * scene.nearRect.height * 0.08);
  };

  const draft = await executeLayerProgram({
    program, atlas, target: 'preview',
    workingSource: working.raster, nativeSource: native.raster,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
  });
  assertWhiteLabelInsideNear(draft.raster, working);

  const retained = buildLayerProgramOperationRaster(draft);
  const publication = await renderNativeLayerProgramPublication(
    native.raster, retained.programSteps!, AbortSignal.timeout(10_000),
  );
  assertWhiteLabelInsideNear(publication.after, native);

  const cold = await executeLayerProgram({
    program, atlas, target: 'native-keep',
    workingSource: working.raster, nativeSource: native.raster,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
  });
  expect(publication.after.data).toEqual(cold.raster.data);

  // Also verify runLayerCompetition clamps asset matte by writeLimit before rendering.
  const layer = program.pre[0] as Extract<LayerProgram['pre'][number], { kind: 'patch' }>;
  const rawMatte = adaptResolveMatteForRunner()(layer.where, undefined, atlas, 'working');
  const competed = await runLayerCompetition({
    layer,
    intent: 'Place the attached white label below the handle.',
    baseRaster: working.raster,
    matte: rawMatte,
    proposals: proposeLayerCandidates(layer),
    sharePreviews: false,
    writeLimit: () => cropMask(working.nearBox, working.raster.width, rawMatte.roi),
    runSource: run,
  });
  expect(competed).not.toBeNull();
  assertWhiteLabelInsideNear(competed!.winner.raster, working);
});

it('preserves textured printed surfaces under transparent artwork without matte blobs or print bleed-through', async () => {
  const width = 120, height = 120;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      // Multi-color printed tin lid: yellow corner, magenta field, white ribbon with black stripe.
      const rgb = y < 40 && x >= 70
        ? [238, 212, 72]
        : y >= 82
          ? (x % 12 < 4 ? [30, 28, 28] : [235, 233, 228])
          : [145, 56, 108];
      data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i);
    }
  }
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
  const alpha = new Uint8Array(width * height);
  // Larger irregular matte covering both magenta field and white/black ribbon below.
  for (let y = 20; y < 100; y++) {
    for (let x = 20; x < 100; x++) {
      alpha[y * width + x] = 255;
    }
  }
  // Adversarial same-color protected pixel right outside the matte edge.
  alpha[20 * width + 20] = 0;
  const ring = computeRing(alpha, width, height, 8);
  // Circular red badge with transparent corners (like badge-new.png).
  const artSize = 80;
  const artData = new Uint8Array(artSize * artSize * 4);
  for (let y = 0; y < artSize; y++) {
    for (let x = 0; x < artSize; x++) {
      const dist = Math.hypot(x + 0.5 - artSize / 2, y + 0.5 - artSize / 2);
      if (dist <= 32) {
        artData.set([210, 28, 32, 255], (y * artSize + x) * 4);
      }
    }
  }
  const result = await runSourceWithContext(
    { asset: 'badge', fit: 'contain' },
    crop,
    alpha,
    ring,
    { resolveAsset: () => ({ width: artSize, height: artSize, data: artData }) },
  );
  // Transparent corner inside alpha (on the printed ribbon at y=95, x=25) must remain byte-exact to the photo.
  let transparentChanged = 0;
  let badgeRedMin = 255;
  let badgeRedMax = 0;
  for (let y = 20; y < 100; y++) {
    for (let x = 20; x < 100; x++) {
      const dist = Math.hypot(x - 20 + 0.5 - artSize / 2, y - 20 + 0.5 - artSize / 2);
      const p = (y * width + x) * 4;
      if (dist > 34) {
        if (result.data[p] !== data[p] || result.data[p + 1] !== data[p + 1] || result.data[p + 2] !== data[p + 2]) {
          transparentChanged++;
        }
      } else if (dist < 28) {
        badgeRedMin = Math.min(badgeRedMin, result.data[p]!);
        badgeRedMax = Math.max(badgeRedMax, result.data[p]!);
      }
    }
  }
  expect(transparentChanged).toBe(0);
  // Underlying yellow/magenta/black printed artwork must not bleed strongly through the opaque red badge.
  expect(badgeRedMax - badgeRedMin).toBeLessThanOrEqual(8);
  // Outside matte stays byte-exact.
  expect(result.data.subarray((20 * width + 20) * 4, (20 * width + 20) * 4 + 4))
    .toEqual(data.subarray((20 * width + 20) * 4, (20 * width + 20) * 4 + 4));
});

it('matches ribbed metal shading and keeps white labels bright on dark wood while leaving flat studio backdrops byte-identical', async () => {
  const width = 140, height = 100;
  const alpha = new Uint8Array(width * height);
  for (let y = 20; y < 80; y++) for (let x = 10; x < 130; x++) alpha[y * width + x] = 255;
  const ring = computeRing(alpha, width, height, 8);
  const labelW = 120, labelH = 60;
  const labelData = new Uint8Array(labelW * labelH * 4);
  for (let y = 0; y < labelH; y++) {
    for (let x = 0; x < labelW; x++) {
      const i = (y * labelW + x) * 4;
      const isText = y >= 22 && y < 38 && x >= 45 && x < 75;
      const v = isText ? 20 : 248;
      labelData.set([v, v, v, 255], i);
    }
  }
  const label = { width: labelW, height: labelH, data: labelData };

  // 1. Ribbed metal door (4 px flutes + horizontal lighting gradient).
  const ribbedData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const grad = Math.round(((x / width) - 0.5) * 32);
      const flute = [28, 12, -32, -8][x % 4]!;
      const v = Math.max(40, Math.min(240, 170 + grad + flute));
      ribbedData.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  const ribbedRes = await runSourceWithContext(
    { asset: 'label', fit: 'contain' },
    { width, height, roi: { x: 0, y: 0, width, height }, data: ribbedData },
    alpha,
    ring,
    { resolveAsset: () => label },
  );
  // White area on flute crests (x % 4 === 0) must be measurably brighter than flute troughs (x % 4 === 2),
  // and right side (brighter light) brighter than left side, while staying white.
  let crestSum = 0, crestN = 0, troughSum = 0, troughN = 0;
  let leftSum = 0, leftN = 0, rightSum = 0, rightN = 0;
  for (let y = 26; y < 38; y++) {
    for (let x = 18; x < 122; x++) {
      if (x >= 50 && x < 90) continue; // skip black text
      const v = ribbedRes.data[(y * width + x) * 4]!;
      if (x % 4 === 0) { crestSum += v; crestN++; }
      if (x % 4 === 2) { troughSum += v; troughN++; }
      if (x < 45) { leftSum += v; leftN++; }
      if (x > 95) { rightSum += v; rightN++; }
    }
  }
  expect(crestSum / crestN).toBeGreaterThan(troughSum / troughN + 5);
  expect(rightSum / rightN).toBeGreaterThan(leftSum / leftN + 3);
  expect(troughSum / troughN).toBeGreaterThan(220);

  // 2. Dark wood locker door: white label must stay white (not darkened to wood albedo) and keep dark ink crisp.
  const woodData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const grad = Math.round(((x / width) - 0.5) * 16);
      const grain = ((x * 5 + y) % 9) - 4;
      woodData.set([96 + grad + grain, 89 + grad + grain, 85 + grad + grain, 255], (y * width + x) * 4);
    }
  }
  const woodRes = await runSourceWithContext(
    { asset: 'label', fit: 'contain' },
    { width, height, roi: { x: 0, y: 0, width, height }, data: woodData },
    alpha,
    ring,
    { resolveAsset: () => label },
  );
  const whiteSample = woodRes.data[(28 * width + 25) * 4]!;
  const inkSample = woodRes.data[(50 * width + 70) * 4]!;
  expect(whiteSample).toBeGreaterThan(230);
  expect(inkSample).toBeLessThan(35);

  // 3. Flat white studio backdrop control: zero shading modulation, exact digital ink.
  const flatData = new Uint8Array(width * height * 4).fill(255);
  const flatRes = await runSourceWithContext(
    { asset: 'label', fit: 'contain' },
    { width, height, roi: { x: 0, y: 0, width, height }, data: flatData },
    alpha,
    ring,
    { resolveAsset: () => label },
  );
  expect(flatRes.data[(28 * width + 25) * 4]).toBe(248);
  expect(flatRes.data[(50 * width + 70) * 4]).toBe(20);
});

it('fits opaque rectangular artwork into the inscribed interior of rounded or irregular mattes without chopping borders', async () => {
  const width = 160, height = 100;
  const bgData = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const rib = Math.round(14 * Math.sin((x / 6) * Math.PI * 2));
      const v = 175 + rib;
      bgData.set([v, v, v, 255], (y * width + x) * 4);
    }
  }
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: bgData };
  // Rounded-rectangle sticker matte (120x60 bbox) with 10px rounded corners and a 2px top-left edge notch.
  const alpha = new Uint8Array(width * height);
  const bx = 20, by = 20, bw = 120, bh = 60, cr = 10;
  for (let y = by; y < by + bh; y++) {
    for (let x = bx; x < bx + bw; x++) {
      const dx = Math.max(0, bx + cr - x, x - (bx + bw - 1 - cr));
      const dy = Math.max(0, by + cr - y, y - (by + bh - 1 - cr));
      if (dx * dx + dy * dy <= cr * cr) {
        if (y < by + 2 && x < bx + 40) continue;
        alpha[y * width + x] = 255;
      }
    }
  }
  const ring = computeRing(alpha, width, height, 8);

  // Opaque rectangular label with a 12px dark border on all four sides and white interior.
  const lw = 240, lh = 120;
  const labelData = new Uint8Array(lw * lh * 4);
  for (let y = 0; y < lh; y++) {
    for (let x = 0; x < lw; x++) {
      const isBorder = x < 12 || x >= lw - 12 || y < 12 || y >= lh - 12;
      labelData.set(isBorder ? [20, 20, 20, 255] : [250, 250, 245, 255], (y * lw + x) * 4);
    }
  }
  const result = await runSourceWithContext(
    { asset: 'label', fit: 'contain' },
    crop,
    alpha,
    ring,
    { resolveAsset: () => ({ width: lw, height: lh, data: labelData }) },
  );
  expect({ hasSurface: Boolean(result.surfaceAsset), hasFlat: Boolean(result.flatAsset) }).toEqual({ hasSurface: false, hasFlat: true });

  // Find the actual changed bounding box of the placed label.
  let minX = width, minY = height, maxX = -1, maxY = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (result.data[p] !== bgData[p] || result.data[p + 1] !== bgData[p + 1] || result.data[p + 2] !== bgData[p + 2]) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  expect(maxX - minX + 1).toBeGreaterThanOrEqual(90);
  expect(maxY - minY + 1).toBeGreaterThanOrEqual(45);
  // Every corner and perimeter pixel of the placed label must be an intact dark border pixel, not chopped by the rounded matte.
  for (const [cx, cy] of [[minX, minY], [maxX, minY], [minX, maxY], [maxX, maxY]] as const) {
    expect(result.data[(cy * width + cx) * 4]!).toBeLessThan(85);
  }
  for (let x = minX; x <= maxX; x++) {
    expect(result.data[(minY * width + x) * 4]!).toBeLessThan(85);
    expect(result.data[(maxY * width + x) * 4]!).toBeLessThan(85);
  }
  for (let y = minY; y <= maxY; y++) {
    expect(result.data[(y * width + minX) * 4]!).toBeLessThan(85);
    expect(result.data[(y * width + maxX) * 4]!).toBeLessThan(85);
  }
});

it('places fit:mark proportionately clear of hardware without flattening wood grain, places in perspective above vents on tilted panels, and avoids clipping notched corners', async () => {
  const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
    if (!roi) return mask;
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      const offset = (roi.y + y) * width + roi.x;
      out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
    }
    return out;
  };

  // 1. Tall wood-grain door with lower-left lock hardware + fit:'mark' (no box):
  // mark stays proportionate, clears hardware, preserves surrounding wood grain, and matches cold native Keep.
  {
    const makeDoor = (scale: number) => {
      const width = Math.round(160 * scale), height = Math.round(280 * scale);
      const data = new Uint8Array(width * height * 4);
      const allowed = new Uint8Array(width * height);
      const hw = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const inDoor = x >= Math.round(12 * scale) && x < Math.round(148 * scale)
            && y >= Math.round(12 * scale) && y < Math.round(268 * scale);
          const inHw = inDoor && x >= Math.round(24 * scale) && x < Math.round(52 * scale)
            && y >= Math.round(160 * scale) && y < Math.round(262 * scale);
          if (inHw) hw[i] = 255;
          else if (inDoor) allowed[i] = 255;
          // Distinct vertical wood grain so fillMatchRing flattening is caught immediately.
          const grain = ((x * 5 + Math.floor(y / 6)) % 23) - 11;
          const rgb = inHw ? [28, 28, 30] : inDoor ? [152 + grain, 108 + grain, 78 + grain] : [248, 248, 248];
          data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
        }
      }
      return { raster: { width, height, data }, allowed, hw };
    };
    const working = makeDoor(1);
    const native = makeDoor(1.5);
    const squareMark = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    for (let i = 0; i < 64 * 64; i++) squareMark.data.set([16, 118, 76, 255], i * 4);

    const atlas: PartAtlas = {
      workingSize: working.raster, nativeSize: native.raster,
      listParts: () => ['door', 'hardware'], listPicks: () => [], isReliable: () => true,
      getMask: (ref, grid, roi) => {
        if (!('part' in ref)) return null;
        const sc = grid === 'working' ? working : native;
        return cropMask(ref.part === 'door' ? sc.allowed : sc.hw, sc.raster.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: 'mark-door-clear-hw', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], post: [], reframe: null,
      pre: [{
        id: 'place-mark', kind: 'patch',
        where: { part: 'door' }, protect: { part: 'hardware' },
        source: { asset: 'sea-salt', fit: 'mark' },
        detail: 'none',
      }],
    };
    const run = (src: Parameters<typeof runSource>[0], crop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, stage?: Parameters<Parameters<typeof executeLayerProgram>[0]['runSource']>[4]) =>
      runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => squareMark, fullPhoto: stage?.raster });

    const draft = await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep', workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    expect(publication.after.data).toEqual(cold.raster.data);

    let changedOnDoor = 0, totalOnDoor = 0;
    for (let i = 0; i < native.allowed.length; i++) {
      const p = i * 4;
      const changed = publication.after.data[p] !== native.raster.data[p]
        || publication.after.data[p + 1] !== native.raster.data[p + 1]
        || publication.after.data[p + 2] !== native.raster.data[p + 2];
      if (!native.allowed[i] || native.hw[i]) {
        expect(changed).toBe(false);
      } else {
        totalOnDoor++;
        if (changed) changedOnDoor++;
      }
    }
    // Mark occupies a proportionate fraction (~8%..32% of door), leaving surrounding wood grain byte-identical.
    expect(changedOnDoor / totalOnDoor).toBeGreaterThan(0.08);
    expect(changedOnDoor / totalOnDoor).toBeLessThan(0.32);
  }

  // 2. Angled mailbox front panel with vent holes excluded + fit:'mark' with box above vents:
  // places in perspective above the vents without refusal, with Keep-vs-cold-native parity.
  {
    const makeMailbox = (scale: number) => {
      const width = Math.round(240 * scale), height = Math.round(280 * scale);
      const corners: QuadCorners = [
        { x: 24 * scale, y: 24 * scale }, { x: 216 * scale, y: 24 * scale },
        { x: 216 * scale, y: 244 * scale }, { x: 24 * scale, y: 256 * scale },
      ];
      const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
      const allowed = new Uint8Array(width * height);
      const vents = new Uint8Array(width * height);
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const pt = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
          const inside = Boolean(pt && pt.x >= 0 && pt.x < 1 && pt.y >= 0 && pt.y < 1);
          const inVent = inside && x >= Math.round(72 * scale) && x < Math.round(168 * scale)
            && y >= Math.round(92 * scale) && y < Math.round(200 * scale);
          if (inVent) vents[i] = 255;
          else if (inside) allowed[i] = 255;
          const v = inVent ? 24 : inside ? Math.round(176 - (x / width) * 14) : 250;
          data.set([v, v - 4, v - 10, 255], i * 4);
        }
      }
      return { raster: { width, height, data }, allowed, vents };
    };
    const working = makeMailbox(1);
    const native = makeMailbox(1.5);
    const wideLogo = { width: 120, height: 45, data: new Uint8Array(120 * 45 * 4) };
    for (let i = 0; i < 120 * 45; i++) wideLogo.data.set([22, 42, 118, 255], i * 4);

    const atlas: PartAtlas = {
      workingSize: working.raster, nativeSize: native.raster,
      listParts: () => ['front', 'vents'], listPicks: () => [], isReliable: () => true,
      getMask: (ref, grid, roi) => {
        if (!('part' in ref)) return null;
        const sc = grid === 'working' ? working : native;
        return cropMask(ref.part === 'front' ? sc.allowed : sc.vents, sc.raster.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: 'angled-above-vents', sourceSha256: 'd'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], post: [], reframe: null,
      pre: [{
        id: 'place-logo', kind: 'patch',
        where: { part: 'front' }, protect: { part: 'vents' },
        source: {
          asset: 'northwind',
          fit: 'mark',
          box: { left: 1800, top: 1150, right: 8200, bottom: 3050 },
        },
        detail: 'none',
      }],
    };
    const run = (src: Parameters<typeof runSource>[0], crop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, stage?: Parameters<Parameters<typeof executeLayerProgram>[0]['runSource']>[4]) =>
      runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => wideLogo, fullPhoto: stage?.raster });

    const draft = await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    expect(retained.programSteps?.[0]?.kind === 'masked-patch' && retained.programSteps[0].patch.nativeReplay?.kind).toBe('surface-asset');
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep', workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    expect(publication.after.data).toEqual(cold.raster.data);
    const nativeRect = { x: 0, y: 0, width: native.raster.width, height: native.raster.height };
    const inspected = await renderNativeAssetInspectionRect({
      operationRaster: retained,
      nativeSize: native.raster,
      rect: nativeRect,
      originalRect: native.raster.data,
      readNativeRect: async () => null,
    });
    expect(inspected).toEqual(publication.after.data);
    let placedAboveVents = 0;
    for (let y = 0; y < native.raster.height; y++) {
      for (let x = 0; x < native.raster.width; x++) {
        const i = y * native.raster.width + x;
        const p = i * 4;
        const changed = publication.after.data[p] !== native.raster.data[p]
          || publication.after.data[p + 1] !== native.raster.data[p + 1]
          || publication.after.data[p + 2] !== native.raster.data[p + 2];
        if (!native.allowed[i] || native.vents[i]) {
          expect(changed).toBe(false);
        } else if (changed) {
          expect(y).toBeLessThan(Math.round(92 * 1.5));
          placedAboveVents++;
        }
      }
    }
    expect(placedAboveVents).toBeGreaterThan(2_000);
  }

  // 3. Notched L-shaped corner matte on flat contain shifts/scales a circular badge into the clear pocket
  // rather than cutting away its upper-right quadrant.
  {
    const width = 160, height = 160;
    const allowed = new Uint8Array(width * height);
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const inBox = x >= 16 && x < 144 && y >= 16 && y < 144;
        const inFlower = x >= 88 && y < 74;
        if (inBox && !inFlower) allowed[y * width + x] = 255;
        data.set(inFlower ? [232, 206, 62, 255] : [146, 52, 118, 255], (y * width + x) * 4);
      }
    }
    const badge = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      if (Math.hypot(x - 31.5, y - 31.5) <= 29) badge.data.set([210, 26, 30, 255], (y * 64 + x) * 4);
    }
    const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
    const ring = computeRing(allowed, width, height, 6);
    const res = await runSourceWithContext({ asset: 'badge-new', fit: 'contain' }, crop, allowed, ring, {
      resolveAsset: () => badge,
    });
    // Find bounding box of placed red badge pixels (R > 190, G < 50): it must stay symmetric (square aspect, unclipped).
    let minX = width, maxX = -1, minY = height, maxY = -1, redCount = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        if (res.data[p]! > 190 && res.data[p + 1]! < 50) {
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          redCount++;
        }
      }
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    expect(bw).toBeGreaterThanOrEqual(45);
    expect(Math.abs(bw - bh)).toBeLessThanOrEqual(2);
    // An unclipped disk covers ~pi/4 (~0.785) of its bounding square; a corner-cut disk drops well below 0.70.
    expect(redCount / (bw * bh)).toBeGreaterThan(0.73);
  }

  // 4. High-MP surface (1600x1600) with a small box mark stays fast because surface lighting
  // is measured on the placed mark's local neighbourhood instead of blurring the whole panel.
  {
    const width = 1600, height = 1600;
    const allowed = new Uint8Array(width * height).fill(255);
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([150, 62, 118, 255], i * 4);
    const badge = { width: 80, height: 80, data: new Uint8Array(80 * 80 * 4) };
    for (let i = 0; i < 80 * 80; i++) badge.data.set([210, 26, 30, 255], i * 4);
    const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
    const t0 = performance.now();
    const placed = await runSourceWithContext(
      { asset: 'badge-new', fit: 'mark', box: { left: 7200, top: 1200, right: 8200, bottom: 2200 } },
      crop,
      allowed,
      new Uint8Array(width * height),
      { resolveAsset: () => badge, fullPhoto: crop },
    );
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(cpuBudgetMs(1500));
    // Placed pixel inside box changed; distant corner pixel remained byte-identical.
    expect(placed.data[(270 * width + 1230) * 4]!).toBeGreaterThan(190);
    expect(placed.data[(40 * width + 40) * 4]!).toBe(150);
  }
});

describe('small nameplate on a tilted panel', () => {
  it('fits the replacement to the old plaque sub-quad, not the whole panel, live and cold', async () => {
    const { raster, allowed } = panel();
    const { width, height } = raster;
    const oldMark = new Uint8Array(width * height);
    let oldArea = 0;
    for (let y = 40; y < 48; y++) for (let x = 48; x < 62; x++) {
      if (!allowed[y * width + x]) continue;
      oldMark[y * width + x] = 255;
      oldArea++;
      raster.data.set([200, 30, 30, 255], (y * width + x) * 4);
    }
    const asset = graphic();
    for (let k = 0; k < asset.data.length; k += 4) asset.data.set([30, 200, 60, 255], k);
    const ring = computeRing(allowed, width, height, 8);
    const live = await executeMarkReplaceSandwich({
      rgbCrop: raster, asset, allowed, ring, markReplace: { oldMarkAlpha: oldMark, localMethod: 'match-ring' },
    });
    const cold = replayLocalMarkReplaceCrop({
      rgbCrop: raster, fullPhoto: raster, asset, allowed, ring, oldMarkAlpha: oldMark, localMethod: 'match-ring',
    });
    expect(cold?.data).toEqual(live.crop.data);
    // Count pixels whose green channel moves clearly toward the asset's green over the old grey plate.
    let ink = 0;
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      if (!allowed[i]) continue;
      if (live.crop.data[p + 1]! - live.crop.data[p]! > 40) ink++;
    }
    expect(ink).toBeGreaterThan(0);
    expect(ink).toBeLessThanOrEqual(oldArea * 1.25);
  });
});
