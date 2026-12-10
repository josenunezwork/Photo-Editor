import { createHash } from 'node:crypto';
import { extractSamePhotoCropRgba, GENERAL_IMAGE_SAME_PHOTO_REFERENCE_LIMITS } from '@/lib/automation/generalImage/approvedReferences';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import type { PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import { downsampleWholePhotoRgba } from '@/lib/automation/generalImage/wholePhotoScale';
import { encodePngBytes, resizeRgbaBilinear } from '../engine-eval/imageIo';
import { DEFAULT_MODELS, GEMINI_NANO_BANANA_3_MODEL, type SingleCallPayload, type SingleCallSamePhotoReference } from '../engine-eval/imggenCoreFlowPilot';
import { maskCrop, outsideWrites } from '../engine-eval/removalMaskAtlas';
import {
  createGeminiFrameMapping, GEMINI_REGISTRATION_LIMITS, mapGeminiFullFrame, prepareGeminiFullFrame, prepareGeminiFullFrameMask,
  registerGeminiCarrierFrame,
} from '../generalImageWorker/geminiFrameMapping';
import { dilate } from '../generalImageWorker/collateralGate';
import { geminiHardMaskImageSize, geminiHardMaskPlane, planGeminiHardMaskWindow } from '../generalImageWorker/geminiHardMask';
import { geminiRegionalPromptBytes, geminiThinkingLevelForPatchKind } from '../generalImageWorker/geminiEditInput';
import { GEMINI_SAME_PHOTO_REFERENCE_LABEL } from '../generalImageWorker/geminiSelectedReferenceContext';
import { composeGenerativeZone } from '../generalImageWorker/composePaidCarrierResult';
import { geminiRegionalLowCostBound } from '../generalImageWorker/imagePrices';
import { extrudeCatalogueCrossings } from './catalogueRailCrossings';
import { suppressCatalogueInkGhosts, type CohortInk } from './cohortGhostSuppression';
import { harmoniseCatalogueTone } from './cohortToneHarmonise';
import { projectCatalogueFootprint, reconcileCatalogueReviews, reviewCatalogueDraft } from './shopReadyRubric';
import { seeThroughInk } from './throughInkPrint';

const CLEAN_PLATE_BRIEF = { taskClass: 'remove-mark', target: 'marking', surface: 'untinted factory finish' } as const;
const CLEAN_PLATE_REFERENCE_PARTS = 'the hardware, matching Image 3';
/** Asked of every plate under see-through ink (docs/adr/0253-draft-adr-bannerprint-seller-banners-are-removed-only-as-a.md): the product's print beneath is kept. */
export const CLEAN_PLATE_PRINT_PRESERVE = 'the product\'s own printed labels, numbers and plates that show through the marking';
/** The same ask beside a same-photo reference, where the full wording would overrun the prompt's length limit. */
export const CLEAN_PLATE_PRINT_PRESERVE_SHORT = 'the product\'s own print beneath the marking';
const DONOR_MIN_EDGE = 64;
const DONOR_MIN_ASPECT = 0.45;
const DONOR_GRADIENT_THRESHOLD = 14;
const DONOR_MIN_AXIS_TEXTURE_SHARE = 0.004;
const DONOR_MIN_AXIS_TEXTURE_PIXELS = 40;
const DONOR_MIN_PRODUCT_SHARE = 0.7;
const DONOR_MAX_CHANNEL_DISTANCE = 36;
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

function isStudioBackdropPixel(r: number, g: number, b: number): boolean {
  return (r >= 245 && g >= 245 && b >= 245) || (r <= 10 && g <= 10 && b <= 10);
}

/**
 * Finds the nearest undamaged <=256px donor bay crop from the same photograph when compact stacked
 * artwork occludes repeating product hardware. Returns undefined for flat/1D surfaces or when no
 * clean, tone-matched 2D-textured bay exists outside the edit mask.
 */
export function selectCleanPlateSamePhotoReference(
  source: Raster,
  permission: Uint8Array,
  mask: Uint8Array,
  box: PixelRect,
  footprint?: Uint8Array,
): SingleCallSamePhotoReference | undefined {
  const { width, height, data } = source;
  if (
    box.width < DONOR_MIN_EDGE || box.height < DONOR_MIN_EDGE
    || Math.min(box.width, box.height) / Math.max(box.width, box.height) < DONOR_MIN_ASPECT
  ) {
    return undefined;
  }
  const cropW = Math.min(GENERAL_IMAGE_SAME_PHOTO_REFERENCE_LIMITS.maxEdge, Math.max(DONOR_MIN_EDGE, box.width));
  const cropH = Math.min(GENERAL_IMAGE_SAME_PHOTO_REFERENCE_LIMITS.maxEdge, Math.max(DONOR_MIN_EDGE, box.height));
  if (cropW > width || cropH > height) return undefined;

  // Estimate the occluded product surface colour from unmasked opaque non-backdrop collar pixels.
  const collar = withContext(box, 24, source);
  let collarR = 0, collarG = 0, collarB = 0, collarCount = 0;
  for (let y = collar.y; y < collar.y + collar.height; y += 1) {
    for (let x = collar.x; x < collar.x + collar.width; x += 1) {
      const p = y * width + x;
      if (mask[p] || permission[p] || footprint?.[p]) continue;
      const off = p * 4;
      if (data[off + 3]! !== 255) continue;
      const r = data[off]!, g = data[off + 1]!, b = data[off + 2]!;
      if (isStudioBackdropPixel(r, g, b)) continue;
      collarR += r; collarG += g; collarB += b; collarCount += 1;
    }
  }
  if (collarCount < 160) return undefined;
  const targetR = collarR / collarCount;
  const targetG = collarG / collarCount;
  const targetB = collarB / collarCount;

  const stride = width + 1;
  const integralLen = stride * (height + 1);
  const blocked = new Uint32Array(integralLen);
  const product = new Uint32Array(integralLen);
  const gx = new Uint32Array(integralLen);
  const gy = new Uint32Array(integralLen);
  const sumR = new Float64Array(integralLen);
  const sumG = new Float64Array(integralLen);
  const sumB = new Float64Array(integralLen);

  for (let y = 0; y < height; y += 1) {
    let rowBlocked = 0, rowProduct = 0, rowGx = 0, rowGy = 0;
    let rowR = 0, rowG = 0, rowB = 0;
    const dstRow = (y + 1) * stride;
    const prevRow = y * stride;
    for (let x = 0; x < width; x += 1) {
      const p = y * width + x;
      const off = p * 4;
      const a = data[off + 3]!;
      const r = data[off]!, g = data[off + 1]!, b = data[off + 2]!;
      if (mask[p] || permission[p] || footprint?.[p] || a !== 255) {
        rowBlocked += 1;
      } else if (!isStudioBackdropPixel(r, g, b)) {
        rowProduct += 1;
        rowR += r; rowG += g; rowB += b;
        if (x > 0) {
          const left = off - 4;
          if (
            Math.abs(r - data[left]!) >= DONOR_GRADIENT_THRESHOLD
            || Math.abs(g - data[left + 1]!) >= DONOR_GRADIENT_THRESHOLD
            || Math.abs(b - data[left + 2]!) >= DONOR_GRADIENT_THRESHOLD
          ) {
            rowGx += 1;
          }
        }
        if (y > 0) {
          const up = off - width * 4;
          if (
            Math.abs(r - data[up]!) >= DONOR_GRADIENT_THRESHOLD
            || Math.abs(g - data[up + 1]!) >= DONOR_GRADIENT_THRESHOLD
            || Math.abs(b - data[up + 2]!) >= DONOR_GRADIENT_THRESHOLD
          ) {
            rowGy += 1;
          }
        }
      }
      const idx = dstRow + x + 1;
      const above = prevRow + x + 1;
      blocked[idx] = blocked[above]! + rowBlocked;
      product[idx] = product[above]! + rowProduct;
      gx[idx] = gx[above]! + rowGx;
      gy[idx] = gy[above]! + rowGy;
      sumR[idx] = sumR[above]! + rowR;
      sumG[idx] = sumG[above]! + rowG;
      sumB[idx] = sumB[above]! + rowB;
    }
  }

  const rectSum = (table: Uint32Array | Float64Array, x: number, y: number, w: number, h: number): number => {
    const x1 = x + w, y1 = y + h;
    return table[y1 * stride + x1]! - table[y * stride + x1]! - table[y1 * stride + x]! + table[y * stride + x]!;
  };

  const area = cropW * cropH;
  const maxX = width - cropW;
  const maxY = height - cropH;
  const boxCx = box.x + box.width / 2;
  const boxCy = box.y + box.height / 2;
  const scaleNorm = Math.max(cropW, cropH);

  let bestRect = null as PixelRect | null;
  let bestScore = Infinity;

  const evaluate = (x: number, y: number) => {
    if (x < 0 || y < 0 || x > maxX || y > maxY) return;
    if (rectSum(blocked, x, y, cropW, cropH) !== 0) return;
    const prodCount = rectSum(product, x, y, cropW, cropH);
    if (prodCount < area * DONOR_MIN_PRODUCT_SHARE) return;
    const gxCount = rectSum(gx, x, y, cropW, cropH);
    const gyCount = rectSum(gy, x, y, cropW, cropH);
    if (
      gxCount < DONOR_MIN_AXIS_TEXTURE_PIXELS
      || gyCount < DONOR_MIN_AXIS_TEXTURE_PIXELS
      || gxCount / prodCount < DONOR_MIN_AXIS_TEXTURE_SHARE
      || gyCount / prodCount < DONOR_MIN_AXIS_TEXTURE_SHARE
    ) return;
    const mr = rectSum(sumR, x, y, cropW, cropH) / prodCount;
    const mg = rectSum(sumG, x, y, cropW, cropH) / prodCount;
    const mb = rectSum(sumB, x, y, cropW, cropH) / prodCount;
    const colorDist = (Math.abs(mr - targetR) + Math.abs(mg - targetG) + Math.abs(mb - targetB)) / 3;
    if (colorDist > DONOR_MAX_CHANNEL_DISTANCE) return;
    const cx = x + cropW / 2;
    const cy = y + cropH / 2;
    const dist = Math.hypot(cx - boxCx, cy - boxCy) / scaleNorm;
    const alignedBonus = Math.abs(cx - boxCx) <= cropW * 0.4 || Math.abs(cy - boxCy) <= cropH * 0.4 ? -0.35 : 0;
    const score = dist + alignedBonus + (colorDist / DONOR_MAX_CHANNEL_DISTANCE) * 0.6;
    if (
      score < bestScore - 1e-9
      || (Math.abs(score - bestScore) <= 1e-9 && (!bestRect || y < bestRect.y || (y === bestRect.y && x < bestRect.x)))
    ) {
      bestScore = score;
      bestRect = { x, y, width: cropW, height: cropH };
    }
  };

  // Probe axially aligned neighbours directly above, below, left, and right of the masked bay first.
  const alignedX = Math.max(0, Math.min(maxX, Math.round(boxCx - cropW / 2)));
  const alignedY = Math.max(0, Math.min(maxY, Math.round(boxCy - cropH / 2)));
  for (const gap of [4, 12, 24, 40]) {
    evaluate(alignedX, box.y - cropH - gap);
    evaluate(alignedX, box.y + box.height + gap);
    evaluate(box.x - cropW - gap, alignedY);
    evaluate(box.x + box.width + gap, alignedY);
  }
  const stepX = Math.max(8, Math.floor(cropW / 6));
  const stepY = Math.max(8, Math.floor(cropH / 6));
  for (let y = 0; y <= maxY; y += stepY) {
    for (let x = 0; x <= maxX; x += stepX) evaluate(x, y);
    evaluate(maxX, y);
  }
  for (let x = 0; x <= maxX; x += stepX) evaluate(x, maxY);
  evaluate(maxX, maxY);

  if (!bestRect) return undefined;
  const extracted = extractSamePhotoCropRgba(data, width, height, bestRect);
  if (!extracted) return undefined;
  const sourcePixelSha256 = createHash('sha256').update(data).digest('hex');
  const pixelSha256 = createHash('sha256').update(extracted.data).digest('hex');
  const pngBase64 = Buffer.from(encodePngBytes(extracted)).toString('base64');
  return Object.freeze({
    rect: Object.freeze({ ...bestRect }),
    width: extracted.width,
    height: extracted.height,
    pngBase64,
    sourcePixelSha256,
    pixelSha256,
  });
}

/**
 * How one clean plate is sent. 'hard-mask' (owner decision 2026-12-09): Nano Banana 3 with the tagged hard mask, on a
 * crop of the photo at its own resolution, at least 512 px a side and at most one megapixel. 'envelope': the earlier
 * request, unchanged: Nano Banana 2.1, the mark's box with its margin resampled onto a 1K aspect canvas, an untagged
 * mask and, for repeating hardware, one same-photo reference crop of at most 256 px.
 */
export type CleanPlateRoute = 'hard-mask' | 'envelope';
/** Why a plate kept the envelope: recorded with the plate so a run shows how often each reason holds. */
export type CleanPlateEnvelopeReason = 'forced' | 'no-hard-mask-window' | 'crop-over-one-megapixel' | 'crop-over-half-the-photo'
  | 'neighbour-touches-mark' | 'detached-shadow' | 'empty-hard-mask';
export const CLEAN_PLATE_HARD_MASK_MODEL = GEMINI_NANO_BANANA_3_MODEL;
/** One planned plate: what is sent (`payload`, and `sent` in numbers), its hold (`quote`) and how the reply is registered. */
export interface CleanPlatePlan {
  readonly mask: Uint8Array;
  readonly roi: PixelRect;
  readonly reference: Raster;
  readonly transportedSource: Uint8Array;
  readonly guide: Uint8Array;
  readonly payload: SingleCallPayload;
  readonly quote: number;
  readonly route: CleanPlateRoute;
  readonly envelopeReason?: CleanPlateEnvelopeReason;
  readonly samePhotoReference?: SingleCallSamePhotoReference;
  /** Pixel size of the picture sent, the part of the photo it shows, and for a hard mask how much of it is editable. */
  readonly sent: { readonly width: number; readonly height: number; readonly cropWidth: number; readonly cropHeight: number;
    readonly editablePixels?: number; readonly neighbourPixels?: number };
}

/**
 * The hard-mask form of one plate, or the reason it cannot take it. The window is the envelope's own crop grown with
 * real surrounding photo to 512 px a side (planGeminiHardMaskWindow: never padded, never upscaled, fully opaque). A crop
 * past one megapixel would price as a 2K image, and a crop of more than half the photo's area (a 512 px window on a small
 * photo) would send most of the photo where the owner approved a crop, so both keep the envelope, as does a mark an object touches or a shadow lying apart (the engine's own rule for this mask).
 */
function prepareHardMaskPlate(source: Raster, mask: Uint8Array, roi: PixelRect, preserve: string | undefined): { plan: CleanPlatePlan } | { reason: CleanPlateEnvelopeReason } {
  const identity = createGeminiFrameMapping(roi.width, roi.height, roi.width, roi.height);
  const window = identity && planGeminiHardMaskWindow({ sourceWidth: source.width, sourceHeight: source.height, ...roi, mapping: identity }, source.data);
  if (!window) return { reason: 'no-hard-mask-window' as const };
  const { x, y, width, height } = window;
  if (geminiHardMaskImageSize(width, height) !== '1K') return { reason: 'crop-over-one-megapixel' as const };
  if (width * height * 2 > source.width * source.height) return { reason: 'crop-over-half-the-photo' as const };
  const window_ = { x, y, width, height };
  const reference = cropCleanPlateRaster(source, window_);
  const cropped = maskCrop(mask, source.width, window_);
  const guide = new Uint8Array(width * height * 4);
  for (let i = 0; i < cropped.length; i++) guide[i * 4 + 3] = cropped[i]!;
  const plane = geminiHardMaskPlane(reference.data, guide, width, height, null, true, true);
  const refused = plane.editablePixels === 0 ? 'empty-hard-mask' as const : plane.neighbourOverlap ? 'neighbour-touches-mark' as const
    : plane.detachedShadow ? 'detached-shadow' as const : null;
  if (refused) return { reason: refused };
  const png = (data: Uint8Array) => Buffer.from(encodePngBytes({ width, height, data })).toString('base64');
  const prompt = paidPatchPrompt({ kind: 'remove', width, height, ...CLEAN_PLATE_BRIEF, ...(preserve ? { preserve } : {}) });
  const payload: SingleCallPayload = { provider: 'gemini', model: CLEAN_PLATE_HARD_MASK_MODEL, prompt, patchKind: 'remove',
    carrierWidth: width, carrierHeight: height, ratio: 'native', imageSize: '1K', quality: 'low', hardMask: true,
    sourcePngBase64: png(reference.data), maskPngBase64: png(plane.rgba) };
  const quote = geminiRegionalLowCostBound(payload.model, width, height, geminiRegionalPromptBytes(width, height, prompt, []),
    geminiThinkingLevelForPatchKind(payload.patchKind, true), 0);
  if (quote === null) throw new Error('No price bound for the clean-plate request.');
  const sent = { width, height, cropWidth: width, cropHeight: height, editablePixels: plane.editablePixels, neighbourPixels: plane.neighbourPixels };
  return { plan: { mask, roi: window_, reference, transportedSource: reference.data, guide, payload, quote, route: 'hard-mask' as const, sent } };
}

export function prepareCleanPlate(source: Raster, permission: Uint8Array, options: {
  readonly footprint?: Uint8Array;
  readonly protectedPixels?: Uint8Array;
  /** The mark's fitted ink. See-through ink asks the plate to keep the print beneath it (CLEAN_PLATE_PRINT_PRESERVE). */
  readonly ink?: CohortInk;
  /** 'envelope' sends every plate the earlier way (Nano Banana 2.1), for a saved setup or a comparison. Default 'auto'. */
  readonly route?: 'auto' | 'envelope';
} = {}): CleanPlatePlan | undefined {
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
  const roi = withContext(box, margin, source);
  const frame = prepareCleanPlateFrame(source, mask, roi);
  if (!frame) return;
  // See-through ink: the plate is asked to keep the product's print beneath it.
  const keepPrint = seeThroughInk(options.ink) ? CLEAN_PLATE_PRINT_PRESERVE : undefined;
  const hard = options.route === 'envelope' ? { reason: 'forced' as const } : prepareHardMaskPlate(source, mask, roi, keepPrint);
  if ('plan' in hard) return hard.plan;
  const samePhotoReference = selectCleanPlateSamePhotoReference(source, permission, mask, box, footprint);
  const { carrierWidth, carrierHeight, ratio, carrier, maskCarrier, ...plan } = frame;
  const pngBase64 = (data: Uint8Array) => Buffer.from(encodePngBytes({ width: carrierWidth, height: carrierHeight, data })).toString('base64');
  const preserve = samePhotoReference
    ? keepPrint ? `${CLEAN_PLATE_REFERENCE_PARTS}, and ${CLEAN_PLATE_PRINT_PRESERVE_SHORT}` : CLEAN_PLATE_REFERENCE_PARTS
    : keepPrint;
  const prompt = paidPatchPrompt({
    kind: 'remove',
    width: carrierWidth,
    height: carrierHeight,
    ...CLEAN_PLATE_BRIEF,
    ...(preserve ? { preserve } : {}),
  });
  const payload: SingleCallPayload = { provider: 'gemini', model: DEFAULT_MODELS.gemini, prompt, patchKind: 'remove',
    carrierWidth, carrierHeight, ratio, imageSize: '1K', quality: 'low',
    sourcePngBase64: pngBase64(carrier), maskPngBase64: pngBase64(maskCarrier),
    ...(samePhotoReference ? { samePhotoReference } : {}) };
  const quote = geminiRegionalLowCostBound(
    payload.model,
    carrierWidth,
    carrierHeight,
    geminiRegionalPromptBytes(
      carrierWidth,
      carrierHeight,
      prompt,
      samePhotoReference ? [GEMINI_SAME_PHOTO_REFERENCE_LABEL] : [],
    ),
    geminiThinkingLevelForPatchKind(payload.patchKind, true),
    samePhotoReference ? 1 : 0,
  );
  if (quote === null) throw new Error('No price bound for the clean-plate request.');
  return { ...plan, ...(samePhotoReference ? { samePhotoReference } : {}), payload, quote, route: 'envelope' as const,
    envelopeReason: hard.reason, sent: { width: carrierWidth, height: carrierHeight, cropWidth: roi.width, cropHeight: roi.height } };
}

/**
 * Maximum exterior registration loss admitted for a clean-plate return. Sits above aligned returns
 * (observed up to 8.91 on saved receipts) and above `GEMINI_REGISTRATION_LIMITS.maxAcceptedLoss` (10)
 * so any successful re-registration passes, while zoomed or misregistered returns (e.g. 23.74) refuse cleanly.
 */
export const CLEAN_PLATE_MAX_REGISTRATION_LOSS = 12;

export class CleanPlateMisalignedError extends Error {
  readonly code = 'clean-plate-misaligned' as const;
  readonly lossBefore: number;
  readonly lossAfter: number;
  readonly threshold: number;
  readonly anchorCount: number;
  readonly reRegistered: boolean;

  constructor(
    registration: Readonly<{
      lossBefore: number;
      lossAfter: number;
      anchorCount: number;
      reRegistered: boolean;
    }>,
    threshold = CLEAN_PLATE_MAX_REGISTRATION_LOSS,
  ) {
    super(
      `Gemini returned a misaligned clean-plate candidate (lossBefore=${registration.lossBefore.toFixed(2)}, lossAfter=${registration.lossAfter.toFixed(2)}, threshold=${threshold}).`,
    );
    this.name = 'CleanPlateMisalignedError';
    this.lossBefore = registration.lossBefore;
    this.lossAfter = registration.lossAfter;
    this.threshold = threshold;
    this.anchorCount = registration.anchorCount;
    this.reRegistered = registration.reRegistered;
  }
}

/** A clean-plate return whose composed plate adds isolated detail the source does not support. */
export class CleanPlateHallucinationError extends Error {
  readonly code = 'clean-plate-hallucination' as const;
  readonly evidence: Readonly<Record<string, number | undefined>>;

  constructor(evidence: Readonly<Record<string, number | undefined>>) {
    super(`Gemini returned a clean plate with unsupported detail (isolatedEdgeComponents=${evidence.isolatedEdgeComponents}).`);
    this.name = 'CleanPlateHallucinationError';
    this.evidence = evidence;
  }
}

export function registerCleanPlate(source: Raster, plan: Pick<CleanPlatePlan, 'reference' | 'transportedSource' | 'roi' | 'guide' | 'mask'>
  & { readonly route?: CleanPlateRoute }, candidate: Raster) {
  const { reference, transportedSource, roi, guide, mask } = plan;
  // A hard-mask reply keeps the base's own dimensions; anything else is not the plate that was asked for.
  if (plan.route === 'hard-mask' && (candidate.width !== reference.width || candidate.height !== reference.height)) {
    throw new Error('Gemini returned incompatible clean-plate geometry.');
  }
  const mapping = createGeminiFrameMapping(reference.width, reference.height, candidate.width, candidate.height);
  if (!mapping) throw new Error('Gemini returned incompatible clean-plate geometry.');
  const { pixels, ...registration } = registerGeminiCarrierFrame({
    candidate: candidate.data, candidateWidth: candidate.width, candidateHeight: candidate.height,
    reference: transportedSource, targetWidth: reference.width, targetHeight: reference.height,
    mask: guide, mapping, requireFarAgreement: true,
  });
  if (
    registration.anchorCount >= GEMINI_REGISTRATION_LIMITS.minAnchors
    && registration.lossBefore > CLEAN_PLATE_MAX_REGISTRATION_LOSS
    && registration.lossAfter >= CLEAN_PLATE_MAX_REGISTRATION_LOSS
  ) {
    pixels.fill(0);
    throw new CleanPlateMisalignedError(registration, CLEAN_PLATE_MAX_REGISTRATION_LOSS);
  }
  // Every paid return shares one composition: ring drift against the transported surround Gemini saw, B13 seam
  // blend, ring grain, the hallucination measure and the pixel lock, before the native locked paste.
  // Only opaque returned pixels may be edited: a transparent or partly transparent provider pixel is never pasted.
  const guidePlane = Uint8Array.from({ length: guide.length / 4 }, (_, i) => guide[4 * i + 3] && pixels[4 * i + 3] === 255 ? 255 : 0);
  const opaqueReturn = (plane: Uint8Array) => plane.map((value, i) => value && pixels[4 * i + 3] === 255 ? value : 0);
  // On a resampled reference grid the native mask edge falls between guide pixels; grow the zone so the bilinear
  // resize back never mixes unedited (ink) reference pixels into the native edge. The native paste below still locks.
  const resampled = reference.width !== roi.width || reference.height !== roi.height;
  const editable = resampled
    ? opaqueReturn(dilate(guidePlane, reference.width, reference.height, Math.ceil(Math.max(roi.width / reference.width, reference.width / roi.width)) + 1))
    : guidePlane;
  const composed = composeGenerativeZone({
    source: reference.data, candidate: pixels, width: reference.width, height: reference.height,
    zone: editable, driftReference: transportedSource,
    // Catalogue acceptance: the corrected plate must lower the mean and not raise the p95 seam step.
    acceptDrift: (raw, corrected) => {
      const before = measureCleanPlateSeams(reference, { ...reference, data: raw }, guidePlane);
      const after = measureCleanPlateSeams(reference, { ...reference, data: corrected }, guidePlane);
      return before.samples >= 32 && after.p95 <= before.p95 && after.mean < before.mean;
    },
    // The seam blend is kept on the same evidence: measureCleanPlateSeams only samples smooth exterior pixels, so an
    // ink fringe just outside the mask cannot vote for pulling the plate toward it.
    acceptBlend: (unblended, blended) => {
      const before = measureCleanPlateSeams(reference, { ...reference, data: unblended }, guidePlane);
      const after = measureCleanPlateSeams(reference, { ...reference, data: blended }, guidePlane);
      return before.samples >= 32 && after.p95 <= before.p95 && after.mean < before.mean;
    },
  });
  // The pasted patch carries the returned alpha, so pasteLocked skips every pixel the provider did not return opaque.
  const patch = composed.pixels;
  for (let i = 3; i < patch.length; i += 4) patch[i] = pixels[i]!;
  pixels.fill(0);
  const { driftDeltaEOutsideBefore, driftDeltaEOutsideAfter, driftCalibrationPixels, driftSkipCode, driftApplied } = composed.measurements;
  const appliedToPlate = driftApplied === 1;
  const evidence = {
    outsideWrites: composed.measurements.outsideWrites!, seamBlendDrivenSamples: composed.measurements.seamBlendDrivenSamples!,
    seamBlendBoundarySamples: composed.measurements.seamBlendBoundarySamples!, seamBlendApplied: composed.measurements.seamBlendApplied!,
    grainAppliedSigma: composed.measurements.grainAppliedSigma ?? 0,
    isolatedEdgeComponents: composed.measurements.isolatedEdgeComponents!, hallucinationFlagged: composed.measurements.hallucinationFlagged!,
    driftSeamBefore: composed.measurements.driftSeamBefore, driftSeamAfter: composed.measurements.driftSeamAfter,
  };
  // Refuse the plate the way the Ask path refuses a removal that adds unsupported detail.
  if (evidence.hallucinationFlagged) {
    patch.fill(0);
    throw new CleanPlateHallucinationError(evidence);
  }
  const draft = pasteLocked(source, resizeRgbaBilinear({ ...reference, data: patch }, roi.width, roi.height), roi, mask);
  patch.fill(0);
  assertCleanPlateScope(source, draft, mask);
  // Callers forward `drift` into the clean-plate record, so the composition evidence travels inside it.
  return { draft, registration, compose: evidence,
    drift: { driftDeltaEOutsideBefore, driftDeltaEOutsideAfter, driftCalibrationPixels, driftSkipCode, appliedToPlate, compose: evidence } };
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
