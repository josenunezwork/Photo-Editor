import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { MAX_IMAGE_DATA_DIMENSION } from '@/lib/dimensions';
import {
  ensureFeatheredAreaMask,
  measureAreaMaskSupport,
  requestPixelsBeside,
  type AreaEditProviderTarget,
  type AreaEditRect,
} from './areaEdit';
import { generalImageByteLength } from './pixels';
import { inwardFeatherWeightAt, PIXEL_LOCK_INWARD_FEATHER_PX } from './pixelLock';
import { PIXEL_LOCK_COPY } from './pixelLockCopy';
import { GENERAL_IMAGE_LIMITS } from './types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Plans, results and limits — The scale plan, change plan and result shapes, and provider size limits.
//   2. Working size planning — Chooses the size sent to an image service for a photo of any size.
//   3. Linear-light downsampling — Strip accumulator that reduces a large photo without loading it whole.
//   4. Change plan — Finds where a returned result differs from what was sent, on the working grid.
//   5. Whole-photo compositing and previews — Carries a working-size change onto full-size pixels, by strips or whole.
//   6. Approved-area mask and Keep verification — Resamples the approved area exactly and counts changes outside it.
//   7. Locked-area compositing — Writes a result only inside the approved area at document size.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Plans, results and limits ────────────────────────────────────────

export interface WholePhotoScalePlan {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly requestWidth: number;
  readonly requestHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly linearScale: number;
  readonly pixelRetention: number;
  /** True when the working copy sent to the engine is smaller than the open document. */
  readonly downscaled: boolean;
}

export interface WholePhotoChangePlan {
  readonly requestWidth: number;
  readonly requestHeight: number;
  readonly documentWidth: number;
  readonly documentHeight: number;
  /** Feathered blend weights in `[0, 1]` on the working grid; strictly `0` on untouched regions. */
  readonly changeWeights: Float32Array;
  /** Structure-correlation detail retention weights in `[0, 1]` on the working grid. */
  readonly detailWeights: Float32Array;
  /** Tight full-document integer bounding box where upscaled `changeWeights > 0`, or `null` when unchanged. */
  readonly activeDocumentBounds: AreaEditRect | null;
  readonly activeWorkingBounds: AreaEditRect | null;
}

export interface CompositeWholePhotoResult {
  /** Tight document bounds of `rgba`: equals `activeDocumentBounds` for sparse overlays or the full document for replacements. */
  readonly bounds: AreaEditRect;
  readonly rgba: Uint8Array;
  readonly form: 'overlay' | 'replacement';
  readonly outsideFeatherMaxDelta: number;
  readonly changedPixels: number;
}

const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const LINEAR_BUCKETS = 4096;
const LINEAR_TO_SRGB8 = Uint8Array.from({ length: LINEAR_BUCKETS + 1 }, (_, index) =>
  Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(index / LINEAR_BUCKETS))) * 255),
);

const GEMINI_1K_CANVASES: readonly Readonly<{ width: number; height: number }>[] = [
  { width: 1024, height: 1024 },
  { width: 848, height: 1264 },
  { width: 1264, height: 848 },
  { width: 896, height: 1200 },
  { width: 1200, height: 896 },
  { width: 928, height: 1152 },
  { width: 1152, height: 928 },
  { width: 768, height: 1376 },
  { width: 1376, height: 768 },
  { width: 1584, height: 672 },
];
const GEMINI_NON_LITE_1K_CANVASES: readonly Readonly<{ width: number; height: number }>[] = [
  ...GEMINI_1K_CANVASES,
  { width: 512, height: 2048 },
  { width: 2048, height: 512 },
  { width: 384, height: 3072 },
  { width: 3072, height: 384 },
];
const GEMINI_2K_CANVAS = Object.freeze({ width: 2528, height: 1696 });
const GEMINI_FULL_FRAME_MAX_ASPECT_DRIFT = 1.25;
const OPENAI_MAX_WIDTH = 3840;
const OPENAI_MAX_HEIGHT = 2160;
const MASK_EPSILON = 1 / 512;

/**
 * Multi-turn repair and continuation reviews send `source + previous + next` (`3 * width * height`) against
 * `GENERAL_IMAGE_LIMITS.maxTotalPixels` (`8,388,608`), while 3-option human candidate batches send `4 * pixels`
 * (`5 * pixels` with a mask). Keeping scaled working copies inside these ceilings preserves protocol and spend bounds.
 */
export const MAX_SCALED_WHOLE_PHOTO_REQUEST_PIXELS = Math.min(
  GENERAL_IMAGE_LIMITS.maxPixels,
  Math.floor(GENERAL_IMAGE_LIMITS.maxTotalPixels / 3),
);
export const MAX_MULTI_CANDIDATE_WHOLE_PHOTO_REQUEST_PIXELS = Math.min(
  GENERAL_IMAGE_LIMITS.maxPixels,
  Math.floor(GENERAL_IMAGE_LIMITS.maxTotalPixels / 4),
);
export const MAX_MULTI_CANDIDATE_MASKED_WHOLE_PHOTO_REQUEST_PIXELS = Math.min(
  GENERAL_IMAGE_LIMITS.maxPixels,
  Math.floor(GENERAL_IMAGE_LIMITS.maxTotalPixels / 5),
);

// ── 2. Working size planning ────────────────────────────────────────

function linearToSrgb8(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 255;
  return LINEAR_TO_SRGB8[Math.round(value * LINEAR_BUCKETS)] ?? Math.round(linearToSrgbChannel(value) * 255);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Admits any positive integer document size up to the editor's own raster dimension ceiling. */
export function wholePhotoDimensionsAreAdmissible(width: number, height: number): boolean {
  return Number.isInteger(width)
    && Number.isInteger(height)
    && width >= 1
    && height >= 1
    && width <= MAX_IMAGE_DATA_DIMENSION
    && height <= MAX_IMAGE_DATA_DIMENSION
    && Number.isSafeInteger(width * height);
}

export function openaiEditAdmissible(width: number, height: number, maxPixels: number = GENERAL_IMAGE_LIMITS.maxPixels): boolean {
  if (
    width < 1
    || height < 1
    || width * height > maxPixels
    || generalImageByteLength(width, height) === null
  ) {
    return false;
  }
  let paddedWidth = Math.max(1024, Math.ceil(width / 16) * 16);
  let paddedHeight = Math.max(1024, Math.ceil(height / 16) * 16);
  if (paddedWidth / paddedHeight < 1 / 3) paddedWidth = Math.ceil(paddedHeight / 3 / 16) * 16;
  if (paddedWidth / paddedHeight > 3) paddedHeight = Math.ceil(paddedWidth / 3 / 16) * 16;
  return paddedWidth <= OPENAI_MAX_WIDTH
    && paddedHeight <= OPENAI_MAX_HEIGHT
    && generalImageByteLength(paddedWidth, paddedHeight) !== null;
}

function fitFixedCanvases(
  docWidth: number,
  docHeight: number,
  canvases: readonly Readonly<{ width: number; height: number }>[],
  maxPixels: number,
): Readonly<{ width: number; height: number }> {
  let bestWidth = 1;
  let bestHeight = 1;
  let bestPixels = 0;
  let bestAspectDelta = Number.POSITIVE_INFINITY;
  const aspect = docWidth / docHeight;

  for (const canvas of canvases) {
    const maxScale = Math.min(
      1,
      canvas.width / docWidth,
      canvas.height / docHeight,
      Math.sqrt(maxPixels / (docWidth * docHeight)),
    );
    const candidateW = Math.max(1, Math.min(canvas.width, Math.floor(docWidth * maxScale)));
    const candidateH = Math.max(1, Math.min(canvas.height, Math.floor(docHeight * maxScale)));
    if (candidateW * candidateH > maxPixels || generalImageByteLength(candidateW, candidateH) === null) continue;
    const pixels = candidateW * candidateH;
    const aspectDelta = Math.abs(Math.log((canvas.width / canvas.height) / aspect));
    if (pixels > bestPixels || (pixels === bestPixels && aspectDelta < bestAspectDelta)) {
      bestWidth = candidateW;
      bestHeight = candidateH;
      bestPixels = pixels;
      bestAspectDelta = aspectDelta;
    }
  }
  return { width: bestWidth, height: bestHeight };
}

function fitMaxPixelsPreservingAspect(
  docWidth: number,
  docHeight: number,
  maxPixels: number,
  requireOpenAiCarrier: boolean,
): Readonly<{ width: number; height: number }> {
  const check = (w: number, h: number) => (
    requireOpenAiCarrier
      ? openaiEditAdmissible(w, h, maxPixels)
      : w >= 1 && h >= 1 && w * h <= maxPixels && generalImageByteLength(w, h) !== null
  );
  if (check(docWidth, docHeight)) {
    return { width: docWidth, height: docHeight };
  }
  let low = 0;
  let high = Math.min(
    1,
    ...(requireOpenAiCarrier ? [OPENAI_MAX_WIDTH / docWidth, OPENAI_MAX_HEIGHT / docHeight] : []),
    Math.sqrt(maxPixels / (docWidth * docHeight)),
  );
  let bestW = 1;
  let bestH = 1;
  for (let step = 0; step < 28; step += 1) {
    const mid = (low + high) * 0.5;
    const w = Math.max(1, Math.floor(docWidth * mid));
    const h = Math.max(1, Math.floor(docHeight * mid));
    if (check(w, h)) {
      bestW = w;
      bestH = h;
      low = mid;
    } else {
      high = mid;
    }
  }
  return { width: bestW, height: bestH };
}

function fitGeminiFullFrameCanvas(
  docWidth: number,
  docHeight: number,
  canvases: readonly Readonly<{ width: number; height: number }>[],
  maxPixels: number,
): Readonly<{ width: number; height: number }> {
  const aspect = docWidth / docHeight;
  const matching = canvases
    .filter(canvas => {
      if (canvas.width > docWidth || canvas.height > docHeight || canvas.width * canvas.height > maxPixels) return false;
      if (generalImageByteLength(canvas.width, canvas.height) === null) return false;
      const canvasAspect = canvas.width / canvas.height;
      return Math.max(aspect / canvasAspect, canvasAspect / aspect) <= GEMINI_FULL_FRAME_MAX_ASPECT_DRIFT;
    })
    .slice()
    .sort((a, b) => (
      Math.abs(Math.log((a.width / a.height) / aspect)) - Math.abs(Math.log((b.width / b.height) / aspect))
      || a.width * a.height - b.width * b.height
    ));
  return matching[0] ?? fitFixedCanvases(docWidth, docHeight, canvases, maxPixels);
}

/**
 * Plans the outbound working dimensions for a whole-photo engine request.
 * Photos already within protocol and provider bounds stay 1:1; larger photos scale down without exceeding `GENERAL_IMAGE_LIMITS.maxPixels`.
 */
export function planWholePhotoScale(
  documentWidth: number,
  documentHeight: number,
  options: {
    readonly providerTarget?: AreaEditProviderTarget | null;
    readonly hasSelectionMask?: boolean;
  } = {},
): WholePhotoScalePlan | null {
  if (!wholePhotoDimensionsAreAdmissible(documentWidth, documentHeight)) {
    return null;
  }
  const target = options.providerTarget ?? null;
  const candidateCount = target?.candidateCount === 3 ? 3 : 1;
  const hasMask = Boolean(options.hasSelectionMask);
  const provider = target?.provider ?? null;
  const revision = target?.executionRevision ?? '';
  const isLiteGemini = revision.endsWith('-lite-v1') || target?.model === 'gemini-3.1-flash-lite-image';
  const isGeminiFullFrame = provider === 'gemini' && revision.includes('full-frame');
  const isGeminiFixedCanvas = provider === 'gemini' && (!hasMask || !isGeminiFullFrame);
  const sourcePixels = documentWidth * documentHeight;

  const attachedPixels = target?.attachedPixels ?? 0;
  const maxAlonePixels = candidateCount === 3
    ? (hasMask ? MAX_MULTI_CANDIDATE_MASKED_WHOLE_PHOTO_REQUEST_PIXELS : MAX_MULTI_CANDIDATE_WHOLE_PHOTO_REQUEST_PIXELS)
    : (hasMask || sourcePixels > GENERAL_IMAGE_LIMITS.maxPixels
      ? MAX_SCALED_WHOLE_PHOTO_REQUEST_PIXELS
      : GENERAL_IMAGE_LIMITS.maxPixels);
  // A task holds the photo twice, and its mask, beside the attached images (`validateGeneralImageTaskInput`).
  const maxRequestPixels = attachedPixels > 0
    ? Math.min(maxAlonePixels, requestPixelsBeside(attachedPixels, candidateCount === 3 ? (hasMask ? 5 : 4) : hasMask ? 3 : 2)) : maxAlonePixels;

  let chosen: Readonly<{ width: number; height: number }>;
  if (target?.onePicture) {
    chosen = sourcePixels <= GENERAL_IMAGE_LIMITS.maxPixels ? { width: documentWidth, height: documentHeight }
      : fitMaxPixelsPreservingAspect(documentWidth, documentHeight, GENERAL_IMAGE_LIMITS.maxPixels, false);
  } else if (isGeminiFixedCanvas) {
    const canvases = revision.includes('2k')
      ? [GEMINI_2K_CANVAS]
      : (isLiteGemini ? GEMINI_1K_CANVASES : GEMINI_NON_LITE_1K_CANVASES);
    chosen = isGeminiFullFrame
      ? fitGeminiFullFrameCanvas(documentWidth, documentHeight, canvases, maxRequestPixels)
      : fitFixedCanvases(documentWidth, documentHeight, canvases, maxRequestPixels);
  } else if (sourcePixels <= maxRequestPixels && candidateCount !== 3 && !hasMask && provider !== 'openai') {
    chosen = { width: documentWidth, height: documentHeight };
  } else {
    // The OpenAI request size is also the provider's output size and price bound, so it keeps this budget.
    const requireOpenAi = provider === 'openai' || sourcePixels > GENERAL_IMAGE_LIMITS.maxPixels;
    chosen = fitMaxPixelsPreservingAspect(documentWidth, documentHeight, maxRequestPixels, requireOpenAi);
    if (chosen.width === 1 && chosen.height === 1 && (documentWidth > 1 || documentHeight > 1) && provider !== 'openai') {
      chosen = fitMaxPixelsPreservingAspect(documentWidth, documentHeight, maxRequestPixels, false);
    }
  }

  const requestWidth = chosen.width;
  const requestHeight = chosen.height;
  if (
    requestWidth < 1
    || requestHeight < 1
    || requestWidth * requestHeight > GENERAL_IMAGE_LIMITS.maxPixels
    || !target?.onePicture && requestWidth * requestHeight > maxRequestPixels
    || generalImageByteLength(requestWidth, requestHeight) === null
  ) {
    return null;
  }

  const scaleX = requestWidth / documentWidth;
  const scaleY = requestHeight / documentHeight;
  const pixelRetention = (requestWidth * requestHeight) / sourcePixels;
  return Object.freeze({
    documentWidth,
    documentHeight,
    requestWidth,
    requestHeight,
    scaleX,
    scaleY,
    linearScale: Math.sqrt(pixelRetention),
    pixelRetention,
    downscaled: requestWidth < documentWidth || requestHeight < documentHeight,
  });
}

/**
 * The provider target an Ask capture is sized for. A LayerProgram worker sizes its own paid calls: each regional call
 * crops from the working raster, so sizing the whole capture for the image service's fixed canvas would only lower the
 * resolution of every local source and of the result. Only a worker without LayerProgram sends the capture as is.
 */
export function askCaptureProviderTarget(
  worker: Readonly<{ imageService: (AreaEditProviderTarget & { readonly provider: string }) | null; layerProgram?: true }> | null,
  allowImageServices: boolean,
  attachedPixels = 0,
): AreaEditProviderTarget {
  const beside = attachedPixels > 0 ? { attachedPixels } : {};
  if (allowImageServices && worker?.imageService && worker.layerProgram !== true) return { ...worker.imageService, candidateCount: 1, ...beside };
  return worker ? { provider: 'python', candidateCount: 1, ...beside } : { candidateCount: 1, ...beside };
}

// ── 3. Linear-light downsampling ────────────────────────────────────────

export interface StripDownsampler {
  pushStrip(stripRgba: Uint8Array, stripY: number, stripHeight: number): void;
  finish(): Uint8Array;
}

/**
 * Streaming linear-light area-box downsampler that consumes full-width horizontal strips top-to-bottom.
 * Separates horizontal row reduction from vertical accumulation so large captures never allocate a monolithic full-photo buffer.
 */
export function createWholePhotoStripDownsampler(
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
  dyStart = 0,
  dyEnd = dstHeight,
): StripDownsampler {
  const bandStart = Math.max(0, Math.min(dstHeight, dyStart));
  const bandEnd = Math.max(bandStart, Math.min(dstHeight, dyEnd));
  const bandHeight = bandEnd - bandStart;
  if (bandHeight === 0) {
    return {
      pushStrip() {},
      finish() {
        return new Uint8Array(0);
      },
    };
  }
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    const exact = new Uint8Array(dstWidth * bandHeight * 4);
    const rowStride = dstWidth * 4;
    return {
      pushStrip(stripRgba, stripY, stripHeight) {
        const y0 = Math.max(stripY, bandStart);
        const y1 = Math.min(stripY + stripHeight, bandEnd);
        if (y1 <= y0) return;
        exact.set(
          stripRgba.subarray((y0 - stripY) * rowStride, (y1 - stripY) * rowStride),
          (y0 - bandStart) * rowStride,
        );
      },
      finish() {
        return exact;
      },
    };
  }

  const scaleX = srcWidth / dstWidth;
  const scaleY = srcHeight / dstHeight;

  // Precompute positive-weight horizontal contributor spans and row weight sums once across `0..dstWidth-1`.
  let totalTaps = 0;
  for (let dx = 0; dx < dstWidth; dx += 1) {
    const sx0 = dx * scaleX;
    const sx1 = Math.min(srcWidth, (dx + 1) * scaleX);
    const ix0 = Math.floor(sx0);
    const ix1 = Math.min(srcWidth - 1, Math.max(ix0, Math.ceil(sx1) - 1));
    for (let sx = ix0; sx <= ix1; sx += 1) {
      if (Math.max(0, Math.min(sx1, sx + 1) - Math.max(sx0, sx)) > 0) totalTaps += 1;
    }
  }
  const xStarts = new Int32Array(dstWidth);
  const xEnds = new Int32Array(dstWidth);
  const xRowWeight = new Float32Array(dstWidth);
  const tapSrcByteOffset = new Int32Array(totalTaps);
  const tapWeight = new Float32Array(totalTaps);
  let cursor = 0;
  for (let dx = 0; dx < dstWidth; dx += 1) {
    const sx0 = dx * scaleX;
    const sx1 = Math.min(srcWidth, (dx + 1) * scaleX);
    const ix0 = Math.floor(sx0);
    const ix1 = Math.min(srcWidth - 1, Math.max(ix0, Math.ceil(sx1) - 1));
    xStarts[dx] = cursor;
    let pw = 0;
    for (let sx = ix0; sx <= ix1; sx += 1) {
      const wx = Math.max(0, Math.min(sx1, sx + 1) - Math.max(sx0, sx));
      if (wx <= 0) continue;
      tapSrcByteOffset[cursor] = sx * 4;
      tapWeight[cursor] = wx;
      // Sum the Float32-rounded weight to stay bit-identical to accumulating `tapWeight[t]` per row.
      pw += tapWeight[cursor]!;
      cursor += 1;
    }
    xEnds[dx] = cursor;
    xRowWeight[dx] = pw;
  }

  const rowPremulR = new Float32Array(dstWidth);
  const rowPremulG = new Float32Array(dstWidth);
  const rowPremulB = new Float32Array(dstWidth);
  const rowAlpha = new Float32Array(dstWidth);

  const dstPixels = dstWidth * bandHeight;
  const accR = new Float32Array(dstPixels);
  const accG = new Float32Array(dstPixels);
  const accB = new Float32Array(dstPixels);
  // Lazily allocated on the first non-opaque row; while null, `accA[i] === accW[i]` bit-for-bit.
  let accA = null as Float32Array | null;
  const accW = new Float32Array(dstPixels);

  return {
    pushStrip(stripRgba, stripY, stripHeight) {
      const rowStride = srcWidth * 4;
      for (let localY = 0; localY < stripHeight; localY += 1) {
        const sy = stripY + localY;
        if (sy < 0 || sy >= srcHeight) continue;
        const dy0 = Math.max(bandStart, Math.floor(sy / scaleY));
        const dy1 = Math.min(bandEnd - 1, Math.floor((sy + 1 - 1e-7) / scaleY));
        if (dy0 > dy1) continue;

        const srcRowBase = localY * rowStride;
        let rowOpaque = true;
        for (let off = srcRowBase + 3, rowEnd = srcRowBase + rowStride; off < rowEnd; off += 4) {
          if (stripRgba[off] !== 255) {
            rowOpaque = false;
            break;
          }
        }

        if (rowOpaque) {
          for (let dx = 0; dx < dstWidth; dx += 1) {
            const start = xStarts[dx]!;
            const end = xEnds[dx]!;
            let pr = 0;
            let pg = 0;
            let pb = 0;
            for (let t = start; t < end; t += 1) {
              const wx = tapWeight[t]!;
              const idx = srcRowBase + tapSrcByteOffset[t]!;
              pr += SRGB8_TO_LINEAR[stripRgba[idx]!]! * wx;
              pg += SRGB8_TO_LINEAR[stripRgba[idx + 1]!]! * wx;
              pb += SRGB8_TO_LINEAR[stripRgba[idx + 2]!]! * wx;
            }
            rowPremulR[dx] = pr;
            rowPremulG[dx] = pg;
            rowPremulB[dx] = pb;
          }

          for (let dy = dy0; dy <= dy1; dy += 1) {
            const wy = Math.max(0, Math.min(sy + 1, (dy + 1) * scaleY) - Math.max(sy, dy * scaleY));
            if (wy <= 0) continue;
            const dstRowBase = (dy - bandStart) * dstWidth;
            if (accA === null) {
              for (let dx = 0; dx < dstWidth; dx += 1) {
                const dstIdx = dstRowBase + dx;
                accR[dstIdx] = accR[dstIdx]! + rowPremulR[dx]! * wy;
                accG[dstIdx] = accG[dstIdx]! + rowPremulG[dx]! * wy;
                accB[dstIdx] = accB[dstIdx]! + rowPremulB[dx]! * wy;
                accW[dstIdx] = accW[dstIdx]! + xRowWeight[dx]! * wy;
              }
            } else {
              for (let dx = 0; dx < dstWidth; dx += 1) {
                const dstIdx = dstRowBase + dx;
                const rw = xRowWeight[dx]! * wy;
                accR[dstIdx] = accR[dstIdx]! + rowPremulR[dx]! * wy;
                accG[dstIdx] = accG[dstIdx]! + rowPremulG[dx]! * wy;
                accB[dstIdx] = accB[dstIdx]! + rowPremulB[dx]! * wy;
                accA[dstIdx] = accA[dstIdx]! + rw;
                accW[dstIdx] = accW[dstIdx]! + rw;
              }
            }
          }
        } else {
          if (accA === null) {
            accA = new Float32Array(accW);
          }
          for (let dx = 0; dx < dstWidth; dx += 1) {
            const start = xStarts[dx]!;
            const end = xEnds[dx]!;
            let pr = 0;
            let pg = 0;
            let pb = 0;
            let pa = 0;
            for (let t = start; t < end; t += 1) {
              const wx = tapWeight[t]!;
              const idx = srcRowBase + tapSrcByteOffset[t]!;
              const a = stripRgba[idx + 3]! / 255;
              pr += SRGB8_TO_LINEAR[stripRgba[idx]!]! * a * wx;
              pg += SRGB8_TO_LINEAR[stripRgba[idx + 1]!]! * a * wx;
              pb += SRGB8_TO_LINEAR[stripRgba[idx + 2]!]! * a * wx;
              pa += a * wx;
            }
            rowPremulR[dx] = pr;
            rowPremulG[dx] = pg;
            rowPremulB[dx] = pb;
            rowAlpha[dx] = pa;
          }

          for (let dy = dy0; dy <= dy1; dy += 1) {
            const wy = Math.max(0, Math.min(sy + 1, (dy + 1) * scaleY) - Math.max(sy, dy * scaleY));
            if (wy <= 0) continue;
            const dstRowBase = (dy - bandStart) * dstWidth;
            for (let dx = 0; dx < dstWidth; dx += 1) {
              const dstIdx = dstRowBase + dx;
              accR[dstIdx] = accR[dstIdx]! + rowPremulR[dx]! * wy;
              accG[dstIdx] = accG[dstIdx]! + rowPremulG[dx]! * wy;
              accB[dstIdx] = accB[dstIdx]! + rowPremulB[dx]! * wy;
              accA[dstIdx] = accA[dstIdx]! + rowAlpha[dx]! * wy;
              accW[dstIdx] = accW[dstIdx]! + xRowWeight[dx]! * wy;
            }
          }
        }
      }
    },
    finish() {
      const out = new Uint8Array(dstPixels * 4);
      if (accA === null) {
        for (let i = 0; i < dstPixels; i += 1) {
          const w = accW[i]!;
          if (w <= 0) continue;
          const outIdx = i * 4;
          const invW = 1 / w;
          out[outIdx] = linearToSrgb8(accR[i]! * invW);
          out[outIdx + 1] = linearToSrgb8(accG[i]! * invW);
          out[outIdx + 2] = linearToSrgb8(accB[i]! * invW);
          out[outIdx + 3] = 255;
        }
        return out;
      }
      for (let i = 0; i < dstPixels; i += 1) {
        const w = accW[i]!;
        const outIdx = i * 4;
        if (w <= 0) continue;
        const meanA = accA[i]! / w;
        const a8 = Math.round(Math.min(1, Math.max(0, meanA)) * 255);
        if (a8 === 0 || meanA <= 1e-6) {
          out[outIdx + 3] = 0;
          continue;
        }
        const invPremul = 1 / (meanA * w);
        out[outIdx] = linearToSrgb8(accR[i]! * invPremul);
        out[outIdx + 1] = linearToSrgb8(accG[i]! * invPremul);
        out[outIdx + 2] = linearToSrgb8(accB[i]! * invPremul);
        out[outIdx + 3] = a8;
      }
      return out;
    },
  };
}

/** Convenience full-buffer linear-light downsampler built on the strip accumulator. */
export function downsampleWholePhotoRgba(
  sourceRgba: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Uint8Array {
  const downsampler = createWholePhotoStripDownsampler(srcWidth, srcHeight, dstWidth, dstHeight);
  downsampler.pushStrip(sourceRgba, 0, srcHeight);
  return downsampler.finish();
}

// ── 4. Change plan ────────────────────────────────────────

function boxMean3x3(src: Float32Array, width: number, height: number): Float32Array {
  const horiz = new Float32Array(width * height);
  const out = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const x0 = x > 0 ? x - 1 : 0;
      const x2 = x + 1 < width ? x + 1 : width - 1;
      horiz[row + x] = (src[row + x0]! + src[row + x]! + src[row + x2]!) / 3;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const y0 = (y > 0 ? y - 1 : 0) * width;
    const y1 = y * width;
    const y2 = (y + 1 < height ? y + 1 : height - 1) * width;
    for (let x = 0; x < width; x += 1) {
      out[y1 + x] = (horiz[y0 + x]! + horiz[y1 + x]! + horiz[y2 + x]!) / 3;
    }
  }
  return out;
}

/**
 * Derives the working-grid feathered change mask and structure-correlation detail gate from `workingSource` and `workingCandidate`.
 * Untouched background regions (including lossy 1–3/255 carrier jitter when an untouched background exists) receive weight `0`,
 * while correlated colour/tone edits retain full-resolution colour micro-detail and structural edits suppress ghosting (`detail = 0`).
 */
export function buildWholePhotoChangePlan(
  workingSourceRgba: Uint8Array,
  workingCandidateRgba: Uint8Array,
  requestWidth: number,
  requestHeight: number,
  documentWidth: number,
  documentHeight: number,
  options: { readonly zeroDeadzone?: boolean } = {},
): WholePhotoChangePlan {
  const count = requestWidth * requestHeight;
  const rawMaxDiff = new Float32Array(count);
  const signedR = new Float32Array(count);
  const signedG = new Float32Array(count);
  const signedB = new Float32Array(count);
  const signedA = new Float32Array(count);
  const srcPercepY = new Float32Array(count);
  const candPercepY = new Float32Array(count);

  const histogram = new Uint32Array(256);
  let anyByteDiff = false;

  for (let i = 0; i < count; i += 1) {
    const idx = i * 4;
    const sr = workingSourceRgba[idx]!;
    const sg = workingSourceRgba[idx + 1]!;
    const sb = workingSourceRgba[idx + 2]!;
    const sa = workingSourceRgba[idx + 3]!;
    const cr = workingCandidateRgba[idx]!;
    const cg = workingCandidateRgba[idx + 1]!;
    const cb = workingCandidateRgba[idx + 2]!;
    const ca = workingCandidateRgba[idx + 3]!;

    const dr = cr - sr;
    const dg = cg - sg;
    const db = cb - sb;
    const da = ca - sa;
    const maxAbs = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db), Math.abs(da));
    if (maxAbs > 0) anyByteDiff = true;
    histogram[maxAbs] = histogram[maxAbs]! + 1;

    rawMaxDiff[i] = maxAbs / 255;
    signedR[i] = dr / 255;
    signedG[i] = dg / 255;
    signedB[i] = db / 255;
    signedA[i] = da / 255;

    const sLinY = 0.2126 * SRGB8_TO_LINEAR[sr]! + 0.7152 * SRGB8_TO_LINEAR[sg]! + 0.0722 * SRGB8_TO_LINEAR[sb]!;
    const cLinY = 0.2126 * SRGB8_TO_LINEAR[cr]! + 0.7152 * SRGB8_TO_LINEAR[cg]! + 0.0722 * SRGB8_TO_LINEAR[cb]!;
    srcPercepY[i] = Math.sqrt(Math.max(0, sLinY));
    candPercepY[i] = Math.sqrt(Math.max(0, cLinY));
  }

  if (!anyByteDiff) {
    return Object.freeze({
      requestWidth,
      requestHeight,
      documentWidth,
      documentHeight,
      changeWeights: new Float32Array(count),
      detailWeights: new Float32Array(count),
      activeDocumentBounds: null,
      activeWorkingBounds: null,
    });
  }

  // Estimate baseline carrier jitter from the 25th percentile of raw channel deltas.
  const q25Target = Math.floor(count * 0.25);
  let cumulative = 0;
  let q25Steps = 0;
  for (let step = 0; step < 256; step += 1) {
    cumulative += histogram[step]!;
    if (cumulative > q25Target) {
      q25Steps = step;
      break;
    }
  }

  const meanSignedR = boxMean3x3(signedR, requestWidth, requestHeight);
  const meanSignedG = boxMean3x3(signedG, requestWidth, requestHeight);
  const meanSignedB = boxMean3x3(signedB, requestWidth, requestHeight);
  const meanSignedA = boxMean3x3(signedA, requestWidth, requestHeight);

  const hasCarrierJitter = !options.zeroDeadzone && q25Steps > 0 && q25Steps <= 3;
  const deadzoneLow = options.zeroDeadzone || q25Steps === 0 || q25Steps > 3
    ? 0.5 / 255
    : Math.min(3.5 / 255, Math.max(1.5 / 255, (q25Steps * 1.75) / 255));
  const deadzoneHigh = deadzoneLow + (hasCarrierJitter ? 7.5 / 255 : 5.5 / 255);

  const initialWeights = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const raw = rawMaxDiff[i]!;
    const meanAbs = Math.max(
      Math.abs(meanSignedR[i]!),
      Math.abs(meanSignedG[i]!),
      Math.abs(meanSignedB[i]!),
      Math.abs(meanSignedA[i]!),
    );
    if (raw === 0 && meanAbs === 0) continue;
    const signal = hasCarrierJitter ? Math.max(meanAbs, raw * 0.6) : Math.max(meanAbs, raw);
    if (signal <= deadzoneLow) continue;
    initialWeights[i] = smoothstep(deadzoneLow, deadzoneHigh, signal);
  }

  // Suppress isolated single-pixel carrier spikes on noisy generative carriers while keeping sharp real edits.
  const despeckled = new Float32Array(initialWeights);
  if (hasCarrierJitter) {
    for (let y = 0; y < requestHeight; y += 1) {
      const row = y * requestWidth;
      for (let x = 0; x < requestWidth; x += 1) {
        const w = initialWeights[row + x]!;
        if (w <= 0 || rawMaxDiff[row + x]! >= 12 / 255) continue;
        let activeNeighbors = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= requestHeight) continue;
          const nRow = ny * requestWidth;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = x + dx;
            if (nx >= 0 && nx < requestWidth && initialWeights[nRow + nx]! > 0.05) {
              activeNeighbors += 1;
            }
          }
        }
        if (activeNeighbors < 2) {
          despeckled[row + x] = 0;
        }
      }
    }
  }

  // Dilate substantial edits by 1 working pixel so subpixel colour fringes at new object boundaries sit inside the feather.
  const dilated = new Float32Array(despeckled);
  for (let y = 0; y < requestHeight; y += 1) {
    const row = y * requestWidth;
    for (let x = 0; x < requestWidth; x += 1) {
      let best = despeckled[row + x]!;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= requestHeight) continue;
        const nRow = ny * requestWidth;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= requestWidth) continue;
          const nw = despeckled[nRow + nx]!;
          if (nw > 0.25 && nw * 0.85 > best) best = nw * 0.85;
        }
      }
      dilated[row + x] = best;
    }
  }

  const workingFeatherRadius = Math.max(2, Math.min(8, Math.round(Math.min(requestWidth, requestHeight) * 0.004)));
  const changeWeights = ensureFeatheredAreaMask(dilated, requestWidth, requestHeight, {
    featherRadiusPx: workingFeatherRadius,
  });

  const support = measureAreaMaskSupport(changeWeights, requestWidth, requestHeight);
  if (!support && !options.zeroDeadzone) {
    return buildWholePhotoChangePlan(
      workingSourceRgba,
      workingCandidateRgba,
      requestWidth,
      requestHeight,
      documentWidth,
      documentHeight,
      { zeroDeadzone: true },
    );
  }

  // Structure-gated detail retention: measure 3x3 high-pass correlation between working source and candidate.
  const srcMeanY = boxMean3x3(srcPercepY, requestWidth, requestHeight);
  const candMeanY = boxMean3x3(candPercepY, requestWidth, requestHeight);
  const srcHigh = new Float32Array(count);
  const candHigh = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    srcHigh[i] = srcPercepY[i]! - srcMeanY[i]!;
    candHigh[i] = candPercepY[i]! - candMeanY[i]!;
  }

  const rawDetail = new Float32Array(count);
  if (support) {
    const wyMin = Math.max(0, support.bounds.y - 1);
    const wyMax = Math.min(requestHeight - 1, support.bounds.y + support.bounds.height);
    const wxMin = Math.max(0, support.bounds.x - 1);
    const wxMax = Math.min(requestWidth - 1, support.bounds.x + support.bounds.width);
    for (let y = wyMin; y <= wyMax; y += 1) {
      const row = y * requestWidth;
      for (let x = wxMin; x <= wxMax; x += 1) {
        const idx = row + x;
        let vS = 0;
        let vC = 0;
        let cov = 0;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = y + dy < 0 ? 0 : y + dy >= requestHeight ? requestHeight - 1 : y + dy;
          const nRow = ny * requestWidth;
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx < 0 ? 0 : x + dx >= requestWidth ? requestWidth - 1 : x + dx;
            const hs = srcHigh[nRow + nx]!;
            const hc = candHigh[nRow + nx]!;
            vS += hs * hs;
            vC += hc * hc;
            cov += hs * hc;
          }
        }
        // When working-scale texture is negligible in both images (or preserved in the outer feather skirt), examine correlation and tone shift.
        const toneDelta = Math.abs(candMeanY[idx]! - srcMeanY[idx]!);
        const rawDelta = rawMaxDiff[idx]!;
        if (vS < 1e-4 && vC < 1e-4) {
          // Flat working region that may still hold subpixel grain in the full-res original: keep grain only for modest tone edits or feather edges.
          rawDetail[idx] = (1 - smoothstep(0.08, 0.25, rawDelta)) * (1 - smoothstep(0.18, 0.4, toneDelta));
        } else {
          const corr = cov > 0 ? cov / (Math.sqrt(vS * vC) + 1e-5) : 0;
          const ampRatio = Math.min(1, Math.sqrt((vC + 1e-6) / (vS + 1e-6)));
          rawDetail[idx] = smoothstep(0.45, 0.85, corr)
            * smoothstep(0.35, 0.8, ampRatio)
            * (1 - smoothstep(0.35, 0.7, toneDelta));
        }
      }
    }
  }
  const detailWeights = boxMean3x3(rawDetail, requestWidth, requestHeight);
  for (let i = 0; i < count; i++) {
    if (signedA[i] === 0 && Math.max(Math.abs(signedR[i]! - meanSignedR[i]!), Math.abs(signedG[i]! - meanSignedG[i]!), Math.abs(signedB[i]! - meanSignedB[i]!)) < 1.5 / 255) detailWeights[i] = 1;
  }

  const activeDocumentBounds = projectWorkingSupportToDocumentBounds(
    support?.bounds ?? null,
    requestWidth,
    requestHeight,
    documentWidth,
    documentHeight,
  );

  return Object.freeze({
    requestWidth,
    requestHeight,
    documentWidth,
    documentHeight,
    changeWeights,
    detailWeights,
    activeDocumentBounds,
    activeWorkingBounds: support?.bounds ?? null,
  });
}

/** Projects working-grid nonzero mask support onto tight full-document integer bounds under bilinear centre mapping. */
export function projectWorkingSupportToDocumentBounds(
  workingBounds: AreaEditRect | null,
  requestWidth: number,
  requestHeight: number,
  documentWidth: number,
  documentHeight: number,
): AreaEditRect | null {
  if (!workingBounds) return null;
  const docScaleX = documentWidth / requestWidth;
  const docScaleY = documentHeight / requestHeight;
  const docX0 = Math.max(0, Math.floor((workingBounds.x - 1 + 0.5) * docScaleX - 0.5));
  const docY0 = Math.max(0, Math.floor((workingBounds.y - 1 + 0.5) * docScaleY - 0.5));
  const docX1 = Math.min(documentWidth - 1, Math.ceil((workingBounds.x + workingBounds.width + 0.5) * docScaleX - 0.5));
  const docY1 = Math.min(documentHeight - 1, Math.ceil((workingBounds.y + workingBounds.height + 0.5) * docScaleY - 0.5));
  if (docX1 < docX0 || docY1 < docY0) return null;
  return Object.freeze({
    x: docX0,
    y: docY0,
    width: docX1 - docX0 + 1,
    height: docY1 - docY0 + 1,
  });
}

// ── 5. Whole-photo compositing and previews ────────────────────────────────────────

function catmullRomWeights(t: number): readonly [number, number, number, number] {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    -0.5 * t + t2 - 0.5 * t3,
    1 - 2.5 * t2 + 1.5 * t3,
    0.5 * t + 2 * t2 - 1.5 * t3,
    -0.5 * t2 + 0.5 * t3,
  ];
}

export interface WholePhotoStripCompositor {
  /** Composites one horizontal strip of `originalBoundsRgba` covering `bounds.width × stripHeight` at document row `bounds.y + localStripY`. */
  compositeStrip(
    originalStripRgba: Uint8Array,
    localStripY: number,
    stripHeight: number,
  ): Readonly<{
    compositedStripRgba: Uint8Array;
    overlayStripRgba: Uint8Array;
    opaqueOverlayEligible: boolean;
    outsideFeatherMaxDelta: number;
    changedPixels: number;
  }>;
}

/**
 * Separable clamped-Catmull-Rom strip compositor for full-resolution Keep and screen-stage previews.
 * Evaluates vertical cubic weights once per row at working width `requestWidth`, skips inactive (`weight === 0`)
 * pixels in O(1), transfers structure-gated subpixel colour detail, and guarantees `outsideFeatherMaxDelta === 0`.
 */
export function createWholePhotoStripCompositor(
  changePlan: WholePhotoChangePlan,
  workingSourceRgba: Uint8Array,
  workingCandidateRgba: Uint8Array,
  targetBounds?: AreaEditRect,
): WholePhotoStripCompositor {
  const { requestWidth, requestHeight, documentWidth, documentHeight, changeWeights, detailWeights } = changePlan;
  const bounds: AreaEditRect = targetBounds ?? changePlan.activeDocumentBounds ?? {
    x: 0,
    y: 0,
    width: documentWidth,
    height: documentHeight,
  };

  const count = requestWidth * requestHeight;
  const candPremulR = new Float32Array(count);
  const candPremulG = new Float32Array(count);
  const candPremulB = new Float32Array(count);
  const candAlpha = new Float32Array(count);
  const sourceR = new Float32Array(count);
  const sourceG = new Float32Array(count);
  const sourceB = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const idx = i * 4;
    const ca = workingCandidateRgba[idx + 3]! / 255;
    candPremulR[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx]!]! * ca;
    candPremulG[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx + 1]!]! * ca;
    candPremulB[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx + 2]!]! * ca;
    candAlpha[i] = ca;
    sourceR[i] = SRGB8_TO_LINEAR[workingSourceRgba[idx]!]!;
    sourceG[i] = SRGB8_TO_LINEAR[workingSourceRgba[idx + 1]!]!;
    sourceB[i] = SRGB8_TO_LINEAR[workingSourceRgba[idx + 2]!]!;
  }

  // Precompute horizontal bilinear & clamped-Catmull-Rom lookup tables across `bounds.width`.
  const outW = bounds.width;
  const bx0Arr = new Int32Array(outW);
  const bx1Arr = new Int32Array(outW);
  const btxArr = new Float32Array(outW);
  const cxIdx = new Int32Array(outW * 4);
  const cxW = new Float32Array(outW * 4);
  const invDocScaleX = requestWidth / documentWidth;
  const invDocScaleY = requestHeight / documentHeight;

  for (let col = 0; col < outW; col += 1) {
    const docX = bounds.x + col;
    const u = (docX + 0.5) * invDocScaleX - 0.5;
    const clampedU = Math.max(0, Math.min(requestWidth - 1, u));
    const bx0 = Math.floor(clampedU);
    bx0Arr[col] = bx0;
    bx1Arr[col] = Math.min(requestWidth - 1, bx0 + 1);
    btxArr[col] = clampedU - bx0;

    const ix = Math.floor(u);
    const tx = u - ix;
    const [w0, w1, w2, w3] = catmullRomWeights(tx);
    const base = col * 4;
    cxIdx[base] = Math.max(0, Math.min(requestWidth - 1, ix - 1));
    cxIdx[base + 1] = Math.max(0, Math.min(requestWidth - 1, ix));
    cxIdx[base + 2] = Math.max(0, Math.min(requestWidth - 1, ix + 1));
    cxIdx[base + 3] = Math.max(0, Math.min(requestWidth - 1, ix + 2));
    cxW[base] = w0;
    cxW[base + 1] = w1;
    cxW[base + 2] = w2;
    cxW[base + 3] = w3;
  }

  const vertR = new Float32Array(requestWidth);
  const vertG = new Float32Array(requestWidth);
  const vertB = new Float32Array(requestWidth);
  const vertA = new Float32Array(requestWidth);
  const vertSrcR = new Float32Array(requestWidth);
  const vertSrcG = new Float32Array(requestWidth);
  const vertSrcB = new Float32Array(requestWidth);
  const vertMask = new Float32Array(requestWidth);
  const vertDetail = new Float32Array(requestWidth);

  return {
    compositeStrip(originalStripRgba, localStripY, stripHeight) {
      const stripPixels = outW * stripHeight;
      const compositedStripRgba = new Uint8Array(stripPixels * 4);
      const overlayStripRgba = new Uint8Array(stripPixels * 4);
      let opaqueOverlayEligible = true;
      let changedPixels = 0;

      for (let row = 0; row < stripHeight; row += 1) {
        const docY = bounds.y + localStripY + row;
        const v = (docY + 0.5) * invDocScaleY - 0.5;
        const clampedV = Math.max(0, Math.min(requestHeight - 1, v));
        const by0 = Math.floor(clampedV);
        const by1 = Math.min(requestHeight - 1, by0 + 1);
        const bty = clampedV - by0;
        const invBty = 1 - bty;
        const bRow0 = by0 * requestWidth;
        const bRow1 = by1 * requestWidth;

        let rowHasActive = false;
        let rowHasDetail = false;
        for (let wx = 0; wx < requestWidth; wx += 1) {
          const mw = changeWeights[bRow0 + wx]! * invBty + changeWeights[bRow1 + wx]! * bty;
          vertMask[wx] = mw;
          if (mw > MASK_EPSILON) rowHasActive = true;
          const dw = detailWeights[bRow0 + wx]! * invBty + detailWeights[bRow1 + wx]! * bty;
          vertDetail[wx] = dw;
          if (dw > 0.01) rowHasDetail = true;
        }

        const rowByteBase = row * outW * 4;
        if (!rowHasActive) {
          compositedStripRgba.set(originalStripRgba.subarray(rowByteBase, rowByteBase + outW * 4), rowByteBase);
          continue;
        }

        const iy = Math.floor(v);
        const ty = v - iy;
        const [wy0, wy1, wy2, wy3] = catmullRomWeights(ty);
        const r0 = Math.max(0, Math.min(requestHeight - 1, iy - 1)) * requestWidth;
        const r1 = Math.max(0, Math.min(requestHeight - 1, iy)) * requestWidth;
        const r2 = Math.max(0, Math.min(requestHeight - 1, iy + 1)) * requestWidth;
        const r3 = Math.max(0, Math.min(requestHeight - 1, iy + 2)) * requestWidth;

        for (let wx = 0; wx < requestWidth; wx += 1) {
          const i0 = r0 + wx;
          const i1 = r1 + wx;
          const i2 = r2 + wx;
          const i3 = r3 + wx;

          let v0 = candPremulR[i0]!; let v1 = candPremulR[i1]!; let v2 = candPremulR[i2]!; let v3 = candPremulR[i3]!;
          let raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
          let lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          let hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          vertR[wx] = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = candPremulG[i0]!; v1 = candPremulG[i1]!; v2 = candPremulG[i2]!; v3 = candPremulG[i3]!;
          raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          vertG[wx] = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = candPremulB[i0]!; v1 = candPremulB[i1]!; v2 = candPremulB[i2]!; v3 = candPremulB[i3]!;
          raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          vertB[wx] = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = candAlpha[i0]!; v1 = candAlpha[i1]!; v2 = candAlpha[i2]!; v3 = candAlpha[i3]!;
          raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          vertA[wx] = raw < lo ? lo : raw > hi ? hi : raw;
        }
        if (rowHasDetail) {
          for (let wx = 0; wx < requestWidth; wx += 1) {
            const i0 = r0 + wx;
            const i1 = r1 + wx;
            const i2 = r2 + wx;
            const i3 = r3 + wx;

            let v0 = sourceR[i0]!; let v1 = sourceR[i1]!; let v2 = sourceR[i2]!; let v3 = sourceR[i3]!;
            let raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
            let lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
            let hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
            vertSrcR[wx] = raw < lo ? lo : raw > hi ? hi : raw;

            v0 = sourceG[i0]!; v1 = sourceG[i1]!; v2 = sourceG[i2]!; v3 = sourceG[i3]!;
            raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
            lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
            hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
            vertSrcG[wx] = raw < lo ? lo : raw > hi ? hi : raw;

            v0 = sourceB[i0]!; v1 = sourceB[i1]!; v2 = sourceB[i2]!; v3 = sourceB[i3]!;
            raw = v0 * wy0 + v1 * wy1 + v2 * wy2 + v3 * wy3;
            lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
            hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
            vertSrcB[wx] = raw < lo ? lo : raw > hi ? hi : raw;
          }
        }

        for (let col = 0; col < outW; col += 1) {
          const pxIdx = rowByteBase + col * 4;
          const origR = originalStripRgba[pxIdx]!;
          const origG = originalStripRgba[pxIdx + 1]!;
          const origB = originalStripRgba[pxIdx + 2]!;
          const origA = originalStripRgba[pxIdx + 3]!;

          const bx0 = bx0Arr[col]!;
          const bx1 = bx1Arr[col]!;
          const btx = btxArr[col]!;
          const rawW = vertMask[bx0]! * (1 - btx) + vertMask[bx1]! * btx;

          if (rawW <= MASK_EPSILON) {
            compositedStripRgba[pxIdx] = origR;
            compositedStripRgba[pxIdx + 1] = origG;
            compositedStripRgba[pxIdx + 2] = origB;
            compositedStripRgba[pxIdx + 3] = origA;
            continue;
          }

          const weight = rawW >= 1 - MASK_EPSILON ? 1 : rawW;
          const base = col * 4;
          const c0 = cxIdx[base]!;
          const c1 = cxIdx[base + 1]!;
          const c2 = cxIdx[base + 2]!;
          const c3 = cxIdx[base + 3]!;
          const cw0 = cxW[base]!;
          const cw1 = cxW[base + 1]!;
          const cw2 = cxW[base + 2]!;
          const cw3 = cxW[base + 3]!;

          let v0 = vertR[c0]!; let v1 = vertR[c1]!; let v2 = vertR[c2]!; let v3 = vertR[c3]!;
          let raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
          let lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          let hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          let cPremulR = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = vertG[c0]!; v1 = vertG[c1]!; v2 = vertG[c2]!; v3 = vertG[c3]!;
          raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          let cPremulG = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = vertB[c0]!; v1 = vertB[c1]!; v2 = vertB[c2]!; v3 = vertB[c3]!;
          raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          let cPremulB = raw < lo ? lo : raw > hi ? hi : raw;

          v0 = vertA[c0]!; v1 = vertA[c1]!; v2 = vertA[c2]!; v3 = vertA[c3]!;
          raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
          lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
          hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
          const clampedA = raw < lo ? lo : raw > hi ? hi : raw;
          const cAlpha = clampedA <= 0 ? 0 : clampedA >= 1 ? 1 : clampedA;

          if (rowHasDetail && cAlpha > 1e-5 && origA > 0) {
            const detailTau = vertDetail[bx0]! * (1 - btx) + vertDetail[bx1]! * btx;
            if (detailTau > 0.01) {
              // Transfer each native colour channel, so chromatic texture survives alongside luminance detail.
              v0 = vertSrcR[c0]!; v1 = vertSrcR[c1]!; v2 = vertSrcR[c2]!; v3 = vertSrcR[c3]!;
              raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
              lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
              hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
              const lowR = raw < lo ? lo : raw > hi ? hi : raw;

              v0 = vertSrcG[c0]!; v1 = vertSrcG[c1]!; v2 = vertSrcG[c2]!; v3 = vertSrcG[c3]!;
              raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
              lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
              hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
              const lowG = raw < lo ? lo : raw > hi ? hi : raw;

              v0 = vertSrcB[c0]!; v1 = vertSrcB[c1]!; v2 = vertSrcB[c2]!; v3 = vertSrcB[c3]!;
              raw = v0 * cw0 + v1 * cw1 + v2 * cw2 + v3 * cw3;
              lo = v0 < v1 ? v0 : v1; if (v2 < lo) lo = v2; if (v3 < lo) lo = v3;
              hi = v0 > v1 ? v0 : v1; if (v2 > hi) hi = v2; if (v3 > hi) hi = v3;
              const lowB = raw < lo ? lo : raw > hi ? hi : raw;

              cPremulR = Math.min(cAlpha, Math.max(0, cPremulR + (SRGB8_TO_LINEAR[origR]! - lowR) * detailTau * cAlpha));
              cPremulG = Math.min(cAlpha, Math.max(0, cPremulG + (SRGB8_TO_LINEAR[origG]! - lowG) * detailTau * cAlpha));
              cPremulB = Math.min(cAlpha, Math.max(0, cPremulB + (SRGB8_TO_LINEAR[origB]! - lowB) * detailTau * cAlpha));
            }
          }

          let outR = 0;
          let outG = 0;
          let outB = 0;
          let outA = 0;

          if (weight >= 1) {
            outA = Math.round(cAlpha * 255);
            if (outA > 0 && cAlpha > 1e-6) {
              const invA = 1 / cAlpha;
              outR = linearToSrgb8(cPremulR * invA);
              outG = linearToSrgb8(cPremulG * invA);
              outB = linearToSrgb8(cPremulB * invA);
            }
          } else {
            const invW = 1 - weight;
            const oAlpha = origA / 255;
            const blendA = invW * oAlpha + weight * cAlpha;
            outA = Math.round(Math.min(1, Math.max(0, blendA)) * 255);
            if (outA > 0 && blendA > 1e-6) {
              const oPremulR = SRGB8_TO_LINEAR[origR]! * oAlpha;
              const oPremulG = SRGB8_TO_LINEAR[origG]! * oAlpha;
              const oPremulB = SRGB8_TO_LINEAR[origB]! * oAlpha;
              const invBlendA = 1 / blendA;
              outR = linearToSrgb8((invW * oPremulR + weight * cPremulR) * invBlendA);
              outG = linearToSrgb8((invW * oPremulG + weight * cPremulG) * invBlendA);
              outB = linearToSrgb8((invW * oPremulB + weight * cPremulB) * invBlendA);
            }
          }

          compositedStripRgba[pxIdx] = outR;
          compositedStripRgba[pxIdx + 1] = outG;
          compositedStripRgba[pxIdx + 2] = outB;
          compositedStripRgba[pxIdx + 3] = outA;

          if (origA !== 255 || outA !== 255) {
            opaqueOverlayEligible = false;
          } else {
            overlayStripRgba[pxIdx] = outR;
            overlayStripRgba[pxIdx + 1] = outG;
            overlayStripRgba[pxIdx + 2] = outB;
            overlayStripRgba[pxIdx + 3] = 255;
          }

          if (outR !== origR || outG !== origG || outB !== origB || outA !== origA) {
            changedPixels += 1;
          }
        }
      }

      // Every pixel with `rawW <= MASK_EPSILON` was copied verbatim into `compositedStripRgba`
      // and left zeroed in freshly allocated `overlayStripRgba`, so outside-feather delta is 0 by construction.
      return {
        compositedStripRgba,
        overlayStripRgba,
        opaqueOverlayEligible,
        outsideFeatherMaxDelta: 0,
        changedPixels,
      };
    },
  };
}

/**
 * Synchronous full-buffer composition helper for unit tests and screen-stage previews (`<= 1600px`).
 * Returns a tight-bounds sparse `overlay` when all active pixels are opaque, or a full-frame `replacement` when alpha changes.
 */
export function compositeWholePhotoFullBuffer(
  originalFullRgba: Uint8Array,
  workingSourceRgba: Uint8Array,
  workingCandidateRgba: Uint8Array,
  documentWidth: number,
  documentHeight: number,
  requestWidth: number,
  requestHeight: number,
): CompositeWholePhotoResult | null {
  if (
    originalFullRgba.byteLength !== documentWidth * documentHeight * 4
    || workingSourceRgba.byteLength !== requestWidth * requestHeight * 4
    || workingCandidateRgba.byteLength !== requestWidth * requestHeight * 4
  ) {
    return null;
  }
  const changePlan = buildWholePhotoChangePlan(
    workingSourceRgba,
    workingCandidateRgba,
    requestWidth,
    requestHeight,
    documentWidth,
    documentHeight,
  );
  if (!changePlan.activeDocumentBounds) {
    return null;
  }

  const fullBounds: AreaEditRect = { x: 0, y: 0, width: documentWidth, height: documentHeight };
  const activeBounds = changePlan.activeDocumentBounds;

  // Slice active bounds from `originalFullRgba` first.
  const activeOriginal = new Uint8Array(activeBounds.width * activeBounds.height * 4);
  for (let row = 0; row < activeBounds.height; row += 1) {
    const srcStart = ((activeBounds.y + row) * documentWidth + activeBounds.x) * 4;
    activeOriginal.set(
      originalFullRgba.subarray(srcStart, srcStart + activeBounds.width * 4),
      row * activeBounds.width * 4,
    );
  }

  const compositor = createWholePhotoStripCompositor(changePlan, workingSourceRgba, workingCandidateRgba, activeBounds);
  const strip = compositor.compositeStrip(activeOriginal, 0, activeBounds.height);

  if (strip.opaqueOverlayEligible && strip.changedPixels > 0) {
    const isSubDocumentPatch = activeBounds.width < documentWidth || activeBounds.height < documentHeight;
    let hasTransparentPixel = false;
    if (!isSubDocumentPatch) {
      for (let i = 3; i < strip.overlayStripRgba.length; i += 4) {
        if (strip.overlayStripRgba[i] === 0) {
          hasTransparentPixel = true;
          break;
        }
      }
    }
    if (isSubDocumentPatch || hasTransparentPixel) {
      return Object.freeze({
        bounds: activeBounds,
        rgba: strip.overlayStripRgba,
        form: 'overlay',
        outsideFeatherMaxDelta: strip.outsideFeatherMaxDelta,
        changedPixels: strip.changedPixels,
      });
    }
  }

  const fullOutput = originalFullRgba.slice();
  for (let row = 0; row < activeBounds.height; row += 1) {
    const dstStart = ((activeBounds.y + row) * documentWidth + activeBounds.x) * 4;
    const srcStart = row * activeBounds.width * 4;
    fullOutput.set(strip.compositedStripRgba.subarray(srcStart, srcStart + activeBounds.width * 4), dstStart);
  }

  return Object.freeze({
    bounds: fullBounds,
    rgba: fullOutput,
    form: 'replacement',
    outsideFeatherMaxDelta: strip.outsideFeatherMaxDelta,
    changedPixels: strip.changedPixels,
  });
}

/** Composites onto a screen-stage (`<= 1600px`) preview buffer and returns the reusable working-grid change plan. */
export function renderScaledPreviewWithPlan(
  previewBaseRgba: Uint8Array,
  previewWidth: number,
  previewHeight: number,
  workingSourceRgba: Uint8Array,
  workingCandidateRgba: Uint8Array,
  requestWidth: number,
  requestHeight: number,
  overlay = false,
  protectedAlpha?: Uint8Array,
): Readonly<{ previewRgba: Uint8Array; changePlan: WholePhotoChangePlan }> | null {
  if (
    previewBaseRgba.byteLength !== previewWidth * previewHeight * 4
    || workingSourceRgba.byteLength !== requestWidth * requestHeight * 4
    || workingCandidateRgba.byteLength !== requestWidth * requestHeight * 4
    || (protectedAlpha && protectedAlpha.length !== previewWidth * previewHeight)
  ) {
    return null;
  }
  const changePlan = buildWholePhotoChangePlan(
    workingSourceRgba,
    workingCandidateRgba,
    requestWidth,
    requestHeight,
    previewWidth,
    previewHeight,
  );
  if (!changePlan.activeDocumentBounds) {
    return Object.freeze({ previewRgba: overlay ? new Uint8Array(previewBaseRgba.length) : previewBaseRgba.slice(), changePlan });
  }
  const fullPreviewBounds: AreaEditRect = { x: 0, y: 0, width: previewWidth, height: previewHeight };
  const compositor = createWholePhotoStripCompositor(
    changePlan,
    workingSourceRgba,
    workingCandidateRgba,
    fullPreviewBounds,
  );
  const strip = compositor.compositeStrip(previewBaseRgba, 0, previewHeight);
  // Transparent unchanged pixels reveal the native canvas detail behind the bounded draft.
  const transparent = overlay && strip.opaqueOverlayEligible;
  const previewRgba = transparent ? strip.overlayStripRgba : strip.compositedStripRgba;
  if (protectedAlpha) {
    for (let i = 0; i < protectedAlpha.length; i += 1) {
      if (!protectedAlpha[i]) continue;
      const offset = i * 4;
      if (transparent) {
        previewRgba.fill(0, offset, offset + 4);
        continue;
      }
      previewRgba[offset] = previewBaseRgba[offset]!;
      previewRgba[offset + 1] = previewBaseRgba[offset + 1]!;
      previewRgba[offset + 2] = previewBaseRgba[offset + 2]!;
      previewRgba[offset + 3] = previewBaseRgba[offset + 3]!;
    }
  }
  return Object.freeze({ previewRgba, changePlan });
}

/** Composites onto a screen-stage (`<= 1600px`) preview buffer so the live canvas draft matches full-res Keep semantics. */
export function renderScaledPreviewRgba(
  previewBaseRgba: Uint8Array,
  previewWidth: number,
  previewHeight: number,
  workingSourceRgba: Uint8Array,
  workingCandidateRgba: Uint8Array,
  requestWidth: number,
  requestHeight: number,
): Uint8Array | null {
  return renderScaledPreviewWithPlan(
    previewBaseRgba,
    previewWidth,
    previewHeight,
    workingSourceRgba,
    workingCandidateRgba,
    requestWidth,
    requestHeight,
  )?.previewRgba ?? null;
}

// ── 6. Approved-area mask and Keep verification ────────────────────────────────────────

/**
 * Resamples an approved permission mask (alpha8 or RGBA) from `srcWidth × srcHeight` to
 * `dstWidth × dstHeight` via exact nearest-neighbor pixel-center mapping.
 * Never dilates, never blurs outward, and never re-derives permission from pixel differences.
 */
export function resamplePermissionMaskAlpha8(
  mask: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Uint8Array {
  const srcCount = srcWidth * srcHeight;
  const isRgba = mask.length === srcCount * 4;
  if (
    !Number.isSafeInteger(srcWidth)
    || !Number.isSafeInteger(srcHeight)
    || !Number.isSafeInteger(dstWidth)
    || !Number.isSafeInteger(dstHeight)
    || srcWidth <= 0
    || srcHeight <= 0
    || dstWidth <= 0
    || dstHeight <= 0
    || (!isRgba && mask.length !== srcCount)
  ) {
    throw new RangeError('Permission mask resample inputs do not match their declared dimensions.');
  }
  const dstCount = dstWidth * dstHeight;
  const out = new Uint8Array(dstCount);
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    for (let i = 0; i < dstCount; i += 1) {
      const alpha = isRgba ? mask[i * 4 + 3]! : mask[i]!;
      if (alpha > 0) out[i] = 255;
    }
    return out;
  }
  const xMap = new Int32Array(dstWidth);
  for (let dx = 0; dx < dstWidth; dx += 1) {
    xMap[dx] = Math.min(srcWidth - 1, Math.floor(((dx + 0.5) * srcWidth) / dstWidth));
  }
  for (let dy = 0; dy < dstHeight; dy += 1) {
    const sy = Math.min(srcHeight - 1, Math.floor(((dy + 0.5) * srcHeight) / dstHeight));
    const srcRow = sy * srcWidth;
    const dstRow = dy * dstWidth;
    for (let dx = 0; dx < dstWidth; dx += 1) {
      const sIdx = srcRow + xMap[dx]!;
      const alpha = isRgba ? mask[sIdx * 4 + 3]! : mask[sIdx]!;
      if (alpha > 0) out[dstRow + dx] = 255;
    }
  }
  return out;
}

function measurePermissionMaskBounds(maskAlpha8: Uint8Array, width: number, height: number): AreaEditRect | null {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (maskAlpha8[row + x]! > 0) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  if (maxX < minX || maxY < minY) return null;
  return Object.freeze({ x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 });
}

function computeWorkingDetailWeights(
  workingSourceRgba: Uint8Array,
  workingCandidateRgba: Uint8Array,
  requestWidth: number,
  requestHeight: number,
): Float32Array {
  const count = requestWidth * requestHeight;
  const rawMaxDiff = new Float32Array(count);
  const signedR = new Float32Array(count);
  const signedG = new Float32Array(count);
  const signedB = new Float32Array(count);
  const signedA = new Float32Array(count);
  const srcPercepY = new Float32Array(count);
  const candPercepY = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const idx = i * 4;
    const sr = workingSourceRgba[idx]!;
    const sg = workingSourceRgba[idx + 1]!;
    const sb = workingSourceRgba[idx + 2]!;
    const sa = workingSourceRgba[idx + 3]!;
    const cr = workingCandidateRgba[idx]!;
    const cg = workingCandidateRgba[idx + 1]!;
    const cb = workingCandidateRgba[idx + 2]!;
    const ca = workingCandidateRgba[idx + 3]!;
    const dr = cr - sr;
    const dg = cg - sg;
    const db = cb - sb;
    const da = ca - sa;
    rawMaxDiff[i] = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db), Math.abs(da)) / 255;
    signedR[i] = dr / 255;
    signedG[i] = dg / 255;
    signedB[i] = db / 255;
    signedA[i] = da / 255;
    srcPercepY[i] = Math.sqrt(Math.max(0, 0.2126 * SRGB8_TO_LINEAR[sr]! + 0.7152 * SRGB8_TO_LINEAR[sg]! + 0.0722 * SRGB8_TO_LINEAR[sb]!));
    candPercepY[i] = Math.sqrt(Math.max(0, 0.2126 * SRGB8_TO_LINEAR[cr]! + 0.7152 * SRGB8_TO_LINEAR[cg]! + 0.0722 * SRGB8_TO_LINEAR[cb]!));
  }

  const meanSignedR = boxMean3x3(signedR, requestWidth, requestHeight);
  const meanSignedG = boxMean3x3(signedG, requestWidth, requestHeight);
  const meanSignedB = boxMean3x3(signedB, requestWidth, requestHeight);
  const srcMeanY = boxMean3x3(srcPercepY, requestWidth, requestHeight);
  const candMeanY = boxMean3x3(candPercepY, requestWidth, requestHeight);
  const srcHigh = new Float32Array(count);
  const candHigh = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    srcHigh[i] = srcPercepY[i]! - srcMeanY[i]!;
    candHigh[i] = candPercepY[i]! - candMeanY[i]!;
  }

  const rawDetail = new Float32Array(count);
  for (let y = 0; y < requestHeight; y += 1) {
    const row = y * requestWidth;
    for (let x = 0; x < requestWidth; x += 1) {
      const idx = row + x;
      if (rawMaxDiff[idx]! === 0) continue;
      let vS = 0;
      let vC = 0;
      let cov = 0;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy < 0 ? 0 : y + dy >= requestHeight ? requestHeight - 1 : y + dy;
        const nRow = ny * requestWidth;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx < 0 ? 0 : x + dx >= requestWidth ? requestWidth - 1 : x + dx;
          const hs = srcHigh[nRow + nx]!;
          const hc = candHigh[nRow + nx]!;
          vS += hs * hs;
          vC += hc * hc;
          cov += hs * hc;
        }
      }
      const toneDelta = Math.abs(candMeanY[idx]! - srcMeanY[idx]!);
      const rawDelta = rawMaxDiff[idx]!;
      if (vS < 1e-4 && vC < 1e-4) {
        rawDetail[idx] = (1 - smoothstep(0.08, 0.25, rawDelta)) * (1 - smoothstep(0.18, 0.4, toneDelta));
      } else {
        const corr = cov > 0 ? cov / (Math.sqrt(vS * vC) + 1e-5) : 0;
        const ampRatio = Math.min(1, Math.sqrt((vC + 1e-6) / (vS + 1e-6)));
        rawDetail[idx] = smoothstep(0.45, 0.85, corr)
          * smoothstep(0.35, 0.8, ampRatio)
          * (1 - smoothstep(0.35, 0.7, toneDelta));
      }
    }
  }
  const detailWeights = boxMean3x3(rawDetail, requestWidth, requestHeight);
  for (let i = 0; i < count; i += 1) {
    if (
      signedA[i] === 0
      && Math.max(
        Math.abs(signedR[i]! - meanSignedR[i]!),
        Math.abs(signedG[i]! - meanSignedG[i]!),
        Math.abs(signedB[i]! - meanSignedB[i]!),
      ) < 1.5 / 255
    ) {
      detailWeights[i] = 1;
    }
  }
  return detailWeights;
}

export interface VerifyKeepCommittedPixelsInput {
  readonly originalRgba?: Uint8Array | null;
  readonly committedRgba: Uint8Array;
  readonly form: 'overlay' | 'replacement';
  readonly bounds: AreaEditRect;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly documentPermissionMaskAlpha8: Uint8Array;
}

export interface VerifyKeepCommittedPixelsResult {
  readonly ok: boolean;
  readonly outsideChangedPixels: number;
  readonly outsideMaxDelta: number;
  readonly reason?: string;
}

/**
 * Independent pre-commit Keep guard: verifies on the exact pixels Keep is about to write
 * that nothing outside `documentPermissionMaskAlpha8` can differ from the document's current pixels.
 */
export function verifyKeepCommittedPixels(input: VerifyKeepCommittedPixelsInput): VerifyKeepCommittedPixelsResult {
  const {
    originalRgba,
    committedRgba,
    form,
    bounds,
    documentWidth,
    documentHeight,
    documentPermissionMaskAlpha8,
  } = input;
  const docCount = documentWidth * documentHeight;
  if (
    documentPermissionMaskAlpha8.length !== docCount
    || bounds.x < 0
    || bounds.y < 0
    || bounds.width < 1
    || bounds.height < 1
    || bounds.x + bounds.width > documentWidth
    || bounds.y + bounds.height > documentHeight
    || committedRgba.byteLength !== bounds.width * bounds.height * 4
  ) {
    return Object.freeze({ ok: false, outsideChangedPixels: 1, outsideMaxDelta: 255, reason: PIXEL_LOCK_COPY.keepOutsideViolation });
  }
  if (form === 'replacement' && (!originalRgba || originalRgba.byteLength !== bounds.width * bounds.height * 4)) {
    return Object.freeze({ ok: false, outsideChangedPixels: 1, outsideMaxDelta: 255, reason: PIXEL_LOCK_COPY.keepOutsideViolation });
  }

  let outsideChangedPixels = 0;
  let outsideMaxDelta = 0;
  for (let row = 0; row < bounds.height; row += 1) {
    const docRow = (bounds.y + row) * documentWidth + bounds.x;
    const localRowBase = row * bounds.width * 4;
    for (let col = 0; col < bounds.width; col += 1) {
      if (documentPermissionMaskAlpha8[docRow + col]! !== 0) continue;
      const pxIdx = localRowBase + col * 4;
      if (form === 'overlay') {
        const d = Math.max(
          committedRgba[pxIdx]!,
          committedRgba[pxIdx + 1]!,
          committedRgba[pxIdx + 2]!,
          committedRgba[pxIdx + 3]!,
        );
        if (d > 0) {
          outsideChangedPixels += 1;
          if (d > outsideMaxDelta) outsideMaxDelta = d;
        }
      } else {
        const d = Math.max(
          Math.abs(committedRgba[pxIdx]! - originalRgba![pxIdx]!),
          Math.abs(committedRgba[pxIdx + 1]! - originalRgba![pxIdx + 1]!),
          Math.abs(committedRgba[pxIdx + 2]! - originalRgba![pxIdx + 2]!),
          Math.abs(committedRgba[pxIdx + 3]! - originalRgba![pxIdx + 3]!),
        );
        if (d > 0) {
          outsideChangedPixels += 1;
          if (d > outsideMaxDelta) outsideMaxDelta = d;
        }
      }
    }
  }

  if (outsideChangedPixels > 0 || outsideMaxDelta > 0) {
    return Object.freeze({
      ok: false,
      outsideChangedPixels,
      outsideMaxDelta,
      reason: PIXEL_LOCK_COPY.keepOutsideViolation,
    });
  }
  return Object.freeze({ ok: true, outsideChangedPixels: 0, outsideMaxDelta: 0 });
}

// ── 7. Locked-area compositing ────────────────────────────────────────

interface LockedRegionStripCompositorInput {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly requestWidth: number;
  readonly requestHeight: number;
  readonly workingSourceRgba: Uint8Array;
  readonly workingCandidateRgba: Uint8Array;
  readonly documentPermissionMaskAlpha8: Uint8Array;
  readonly bounds: AreaEditRect;
  readonly inwardFeatherPx: number;
}

function createLockedRegionStripCompositor(input: LockedRegionStripCompositorInput): WholePhotoStripCompositor {
  const {
    documentWidth,
    documentHeight,
    requestWidth,
    requestHeight,
    workingSourceRgba,
    workingCandidateRgba,
    documentPermissionMaskAlpha8,
    bounds,
    inwardFeatherPx,
  } = input;

  const detailWeights = computeWorkingDetailWeights(
    workingSourceRgba,
    workingCandidateRgba,
    requestWidth,
    requestHeight,
  );
  const count = requestWidth * requestHeight;
  const candPremulR = new Float32Array(count);
  const candPremulG = new Float32Array(count);
  const candPremulB = new Float32Array(count);
  const candAlpha = new Float32Array(count);
  const sourceChannels = [new Float32Array(count), new Float32Array(count), new Float32Array(count)];

  for (let i = 0; i < count; i += 1) {
    const idx = i * 4;
    const ca = workingCandidateRgba[idx + 3]! / 255;
    candPremulR[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx]!]! * ca;
    candPremulG[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx + 1]!]! * ca;
    candPremulB[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx + 2]!]! * ca;
    candAlpha[i] = ca;
    for (let channel = 0; channel < 3; channel += 1) {
      sourceChannels[channel]![i] = SRGB8_TO_LINEAR[workingSourceRgba[idx + channel]!]!;
    }
  }

  const outW = bounds.width;
  const bx0Arr = new Int32Array(outW);
  const bx1Arr = new Int32Array(outW);
  const btxArr = new Float32Array(outW);
  const cxIdx = new Int32Array(outW * 4);
  const cxW = new Float32Array(outW * 4);
  const invDocScaleX = requestWidth / documentWidth;
  const invDocScaleY = requestHeight / documentHeight;

  for (let col = 0; col < outW; col += 1) {
    const docX = bounds.x + col;
    const u = (docX + 0.5) * invDocScaleX - 0.5;
    const clampedU = Math.max(0, Math.min(requestWidth - 1, u));
    const bx0 = Math.floor(clampedU);
    bx0Arr[col] = bx0;
    bx1Arr[col] = Math.min(requestWidth - 1, bx0 + 1);
    btxArr[col] = clampedU - bx0;

    const ix = Math.floor(u);
    const tx = u - ix;
    const [w0, w1, w2, w3] = catmullRomWeights(tx);
    const base = col * 4;
    cxIdx[base] = Math.max(0, Math.min(requestWidth - 1, ix - 1));
    cxIdx[base + 1] = Math.max(0, Math.min(requestWidth - 1, ix));
    cxIdx[base + 2] = Math.max(0, Math.min(requestWidth - 1, ix + 1));
    cxIdx[base + 3] = Math.max(0, Math.min(requestWidth - 1, ix + 2));
    cxW[base] = w0;
    cxW[base + 1] = w1;
    cxW[base + 2] = w2;
    cxW[base + 3] = w3;
  }

  const vertR = new Float32Array(requestWidth);
  const vertG = new Float32Array(requestWidth);
  const vertB = new Float32Array(requestWidth);
  const vertA = new Float32Array(requestWidth);
  const vertSource = [new Float32Array(requestWidth), new Float32Array(requestWidth), new Float32Array(requestWidth)];
  const vertDetail = new Float32Array(requestWidth);

  const clampCubicSample = (
    arr: Float32Array,
    i0: number,
    i1: number,
    i2: number,
    i3: number,
    w0: number,
    w1: number,
    w2: number,
    w3: number,
  ): number => {
    const v0 = arr[i0]!;
    const v1 = arr[i1]!;
    const v2 = arr[i2]!;
    const v3 = arr[i3]!;
    const raw = v0 * w0 + v1 * w1 + v2 * w2 + v3 * w3;
    const lo = Math.min(v0, v1, v2, v3);
    const hi = Math.max(v0, v1, v2, v3);
    return raw < lo ? lo : raw > hi ? hi : raw;
  };

  return {
    compositeStrip(originalStripRgba, localStripY, stripHeight) {
      const stripPixels = outW * stripHeight;
      const compositedStripRgba = new Uint8Array(stripPixels * 4);
      const overlayStripRgba = new Uint8Array(stripPixels * 4);
      let opaqueOverlayEligible = true;
      let outsideFeatherMaxDelta = 0;
      let changedPixels = 0;

      for (let row = 0; row < stripHeight; row += 1) {
        const docY = bounds.y + localStripY + row;
        const docRowBase = docY * documentWidth + bounds.x;
        const rowByteBase = row * outW * 4;

        let rowHasEditable = false;
        for (let col = 0; col < outW; col += 1) {
          if (documentPermissionMaskAlpha8[docRowBase + col]! > 0) {
            rowHasEditable = true;
            break;
          }
        }
        if (!rowHasEditable) {
          compositedStripRgba.set(originalStripRgba.subarray(rowByteBase, rowByteBase + outW * 4), rowByteBase);
          continue;
        }

        const v = (docY + 0.5) * invDocScaleY - 0.5;
        const clampedV = Math.max(0, Math.min(requestHeight - 1, v));
        const by0 = Math.floor(clampedV);
        const by1 = Math.min(requestHeight - 1, by0 + 1);
        const bty = clampedV - by0;
        const bRow0 = by0 * requestWidth;
        const bRow1 = by1 * requestWidth;

        const iy = Math.floor(v);
        const ty = v - iy;
        const [wy0, wy1, wy2, wy3] = catmullRomWeights(ty);
        const r0 = Math.max(0, Math.min(requestHeight - 1, iy - 1)) * requestWidth;
        const r1 = Math.max(0, Math.min(requestHeight - 1, iy)) * requestWidth;
        const r2 = Math.max(0, Math.min(requestHeight - 1, iy + 1)) * requestWidth;
        const r3 = Math.max(0, Math.min(requestHeight - 1, iy + 2)) * requestWidth;

        for (let wx = 0; wx < requestWidth; wx += 1) {
          vertDetail[wx] = detailWeights[bRow0 + wx]! * (1 - bty) + detailWeights[bRow1 + wx]! * bty;
          vertR[wx] = clampCubicSample(candPremulR, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertG[wx] = clampCubicSample(candPremulG, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertB[wx] = clampCubicSample(candPremulB, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertA[wx] = clampCubicSample(candAlpha, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          for (let channel = 0; channel < 3; channel += 1) {
            vertSource[channel]![wx] = clampCubicSample(sourceChannels[channel]!, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          }
        }

        for (let col = 0; col < outW; col += 1) {
          const pxIdx = rowByteBase + col * 4;
          const origR = originalStripRgba[pxIdx]!;
          const origG = originalStripRgba[pxIdx + 1]!;
          const origB = originalStripRgba[pxIdx + 2]!;
          const origA = originalStripRgba[pxIdx + 3]!;
          const docX = bounds.x + col;

          // Exact permission check: strictly 0 outside the approved region, 2 px inward Euclidean feather inside.
          const weight = inwardFeatherWeightAt(
            documentPermissionMaskAlpha8,
            documentWidth,
            documentHeight,
            docX,
            docY,
            inwardFeatherPx,
          );
          if (weight <= 0) {
            compositedStripRgba[pxIdx] = origR;
            compositedStripRgba[pxIdx + 1] = origG;
            compositedStripRgba[pxIdx + 2] = origB;
            compositedStripRgba[pxIdx + 3] = origA;
            continue;
          }

          const base = col * 4;
          const c0 = cxIdx[base]!;
          const c1 = cxIdx[base + 1]!;
          const c2 = cxIdx[base + 2]!;
          const c3 = cxIdx[base + 3]!;
          const cw0 = cxW[base]!;
          const cw1 = cxW[base + 1]!;
          const cw2 = cxW[base + 2]!;
          const cw3 = cxW[base + 3]!;

          let cPremulR = clampCubicSample(vertR, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
          let cPremulG = clampCubicSample(vertG, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
          let cPremulB = clampCubicSample(vertB, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
          const cAlpha = Math.min(1, Math.max(0, clampCubicSample(vertA, c0, c1, c2, c3, cw0, cw1, cw2, cw3)));

          const bx0 = bx0Arr[col]!;
          const bx1 = bx1Arr[col]!;
          const btx = btxArr[col]!;
          const detailTau = vertDetail[bx0]! * (1 - btx) + vertDetail[bx1]! * btx;
          if (detailTau > 0.01 && cAlpha > 1e-5 && origA > 0) {
            const lowR = clampCubicSample(vertSource[0]!, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
            const lowG = clampCubicSample(vertSource[1]!, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
            const lowB = clampCubicSample(vertSource[2]!, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
            cPremulR = Math.min(cAlpha, Math.max(0, cPremulR + (SRGB8_TO_LINEAR[origR]! - lowR) * detailTau * cAlpha));
            cPremulG = Math.min(cAlpha, Math.max(0, cPremulG + (SRGB8_TO_LINEAR[origG]! - lowG) * detailTau * cAlpha));
            cPremulB = Math.min(cAlpha, Math.max(0, cPremulB + (SRGB8_TO_LINEAR[origB]! - lowB) * detailTau * cAlpha));
          }

          let outR = 0;
          let outG = 0;
          let outB = 0;
          let outA = 0;
          if (weight >= 1) {
            outA = Math.round(cAlpha * 255);
            if (outA > 0 && cAlpha > 1e-6) {
              const invA = 1 / cAlpha;
              outR = linearToSrgb8(cPremulR * invA);
              outG = linearToSrgb8(cPremulG * invA);
              outB = linearToSrgb8(cPremulB * invA);
            }
          } else {
            const invW = 1 - weight;
            const oAlpha = origA / 255;
            const blendA = invW * oAlpha + weight * cAlpha;
            outA = Math.round(Math.min(1, Math.max(0, blendA)) * 255);
            if (outA > 0 && blendA > 1e-6) {
              const oPremulR = SRGB8_TO_LINEAR[origR]! * oAlpha;
              const oPremulG = SRGB8_TO_LINEAR[origG]! * oAlpha;
              const oPremulB = SRGB8_TO_LINEAR[origB]! * oAlpha;
              const invBlendA = 1 / blendA;
              outR = linearToSrgb8((invW * oPremulR + weight * cPremulR) * invBlendA);
              outG = linearToSrgb8((invW * oPremulG + weight * cPremulG) * invBlendA);
              outB = linearToSrgb8((invW * oPremulB + weight * cPremulB) * invBlendA);
            }
          }

          compositedStripRgba[pxIdx] = outR;
          compositedStripRgba[pxIdx + 1] = outG;
          compositedStripRgba[pxIdx + 2] = outB;
          compositedStripRgba[pxIdx + 3] = outA;

          if (origA !== 255 || outA !== 255) {
            opaqueOverlayEligible = false;
          } else {
            overlayStripRgba[pxIdx] = outR;
            overlayStripRgba[pxIdx + 1] = outG;
            overlayStripRgba[pxIdx + 2] = outB;
            overlayStripRgba[pxIdx + 3] = 255;
          }

          if (outR !== origR || outG !== origG || outB !== origB || outA !== origA) {
            changedPixels += 1;
          }
        }

        // Verify bit-exact zero delta outside the approved document permission mask on this row.
        for (let col = 0; col < outW; col += 1) {
          if (documentPermissionMaskAlpha8[docRowBase + col]! !== 0) continue;
          const pxIdx = rowByteBase + col * 4;
          for (let c = 0; c < 4; c += 1) {
            const delta = Math.abs(compositedStripRgba[pxIdx + c]! - originalStripRgba[pxIdx + c]!);
            if (delta > outsideFeatherMaxDelta) outsideFeatherMaxDelta = delta;
          }
          if (overlayStripRgba[pxIdx + 3]! > outsideFeatherMaxDelta) {
            outsideFeatherMaxDelta = overlayStripRgba[pxIdx + 3]!;
          }
        }
      }

      return {
        compositedStripRgba,
        overlayStripRgba,
        opaqueOverlayEligible,
        outsideFeatherMaxDelta,
        changedPixels,
      };
    },
  };
}

/**
 * Full-buffer locked-region Keep compositor: applies a working-resolution candidate to the full-resolution
 * document strictly inside `documentPermissionMaskAlpha8` with a 2 px inward Euclidean feather, never
 * deriving permission from pixel differences.
 */
export function compositeLockedRegionFullBuffer(
  originalFullRgba: Uint8Array,
  workingSourceRgba: Uint8Array,
  workingCandidateRgba: Uint8Array,
  documentPermissionMaskAlpha8: Uint8Array,
  documentWidth: number,
  documentHeight: number,
  requestWidth: number,
  requestHeight: number,
  inwardFeatherPx: number = PIXEL_LOCK_INWARD_FEATHER_PX,
): CompositeWholePhotoResult | null {
  if (
    originalFullRgba.byteLength !== documentWidth * documentHeight * 4
    || workingSourceRgba.byteLength !== requestWidth * requestHeight * 4
    || workingCandidateRgba.byteLength !== requestWidth * requestHeight * 4
    || documentPermissionMaskAlpha8.byteLength !== documentWidth * documentHeight
  ) {
    return null;
  }
  const activeBounds = measurePermissionMaskBounds(documentPermissionMaskAlpha8, documentWidth, documentHeight);
  if (!activeBounds) return null;

  const activeOriginal = new Uint8Array(activeBounds.width * activeBounds.height * 4);
  for (let row = 0; row < activeBounds.height; row += 1) {
    const srcStart = ((activeBounds.y + row) * documentWidth + activeBounds.x) * 4;
    activeOriginal.set(
      originalFullRgba.subarray(srcStart, srcStart + activeBounds.width * 4),
      row * activeBounds.width * 4,
    );
  }

  const compositor = createLockedRegionStripCompositor({
    documentWidth,
    documentHeight,
    requestWidth,
    requestHeight,
    workingSourceRgba,
    workingCandidateRgba,
    documentPermissionMaskAlpha8,
    bounds: activeBounds,
    inwardFeatherPx,
  });
  const strip = compositor.compositeStrip(activeOriginal, 0, activeBounds.height);
  if (strip.outsideFeatherMaxDelta !== 0) return null;

  if (strip.opaqueOverlayEligible && strip.changedPixels > 0) {
    const isSubDocumentPatch = activeBounds.width < documentWidth || activeBounds.height < documentHeight;
    let hasTransparentPixel = false;
    if (!isSubDocumentPatch) {
      for (let i = 3; i < strip.overlayStripRgba.length; i += 4) {
        if (strip.overlayStripRgba[i] === 0) {
          hasTransparentPixel = true;
          break;
        }
      }
    }
    if (isSubDocumentPatch || hasTransparentPixel) {
      const check = verifyKeepCommittedPixels({
        committedRgba: strip.overlayStripRgba,
        form: 'overlay',
        bounds: activeBounds,
        documentWidth,
        documentHeight,
        documentPermissionMaskAlpha8,
      });
      if (!check.ok) return null;
      return Object.freeze({
        bounds: activeBounds,
        rgba: strip.overlayStripRgba,
        form: 'overlay',
        outsideFeatherMaxDelta: 0,
        changedPixels: strip.changedPixels,
      });
    }
  }

  const fullOutput = originalFullRgba.slice();
  for (let row = 0; row < activeBounds.height; row += 1) {
    const dstStart = ((activeBounds.y + row) * documentWidth + activeBounds.x) * 4;
    const srcStart = row * activeBounds.width * 4;
    fullOutput.set(strip.compositedStripRgba.subarray(srcStart, srcStart + activeBounds.width * 4), dstStart);
  }
  const fullBounds: AreaEditRect = { x: 0, y: 0, width: documentWidth, height: documentHeight };
  const check = verifyKeepCommittedPixels({
    originalRgba: originalFullRgba,
    committedRgba: fullOutput,
    form: 'replacement',
    bounds: fullBounds,
    documentWidth,
    documentHeight,
    documentPermissionMaskAlpha8,
  });
  if (!check.ok) return null;

  return Object.freeze({
    bounds: fullBounds,
    rgba: fullOutput,
    form: 'replacement',
    outsideFeatherMaxDelta: 0,
    changedPixels: strip.changedPixels,
  });
}

export interface CompositeLockedRegionStripsAsyncOptions {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly requestWidth: number;
  readonly requestHeight: number;
  readonly workingSourceRgba: Uint8Array;
  readonly workingCandidateRgba: Uint8Array;
  readonly documentPermissionMaskAlpha8: Uint8Array;
  readonly inwardFeatherPx?: number;
  readonly stripRows?: number;
  readonly readBoundsStrip: (bounds: AreaEditRect, localStripY: number, stripHeight: number) => Promise<Uint8Array>;
  readonly onProgress?: (completedStrips: number, totalStrips: number) => void;
  readonly signal?: AbortSignal;
}

/**
 * Streaming strip compositor for full-resolution locked-region Keep (scales cleanly to 12 MP+ documents).
 * Never derives permission from pixel differences; enforces the 2 px inward Euclidean feather at full
 * document resolution and independently verifies every committed pixel outside the permission mask.
 */
export async function compositeLockedRegionStripsAsync(
  options: CompositeLockedRegionStripsAsyncOptions,
): Promise<Readonly<CompositeWholePhotoResult & { readonly sparseOverlayVerified?: boolean }> | null> {
  const {
    documentWidth,
    documentHeight,
    requestWidth,
    requestHeight,
    workingSourceRgba,
    workingCandidateRgba,
    documentPermissionMaskAlpha8,
    readBoundsStrip,
    onProgress,
    signal,
  } = options;
  const inwardFeatherPx = options.inwardFeatherPx ?? PIXEL_LOCK_INWARD_FEATHER_PX;
  const stripRows = Math.max(16, Math.min(512, options.stripRows ?? 256));

  if (
    workingSourceRgba.byteLength !== requestWidth * requestHeight * 4
    || workingCandidateRgba.byteLength !== requestWidth * requestHeight * 4
    || documentPermissionMaskAlpha8.byteLength !== documentWidth * documentHeight
    || signal?.aborted
  ) {
    return null;
  }

  const activeBounds = measurePermissionMaskBounds(documentPermissionMaskAlpha8, documentWidth, documentHeight);
  if (!activeBounds) return null;

  const compositor = createLockedRegionStripCompositor({
    documentWidth,
    documentHeight,
    requestWidth,
    requestHeight,
    workingSourceRgba,
    workingCandidateRgba,
    documentPermissionMaskAlpha8,
    bounds: activeBounds,
    inwardFeatherPx,
  });

  const totalStrips = Math.ceil(activeBounds.height / stripRows);
  const overlayBytes = new Uint8Array(activeBounds.width * activeBounds.height * 4);
  let compositedBytes: Uint8Array | null = null;
  let opaqueOverlayEligible = true;
  let totalChangedPixels = 0;
  let hasTransparentOverlayPixel = activeBounds.width < documentWidth || activeBounds.height < documentHeight;

  for (let stripIndex = 0; stripIndex < totalStrips; stripIndex += 1) {
    if (signal?.aborted) return null;
    const localStripY = stripIndex * stripRows;
    const stripHeight = Math.min(stripRows, activeBounds.height - localStripY);
    const originalStrip = await readBoundsStrip(activeBounds, localStripY, stripHeight);
    if (signal?.aborted || originalStrip.byteLength !== activeBounds.width * stripHeight * 4) return null;

    const result = compositor.compositeStrip(originalStrip, localStripY, stripHeight);
    if (result.outsideFeatherMaxDelta !== 0) return null;
    totalChangedPixels += result.changedPixels;

    const dstOffset = localStripY * activeBounds.width * 4;
    if (opaqueOverlayEligible && result.opaqueOverlayEligible) {
      overlayBytes.set(result.overlayStripRgba, dstOffset);
      if (!hasTransparentOverlayPixel) {
        for (let i = 3; i < result.overlayStripRgba.length; i += 4) {
          if (result.overlayStripRgba[i] === 0) {
            hasTransparentOverlayPixel = true;
            break;
          }
        }
      }
    } else {
      if (opaqueOverlayEligible) {
        opaqueOverlayEligible = false;
        compositedBytes = new Uint8Array(activeBounds.width * activeBounds.height * 4);
        // Backfill prior opaque strips into composited replacement buffer.
        for (let priorY = 0; priorY < localStripY; priorY += stripRows) {
          const priorH = Math.min(stripRows, localStripY - priorY);
          const priorOrig = await readBoundsStrip(activeBounds, priorY, priorH);
          if (signal?.aborted || priorOrig.byteLength !== activeBounds.width * priorH * 4) return null;
          const priorOff = priorY * activeBounds.width * 4;
          const priorLen = activeBounds.width * priorH * 4;
          compositedBytes.set(priorOrig, priorOff);
          for (let p = 0; p < priorLen; p += 4) {
            if (overlayBytes[priorOff + p + 3]! > 0) {
              compositedBytes[priorOff + p] = overlayBytes[priorOff + p]!;
              compositedBytes[priorOff + p + 1] = overlayBytes[priorOff + p + 1]!;
              compositedBytes[priorOff + p + 2] = overlayBytes[priorOff + p + 2]!;
              compositedBytes[priorOff + p + 3] = overlayBytes[priorOff + p + 3]!;
            }
          }
        }
      }
      compositedBytes!.set(result.compositedStripRgba, dstOffset);
    }
    onProgress?.(stripIndex + 1, totalStrips);
    await Promise.resolve();
  }

  if (opaqueOverlayEligible && hasTransparentOverlayPixel && totalChangedPixels > 0) {
    const check = verifyKeepCommittedPixels({
      committedRgba: overlayBytes,
      form: 'overlay',
      bounds: activeBounds,
      documentWidth,
      documentHeight,
      documentPermissionMaskAlpha8,
    });
    if (!check.ok) return null;
    return Object.freeze({
      bounds: activeBounds,
      rgba: overlayBytes,
      form: 'overlay',
      outsideFeatherMaxDelta: 0,
      changedPixels: totalChangedPixels,
      sparseOverlayVerified: true,
    });
  }

  // Assemble full replacement document from current document strips + composited active bounds.
  const fullBounds: AreaEditRect = { x: 0, y: 0, width: documentWidth, height: documentHeight };
  const fullOriginal = new Uint8Array(documentWidth * documentHeight * 4);
  const fullOutput = new Uint8Array(documentWidth * documentHeight * 4);
  const fullStrips = Math.ceil(documentHeight / stripRows);
  for (let s = 0; s < fullStrips; s += 1) {
    if (signal?.aborted) return null;
    const sy = s * stripRows;
    const sh = Math.min(stripRows, documentHeight - sy);
    const stripOrig = await readBoundsStrip(fullBounds, sy, sh);
    if (signal?.aborted || stripOrig.byteLength !== documentWidth * sh * 4) return null;
    fullOriginal.set(stripOrig, sy * documentWidth * 4);
    fullOutput.set(stripOrig, sy * documentWidth * 4);
  }
  const activeSource = compositedBytes ?? overlayBytes;
  for (let row = 0; row < activeBounds.height; row += 1) {
    const docRowBase = (activeBounds.y + row) * documentWidth + activeBounds.x;
    const localRowBase = row * activeBounds.width * 4;
    for (let col = 0; col < activeBounds.width; col += 1) {
      if (documentPermissionMaskAlpha8[docRowBase + col]! === 0) continue;
      const dstOff = (docRowBase + col) * 4;
      const srcOff = localRowBase + col * 4;
      fullOutput[dstOff] = activeSource[srcOff]!;
      fullOutput[dstOff + 1] = activeSource[srcOff + 1]!;
      fullOutput[dstOff + 2] = activeSource[srcOff + 2]!;
      fullOutput[dstOff + 3] = activeSource[srcOff + 3]!;
    }
  }
  const check = verifyKeepCommittedPixels({
    originalRgba: fullOriginal,
    committedRgba: fullOutput,
    form: 'replacement',
    bounds: fullBounds,
    documentWidth,
    documentHeight,
    documentPermissionMaskAlpha8,
  });
  if (!check.ok) return null;
  return Object.freeze({
    bounds: fullBounds,
    rgba: fullOutput,
    form: 'replacement',
    outsideFeatherMaxDelta: 0,
    changedPixels: totalChangedPixels,
  });
}
