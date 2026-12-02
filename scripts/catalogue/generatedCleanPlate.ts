import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { encodePngBytes, resizeRgbaBilinear } from '../engine-eval/imageIo';
import { DEFAULT_MODELS, type SingleCallPayload } from '../engine-eval/imggenCoreFlowPilot';
import { maskCrop, outsideWrites } from '../engine-eval/removalMaskAtlas';
import {
  createGeminiFrameMapping, mapGeminiFullFrame, prepareGeminiFullFrame, prepareGeminiFullFrameMask,
  registerGeminiCarrierFrame,
} from '../generalImageWorker/geminiFrameMapping';
import { dilate } from '../generalImageWorker/collateralGate';
import { geminiRegionalPromptBytes } from '../generalImageWorker/geminiEditInput';
import { correctGenerativeDrift, DRIFT_SKIP_CODE, GENERATIVE_DRIFT_RING_LIMITS } from '../generalImageWorker/generativeDriftCorrection';
import { geminiRegionalLowCostBound } from '../generalImageWorker/imagePrices';
import { extrudeCatalogueCrossings } from './catalogueRailCrossings';
import { suppressCatalogueInkGhosts, type CohortInk } from './cohortGhostSuppression';
import { harmoniseCatalogueTone } from './cohortToneHarmonise';
import { projectCatalogueFootprint, reconcileCatalogueReviews, reviewCatalogueDraft } from './shopReadyRubric';

const SURFACE_HINT = 'shadow-free untinted factory finish, recessed moulding, and crisp original black lettering on clean white labels';
const CARRIERS = [
  ['1:1', 1024, 1024], ['5:4', 1152, 928], ['4:5', 928, 1152],
  ['4:3', 1200, 896], ['3:4', 896, 1200], ['3:2', 1264, 848], ['2:3', 848, 1264],
  ['16:9', 1376, 768], ['9:16', 768, 1376], ['21:9', 1584, 672],
  ['1:4', 512, 2048], ['4:1', 2048, 512], ['1:8', 384, 3072], ['8:1', 3072, 384],
] as const;

function bounds(permission: Uint8Array, width: number, height: number): PixelRect | undefined {
  let x0 = width, y0 = height, x1 = 0, y1 = 0;
  for (let i = 0; i < permission.length; i++) {
    if (!permission[i]) continue;
    const x = i % width, y = (i - x) / width;
    x0 = Math.min(x0, x);
    y0 = Math.min(y0, y);
    x1 = Math.max(x1, x + 1);
    y1 = Math.max(y1, y + 1);
  }
  if (x1 > x0 && y1 > y0) return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

function withContext(box: PixelRect, margin: number, frame: Raster): PixelRect {
  const x = Math.max(0, box.x - margin), y = Math.max(0, box.y - margin);
  return { x, y, width: Math.min(frame.width, box.x + box.width + margin) - x,
    height: Math.min(frame.height, box.y + box.height + margin) - y };
}

export function cropCleanPlateRaster(raster: Raster, roi: PixelRect): Raster {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const start = ((y + roi.y) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(start, start + roi.width * 4), y * roi.width * 4);
  }
  return { width: roi.width, height: roi.height, data };
}

function pasteLocked(source: Raster, patch: Raster, roi: PixelRect, permission: Uint8Array): Raster {
  if (roi.width !== patch.width || roi.height !== patch.height) throw new Error('Clean plate patch grid mismatch.');
  const data = source.data.slice();
  for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
    const target = (y + roi.y) * source.width + x + roi.x;
    const offset = (y * roi.width + x) * 4;
    if (!permission[target] || patch.data[offset + 3] !== 255) continue;
    data.set(patch.data.subarray(offset, offset + 3), target * 4);
  }
  return { ...source, data };
}

export function measureCleanPlateSeams(source: Raster, draft: Raster, mask: Uint8Array) {
  const { width, height, data } = source;
  const neighbours = new Int32Array(4);
  const histogram = new Uint32Array(766);
  let samples = 0, total = 0;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = y * width + x;
    if (mask[p] || data[4 * p + 3] !== 255) continue;
    neighbours[0] = x > 0 ? p - 1 : -1;
    neighbours[1] = x + 1 < width ? p + 1 : -1;
    neighbours[2] = y > 0 ? p - width : -1;
    neighbours[3] = y + 1 < height ? p + width : -1;
    let smooth = true, exterior = 0, interior = 0;
    for (const q of neighbours) {
      if (q < 0 || data[4 * q + 3] !== 255) continue;
      if (mask[q]) { interior++; continue; }
      exterior++;
      for (let c = 0; c < 3; c++) smooth &&= Math.abs(data[4 * p + c]! - data[4 * q + c]!) < 6;
    }
    if (!smooth || exterior < 2 || !interior) continue;
    for (const q of neighbours) {
      if (q < 0 || !mask[q] || data[4 * q + 3] !== 255 || draft.data[4 * q + 3] !== 255) continue;
      let step = 0;
      for (let c = 0; c < 3; c++) step += Math.abs(data[4 * p + c]! - draft.data[4 * q + c]!);
      histogram[step]!++;
      samples++;
      total += step;
    }
  }
  const rank = Math.ceil(0.95 * samples);
  let p95 = 0;
  for (let cumulative = histogram[0]!; cumulative < rank;) cumulative += histogram[++p95]!;
  return { samples, mean: samples ? total / (3 * samples) : 0, p95: p95 / 3 };
}

export function opaqueCleanPlatePermission(source: Raster, permission: Uint8Array) {
  if (source.data.length !== 4 * source.width * source.height || permission.length * 4 !== source.data.length) {
    throw new Error('Clean plate permission must use the source grid.');
  }
  return permission.map((value, i) => value === 255 && source.data[i * 4 + 3] === 255 ? 255 : 0);
}

export function assertCleanPlateScope(source: Raster, draft: Raster, permission: Uint8Array) {
  if (outsideWrites(source, draft, permission)) throw new Error('Clean plate wrote outside its allowed pixels.');
  for (let i = 3; i < source.data.length; i += 4) {
    if (source.data[i] !== draft.data[i]) throw new Error('Clean plate changed source alpha.');
  }
}

export function prepareCleanPlateFrame(source: Raster, mask: Uint8Array, roi: PixelRect) {
  if (![roi.x, roi.y, roi.width, roi.height].every(Number.isSafeInteger)
    || roi.x < 0 || roi.y < 0 || roi.width <= 0 || roi.height <= 0
    || roi.x + roi.width > source.width || roi.y + roi.height > source.height
    || mask.length !== source.width * source.height) throw new Error('Clean plate crop must fit the source grid.');
  const native = cropCleanPlateRaster(source, roi);
  const croppedMask = maskCrop(mask, source.width, roi);
  if (!croppedMask.some(Boolean) || croppedMask.every(Boolean)) return;
  const edge = Math.max(roi.width, roi.height);
  const scale = Math.min(1024, Math.max(256, edge)) / edge;
  const width = Math.max(1, Math.round(roi.width * scale));
  const height = Math.max(1, Math.round(roi.height * scale));
  const reference = scale === 1 ? native : scale > 1 ? resizeRgbaBilinear(native, width, height) : { width, height,
    data: downsampleWholePhotoRgba(native.data, native.width, native.height, width, height) };
  const guide = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const p = Math.floor(y * roi.height / height) * roi.width + Math.floor(x * roi.width / width);
    guide[(y * width + x) * 4 + 3] = croppedMask[p]!;
  }
  if (scale < 1) {
    // Keep isolated native ink samples in the advisory guide after downsampling.
    for (let y = 0; y < roi.height; y++) for (let x = 0; x < roi.width; x++) {
      if (!croppedMask[y * roi.width + x]) continue;
      const target = Math.floor(y * height / roi.height) * width + Math.floor(x * width / roi.width);
      guide[target * 4 + 3] = 255;
    }
  }
  const [ratio, carrierWidth, carrierHeight] = CARRIERS.reduce((best, current) =>
    Math.abs(Math.log(current[1] * height / (current[2] * width))) < Math.abs(Math.log(best[1] * height / (best[2] * width)))
      ? current : best);
  const mapping = createGeminiFrameMapping(width, height, carrierWidth, carrierHeight);
  if (!mapping) return;
  const carrier = prepareGeminiFullFrame(reference.data, mapping);
  const maskCarrier = prepareGeminiFullFrameMask(guide, mapping);
  if (!maskCarrier.some((value, i) => i % 4 === 0 && value)) return;
  const transportedSource = mapGeminiFullFrame(carrier, mapping);
  return { mask, roi, reference, transportedSource, guide, carrier, maskCarrier, ratio, carrierWidth, carrierHeight };
}

export function prepareCleanPlate(source: Raster, permission: Uint8Array, options: {
  readonly footprint?: Uint8Array;
  readonly protectedPixels?: Uint8Array;
} = {}) {
  const { footprint, protectedPixels } = options;
  if ([footprint, protectedPixels].some(layer => layer && layer.length !== permission.length)) {
    throw new Error('Clean plate masks must use the source grid.');
  }
  const allowed = opaqueCleanPlatePermission(source, permission);
  if (protectedPixels) for (let i = 0; i < allowed.length; i++) if (protectedPixels[i]) allowed[i] = 0;
  // Retain witnessed shadow as well as ink when growing the fringe. Permission alone is never a seed.
  const seed = footprint ? allowed.map((value, i) => footprint[i] ? value : 0) : allowed;
  const mask = seed.some((value, i) => value !== allowed[i])
    ? dilate(seed, source.width, source.height, 2).map((value, i) => value ? allowed[i]! : 0) : allowed;
  const box = bounds(mask, source.width, source.height);
  if (!box) return;
  const margin = Math.min(200, Math.max(80, Math.ceil(Math.max(box.width, box.height) * 0.3)));
  const frame = prepareCleanPlateFrame(source, mask, withContext(box, margin, source));
  if (!frame) return;
  const { carrierWidth, carrierHeight, ratio, carrier, maskCarrier, ...plan } = frame;
  const pngBase64 = (data: Uint8Array) => Buffer.from(encodePngBytes({ width: carrierWidth, height: carrierHeight, data })).toString('base64');
  const prompt = paidPatchPrompt({ kind: 'remove', width: carrierWidth, height: carrierHeight, detail: SURFACE_HINT });
  const payload: SingleCallPayload = { provider: 'gemini', model: DEFAULT_MODELS.gemini, prompt,
    carrierWidth, carrierHeight, ratio, imageSize: '1K', quality: 'low',
    sourcePngBase64: pngBase64(carrier), maskPngBase64: pngBase64(maskCarrier) };
  const quote = geminiRegionalLowCostBound(payload.model, carrierWidth, carrierHeight, geminiRegionalPromptBytes(carrierWidth, carrierHeight, prompt));
  if (quote === null) throw new Error('No price bound for the clean-plate request.');
  return { ...plan, payload, quote };
}

export function registerCleanPlate(source: Raster, plan: Pick<NonNullable<ReturnType<typeof prepareCleanPlateFrame>>,
  'reference' | 'transportedSource' | 'roi' | 'guide' | 'mask'>, candidate: Raster) {
  const { reference, transportedSource, roi, guide, mask } = plan;
  const mapping = createGeminiFrameMapping(reference.width, reference.height, candidate.width, candidate.height);
  if (!mapping) throw new Error('Gemini returned incompatible clean-plate geometry.');
  const { pixels, ...registration } = registerGeminiCarrierFrame({
    candidate: candidate.data, candidateWidth: candidate.width, candidateHeight: candidate.height,
    reference: transportedSource, targetWidth: reference.width, targetHeight: reference.height,
    mask: guide, mapping, requireFarAgreement: true,
  });
  // The transported surround is what Gemini saw. Fit it before native paste replaces the exterior with source pixels.
  const drift = correctGenerativeDrift(transportedSource, pixels, guide, reference.width, reference.height, {
    apply: true, ringOnly: true, ...GENERATIVE_DRIFT_RING_LIMITS,
  });
  const { driftSkipCode } = drift.measurements;
  let appliedToPlate = false;
  let seams: { before: ReturnType<typeof measureCleanPlateSeams>; after: ReturnType<typeof measureCleanPlateSeams> } | undefined;
  if (driftSkipCode === DRIFT_SKIP_CODE.applied || driftSkipCode === DRIFT_SKIP_CODE.localShift) {
    const editable = Uint8Array.from({ length: guide.length / 4 }, (_, i) => guide[4 * i + 3]!);
    const before = measureCleanPlateSeams(reference, { ...reference, data: pixels }, editable);
    const after = measureCleanPlateSeams(reference, { ...reference, data: drift.pixels }, editable);
    // Gemini can change exposure outside the mask even when the generated interior already meets the source.
    appliedToPlate = before.samples >= 32 && after.p95 <= before.p95 && after.mean < before.mean;
    seams = { before, after };
  }
  const aligned = { ...reference, data: appliedToPlate ? drift.pixels : pixels };
  const draft = pasteLocked(source, resizeRgbaBilinear(aligned, roi.width, roi.height), roi, mask);
  assertCleanPlateScope(source, draft, mask);
  return { draft, registration, drift: { ...drift.measurements, appliedToPlate, seams } };
}

function finish(source: Raster, base: Raster, rail: Raster, permission: Uint8Array, ink: CohortInk, protectedPixels?: Uint8Array) {
  // Rail RGB comes from witnessed source flanks. Residue and seam solvers leave those pixels verbatim.
  const surface = permission.map((value, i) => {
    const p = i * 4;
    return base.data[p] === rail.data[p] && base.data[p + 1] === rail.data[p + 1] && base.data[p + 2] === rail.data[p + 2]
      ? value : 0;
  });
  const ghost = suppressCatalogueInkGhosts(source, rail, surface, ink, protectedPixels);
  const tone = harmoniseCatalogueTone({ source, draft: ghost.raster, permission: surface, protectedPixels });
  const box = bounds(surface, source.width, source.height);
  const roi = box && withContext(box, 4, source);
  const blend = roi && screenedPoissonBlend(cropCleanPlateRaster(tone.raster, roi), maskCrop(surface, source.width, roi));
  const result = roi && blend ? pasteLocked(tone.raster, blend.raster, roi, surface) : tone.raster;
  for (const raster of [rail, ghost.raster, tone.raster, result]) assertCleanPlateScope(source, raster, permission);
  const repairProtection = permission.map((value, i) => value && !surface[i] ? 255 : 0);
  return { result, ghost, tone, blend, repairProtection };
}

export async function finishCleanPlate(input: {
  native: Raster; working: Raster; draft: Raster; matte: ResolvedMatte;
  nativePermission: Uint8Array; workingPermission: Uint8Array; ink: CohortInk;
  nativeProtected?: Uint8Array; workingProtected?: Uint8Array;
  footprint?: Uint8Array;
}) {
  const { native, working, draft, matte, ink } = input;
  const nativePermission = opaqueCleanPlatePermission(native, input.nativePermission)
    .map((value, i) => input.nativeProtected?.[i] ? 0 : value);
  const workingPermission = opaqueCleanPlatePermission(working, input.workingPermission)
    .map((value, i) => input.workingProtected?.[i] ? 0 : value);
  assertCleanPlateScope(native, draft, nativePermission);
  const nativeGrid = native === working;
  const workingDraft = nativeGrid ? draft : pasteLocked(working,
    { ...working, data: downsampleWholePhotoRgba(draft.data, draft.width, draft.height, working.width, working.height) },
    { x: 0, y: 0, width: working.width, height: working.height }, workingPermission);
  assertCleanPlateScope(working, workingDraft, workingPermission);
  const rails = extrudeCatalogueCrossings({ working, draft: workingDraft, matte, permission: workingPermission,
    protectedPixels: input.workingProtected, ...(nativeGrid ? {} : {
      native: { source: native, draft, permission: nativePermission, protectedPixels: input.nativeProtected },
    }) });
  const preview = finish(working, workingDraft, rails.preview, workingPermission, ink, input.workingProtected);
  const final = nativeGrid ? preview : finish(native, draft, rails.result, nativePermission, ink, input.nativeProtected);
  const checkedPreview = await reviewCatalogueDraft({
    source: working, draft: preview.result, permission: workingPermission, protectedPixels: input.workingProtected,
    footprint: projectCatalogueFootprint(input.footprint, native, working), repairProtection: preview.repairProtection,
    ink, rails: rails.measurePreview, recover: true,
  });
  const checkedNative = nativeGrid
    ? checkedPreview
    : await reviewCatalogueDraft({
      source: native, draft: final.result, permission: nativePermission, protectedPixels: input.nativeProtected,
      footprint: input.footprint, repairProtection: final.repairProtection, ink, rails: rails.measureNative, recover: true,
    });
  const reviewed = reconcileCatalogueReviews(checkedPreview, checkedNative, preview.result, final.result);
  const { raster: previewResult, ...previewReview } = reviewed.preview;
  const { raster: nativeResult, ...nativeReview } = reviewed.native;
  return { preview: previewResult, native: nativeResult, stages: {
    plate: draft, rail: rails.result, ghost: final.ghost.raster, tone: final.tone.raster,
  }, metrics: {
    gridsFinished: nativeGrid ? 1 : 2, rail: rails.metrics, ghost: final.ghost.stats, tone: final.tone.metrics,
    b13: final.blend ? { boundarySamples: final.blend.boundarySamples, drivenSamples: final.blend.drivenSamples } : null,
    shopReady: { preview: previewReview, native: nativeReview },
    previewOutsideWrites: 0, nativeOutsideWrites: 0,
  } };
}
