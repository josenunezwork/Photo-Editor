import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { MAX_IMAGE_DATA_DIMENSION } from '@/lib/dimensions';
import {
  ensureFeatheredAreaMask,
  measureAreaMaskSupport,
  type AreaEditProviderTarget,
  type AreaEditRect,
} from './areaEdit';
import { generalImageByteLength } from './pixels';
import { GENERAL_IMAGE_LIMITS } from './types';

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
/** OpenAI GPT Image 2.5 uses at most 96 × 64 sixteen-pixel patches (`1536 × 1024` = `1,572,864` pixels) at max quality. */
export const OPENAI_SCALED_MAX_EDGE = 96 * 16;
export const OPENAI_SCALED_MAX_PIXELS = 96 * 64 * 16 * 16;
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

function openaiEditAdmissible(width: number, height: number, maxPixels: number): boolean {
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

function fitOpenAiScaledGrid(
  docWidth: number,
  docHeight: number,
  maxPixels: number,
): Readonly<{ width: number; height: number }> {
  const cappedPixels = Math.min(maxPixels, OPENAI_SCALED_MAX_PIXELS);
  const scale = Math.min(
    1,
    OPENAI_SCALED_MAX_EDGE / Math.max(docWidth, docHeight),
    Math.sqrt(cappedPixels / (docWidth * docHeight)),
  );
  const snap16 = (raw: number, limit: number, roundUp: boolean): number => {
    if (limit < 16) return Math.max(1, Math.min(limit, Math.floor(raw)));
    const patches = Math.max(1, roundUp ? Math.round(raw / 16) : Math.floor(raw / 16));
    const aligned = patches * 16;
    return aligned <= limit ? aligned : Math.max(16, Math.floor(limit / 16) * 16);
  };
  for (const roundUp of [true, false]) {
    const width = snap16(docWidth * scale, docWidth, roundUp);
    const height = snap16(docHeight * scale, docHeight, roundUp);
    if (openaiEditAdmissible(width, height, cappedPixels)) {
      return { width, height };
    }
  }
  return fitMaxPixelsPreservingAspect(docWidth, docHeight, cappedPixels, true);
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

  const maxRequestPixels = candidateCount === 3
    ? (hasMask ? MAX_MULTI_CANDIDATE_MASKED_WHOLE_PHOTO_REQUEST_PIXELS : MAX_MULTI_CANDIDATE_WHOLE_PHOTO_REQUEST_PIXELS)
    : (hasMask || sourcePixels > GENERAL_IMAGE_LIMITS.maxPixels
      ? MAX_SCALED_WHOLE_PHOTO_REQUEST_PIXELS
      : GENERAL_IMAGE_LIMITS.maxPixels);

  let chosen: Readonly<{ width: number; height: number }>;
  if (isGeminiFixedCanvas) {
    const canvases = revision.includes('2k')
      ? [GEMINI_2K_CANVAS]
      : (isLiteGemini ? GEMINI_1K_CANVASES : GEMINI_NON_LITE_1K_CANVASES);
    chosen = isGeminiFullFrame
      ? fitGeminiFullFrameCanvas(documentWidth, documentHeight, canvases, maxRequestPixels)
      : fitFixedCanvases(documentWidth, documentHeight, canvases, maxRequestPixels);
  } else if (
    sourcePixels <= maxRequestPixels
    && candidateCount !== 3
    && !hasMask
    && (provider !== 'openai' || openaiEditAdmissible(documentWidth, documentHeight, maxRequestPixels))
  ) {
    chosen = { width: documentWidth, height: documentHeight };
  } else if (provider === 'openai') {
    chosen = fitOpenAiScaledGrid(documentWidth, documentHeight, maxRequestPixels);
  } else {
    const requireOpenAi = sourcePixels > GENERAL_IMAGE_LIMITS.maxPixels;
    chosen = fitMaxPixelsPreservingAspect(documentWidth, documentHeight, maxRequestPixels, requireOpenAi);
    if (chosen.width === 1 && chosen.height === 1 && (documentWidth > 1 || documentHeight > 1)) {
      chosen = fitMaxPixelsPreservingAspect(documentWidth, documentHeight, maxRequestPixels, false);
    }
  }

  const requestWidth = chosen.width;
  const requestHeight = chosen.height;
  if (
    requestWidth < 1
    || requestHeight < 1
    || requestWidth * requestHeight > GENERAL_IMAGE_LIMITS.maxPixels
    || requestWidth * requestHeight > maxRequestPixels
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
): StripDownsampler {
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    const exact = new Uint8Array(dstWidth * dstHeight * 4);
    return {
      pushStrip(stripRgba, stripY, stripHeight) {
        const byteOffset = stripY * dstWidth * 4;
        const byteLength = stripHeight * dstWidth * 4;
        exact.set(stripRgba.subarray(0, byteLength), byteOffset);
      },
      finish() {
        return exact;
      },
    };
  }

  const scaleX = srcWidth / dstWidth;
  const scaleY = srcHeight / dstHeight;

  // Precompute flat horizontal contributor spans once across `0..dstWidth-1`.
  const xStarts = new Int32Array(dstWidth);
  const xCounts = new Int32Array(dstWidth);
  let totalTaps = 0;
  for (let dx = 0; dx < dstWidth; dx += 1) {
    const sx0 = dx * scaleX;
    const sx1 = Math.min(srcWidth, (dx + 1) * scaleX);
    const ix0 = Math.floor(sx0);
    const ix1 = Math.min(srcWidth - 1, Math.max(ix0, Math.ceil(sx1) - 1));
    xStarts[dx] = totalTaps;
    xCounts[dx] = ix1 - ix0 + 1;
    totalTaps += ix1 - ix0 + 1;
  }
  const tapSrcByteOffset = new Int32Array(totalTaps);
  const tapWeight = new Float32Array(totalTaps);
  let cursor = 0;
  for (let dx = 0; dx < dstWidth; dx += 1) {
    const sx0 = dx * scaleX;
    const sx1 = Math.min(srcWidth, (dx + 1) * scaleX);
    const ix0 = Math.floor(sx0);
    const ix1 = Math.min(srcWidth - 1, Math.max(ix0, Math.ceil(sx1) - 1));
    for (let sx = ix0; sx <= ix1; sx += 1) {
      tapSrcByteOffset[cursor] = sx * 4;
      tapWeight[cursor] = Math.max(0, Math.min(sx1, sx + 1) - Math.max(sx0, sx));
      cursor += 1;
    }
  }

  const rowPremulR = new Float32Array(dstWidth);
  const rowPremulG = new Float32Array(dstWidth);
  const rowPremulB = new Float32Array(dstWidth);
  const rowAlpha = new Float32Array(dstWidth);
  const rowWeight = new Float32Array(dstWidth);

  const dstPixels = dstWidth * dstHeight;
  const accR = new Float32Array(dstPixels);
  const accG = new Float32Array(dstPixels);
  const accB = new Float32Array(dstPixels);
  const accA = new Float32Array(dstPixels);
  const accW = new Float32Array(dstPixels);

  return {
    pushStrip(stripRgba, stripY, stripHeight) {
      const rowStride = srcWidth * 4;
      for (let localY = 0; localY < stripHeight; localY += 1) {
        const sy = stripY + localY;
        if (sy < 0 || sy >= srcHeight) continue;
        const srcRowBase = localY * rowStride;

        for (let dx = 0; dx < dstWidth; dx += 1) {
          const start = xStarts[dx]!;
          const end = start + xCounts[dx]!;
          let pr = 0;
          let pg = 0;
          let pb = 0;
          let pa = 0;
          let pw = 0;
          for (let t = start; t < end; t += 1) {
            const wx = tapWeight[t]!;
            if (wx <= 0) continue;
            const idx = srcRowBase + tapSrcByteOffset[t]!;
            const a = stripRgba[idx + 3]! / 255;
            pr += SRGB8_TO_LINEAR[stripRgba[idx]!]! * a * wx;
            pg += SRGB8_TO_LINEAR[stripRgba[idx + 1]!]! * a * wx;
            pb += SRGB8_TO_LINEAR[stripRgba[idx + 2]!]! * a * wx;
            pa += a * wx;
            pw += wx;
          }
          rowPremulR[dx] = pr;
          rowPremulG[dx] = pg;
          rowPremulB[dx] = pb;
          rowAlpha[dx] = pa;
          rowWeight[dx] = pw;
        }

        const dy0 = Math.max(0, Math.floor(sy / scaleY));
        const dy1 = Math.min(dstHeight - 1, Math.floor((sy + 1 - 1e-7) / scaleY));
        for (let dy = dy0; dy <= dy1; dy += 1) {
          const wy = Math.max(0, Math.min(sy + 1, (dy + 1) * scaleY) - Math.max(sy, dy * scaleY));
          if (wy <= 0) continue;
          const dstRowBase = dy * dstWidth;
          for (let dx = 0; dx < dstWidth; dx += 1) {
            const dstIdx = dstRowBase + dx;
            accR[dstIdx] = accR[dstIdx]! + rowPremulR[dx]! * wy;
            accG[dstIdx] = accG[dstIdx]! + rowPremulG[dx]! * wy;
            accB[dstIdx] = accB[dstIdx]! + rowPremulB[dx]! * wy;
            accA[dstIdx] = accA[dstIdx]! + rowAlpha[dx]! * wy;
            accW[dstIdx] = accW[dstIdx]! + rowWeight[dx]! * wy;
          }
        }
      }
    },
    finish() {
      const out = new Uint8Array(dstPixels * 4);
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
 * while correlated colour/tone edits retain full-resolution luminance micro-detail and structural edits suppress ghosting (`detail = 0`).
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
 * pixels in O(1), transfers structure-gated subpixel luminance detail, and guarantees `outsideFeatherMaxDelta === 0`.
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
  const srcPercepY = new Float32Array(count);

  for (let i = 0; i < count; i += 1) {
    const idx = i * 4;
    const ca = workingCandidateRgba[idx + 3]! / 255;
    candPremulR[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx]!]! * ca;
    candPremulG[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx + 1]!]! * ca;
    candPremulB[i] = SRGB8_TO_LINEAR[workingCandidateRgba[idx + 2]!]! * ca;
    candAlpha[i] = ca;

    const sLinY = 0.2126 * SRGB8_TO_LINEAR[workingSourceRgba[idx]!]!
      + 0.7152 * SRGB8_TO_LINEAR[workingSourceRgba[idx + 1]!]!
      + 0.0722 * SRGB8_TO_LINEAR[workingSourceRgba[idx + 2]!]!;
    srcPercepY[i] = Math.sqrt(Math.max(0, sLinY));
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
  const vertSrcY = new Float32Array(requestWidth);
  const vertMask = new Float32Array(requestWidth);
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
        const v = (docY + 0.5) * invDocScaleY - 0.5;
        const clampedV = Math.max(0, Math.min(requestHeight - 1, v));
        const by0 = Math.floor(clampedV);
        const by1 = Math.min(requestHeight - 1, by0 + 1);
        const bty = clampedV - by0;
        const bRow0 = by0 * requestWidth;
        const bRow1 = by1 * requestWidth;

        let rowHasActive = false;
        for (let wx = 0; wx < requestWidth; wx += 1) {
          const mw = changeWeights[bRow0 + wx]! * (1 - bty) + changeWeights[bRow1 + wx]! * bty;
          vertMask[wx] = mw;
          if (mw > MASK_EPSILON) rowHasActive = true;
          vertDetail[wx] = detailWeights[bRow0 + wx]! * (1 - bty) + detailWeights[bRow1 + wx]! * bty;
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
          vertR[wx] = clampCubicSample(candPremulR, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertG[wx] = clampCubicSample(candPremulG, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertB[wx] = clampCubicSample(candPremulB, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertA[wx] = clampCubicSample(candAlpha, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
          vertSrcY[wx] = clampCubicSample(srcPercepY, r0 + wx, r1 + wx, r2 + wx, r3 + wx, wy0, wy1, wy2, wy3);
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

          let cPremulR = clampCubicSample(vertR, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
          let cPremulG = clampCubicSample(vertG, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
          let cPremulB = clampCubicSample(vertB, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
          const cAlpha = Math.min(1, Math.max(0, clampCubicSample(vertA, c0, c1, c2, c3, cw0, cw1, cw2, cw3)));

          const detailTau = vertDetail[bx0]! * (1 - btx) + vertDetail[bx1]! * btx;
          if (detailTau > 0.01 && cAlpha > 1e-5 && origA > 0) {
            const invCA = 1 / cAlpha;
            let cLinR = cPremulR * invCA;
            let cLinG = cPremulG * invCA;
            let cLinB = cPremulB * invCA;

            const origLinR = SRGB8_TO_LINEAR[origR]!;
            const origLinG = SRGB8_TO_LINEAR[origG]!;
            const origLinB = SRGB8_TO_LINEAR[origB]!;
            const origPercepY = Math.sqrt(Math.max(0, 0.2126 * origLinR + 0.7152 * origLinG + 0.0722 * origLinB));
            const lowSrcPercepY = clampCubicSample(vertSrcY, c0, c1, c2, c3, cw0, cw1, cw2, cw3);
            const deltaPercepY = Math.max(-0.18, Math.min(0.18, origPercepY - lowSrcPercepY)) * detailTau;

            if (Math.abs(deltaPercepY) > 1e-5) {
              const candPercepYVal = Math.sqrt(Math.max(0, 0.2126 * cLinR + 0.7152 * cLinG + 0.0722 * cLinB));
              const nextPercepY = Math.min(1, Math.max(0, candPercepYVal + deltaPercepY));
              const deltaLin = nextPercepY * nextPercepY - candPercepYVal * candPercepYVal;
              cLinR = Math.min(1, Math.max(0, cLinR + deltaLin));
              cLinG = Math.min(1, Math.max(0, cLinG + deltaLin));
              cLinB = Math.min(1, Math.max(0, cLinB + deltaLin));
              cPremulR = cLinR * cAlpha;
              cPremulG = cLinG * cAlpha;
              cPremulB = cLinB * cAlpha;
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

        // Verify strict zero delta outside the feather mask along this row.
        for (let col = 0; col < outW; col += 1) {
          const bx0 = bx0Arr[col]!;
          const bx1 = bx1Arr[col]!;
          const btx = btxArr[col]!;
          const rawW = vertMask[bx0]! * (1 - btx) + vertMask[bx1]! * btx;
          if (rawW > MASK_EPSILON) continue;
          const pxIdx = rowByteBase + col * 4;
          for (let c = 0; c < 4; c += 1) {
            const delta = Math.abs(compositedStripRgba[pxIdx + c]! - originalStripRgba[pxIdx + c]!);
            if (delta > outsideFeatherMaxDelta) outsideFeatherMaxDelta = delta;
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
): Readonly<{ previewRgba: Uint8Array; changePlan: WholePhotoChangePlan }> | null {
  if (
    previewBaseRgba.byteLength !== previewWidth * previewHeight * 4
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
    previewWidth,
    previewHeight,
  );
  if (!changePlan.activeDocumentBounds) {
    return Object.freeze({ previewRgba: previewBaseRgba.slice(), changePlan });
  }
  const fullPreviewBounds: AreaEditRect = { x: 0, y: 0, width: previewWidth, height: previewHeight };
  const compositor = createWholePhotoStripCompositor(
    changePlan,
    workingSourceRgba,
    workingCandidateRgba,
    fullPreviewBounds,
  );
  const previewRgba = compositor.compositeStrip(previewBaseRgba, 0, previewHeight).compositedStripRgba;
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
