import { ensureLinearEncodeBytesSteps, linearToSrgbByteFast, resampleBilinearSteps } from '@/lib/bilinearResample';
import { srgbToLinearChannel } from '@/lib/color/color';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { GeneralImageRetainedFrame } from './framing';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, yieldPixelSlice } from './pixels';
import { SourceUnavailableError } from './sources/types';
import type { GeneralImagePixels } from './types';
import { GENERAL_IMAGE_UPSCALE_COPY, generalImageUpscaleRefusal } from './upscale';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';
import { downsampleWholePhotoRgba } from './wholePhotoScale';

export const UPSCALE_TILE_SIZE = 160;
const CONTEXT = 16;
const CORE_SIZE = UPSCALE_TILE_SIZE - 2 * CONTEXT;
const SCALE = UPSCALE_MODEL_SCALE;
const PREDICTION_TILE_SIZE = SCALE * UPSCALE_TILE_SIZE;
const PREDICTION_TILE_LENGTH = PREDICTION_TILE_SIZE * PREDICTION_TILE_SIZE;
export const UPSCALE_PREDICTION_TILE_LENGTH = PREDICTION_TILE_LENGTH;
export const UPSCALE_RGB_TILE_SIZE = UPSCALE_TILE_SIZE;
export const UPSCALE_RGB_CONTEXT = CONTEXT;
export const UPSCALE_RGB_PREDICTION_TILE_LENGTH = PREDICTION_TILE_LENGTH * 3;
const PREDICTION_ROW_STRIDE = SCALE * PREDICTION_TILE_SIZE;
const DETAIL_FLOOR = 2 / 255;
const DETAIL_STRENGTH = 0.8;
const RESAMPLE_STEPS_PER_YIELD = 128;
const LINEAR_ENCODE_BUCKETS = 65_536;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

let srgb8ToLinear: Float64Array | undefined;
let linearEncodeTable: Uint8Array | undefined;

function ensureOpaqueEncodeTables(): { readonly toLinear: Float64Array; readonly toSrgb: Uint8Array } {
  if (!srgb8ToLinear) {
    srgb8ToLinear = Float64Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
  }
  if (!linearEncodeTable) {
    const steps = ensureLinearEncodeBytesSteps();
    let next = steps.next();
    while (!next.done) next = steps.next();
    const table = new Uint8Array(LINEAR_ENCODE_BUCKETS + 1);
    for (let i = 0; i <= LINEAR_ENCODE_BUCKETS; i += 1) {
      table[i] = linearToSrgbByteFast(i / LINEAR_ENCODE_BUCKETS);
    }
    linearEncodeTable = table;
  }
  return { toLinear: srgb8ToLinear, toSrgb: linearEncodeTable };
}

export type GeneralImageRgbaUpscaler = (
  source: RgbaImage, target: Size, signal: AbortSignal,
) => Promise<RgbaImage>;
export type GeneralImageUpscaler = ((
  source: GeneralImagePixels, target: Readonly<{ width: number; height: number }>, signal: AbortSignal,
) => Promise<GeneralImagePixels>) & {
  readonly upscaleRgba?: GeneralImageRgbaUpscaler;
};
export type UpscaleTileInference = (input: Float32Array) => Promise<Float32Array>;

const retainedUpscales = new WeakMap<GeneralImageRetainedFrame, {
  readonly upscale: GeneralImageUpscaler;
  readonly source: RgbaImage;
  readonly result: RgbaImage;
}>();

/**
 * Wraps a raw-RGBA upscaler so `GeneralImagePixels` callers still work while
 * `renderLayerUpscaleRaster` calls `.upscaleRgba` directly without base64 round-trips.
 */
export function wrapRgbaUpscaler<Extra extends object = Record<never, never>>(
  upscaleRgba: GeneralImageRgbaUpscaler,
  extra?: Extra,
): GeneralImageUpscaler & { readonly upscaleRgba: GeneralImageRgbaUpscaler } & Extra {
  const upscale = async (
    source: GeneralImagePixels,
    target: Readonly<{ width: number; height: number }>,
    signal: AbortSignal,
  ): Promise<GeneralImagePixels> => {
    signal.throwIfAborted();
    const input = decodeGeneralImagePixels(source);
    if (!input || generalImageUpscaleRefusal(source, target)) throw new Error('Invalid upscale dimensions or pixels.');
    const result = await upscaleRgba({ width: source.width, height: source.height, data: input }, target, signal);
    signal.throwIfAborted();
    const pixels = encodeGeneralImagePixels(result.width, result.height, result.data);
    if (!pixels) throw new Error('Invalid upscale raster.');
    return Object.freeze(pixels);
  };
  return Object.assign(upscale, { upscaleRgba }, extra as Extra);
}

export async function renderLayerUpscaleRaster(
  source: RgbaImage, target: Size, upscale: GeneralImageUpscaler, signal: AbortSignal,
): Promise<RgbaImage> {
  signal.throwIfAborted();
  const refusal = generalImageUpscaleRefusal(source, target);
  if (refusal) throw new SourceUnavailableError('reframe:upscale', refusal);
  if (!Number.isSafeInteger(source.width) || !Number.isSafeInteger(source.height) || source.width < 1 || source.height < 1 || source.data.length !== source.width * source.height * 4) {
    throw new SourceUnavailableError('reframe:upscale', GENERAL_IMAGE_UPSCALE_COPY.unavailable);
  }
  if (upscale.upscaleRgba) {
    try {
      const result = await upscale.upscaleRgba(source, target, signal);
      signal.throwIfAborted();
      if (result.width === target.width && result.height === target.height && result.data.length === target.width * target.height * 4) {
        return { width: target.width, height: target.height, data: result.data };
      }
    } catch (error) {
      if (signal.aborted) throw error;
    }
    throw new SourceUnavailableError('reframe:upscale', GENERAL_IMAGE_UPSCALE_COPY.unavailable);
  }
  const encoded = encodeGeneralImagePixels(source.width, source.height, source.data);
  if (!encoded) throw new SourceUnavailableError('reframe:upscale', GENERAL_IMAGE_UPSCALE_COPY.unavailable);
  try {
    const result = await upscale(encoded, target, signal);
    signal.throwIfAborted();
    const data = decodeGeneralImagePixels(result);
    if (result.width === target.width && result.height === target.height && data) return { ...target, data };
  } catch (error) {
    if (signal.aborted) throw error;
  }
  throw new SourceUnavailableError('reframe:upscale', GENERAL_IMAGE_UPSCALE_COPY.unavailable);
}

export function retainLayerUpscale(
  frame: GeneralImageRetainedFrame, source: RgbaImage, result: RgbaImage, upscale: GeneralImageUpscaler,
): void {
  // Bind to the host-owned frame without serializing model pixels or a callable into the planner wire.
  retainedUpscales.set(frame, { source: { ...source, data: source.data.slice() }, result, upscale });
}

export function retainedLayerUpscale(frame: GeneralImageRetainedFrame) {
  return retainedUpscales.get(frame);
}

export function replayLayerUpscale(frame: GeneralImageRetainedFrame, source: RgbaImage, output: Size): RgbaImage | null {
  const retained = retainedUpscales.get(frame);
  if (
    !retained || retained.source.width !== source.width || retained.source.height !== source.height
    || retained.result.width !== output.width || retained.result.height !== output.height
    || retained.source.data.length !== source.data.length
  ) {
    return null;
  }
  const a = retained.source.data;
  const b = source.data;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return null;
  }
  return retained.result;
}

function axisLookup(size: number, outputSize: number) {
  const lows = new Int32Array(outputSize);
  const highs = new Int32Array(outputSize);
  const fractions = new Float32Array(outputSize);
  const maxIndex = size - 1;
  for (let i = 0; i < outputSize; i += 1) {
    const position = clamp((i + 0.5) * size / outputSize - 0.5, 0, maxIndex);
    const low = Math.floor(position);
    lows[i] = low;
    highs[i] = low < maxIndex ? low + 1 : maxIndex;
    fractions[i] = position - low;
  }
  return { lows, highs, fractions };
}

function fillInputTile(
  plane: Float32Array,
  width: number,
  height: number,
  originX: number,
  originY: number,
  tile: Float32Array,
): void {
  const maxX = width - 1;
  const maxY = height - 1;
  for (let row = 0; row < UPSCALE_TILE_SIZE; row += 1) {
    const clampedRow = originY + row - CONTEXT;
    const srcRow = (clampedRow < 0 ? 0 : clampedRow > maxY ? maxY : clampedRow) * width;
    const tileRow = row * UPSCALE_TILE_SIZE;
    for (let col = 0; col < UPSCALE_TILE_SIZE; col += 1) {
      const clampedCol = originX + col - CONTEXT;
      tile[tileRow + col] = plane[srcRow + (clampedCol < 0 ? 0 : clampedCol > maxX ? maxX : clampedCol)]!;
    }
  }
}

function copyPredictionTile(
  result: Float32Array,
  prediction: Float32Array,
  nativeWidth: number,
  originX: number,
  originY: number,
  copiedWidth: number,
  copiedHeight: number,
): void {
  for (let i = 0; i < PREDICTION_TILE_LENGTH; i += 1) {
    if (!Number.isFinite(result[i])) throw new Error('Invalid upscale model output.');
  }
  const baseX = originX * SCALE;
  const baseY = originY * SCALE;
  const contextOffset = CONTEXT * SCALE;
  for (let row = 0; row < copiedHeight; row += 1) {
    const start = (row + contextOffset) * PREDICTION_TILE_SIZE + contextOffset;
    const dstRow = (baseY + row) * nativeWidth + baseX;
    for (let col = 0; col < copiedWidth; col += 1) {
      const p = start + col;
      const center = result[p]!;
      // Compare one source pixel away to tighten existing edges. Ignore low-amplitude texture and JPEG noise.
      const near = (result[p - SCALE]! + result[p + SCALE]!
        + result[p - PREDICTION_ROW_STRIDE]! + result[p + PREDICTION_ROW_STRIDE]!) / 4;
      const detail = center - near;
      prediction[dstRow + col] = detail > DETAIL_FLOOR
        ? center + (detail - DETAIL_FLOOR) * DETAIL_STRENGTH
        : detail < -DETAIL_FLOOR
          ? center - (-detail - DETAIL_FLOOR) * DETAIL_STRENGTH
          : center;
    }
  }
}

/**
 * Synchronous row-slice kernel kept out of the `async` function so V8 TurboFan
 * keeps every scalar in registers instead of spilling across `await` suspension points.
 */
function renderOpaqueUpscaleSlice(
  yStart: number,
  yEnd: number,
  width: number,
  height: number,
  targetWidth: number,
  targetHeight: number,
  nativeWidth: number,
  srcLin: Float64Array,
  plane: Float32Array,
  prediction: Float32Array,
  toSrgb: Uint8Array,
  rx0Tab: Int32Array,
  rx1Tab: Int32Array,
  rfxTab: Float64Array,
  sxLows: Int32Array,
  sxHighs: Int32Array,
  syLows: Int32Array,
  syHighs: Int32Array,
  mxLows: Int32Array,
  mxHighs: Int32Array,
  mxFractions: Float32Array,
  myLows: Int32Array,
  myHighs: Int32Array,
  myFractions: Float32Array,
  output: Uint8ClampedArray,
): void {
  const scaleY = height / targetHeight;
  const maxSrcY = height - 1;
  const linRowStride = width * 3;
  const exactNativeGrid = targetWidth === nativeWidth && targetHeight === height * SCALE;
  for (let y = yStart; y < yEnd; y += 1) {
    const rsy = Math.min(maxSrcY, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const ry0 = Math.floor(rsy);
    const ry1 = ry0 < maxSrcY ? ry0 + 1 : maxSrcY;
    const rfy = rsy - ry0;
    const oneMinusRfy = 1 - rfy;
    const lr0 = ry0 * linRowStride;
    const lr1 = ry1 * linRowStride;

    const sr0 = syLows[y]! * width;
    const sr1 = syHighs[y]! * width;
    const mr0 = myLows[y]! * nativeWidth;
    const mr1 = myHighs[y]! * nativeWidth;
    const fy = myFractions[y]!;
    const oneMinusFy = 1 - fy;
    let p = y * targetWidth * 4;
    for (let x = 0; x < targetWidth; x += 1, p += 4) {
      const ox0 = rx0Tab[x]!;
      const ox1 = rx1Tab[x]!;
      const rfx = rfxTab[x]!;
      const oneMinusRfx = 1 - rfx;
      const w00 = oneMinusRfx * oneMinusRfy;
      const w01 = rfx * oneMinusRfy;
      const w10 = oneMinusRfx * rfy;
      const w11 = rfx * rfy;
      const i00 = lr0 + ox0;
      const i01 = lr0 + ox1;
      const i10 = lr1 + ox0;
      const i11 = lr1 + ox1;
      const rLin = srcLin[i00]! * w00 + srcLin[i01]! * w01 + srcLin[i10]! * w10 + srcLin[i11]! * w11;
      const gLin = srcLin[i00 + 1]! * w00 + srcLin[i01 + 1]! * w01 + srcLin[i10 + 1]! * w10 + srcLin[i11 + 1]! * w11;
      const bLin = srcLin[i00 + 2]! * w00 + srcLin[i01 + 2]! * w01 + srcLin[i10 + 2]! * w10 + srcLin[i11 + 2]! * w11;

      const rb = (rLin * LINEAR_ENCODE_BUCKETS) >>> 0;
      const rl = toSrgb[rb]!;
      const r = rLin >= 0 && rLin < 1 && rl === toSrgb[rb + 1]
        ? rl
        : linearToSrgbByteFast(rLin / ((255 * w00 + 255 * w01 + 255 * w10 + 255 * w11) / 255));

      const gb = (gLin * LINEAR_ENCODE_BUCKETS) >>> 0;
      const gl = toSrgb[gb]!;
      const g = gLin >= 0 && gLin < 1 && gl === toSrgb[gb + 1]
        ? gl
        : linearToSrgbByteFast(gLin / ((255 * w00 + 255 * w01 + 255 * w10 + 255 * w11) / 255));

      const bb = (bLin * LINEAR_ENCODE_BUCKETS) >>> 0;
      const bl0 = toSrgb[bb]!;
      const bl = bLin >= 0 && bLin < 1 && bl0 === toSrgb[bb + 1]
        ? bl0
        : linearToSrgbByteFast(bLin / ((255 * w00 + 255 * w01 + 255 * w10 + 255 * w11) / 255));

      const sx0 = sxLows[x]!;
      const sx1 = sxHighs[x]!;
      const pa = plane[sr0 + sx0]!;
      const pb = plane[sr0 + sx1]!;
      const pc = plane[sr1 + sx0]!;
      const pd = plane[sr1 + sx1]!;
      let minP = pa < pb ? pa : pb;
      let maxP = pa > pb ? pa : pb;
      if (pc < minP) minP = pc; else if (pc > maxP) maxP = pc;
      if (pd < minP) minP = pd; else if (pd > maxP) maxP = pd;
      const low = 255 * minP;
      const high = 255 * maxP;
      let targetLuma: number;
      if (exactNativeGrid) {
        targetLuma = 255 * prediction[mr0 + x]!;
      } else {
        const mx0 = mxLows[x]!;
        const mx1 = mxHighs[x]!;
        const fx = mxFractions[x]!;
        const oneMinusFx = 1 - fx;
        const top = prediction[mr0 + mx0]! * oneMinusFx + prediction[mr0 + mx1]! * fx;
        const bottom = prediction[mr1 + mx0]! * oneMinusFx + prediction[mr1 + mx1]! * fx;
        targetLuma = 255 * (top * oneMinusFy + bottom * fy);
      }
      const existing = 0.299 * r + 0.587 * g + 0.114 * bl;
      // Bound the learned luminance to local source tones and keep channel differences when approaching gamut edges.
      if (targetLuma < low) targetLuma = low;
      else if (targetLuma > high) targetLuma = high;
      let detail = targetLuma - existing;
      if (detail < -36) detail = -36;
      else if (detail > 36) detail = 36;
      let minRgb = r < g ? r : g;
      if (bl < minRgb) minRgb = bl;
      let maxRgb = r > g ? r : g;
      if (bl > maxRgb) maxRgb = bl;
      const minDelta = -minRgb;
      const maxDelta = 255 - maxRgb;
      let delta = detail;
      if (delta < minDelta) delta = minDelta;
      else if (delta > maxDelta) delta = maxDelta;
      output[p] = r + delta;
      output[p + 1] = g + delta;
      output[p + 2] = bl + delta;
      output[p + 3] = 255;
    }
  }
}

function injectAlphaLuminanceSlice(
  yStart: number,
  yEnd: number,
  width: number,
  targetWidth: number,
  nativeWidth: number,
  input: Uint8Array,
  plane: Float32Array,
  prediction: Float32Array,
  sxLows: Int32Array,
  sxHighs: Int32Array,
  syLows: Int32Array,
  syHighs: Int32Array,
  mxLows: Int32Array,
  mxHighs: Int32Array,
  mxFractions: Float32Array,
  myLows: Int32Array,
  myHighs: Int32Array,
  myFractions: Float32Array,
  output: Uint8ClampedArray,
): void {
  for (let y = yStart; y < yEnd; y += 1) {
    const sr0 = syLows[y]! * width;
    const sr1 = syHighs[y]! * width;
    const mr0 = myLows[y]! * nativeWidth;
    const mr1 = myHighs[y]! * nativeWidth;
    const fy = myFractions[y]!;
    const oneMinusFy = 1 - fy;
    let p = y * targetWidth * 4;
    for (let x = 0; x < targetWidth; x += 1, p += 4) {
      const sx0 = sxLows[x]!;
      const sx1 = sxHighs[x]!;
      const a = sr0 + sx0;
      const b = sr0 + sx1;
      const c = sr1 + sx0;
      const d = sr1 + sx1;
      if (input[a * 4 + 3] !== 255 || input[b * 4 + 3] !== 255 || input[c * 4 + 3] !== 255 || input[d * 4 + 3] !== 255) continue;
      const pa = plane[a]!;
      const pb = plane[b]!;
      const pc = plane[c]!;
      const pd = plane[d]!;
      let minP = pa < pb ? pa : pb;
      let maxP = pa > pb ? pa : pb;
      if (pc < minP) minP = pc; else if (pc > maxP) maxP = pc;
      if (pd < minP) minP = pd; else if (pd > maxP) maxP = pd;
      const low = 255 * minP;
      const high = 255 * maxP;
      const mx0 = mxLows[x]!;
      const mx1 = mxHighs[x]!;
      const fx = mxFractions[x]!;
      const oneMinusFx = 1 - fx;
      const top = prediction[mr0 + mx0]! * oneMinusFx + prediction[mr0 + mx1]! * fx;
      const bottom = prediction[mr1 + mx0]! * oneMinusFx + prediction[mr1 + mx1]! * fx;
      const r = output[p]!;
      const g = output[p + 1]!;
      const bl = output[p + 2]!;
      const existing = 0.299 * r + 0.587 * g + 0.114 * bl;
      let targetLuma = 255 * (top * oneMinusFy + bottom * fy);
      if (targetLuma < low) targetLuma = low;
      else if (targetLuma > high) targetLuma = high;
      let detail = targetLuma - existing;
      if (detail < -36) detail = -36;
      else if (detail > 36) detail = 36;
      let minRgb = r < g ? r : g;
      if (bl < minRgb) minRgb = bl;
      let maxRgb = r > g ? r : g;
      if (bl > maxRgb) maxRgb = bl;
      const minDelta = -minRgb;
      const maxDelta = 255 - maxRgb;
      let delta = detail;
      if (delta < minDelta) delta = minDelta;
      else if (delta > maxDelta) delta = maxDelta;
      output[p] = r + delta;
      output[p + 1] = g + delta;
      output[p + 2] = bl + delta;
    }
  }
}

/**
 * Raw-RGBA entry point used directly by `renderLayerUpscaleRaster` and `upscale.worker.ts` without base64 round-trips.
 * The model sees encoded luminance. Alpha and colours come from the existing straight-alpha, linear-light resize.
 */
export async function renderGeneralImageUpscaleRgba(
  source: RgbaImage, target: Size, infer: UpscaleTileInference, signal: AbortSignal,
): Promise<RgbaImage> {
  signal.throwIfAborted();
  const { width, height, data: input } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || input.length !== width * height * 4 || generalImageUpscaleRefusal(source, target)) {
    throw new Error('Invalid upscale dimensions or pixels.');
  }
  const nativeWidth = width * SCALE;
  const nativeHeight = height * SCALE;
  const pixelCount = width * height;
  const plane = new Float32Array(pixelCount);
  let allOpaque = true;
  for (let i = 0, p = 0; i < pixelCount; i += 1, p += 4) {
    plane[i] = (0.299 * input[p]! + 0.587 * input[p + 1]! + 0.114 * input[p + 2]!) / 255;
    if (input[p + 3]! !== 255) allOpaque = false;
  }

  // Only copy the center of each tile. The entire receptive field is available on both sides of each seam.
  const prediction = new Float32Array(nativeWidth * nativeHeight);
  const tile = new Float32Array(UPSCALE_TILE_SIZE * UPSCALE_TILE_SIZE);
  for (let y = 0; y < height; y += CORE_SIZE) {
    for (let x = 0; x < width; x += CORE_SIZE) {
      signal.throwIfAborted();
      fillInputTile(plane, width, height, x, y, tile);
      const result = await infer(tile);
      if (result.length !== PREDICTION_TILE_LENGTH) throw new Error('Invalid upscale model output.');
      const copiedWidth = Math.min(CORE_SIZE, width - x) * SCALE;
      const copiedHeight = Math.min(CORE_SIZE, height - y) * SCALE;
      copyPredictionTile(result, prediction, nativeWidth, x, y, copiedWidth, copiedHeight);
      await yieldPixelSlice();
    }
  }

  const targetWidth = target.width;
  const targetHeight = target.height;
  const xSource = axisLookup(width, targetWidth);
  const ySource = axisLookup(height, targetHeight);
  const xModel = axisLookup(nativeWidth, targetWidth);
  const yModel = axisLookup(nativeHeight, targetHeight);
  const sxLows = xSource.lows;
  const sxHighs = xSource.highs;
  const syLows = ySource.lows;
  const syHighs = ySource.highs;
  const mxLows = xModel.lows;
  const mxHighs = xModel.highs;
  const mxFractions = xModel.fractions;
  const myLows = yModel.lows;
  const myHighs = yModel.highs;
  const myFractions = yModel.fractions;

  // Keep `output` as Uint8ClampedArray through luminance injection so float writes keep ToUint8Clamp rounding.
  let output: Uint8ClampedArray;
  if (allOpaque) {
    // Fused linear-light bilinear resize + luminance injection for opaque sources (skips alpha weighting,
    // generator yield overhead, and an intermediate 16 MB RGBA write/read pass while staying bit-identical).
    const { toLinear, toSrgb } = ensureOpaqueEncodeTables();
    output = new Uint8ClampedArray(targetWidth * targetHeight * 4);
    const srcLin = new Float64Array(pixelCount * 3);
    for (let i = 0, p = 0, q = 0; i < pixelCount; i += 1, p += 4, q += 3) {
      srcLin[q] = toLinear[input[p]!]!;
      srcLin[q + 1] = toLinear[input[p + 1]!]!;
      srcLin[q + 2] = toLinear[input[p + 2]!]!;
    }
    const scaleX = width / targetWidth;
    const maxSrcX = width - 1;
    const rx0Tab = new Int32Array(targetWidth);
    const rx1Tab = new Int32Array(targetWidth);
    const rfxTab = new Float64Array(targetWidth);
    for (let x = 0; x < targetWidth; x += 1) {
      const sx = Math.min(maxSrcX, Math.max(0, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(sx);
      rx0Tab[x] = x0 * 3;
      rx1Tab[x] = (x0 < maxSrcX ? x0 + 1 : maxSrcX) * 3;
      rfxTab[x] = sx - x0;
    }
    for (let yStart = 0; yStart < targetHeight; yStart += 64) {
      const yEnd = Math.min(targetHeight, yStart + 64);
      renderOpaqueUpscaleSlice(
        yStart, yEnd, width, height, targetWidth, targetHeight, nativeWidth,
        srcLin, plane, prediction, toSrgb, rx0Tab, rx1Tab, rfxTab,
        sxLows, sxHighs, syLows, syHighs, mxLows, mxHighs, mxFractions, myLows, myHighs, myFractions, output,
      );
      if (yEnd < targetHeight) {
        signal.throwIfAborted();
        await yieldPixelSlice();
      }
    }
  } else {
    const resized = resampleBilinearSteps(
      { width, height, data: new Uint8ClampedArray(input.buffer, input.byteOffset, input.byteLength) },
      targetWidth,
      targetHeight,
    );
    let image = resized.next();
    let stepsSinceYield = 0;
    while (!image.done) {
      stepsSinceYield += 1;
      if (stepsSinceYield === RESAMPLE_STEPS_PER_YIELD) {
        stepsSinceYield = 0;
        signal.throwIfAborted();
        await yieldPixelSlice();
      }
      image = resized.next();
    }
    signal.throwIfAborted();
    output = image.value.data;
    for (let yStart = 0; yStart < targetHeight; yStart += 64) {
      const yEnd = Math.min(targetHeight, yStart + 64);
      injectAlphaLuminanceSlice(
        yStart, yEnd, width, targetWidth, nativeWidth, input, plane, prediction,
        sxLows, sxHighs, syLows, syHighs, mxLows, mxHighs, mxFractions, myLows, myHighs, myFractions, output,
      );
      if (yEnd < targetHeight) {
        signal.throwIfAborted();
        await yieldPixelSlice();
      }
    }
  }
  signal.throwIfAborted();
  return {
    width: targetWidth,
    height: targetHeight,
    data: new Uint8Array(output.buffer, output.byteOffset, output.byteLength),
  };
}

export interface UpscaleRgbTileGeometry {
  readonly tileSize?: number;
  readonly context?: number;
}

function fillRgbInputTile(
  rgbPlane: Float32Array,
  width: number,
  height: number,
  originX: number,
  originY: number,
  tileSize: number,
  context: number,
  tile: Float32Array,
): void {
  const maxX = width - 1;
  const maxY = height - 1;
  for (let row = 0; row < tileSize; row += 1) {
    const clampedRow = originY + row - context;
    const srcRow = (clampedRow < 0 ? 0 : clampedRow > maxY ? maxY : clampedRow) * width;
    const tileRow = row * tileSize;
    for (let col = 0; col < tileSize; col += 1) {
      const clampedCol = originX + col - context;
      const srcIdx = (srcRow + (clampedCol < 0 ? 0 : clampedCol > maxX ? maxX : clampedCol)) * 3;
      const dstIdx = (tileRow + col) * 3;
      tile[dstIdx] = rgbPlane[srcIdx]!;
      tile[dstIdx + 1] = rgbPlane[srcIdx + 1]!;
      tile[dstIdx + 2] = rgbPlane[srcIdx + 2]!;
    }
  }
}

function copyRgbPredictionTileToRgb8(
  result: Float32Array,
  prediction: Uint8ClampedArray,
  nativeWidth: number,
  originX: number,
  originY: number,
  copiedWidth: number,
  copiedHeight: number,
  predTileSize: number,
  contextOffset: number,
): void {
  const expectedLength = predTileSize * predTileSize * 3;
  for (let i = 0; i < expectedLength; i += 1) {
    if (!Number.isFinite(result[i])) throw new Error('Invalid upscale model output.');
  }
  const baseX = originX * SCALE;
  const baseY = originY * SCALE;
  for (let row = 0; row < copiedHeight; row += 1) {
    const srcRow = ((row + contextOffset) * predTileSize + contextOffset) * 3;
    const dstRow = ((baseY + row) * nativeWidth + baseX) * 3;
    for (let col = 0; col < copiedWidth; col += 1) {
      const s = srcRow + col * 3;
      const d = dstRow + col * 3;
      prediction[d] = Math.round(clamp(result[s]!, 0, 1) * 255);
      prediction[d + 1] = Math.round(clamp(result[s + 1]!, 0, 1) * 255);
      prediction[d + 2] = Math.round(clamp(result[s + 2]!, 0, 1) * 255);
    }
  }
}

function copyRgbPredictionTileDirectRgba(
  result: Float32Array,
  output: Uint8ClampedArray,
  nativeWidth: number,
  originX: number,
  originY: number,
  copiedWidth: number,
  copiedHeight: number,
  predTileSize: number,
  contextOffset: number,
): void {
  const expectedLength = predTileSize * predTileSize * 3;
  for (let i = 0; i < expectedLength; i += 1) {
    if (!Number.isFinite(result[i])) throw new Error('Invalid upscale model output.');
  }
  const baseX = originX * SCALE;
  const baseY = originY * SCALE;
  for (let row = 0; row < copiedHeight; row += 1) {
    const srcRow = ((row + contextOffset) * predTileSize + contextOffset) * 3;
    const dstRow = ((baseY + row) * nativeWidth + baseX) * 4;
    for (let col = 0; col < copiedWidth; col += 1) {
      const s = srcRow + col * 3;
      const d = dstRow + col * 4;
      output[d] = Math.round(clamp(result[s]!, 0, 1) * 255);
      output[d + 1] = Math.round(clamp(result[s + 1]!, 0, 1) * 255);
      output[d + 2] = Math.round(clamp(result[s + 2]!, 0, 1) * 255);
      output[d + 3] = 255;
    }
  }
}

function resampleRgbPredictionSlice(
  yStart: number,
  yEnd: number,
  nativeWidth: number,
  nativeHeight: number,
  targetWidth: number,
  targetHeight: number,
  prediction: Uint8ClampedArray,
  toLinear: Float64Array,
  toSrgb: Uint8Array,
  rx0Tab: Int32Array,
  rx1Tab: Int32Array,
  rfxTab: Float64Array,
  output: Uint8ClampedArray,
  sourceWidth?: number,
  sourceInput?: Uint8Array,
  sxLows?: Int32Array,
  sxHighs?: Int32Array,
  syLows?: Int32Array,
  syHighs?: Int32Array,
): void {
  const scaleY = nativeHeight / targetHeight;
  const maxNativeY = nativeHeight - 1;
  const rowStride = nativeWidth * 3;
  const checkAlpha = sourceInput !== undefined && sourceWidth !== undefined
    && sxLows !== undefined && sxHighs !== undefined && syLows !== undefined && syHighs !== undefined;
  for (let y = yStart; y < yEnd; y += 1) {
    const rsy = Math.min(maxNativeY, Math.max(0, (y + 0.5) * scaleY - 0.5));
    const ry0 = Math.floor(rsy);
    const ry1 = ry0 < maxNativeY ? ry0 + 1 : maxNativeY;
    const rfy = rsy - ry0;
    const oneMinusRfy = 1 - rfy;
    const r0 = ry0 * rowStride;
    const r1 = ry1 * rowStride;
    const sr0 = checkAlpha ? syLows[y]! * sourceWidth : 0;
    const sr1 = checkAlpha ? syHighs[y]! * sourceWidth : 0;
    let p = y * targetWidth * 4;
    for (let x = 0; x < targetWidth; x += 1, p += 4) {
      if (checkAlpha) {
        const sx0 = sxLows[x]!;
        const sx1 = sxHighs[x]!;
        if (
          sourceInput[(sr0 + sx0) * 4 + 3] !== 255
          || sourceInput[(sr0 + sx1) * 4 + 3] !== 255
          || sourceInput[(sr1 + sx0) * 4 + 3] !== 255
          || sourceInput[(sr1 + sx1) * 4 + 3] !== 255
        ) {
          continue;
        }
      }
      const ox0 = rx0Tab[x]!;
      const ox1 = rx1Tab[x]!;
      const rfx = rfxTab[x]!;
      const oneMinusRfx = 1 - rfx;
      const w00 = oneMinusRfx * oneMinusRfy;
      const w01 = rfx * oneMinusRfy;
      const w10 = oneMinusRfx * rfy;
      const w11 = rfx * rfy;
      const i00 = r0 + ox0;
      const i01 = r0 + ox1;
      const i10 = r1 + ox0;
      const i11 = r1 + ox1;
      const rLin = toLinear[prediction[i00]!]! * w00 + toLinear[prediction[i01]!]! * w01
        + toLinear[prediction[i10]!]! * w10 + toLinear[prediction[i11]!]! * w11;
      const gLin = toLinear[prediction[i00 + 1]!]! * w00 + toLinear[prediction[i01 + 1]!]! * w01
        + toLinear[prediction[i10 + 1]!]! * w10 + toLinear[prediction[i11 + 1]!]! * w11;
      const bLin = toLinear[prediction[i00 + 2]!]! * w00 + toLinear[prediction[i01 + 2]!]! * w01
        + toLinear[prediction[i10 + 2]!]! * w10 + toLinear[prediction[i11 + 2]!]! * w11;

      const rb = (rLin * LINEAR_ENCODE_BUCKETS) >>> 0;
      const rl = toSrgb[rb]!;
      output[p] = rLin >= 0 && rLin < 1 && rl === toSrgb[rb + 1] ? rl : linearToSrgbByteFast(rLin);
      const gb = (gLin * LINEAR_ENCODE_BUCKETS) >>> 0;
      const gl = toSrgb[gb]!;
      output[p + 1] = gLin >= 0 && gLin < 1 && gl === toSrgb[gb + 1] ? gl : linearToSrgbByteFast(gLin);
      const bb = (bLin * LINEAR_ENCODE_BUCKETS) >>> 0;
      const bl = toSrgb[bb]!;
      output[p + 2] = bLin >= 0 && bLin < 1 && bl === toSrgb[bb + 1] ? bl : linearToSrgbByteFast(bLin);
      if (!checkAlpha) output[p + 3] = 255;
    }
  }
}

/**
 * Tiled RGB x4 upscaler for compact Real-ESRGAN-class (SRVGGNetCompact) models.
 * Writes directly into the target RGBA raster for opaque 4x outputs (avoiding a 48 MB intermediate buffer),
 * resamples in linear light when target < 4x, and preserves straight-alpha edges via `resampleBilinearSteps`.
 */
export async function renderGeneralImageRgbUpscaleRgba(
  source: RgbaImage,
  target: Size,
  infer: UpscaleTileInference,
  signal: AbortSignal,
  geometry: UpscaleRgbTileGeometry = {},
): Promise<RgbaImage> {
  signal.throwIfAborted();
  const { width, height, data: input } = source;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || input.length !== width * height * 4 || generalImageUpscaleRefusal(source, target)) {
    throw new Error('Invalid upscale dimensions or pixels.');
  }
  const tileSize = geometry.tileSize ?? UPSCALE_RGB_TILE_SIZE;
  const context = geometry.context ?? UPSCALE_RGB_CONTEXT;
  const coreSize = tileSize - 2 * context;
  if (!Number.isSafeInteger(tileSize) || !Number.isSafeInteger(context) || context < 0 || coreSize < 1) {
    throw new Error('Invalid upscale tile geometry.');
  }
  const predTileSize = tileSize * SCALE;
  const predTileLength = predTileSize * predTileSize * 3;
  const contextOffset = context * SCALE;
  const nativeWidth = width * SCALE;
  const nativeHeight = height * SCALE;
  const pixelCount = width * height;
  const rgbPlane = new Float32Array(pixelCount * 3);
  let allOpaque = true;
  for (let i = 0, p = 0, q = 0; i < pixelCount; i += 1, p += 4, q += 3) {
    rgbPlane[q] = input[p]! / 255;
    rgbPlane[q + 1] = input[p + 1]! / 255;
    rgbPlane[q + 2] = input[p + 2]! / 255;
    if (input[p + 3]! !== 255) allOpaque = false;
  }

  const targetWidth = target.width;
  const targetHeight = target.height;
  const exactNativeOpaque = allOpaque && targetWidth === nativeWidth && targetHeight === nativeHeight;
  const directOutput = exactNativeOpaque ? new Uint8ClampedArray(targetWidth * targetHeight * 4) : null;
  const prediction = exactNativeOpaque ? null : new Uint8ClampedArray(nativeWidth * nativeHeight * 3);
  const tile = new Float32Array(tileSize * tileSize * 3);

  for (let y = 0; y < height; y += coreSize) {
    for (let x = 0; x < width; x += coreSize) {
      signal.throwIfAborted();
      fillRgbInputTile(rgbPlane, width, height, x, y, tileSize, context, tile);
      const result = await infer(tile);
      if (result.length !== predTileLength) throw new Error('Invalid upscale model output.');
      const copiedWidth = Math.min(coreSize, width - x) * SCALE;
      const copiedHeight = Math.min(coreSize, height - y) * SCALE;
      if (directOutput) {
        copyRgbPredictionTileDirectRgba(result, directOutput, nativeWidth, x, y, copiedWidth, copiedHeight, predTileSize, contextOffset);
      } else {
        copyRgbPredictionTileToRgb8(result, prediction!, nativeWidth, x, y, copiedWidth, copiedHeight, predTileSize, contextOffset);
      }
      await yieldPixelSlice();
    }
  }

  if (directOutput) {
    signal.throwIfAborted();
    return {
      width: targetWidth,
      height: targetHeight,
      data: new Uint8Array(directOutput.buffer, directOutput.byteOffset, directOutput.byteLength),
    };
  }

  const { toLinear, toSrgb } = ensureOpaqueEncodeTables();
  const scaleX = nativeWidth / targetWidth;
  const maxNativeX = nativeWidth - 1;
  const rx0Tab = new Int32Array(targetWidth);
  const rx1Tab = new Int32Array(targetWidth);
  const rfxTab = new Float64Array(targetWidth);
  for (let x = 0; x < targetWidth; x += 1) {
    const sx = Math.min(maxNativeX, Math.max(0, (x + 0.5) * scaleX - 0.5));
    const x0 = Math.floor(sx);
    rx0Tab[x] = x0 * 3;
    rx1Tab[x] = (x0 < maxNativeX ? x0 + 1 : maxNativeX) * 3;
    rfxTab[x] = sx - x0;
  }

  let output: Uint8ClampedArray;
  if (allOpaque) {
    output = new Uint8ClampedArray(targetWidth * targetHeight * 4);
    for (let yStart = 0; yStart < targetHeight; yStart += 64) {
      const yEnd = Math.min(targetHeight, yStart + 64);
      resampleRgbPredictionSlice(
        yStart, yEnd, nativeWidth, nativeHeight, targetWidth, targetHeight,
        prediction!, toLinear, toSrgb, rx0Tab, rx1Tab, rfxTab, output,
      );
      if (yEnd < targetHeight) {
        signal.throwIfAborted();
        await yieldPixelSlice();
      }
    }
  } else {
    const resized = resampleBilinearSteps(
      { width, height, data: new Uint8ClampedArray(input.buffer, input.byteOffset, input.byteLength) },
      targetWidth,
      targetHeight,
    );
    let image = resized.next();
    let stepsSinceYield = 0;
    while (!image.done) {
      stepsSinceYield += 1;
      if (stepsSinceYield === RESAMPLE_STEPS_PER_YIELD) {
        stepsSinceYield = 0;
        signal.throwIfAborted();
        await yieldPixelSlice();
      }
      image = resized.next();
    }
    signal.throwIfAborted();
    output = image.value.data;
    const xSource = axisLookup(width, targetWidth);
    const ySource = axisLookup(height, targetHeight);
    for (let yStart = 0; yStart < targetHeight; yStart += 64) {
      const yEnd = Math.min(targetHeight, yStart + 64);
      resampleRgbPredictionSlice(
        yStart, yEnd, nativeWidth, nativeHeight, targetWidth, targetHeight,
        prediction!, toLinear, toSrgb, rx0Tab, rx1Tab, rfxTab, output,
        width, input, xSource.lows, xSource.highs, ySource.lows, ySource.highs,
      );
      if (yEnd < targetHeight) {
        signal.throwIfAborted();
        await yieldPixelSlice();
      }
    }
  }

  signal.throwIfAborted();
  return {
    width: targetWidth,
    height: targetHeight,
    data: new Uint8Array(output.buffer, output.byteOffset, output.byteLength),
  };
}

/** The model sees encoded luminance. Alpha and colours come from the existing straight-alpha, linear-light resize. */
export async function renderGeneralImageUpscale(
  source: GeneralImagePixels, target: Readonly<{ width: number; height: number }>, infer: UpscaleTileInference, signal: AbortSignal,
): Promise<GeneralImagePixels> {
  signal.throwIfAborted();
  const input = decodeGeneralImagePixels(source);
  if (!input || generalImageUpscaleRefusal(source, target)) throw new Error('Invalid upscale dimensions or pixels.');
  const result = await renderGeneralImageUpscaleRgba({ width: source.width, height: source.height, data: input }, target, infer, signal);
  signal.throwIfAborted();
  const pixels = encodeGeneralImagePixels(result.width, result.height, result.data);
  if (!pixels) throw new Error('Invalid upscale raster.');
  return Object.freeze(pixels);
}

export function measureGeneralImageUpscale(source: GeneralImagePixels, result: GeneralImagePixels) {
  const before = decodeGeneralImagePixels(source);
  const enlarged = decodeGeneralImagePixels(result);
  if (!before || !enlarged || generalImageUpscaleRefusal(source, result)) return null;
  const downsampled = downsampleWholePhotoRgba(enlarged, result.width, result.height, source.width, source.height);
  let opaquePixels = 0;
  let sum = 0;
  for (let i = 0; i < before.length; i += 4) {
    const sourceAlpha = before[i + 3]! / 255;
    const projectedAlpha = downsampled[i + 3]! / 255;
    for (let channel = 0; channel < 3; channel += 1) sum += Math.abs(before[i + channel]! * sourceAlpha - downsampled[i + channel]! * projectedAlpha);
    sum += 255 * Math.abs(sourceAlpha - projectedAlpha);
  }
  for (let i = 3; i < enlarged.length; i += 4) if (enlarged[i] === 255) opaquePixels += 1;
  const meanAbsoluteDelta = sum / before.length;
  const pixels = encodeGeneralImagePixels(source.width, source.height, downsampled)!;
  return { pixels, meanAbsoluteDelta, opaquePixels };
}
