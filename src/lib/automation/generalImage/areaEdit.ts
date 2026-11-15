import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, generalImageByteLength } from './pixels';
import { GENERAL_IMAGE_LIMITS, type GeneralImagePixels } from './types';

export interface AreaEditRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface AreaEditProviderTarget {
  readonly provider?: string | null;
  readonly model?: string | null;
  readonly tier?: string | null;
  readonly executionRevision?: string | null;
  readonly candidateCount?: 1 | 3;
}

export interface AreaEditResolutionReport {
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly maskBounds: AreaEditRect;
  readonly cropRect: AreaEditRect;
  readonly requestWidth: number;
  readonly requestHeight: number;
  readonly scaleX: number;
  readonly scaleY: number;
  readonly linearScale: number;
  readonly pixelRetention: number;
  readonly sourceAreaPixels: number;
  readonly effectiveAreaPixels: number;
  readonly effectiveAreaWidth: number;
  readonly effectiveAreaHeight: number;
}

export interface AreaEditCropPlan extends AreaEditResolutionReport {
  /** True when the padded box is smaller than the full document or downsampled to fit the provider. */
  readonly cropped: boolean;
}

export interface CompositeAreaEditResult {
  readonly compositedCropRgba: Uint8Array;
  /** Sparse straight-alpha raster layer bytes (`alpha = 0` outside the feather) when source pixels under the mask are opaque. */
  readonly overlayLayerRgba: Uint8Array | null;
  readonly outsideFeatherMaxDelta: number;
  readonly changedPixels: number;
}

const LINEAR_BUCKETS = 4096;
let cachedSrgb8ToLinear: Float64Array | null = null;
let cachedLinearToSrgb8: Uint8Array | null = null;

function getSrgb8ToLinear(): Float64Array {
  if (!cachedSrgb8ToLinear) {
    cachedSrgb8ToLinear = Float64Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
  }
  return cachedSrgb8ToLinear;
}

function getLinearToSrgb8(): Uint8Array {
  if (!cachedLinearToSrgb8) {
    cachedLinearToSrgb8 = Uint8Array.from({ length: LINEAR_BUCKETS + 1 }, (_, index) =>
      Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(index / LINEAR_BUCKETS))) * 255),
    );
  }
  return cachedLinearToSrgb8;
}

// Ten aspect canvases shared by every Gemini 3 image model (including Lite) at 1K.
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

const GEMINI_2K_CANVAS = /*#__PURE__*/ Object.freeze({ width: 2528, height: 1696 });
const OPENAI_MAX_WIDTH = 3840;
const OPENAI_MAX_HEIGHT = 2160;
/**
 * Every masked engine task budgets `source + selectionMask + candidate` (`3 * width * height`) against
 * `GENERAL_IMAGE_LIMITS.maxTotalPixels` (`8,388,608`), so a masked area request may never exceed `floor(maxTotalPixels / 3)`
 * (or `floor(maxTotalPixels / 5)` when requesting three human candidates alongside `source + selectionMask`).
 */
export const MAX_MASKED_AREA_REQUEST_PIXELS = Math.floor(GENERAL_IMAGE_LIMITS.maxTotalPixels / 3);
export const MAX_MULTI_CANDIDATE_MASKED_AREA_REQUEST_PIXELS = Math.floor(GENERAL_IMAGE_LIMITS.maxTotalPixels / 5);
const MIN_CONTEXT_PADDING_PX = 64;
const CONTEXT_PADDING_FRACTION = 0.25;
const MASK_EPSILON = 1 / 512;

function linearToSrgb8(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 255;
  return getLinearToSrgb8()[Math.round(value * LINEAR_BUCKETS)] ?? Math.round(linearToSrgbChannel(value) * 255);
}

/** Default soft feather radius in full-document pixels when a sharp binary selection is marked. */
export function defaultAreaFeatherRadiusPx(width: number, height: number): number {
  const shortEdge = Math.max(1, Math.min(width, height));
  return Math.max(3, Math.min(18, Math.round(shortEdge * 0.004)));
}

function boxBlurMaskOnce(input: Float32Array, width: number, height: number, radius: number): Float32Array {
  if (radius <= 0 || width <= 0 || height <= 0) return new Float32Array(input);
  const horizontal = new Float32Array(width * height);
  const output = new Float32Array(width * height);
  const span = 2 * radius + 1;
  const invSpan = 1 / span;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const x = k < 0 ? 0 : k >= width ? width - 1 : k;
      sum += input[row + x]!;
    }
    for (let x = 0; x < width; x += 1) {
      horizontal[row + x] = sum * invSpan;
      const removeX = x - radius < 0 ? 0 : x - radius;
      const addX = x + radius + 1 >= width ? width - 1 : x + radius + 1;
      sum += input[row + addX]! - input[row + removeX]!;
    }
  }

  for (let x = 0; x < width; x += 1) {
    let sum = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const y = k < 0 ? 0 : k >= height ? height - 1 : k;
      sum += horizontal[y * width + x]!;
    }
    for (let y = 0; y < height; y += 1) {
      output[y * width + x] = sum * invSpan;
      const removeY = y - radius < 0 ? 0 : y - radius;
      const addY = y + radius + 1 >= height ? height - 1 : y + radius + 1;
      sum += horizontal[addY * width + x]! - horizontal[removeY * width + x]!;
    }
  }

  return output;
}

/**
 * Normalizes an area mask to finite `[0, 1]` weights with a compact-support feathered edge.
 * Two box-blur passes produce a smooth quadratic B-spline ramp while keeping every pixel beyond `2 * halfRadius` strictly `0`.
 */
export function ensureFeatheredAreaMask(
  rawMask: Float32Array,
  width: number,
  height: number,
  options: { readonly alreadyFeathered?: boolean; readonly featherRadiusPx?: number } = {},
): Float32Array {
  const expected = width * height;
  if (rawMask.length !== expected || expected <= 0) return new Float32Array(0);
  const clamped = new Float32Array(expected);
  let fractionalCount = 0;
  for (let i = 0; i < expected; i += 1) {
    const value = rawMask[i]!;
    const v = Number.isFinite(value) ? (value <= MASK_EPSILON ? 0 : value >= 1 - MASK_EPSILON ? 1 : value) : 0;
    clamped[i] = v;
    if (v > 0 && v < 1) fractionalCount += 1;
  }
  if (options.alreadyFeathered || (options.featherRadiusPx === undefined && fractionalCount > Math.max(16, Math.round(Math.sqrt(expected) * 0.5)))) {
    return clamped;
  }
  const radius = options.featherRadiusPx ?? defaultAreaFeatherRadiusPx(width, height);
  if (radius <= 0) return clamped;
  const passRadius = Math.max(1, Math.round(radius / 2));
  const blurred = boxBlurMaskOnce(boxBlurMaskOnce(clamped, width, height, passRadius), width, height, passRadius);
  for (let i = 0; i < expected; i += 1) {
    const v = blurred[i]!;
    blurred[i] = v <= MASK_EPSILON ? 0 : v >= 1 - MASK_EPSILON ? 1 : v;
  }
  return blurred;
}

/** Returns tight integer bounds and active pixel count of nonzero weights in `mask`, or `null` when empty. */
export function measureAreaMaskSupport(
  mask: Float32Array,
  width: number,
  height: number,
): Readonly<{ bounds: AreaEditRect; activePixels: number; coversWholeDocument: boolean }> | null {
  if (width <= 0 || height <= 0 || mask.length !== width * height) return null;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  let activePixels = 0;
  let fullWeightPixels = 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const w = mask[row + x]!;
      if (w > 0) {
        activePixels += 1;
        if (w >= 1 - MASK_EPSILON) fullWeightPixels += 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (activePixels === 0 || maxX < minX || maxY < minY) return null;
  return {
    bounds: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    activePixels,
    coversWholeDocument: fullWeightPixels === width * height,
  };
}

function maxRequestPixelsForTarget(target?: AreaEditProviderTarget | null): number {
  return target?.candidateCount === 3 ? MAX_MULTI_CANDIDATE_MASKED_AREA_REQUEST_PIXELS : MAX_MASKED_AREA_REQUEST_PIXELS;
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
  cropWidth: number,
  cropHeight: number,
  canvases: readonly Readonly<{ width: number; height: number }>[],
  maxPixels: number,
): Readonly<{ width: number; height: number }> {
  let bestWidth = 1;
  let bestHeight = 1;
  let bestPixels = 0;
  let bestAspectDelta = Number.POSITIVE_INFINITY;
  const cropAspect = cropWidth / cropHeight;

  for (const canvas of canvases) {
    const maxScale = Math.min(
      1,
      canvas.width / cropWidth,
      canvas.height / cropHeight,
      Math.sqrt(maxPixels / (cropWidth * cropHeight)),
    );
    const candidateW = Math.max(1, Math.min(canvas.width, Math.floor(cropWidth * maxScale)));
    const candidateH = Math.max(1, Math.min(canvas.height, Math.floor(cropHeight * maxScale)));
    if (candidateW * candidateH > maxPixels || generalImageByteLength(candidateW, candidateH) === null) continue;
    const pixels = candidateW * candidateH;
    const aspectDelta = Math.abs(Math.log((canvas.width / canvas.height) / cropAspect));
    if (pixels > bestPixels || (pixels === bestPixels && aspectDelta < bestAspectDelta)) {
      bestWidth = candidateW;
      bestHeight = candidateH;
      bestPixels = pixels;
      bestAspectDelta = aspectDelta;
    }
  }
  return { width: bestWidth, height: bestHeight };
}

function fitOpenAiOrMaxPixels(cropWidth: number, cropHeight: number, maxPixels: number): Readonly<{ width: number; height: number }> {
  if (openaiEditAdmissible(cropWidth, cropHeight, maxPixels)) {
    return { width: cropWidth, height: cropHeight };
  }
  let low = 0;
  let high = Math.min(
    1,
    OPENAI_MAX_WIDTH / cropWidth,
    OPENAI_MAX_HEIGHT / cropHeight,
    Math.sqrt(maxPixels / (cropWidth * cropHeight)),
  );
  let bestW = 1;
  let bestH = 1;
  for (let step = 0; step < 28; step += 1) {
    const mid = (low + high) * 0.5;
    const w = Math.max(1, Math.floor(cropWidth * mid));
    const h = Math.max(1, Math.floor(cropHeight * mid));
    if (openaiEditAdmissible(w, h, maxPixels)) {
      bestW = w;
      bestH = h;
      low = mid;
    } else {
      high = mid;
    }
  }
  return { width: bestW, height: bestH };
}

/** Chooses the highest-resolution request dimensions that the target provider's edit endpoint accepts without upscaling. */
export function chooseAreaProviderSize(
  cropWidth: number,
  cropHeight: number,
  target?: AreaEditProviderTarget | null,
): Readonly<{ width: number; height: number }> {
  const maxPixels = maxRequestPixelsForTarget(target);
  const provider = target?.provider ?? null;
  const revision = target?.executionRevision ?? '';
  if (provider === 'gemini') {
    if (revision.includes('full-frame')) {
      return fitOpenAiOrMaxPixels(cropWidth, cropHeight, maxPixels);
    }
    if (revision.includes('2k')) {
      return fitFixedCanvases(cropWidth, cropHeight, [GEMINI_2K_CANVAS], maxPixels);
    }
    return fitFixedCanvases(cropWidth, cropHeight, GEMINI_1K_CANVASES, maxPixels);
  }
  if (provider === 'openai' || (provider !== null && provider.length > 0)) {
    return fitOpenAiOrMaxPixels(cropWidth, cropHeight, maxPixels);
  }
  // When worker status is not yet known at capture time, every 1K canvas is valid across Gemini 1K/2K, OpenAI and Python.
  return fitFixedCanvases(cropWidth, cropHeight, GEMINI_1K_CANVASES, maxPixels);
}

function expandCenteredSpan(start: number, span: number, targetSpan: number, limit: number): Readonly<{ start: number; span: number }> {
  const clampedSpan = Math.min(limit, Math.max(span, targetSpan));
  const extra = clampedSpan - span;
  const rawStart = start - Math.floor(extra * 0.5);
  const clampedStart = Math.max(0, Math.min(limit - clampedSpan, rawStart));
  return { start: clampedStart, span: clampedSpan };
}

/**
 * Plans a context-padded crop around the marked area and chooses the highest admissible provider resolution.
 * Returns `null` when the mask is empty or covers every pixel at full weight.
 */
export function planAreaEditCrop(
  mask: Float32Array,
  documentWidth: number,
  documentHeight: number,
  target?: AreaEditProviderTarget | null,
): AreaEditCropPlan | null {
  const support = measureAreaMaskSupport(mask, documentWidth, documentHeight);
  if (!support || support.coversWholeDocument) return null;

  const { bounds, activePixels } = support;
  const pad = Math.max(MIN_CONTEXT_PADDING_PX, Math.round(Math.max(bounds.width, bounds.height) * CONTEXT_PADDING_FRACTION));
  let x0 = Math.max(0, bounds.x - pad);
  let y0 = Math.max(0, bounds.y - pad);
  const x1 = Math.min(documentWidth, bounds.x + bounds.width + pad);
  const y1 = Math.min(documentHeight, bounds.y + bounds.height + pad);
  let cropW = x1 - x0;
  let cropH = y1 - y0;

  // Keep crop aspect within [1/3, 3] when the photo's own dimensions allow it so extreme strip selections never trip provider ratio guards.
  if (cropW / cropH < 1 / 3 && documentWidth > cropW) {
    const expanded = expandCenteredSpan(x0, cropW, Math.ceil(cropH / 3), documentWidth);
    x0 = expanded.start;
    cropW = expanded.span;
  } else if (cropW / cropH > 3 && documentHeight > cropH) {
    const expanded = expandCenteredSpan(y0, cropH, Math.ceil(cropW / 3), documentHeight);
    y0 = expanded.start;
    cropH = expanded.span;
  }

  const cropRect: AreaEditRect = { x: x0, y: y0, width: cropW, height: cropH };
  const requestSize = chooseAreaProviderSize(cropW, cropH, target);
  const scaleX = requestSize.width / cropW;
  const scaleY = requestSize.height / cropH;
  const pixelRetention = scaleX * scaleY;

  return {
    documentWidth,
    documentHeight,
    maskBounds: bounds,
    cropRect,
    requestWidth: requestSize.width,
    requestHeight: requestSize.height,
    scaleX,
    scaleY,
    linearScale: Math.min(scaleX, scaleY),
    pixelRetention,
    sourceAreaPixels: activePixels,
    effectiveAreaPixels: Math.max(1, Math.round(activePixels * pixelRetention)),
    effectiveAreaWidth: Math.max(1, Math.round(bounds.width * scaleX)),
    effectiveAreaHeight: Math.max(1, Math.round(bounds.height * scaleY)),
    cropped: cropW < documentWidth || cropH < documentHeight || requestSize.width < cropW || requestSize.height < cropH,
  };
}

/** Extracts `rect` from a full-document `Float32Array` mask. */
export function sliceAreaMaskRect(
  fullMask: Float32Array,
  documentWidth: number,
  rect: AreaEditRect,
): Float32Array {
  const out = new Float32Array(rect.width * rect.height);
  for (let row = 0; row < rect.height; row += 1) {
    const srcStart = (rect.y + row) * documentWidth + rect.x;
    out.set(fullMask.subarray(srcStart, srcStart + rect.width), row * rect.width);
  }
  return out;
}

/** Extracts `rect` from a full-document RGBA8 buffer. */
export function sliceRgbaRect(
  fullRgba: Uint8Array,
  documentWidth: number,
  rect: AreaEditRect,
): Uint8Array {
  const out = new Uint8Array(rect.width * rect.height * 4);
  const rowBytes = rect.width * 4;
  for (let row = 0; row < rect.height; row += 1) {
    const srcStart = ((rect.y + row) * documentWidth + rect.x) * 4;
    out.set(fullRgba.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
  }
  return out;
}

/** Downsamples `cropRgba` (`cropWidth × cropHeight`) to `targetWidth × targetHeight` using box integration in premultiplied linear light. */
export function downsampleAreaSourceRgba(
  cropRgba: Uint8Array,
  cropWidth: number,
  cropHeight: number,
  targetWidth: number,
  targetHeight: number,
): Uint8Array {
  if (cropWidth === targetWidth && cropHeight === targetHeight) {
    return new Uint8Array(cropRgba);
  }
  const out = new Uint8Array(targetWidth * targetHeight * 4);
  const srgb8ToLinear = getSrgb8ToLinear();
  const scaleX = cropWidth / targetWidth;
  const scaleY = cropHeight / targetHeight;

  for (let ty = 0; ty < targetHeight; ty += 1) {
    const sy0 = ty * scaleY;
    const sy1 = (ty + 1) * scaleY;
    const iy0 = Math.max(0, Math.floor(sy0));
    const iy1 = Math.min(cropHeight - 1, Math.ceil(sy1) - 1);

    for (let tx = 0; tx < targetWidth; tx += 1) {
      const sx0 = tx * scaleX;
      const sx1 = (tx + 1) * scaleX;
      const ix0 = Math.max(0, Math.floor(sx0));
      const ix1 = Math.min(cropWidth - 1, Math.ceil(sx1) - 1);

      let weightSum = 0;
      let premulR = 0;
      let premulG = 0;
      let premulB = 0;
      let alphaSum = 0;

      for (let sy = iy0; sy <= iy1; sy += 1) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        const rowOffset = sy * cropWidth;
        for (let sx = ix0; sx <= ix1; sx += 1) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const w = wx * wy;
          const offset = (rowOffset + sx) * 4;
          const a = cropRgba[offset + 3]! / 255;
          weightSum += w;
          alphaSum += w * a;
          premulR += w * srgb8ToLinear[cropRgba[offset]!]! * a;
          premulG += w * srgb8ToLinear[cropRgba[offset + 1]!]! * a;
          premulB += w * srgb8ToLinear[cropRgba[offset + 2]!]! * a;
        }
      }

      const dst = (ty * targetWidth + tx) * 4;
      const outA = weightSum > 0 ? alphaSum / weightSum : 0;
      if (outA <= 0) {
        out[dst] = 0;
        out[dst + 1] = 0;
        out[dst + 2] = 0;
        out[dst + 3] = 0;
      } else {
        const invPremul = 1 / alphaSum;
        out[dst] = linearToSrgb8(premulR * invPremul);
        out[dst + 1] = linearToSrgb8(premulG * invPremul);
        out[dst + 2] = linearToSrgb8(premulB * invPremul);
        out[dst + 3] = Math.round(Math.min(1, Math.max(0, outA)) * 255);
      }
    }
  }
  return out;
}

/**
 * Encodes `cropFeatherMask` (`cropWidth × cropHeight`) into an engine RGBA8 permission mask (`targetWidth × targetHeight`).
 * Any target pixel overlapping nonzero feather support receives `alpha >= 1` so the provider edits across the whole feather ramp,
 * while strictly zero-support pixels stay `alpha = 0` (protected).
 */
export function encodeAreaRequestMaskRgba(
  cropFeatherMask: Float32Array,
  cropWidth: number,
  cropHeight: number,
  targetWidth: number,
  targetHeight: number,
): Uint8Array {
  const out = new Uint8Array(targetWidth * targetHeight * 4);
  if (cropWidth === targetWidth && cropHeight === targetHeight) {
    for (let i = 0; i < cropFeatherMask.length; i += 1) {
      const w = cropFeatherMask[i]!;
      if (w > 0) {
        out[i * 4 + 3] = Math.max(1, Math.min(255, Math.round(w * 255)));
      }
    }
    return out;
  }

  const scaleX = cropWidth / targetWidth;
  const scaleY = cropHeight / targetHeight;
  for (let ty = 0; ty < targetHeight; ty += 1) {
    const sy0 = ty * scaleY;
    const sy1 = (ty + 1) * scaleY;
    const iy0 = Math.max(0, Math.floor(sy0));
    const iy1 = Math.min(cropHeight - 1, Math.ceil(sy1) - 1);

    for (let tx = 0; tx < targetWidth; tx += 1) {
      const sx0 = tx * scaleX;
      const sx1 = (tx + 1) * scaleX;
      const ix0 = Math.max(0, Math.floor(sx0));
      const ix1 = Math.min(cropWidth - 1, Math.ceil(sx1) - 1);

      let weightSum = 0;
      let maskSum = 0;
      let maxMask = 0;
      for (let sy = iy0; sy <= iy1; sy += 1) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0);
        if (wy <= 0) continue;
        const rowOffset = sy * cropWidth;
        for (let sx = ix0; sx <= ix1; sx += 1) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0);
          if (wx <= 0) continue;
          const m = cropFeatherMask[rowOffset + sx]!;
          if (m > maxMask) maxMask = m;
          const area = wx * wy;
          weightSum += area;
          maskSum += area * m;
        }
      }
      if (maxMask > 0) {
        const mean = weightSum > 0 ? maskSum / weightSum : maxMask;
        out[(ty * targetWidth + tx) * 4 + 3] = Math.max(1, Math.min(255, Math.round(mean * 255)));
      }
    }
  }
  return out;
}

/**
 * Composites a provider candidate (`candidateWidth × candidateHeight`) back over `originalCropRgba` (`cropWidth × cropHeight`)
 * through `cropFeatherMask` in linear light. Pixels with `cropFeatherMask[i] <= 0` copy `originalCropRgba` verbatim (`0` byte delta).
 */
export function compositeAreaEditPatch(
  originalCropRgba: Uint8Array,
  cropFeatherMask: Float32Array,
  candidateRgba: Uint8Array,
  cropWidth: number,
  cropHeight: number,
  candidateWidth: number,
  candidateHeight: number,
): CompositeAreaEditResult {
  const pixelCount = cropWidth * cropHeight;
  if (
    pixelCount <= 0
    || originalCropRgba.length !== pixelCount * 4
    || cropFeatherMask.length !== pixelCount
    || candidateWidth <= 0
    || candidateHeight <= 0
    || candidateRgba.length !== candidateWidth * candidateHeight * 4
  ) {
    throw new RangeError('Area composite inputs do not match their declared dimensions.');
  }

  const compositedCropRgba = new Uint8Array(originalCropRgba);
  let canUseSparseOverlay = true;
  for (let i = 0; i < pixelCount; i += 1) {
    if (cropFeatherMask[i]! > 0 && originalCropRgba[i * 4 + 3]! !== 255) {
      canUseSparseOverlay = false;
      break;
    }
  }
  const overlayLayerRgba = canUseSparseOverlay ? new Uint8Array(pixelCount * 4) : null;
  const sameSize = candidateWidth === cropWidth && candidateHeight === cropHeight;
  const scaleX = candidateWidth / cropWidth;
  const scaleY = candidateHeight / cropHeight;
  let changedPixels = 0;
  const srgb8ToLinear = getSrgb8ToLinear();

  for (let y = 0; y < cropHeight; y += 1) {
    const sy = sameSize ? y : Math.max(0, Math.min(candidateHeight - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(candidateHeight - 1, y0 + 1);
    const fy = sy - y0;

    for (let x = 0; x < cropWidth; x += 1) {
      const idx = y * cropWidth + x;
      const w = cropFeatherMask[idx]!;
      if (w <= 0) {
        // Strictly outside the feathered mask: compositedCropRgba keeps originalCropRgba verbatim and overlayLayerRgba stays [0,0,0,0].
        continue;
      }

      const dst = idx * 4;
      const origR = originalCropRgba[dst]!;
      const origG = originalCropRgba[dst + 1]!;
      const origB = originalCropRgba[dst + 2]!;
      const origA = originalCropRgba[dst + 3]!;

      let outR: number;
      let outG: number;
      let outB: number;
      let outA: number;

      if (sameSize) {
        const candR = candidateRgba[dst]!;
        const candG = candidateRgba[dst + 1]!;
        const candB = candidateRgba[dst + 2]!;
        const candA = candidateRgba[dst + 3]!;
        if (w >= 1 && origA === 255 && candA === 255) {
          outR = candR;
          outG = candG;
          outB = candB;
          outA = 255;
        } else {
          const oa = origA / 255;
          const ca = candA / 255;
          const mixA = (1 - w) * oa + w * ca;
          if (mixA <= 0) {
            outR = 0;
            outG = 0;
            outB = 0;
            outA = 0;
          } else {
            const invA = 1 / mixA;
            outR = linearToSrgb8(((1 - w) * srgb8ToLinear[origR]! * oa + w * srgb8ToLinear[candR]! * ca) * invA);
            outG = linearToSrgb8(((1 - w) * srgb8ToLinear[origG]! * oa + w * srgb8ToLinear[candG]! * ca) * invA);
            outB = linearToSrgb8(((1 - w) * srgb8ToLinear[origB]! * oa + w * srgb8ToLinear[candB]! * ca) * invA);
            outA = origA === 255 && candA === 255 ? 255 : Math.round(Math.min(1, Math.max(0, mixA)) * 255);
          }
        }
      } else {
        const sx = Math.max(0, Math.min(candidateWidth - 1, (x + 0.5) * scaleX - 0.5));
        const x0 = Math.floor(sx);
        const x1 = Math.min(candidateWidth - 1, x0 + 1);
        const fx = sx - x0;

        const w00 = (1 - fx) * (1 - fy);
        const w10 = fx * (1 - fy);
        const w01 = (1 - fx) * fy;
        const w11 = fx * fy;

        const c00 = (y0 * candidateWidth + x0) * 4;
        const c10 = (y0 * candidateWidth + x1) * 4;
        const c01 = (y1 * candidateWidth + x0) * 4;
        const c11 = (y1 * candidateWidth + x1) * 4;

        const a00 = candidateRgba[c00 + 3]! / 255;
        const a10 = candidateRgba[c10 + 3]! / 255;
        const a01 = candidateRgba[c01 + 3]! / 255;
        const a11 = candidateRgba[c11 + 3]! / 255;

        const candA = w00 * a00 + w10 * a10 + w01 * a01 + w11 * a11;
        const candPremulR = w00 * srgb8ToLinear[candidateRgba[c00]!]! * a00
          + w10 * srgb8ToLinear[candidateRgba[c10]!]! * a10
          + w01 * srgb8ToLinear[candidateRgba[c01]!]! * a01
          + w11 * srgb8ToLinear[candidateRgba[c11]!]! * a11;
        const candPremulG = w00 * srgb8ToLinear[candidateRgba[c00 + 1]!]! * a00
          + w10 * srgb8ToLinear[candidateRgba[c10 + 1]!]! * a10
          + w01 * srgb8ToLinear[candidateRgba[c01 + 1]!]! * a01
          + w11 * srgb8ToLinear[candidateRgba[c11 + 1]!]! * a11;
        const candPremulB = w00 * srgb8ToLinear[candidateRgba[c00 + 2]!]! * a00
          + w10 * srgb8ToLinear[candidateRgba[c10 + 2]!]! * a10
          + w01 * srgb8ToLinear[candidateRgba[c01 + 2]!]! * a01
          + w11 * srgb8ToLinear[candidateRgba[c11 + 2]!]! * a11;

        const oa = origA / 255;
        const mixA = (1 - w) * oa + w * candA;
        if (mixA <= 0) {
          outR = 0;
          outG = 0;
          outB = 0;
          outA = 0;
        } else {
          const invA = 1 / mixA;
          outR = linearToSrgb8(((1 - w) * srgb8ToLinear[origR]! * oa + w * candPremulR) * invA);
          outG = linearToSrgb8(((1 - w) * srgb8ToLinear[origG]! * oa + w * candPremulG) * invA);
          outB = linearToSrgb8(((1 - w) * srgb8ToLinear[origB]! * oa + w * candPremulB) * invA);
          outA = origA === 255 && candA >= 1 - MASK_EPSILON ? 255 : Math.round(Math.min(1, Math.max(0, mixA)) * 255);
        }
      }

      compositedCropRgba[dst] = outR;
      compositedCropRgba[dst + 1] = outG;
      compositedCropRgba[dst + 2] = outB;
      compositedCropRgba[dst + 3] = outA;

      if (outR !== origR || outG !== origG || outB !== origB || outA !== origA) {
        changedPixels += 1;
      }

      if (overlayLayerRgba !== null) {
        overlayLayerRgba[dst] = outR;
        overlayLayerRgba[dst + 1] = outG;
        overlayLayerRgba[dst + 2] = outB;
        overlayLayerRgba[dst + 3] = 255;
      }
    }
  }

  const outsideFeatherMaxDelta = measureOutsideFeatherMaxDelta(originalCropRgba, compositedCropRgba, cropFeatherMask);
  return {
    compositedCropRgba,
    overlayLayerRgba,
    outsideFeatherMaxDelta,
    changedPixels,
  };
}

/** Verifies bit-identity (`maxDelta === 0`) for every pixel where `featherMask[i] <= 0`. */
export function measureOutsideFeatherMaxDelta(
  originalRgba: Uint8Array,
  compositedRgba: Uint8Array,
  featherMask: Float32Array,
): number {
  let maxDelta = 0;
  for (let i = 0; i < featherMask.length; i += 1) {
    if (featherMask[i]! > 0) continue;
    const offset = i * 4;
    for (let c = 0; c < 4; c += 1) {
      const delta = Math.abs((compositedRgba[offset + c] ?? 0) - (originalRgba[offset + c] ?? 0));
      if (delta > maxDelta) maxDelta = delta;
    }
  }
  return maxDelta;
}

/**
 * Tab-side mask clamp for external image-service responses: restores exact `source` RGBA wherever
 * `mask` alpha is zero (and preserves `source` alpha inside the mask) so an unmasked provider
 * response never fails candidate checks before full-resolution feathered paste-back.
 */
export function clampServiceCandidateOutsideMask(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  mask: GeneralImagePixels | null,
): GeneralImagePixels {
  if (
    !mask
    || source.width !== candidate.width
    || source.height !== candidate.height
    || mask.width !== source.width
    || mask.height !== source.height
  ) {
    return candidate;
  }
  const sourceBytes = decodeGeneralImagePixels(source);
  const candidateBytes = decodeGeneralImagePixels(candidate);
  const maskBytes = decodeGeneralImagePixels(mask);
  if (!sourceBytes || !candidateBytes || !maskBytes) return candidate;

  let needsClamp = false;
  for (let i = 0; i < sourceBytes.length; i += 4) {
    const editable = maskBytes[i + 3]! !== 0;
    if (!editable) {
      if (
        candidateBytes[i] !== sourceBytes[i]
        || candidateBytes[i + 1] !== sourceBytes[i + 1]
        || candidateBytes[i + 2] !== sourceBytes[i + 2]
        || candidateBytes[i + 3] !== sourceBytes[i + 3]
      ) {
        needsClamp = true;
        break;
      }
    } else if (candidateBytes[i + 3] !== sourceBytes[i + 3]) {
      needsClamp = true;
      break;
    }
  }
  if (!needsClamp) return candidate;

  const clamped = new Uint8Array(sourceBytes.length);
  for (let i = 0; i < sourceBytes.length; i += 4) {
    if (maskBytes[i + 3]! !== 0) {
      clamped[i] = candidateBytes[i]!;
      clamped[i + 1] = candidateBytes[i + 1]!;
      clamped[i + 2] = candidateBytes[i + 2]!;
      clamped[i + 3] = sourceBytes[i + 3]!;
    } else {
      clamped[i] = sourceBytes[i]!;
      clamped[i + 1] = sourceBytes[i + 1]!;
      clamped[i + 2] = sourceBytes[i + 2]!;
      clamped[i + 3] = sourceBytes[i + 3]!;
    }
  }
  return encodeGeneralImagePixels(source.width, source.height, clamped) ?? candidate;
}
