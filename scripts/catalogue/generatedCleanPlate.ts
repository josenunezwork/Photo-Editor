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
import { geminiRegionalPromptBytes } from '../generalImageWorker/geminiEditInput';
import { geminiRegionalLowCostBound } from '../generalImageWorker/imagePrices';
import { extrudeCatalogueCrossings } from './catalogueRailCrossings';
import { suppressCatalogueInkGhosts, type CohortInk } from './cohortGhostSuppression';
import { harmoniseCatalogueTone } from './cohortToneHarmonise';
import { projectCatalogueFootprint, reconcileCatalogueReviews, reviewCatalogueDraft } from './shopReadyRubric';

const SURFACE_HINT = 'Continue the factory finish and recessed moulding, restoring printed labels to their original untinted colours.';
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

export function prepareCleanPlate(source: Raster, permission: Uint8Array) {
  const mask = opaqueCleanPlatePermission(source, permission);
  const box = bounds(mask, source.width, source.height);
  if (!box) return;
  const margin = Math.max(24, Math.ceil(Math.max(box.width, box.height) * 0.04));
  const roi = withContext(box, margin, source);
  const native = cropCleanPlateRaster(source, roi);
  const croppedMask = maskCrop(mask, source.width, roi);
  if (croppedMask.every(Boolean)) return;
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
  const pngBase64 = (data: Uint8Array) => Buffer.from(encodePngBytes({ width: carrierWidth, height: carrierHeight, data })).toString('base64');
  const prompt = paidPatchPrompt({ kind: 'remove', width: carrierWidth, height: carrierHeight, detail: SURFACE_HINT });
  const payload: SingleCallPayload = { provider: 'gemini', model: DEFAULT_MODELS.gemini, prompt,
    carrierWidth, carrierHeight, ratio, imageSize: '1K', quality: 'low',
    sourcePngBase64: pngBase64(carrier), maskPngBase64: pngBase64(maskCarrier) };
  const quote = geminiRegionalLowCostBound(payload.model, carrierWidth, carrierHeight, geminiRegionalPromptBytes(carrierWidth, carrierHeight, prompt));
  if (quote === null) throw new Error('No price bound for the clean-plate request.');
  const transportedSource = mapGeminiFullFrame(carrier, mapping);
  return { mask, roi, reference, transportedSource, guide, payload, quote };
}

export function registerCleanPlate(source: Raster, plan: NonNullable<ReturnType<typeof prepareCleanPlate>>, candidate: Raster) {
  const { reference, transportedSource, roi, guide, mask } = plan;
  const mapping = createGeminiFrameMapping(reference.width, reference.height, candidate.width, candidate.height);
  if (!mapping) throw new Error('Gemini returned incompatible clean-plate geometry.');
  const { pixels, ...registration } = registerGeminiCarrierFrame({
    candidate: candidate.data, candidateWidth: candidate.width, candidateHeight: candidate.height,
    reference: transportedSource, targetWidth: reference.width, targetHeight: reference.height,
    mask: guide, mapping, requireFarAgreement: true,
  });
  const aligned = { ...reference, data: pixels };
  const draft = pasteLocked(source, resizeRgbaBilinear(aligned, roi.width, roi.height), roi, mask);
  assertCleanPlateScope(source, draft, mask);
  return { draft, registration };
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
