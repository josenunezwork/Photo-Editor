import { resampleBilinearSteps } from '@/lib/bilinearResample';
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
const DETAIL_FLOOR = 2 / 255;
const DETAIL_STRENGTH = 0.8;
const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));
const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

export type GeneralImageUpscaler = (
  source: GeneralImagePixels, target: Readonly<{ width: number; height: number }>, signal: AbortSignal,
) => Promise<GeneralImagePixels>;
export type UpscaleTileInference = (input: Float32Array) => Promise<Float32Array>;

const retainedUpscales = new WeakMap<GeneralImageRetainedFrame, {
  readonly upscale: GeneralImageUpscaler;
  readonly source: RgbaImage;
  readonly result: RgbaImage;
}>();

export async function renderLayerUpscaleRaster(
  source: RgbaImage, target: Size, upscale: GeneralImageUpscaler, signal: AbortSignal,
): Promise<RgbaImage> {
  signal.throwIfAborted();
  const refusal = generalImageUpscaleRefusal(source, target);
  if (refusal) throw new SourceUnavailableError('reframe:upscale', refusal);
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
  return retained && retained.source.width === source.width && retained.source.height === source.height
    && retained.result.width === output.width && retained.result.height === output.height
    && retained.source.data.length === source.data.length && retained.source.data.every((value, index) => value === source.data[index])
    ? retained.result : null;
}

function axisLookup(size: number, outputSize: number) {
  const lows = new Int32Array(outputSize);
  const fractions = new Float32Array(outputSize);
  for (let i = 0; i < outputSize; i += 1) {
    const position = clamp((i + 0.5) * size / outputSize - 0.5, 0, size - 1);
    lows[i] = Math.floor(position);
    fractions[i] = position - lows[i]!;
  }
  return { lows, fractions };
}

/** The model sees encoded luminance. Alpha and colours come from the existing straight-alpha, linear-light resize. */
export async function renderGeneralImageUpscale(
  source: GeneralImagePixels, target: Readonly<{ width: number; height: number }>, infer: UpscaleTileInference, signal: AbortSignal,
): Promise<GeneralImagePixels> {
  signal.throwIfAborted();
  const input = decodeGeneralImagePixels(source);
  if (!input || generalImageUpscaleRefusal(source, target)) throw new Error('Invalid upscale dimensions or pixels.');
  const { width, height } = source;
  const nativeWidth = width * SCALE;
  const nativeHeight = height * SCALE;
  const plane = new Float32Array(width * height);
  for (let i = 0; i < plane.length; i += 1) {
    const p = i * 4;
    plane[i] = luma(input[p]!, input[p + 1]!, input[p + 2]!) / 255;
  }

  // Only copy the center of each tile. The entire receptive field is available on both sides of each seam.
  const prediction = new Float32Array(nativeWidth * nativeHeight);
  const tile = new Float32Array(UPSCALE_TILE_SIZE ** 2);
  for (let y = 0; y < height; y += CORE_SIZE) {
    for (let x = 0; x < width; x += CORE_SIZE) {
      signal.throwIfAborted();
      for (let row = 0; row < UPSCALE_TILE_SIZE; row += 1) {
        const srcRow = clamp(y + row - CONTEXT, 0, height - 1) * width;
        for (let col = 0; col < UPSCALE_TILE_SIZE; col += 1) {
          tile[row * UPSCALE_TILE_SIZE + col] = plane[srcRow + clamp(x + col - CONTEXT, 0, width - 1)]!;
        }
      }
      const result = await infer(tile);
      if (result.length !== PREDICTION_TILE_SIZE ** 2 || !result.every(Number.isFinite)) throw new Error('Invalid upscale model output.');
      const copiedWidth = Math.min(CORE_SIZE, width - x) * SCALE;
      const copiedHeight = Math.min(CORE_SIZE, height - y) * SCALE;
      for (let row = 0; row < copiedHeight; row += 1) {
        const start = (row + CONTEXT * SCALE) * PREDICTION_TILE_SIZE + CONTEXT * SCALE;
        const dstRow = (y * SCALE + row) * nativeWidth + x * SCALE;
        for (let col = 0; col < copiedWidth; col += 1) {
          const p = start + col;
          const center = result[p]!;
          // Compare one source pixel away to tighten existing edges. Ignore low-amplitude texture and JPEG noise.
          const near = (result[p - SCALE]! + result[p + SCALE]!
            + result[p - SCALE * PREDICTION_TILE_SIZE]! + result[p + SCALE * PREDICTION_TILE_SIZE]!) / 4;
          const detail = center - near;
          prediction[dstRow + col] = center + Math.sign(detail) * Math.max(0, Math.abs(detail) - DETAIL_FLOOR) * DETAIL_STRENGTH;
        }
      }
      await yieldPixelSlice();
    }
  }

  const resized = resampleBilinearSteps({ width, height, data: new Uint8ClampedArray(input.buffer, input.byteOffset, input.byteLength) }, target.width, target.height);
  let image = resized.next();
  while (!image.done) {
    signal.throwIfAborted();
    await yieldPixelSlice();
    image = resized.next();
  }
  const output = image.value.data;
  const xSource = axisLookup(width, target.width);
  const ySource = axisLookup(height, target.height);
  const xModel = axisLookup(nativeWidth, target.width);
  const yModel = axisLookup(nativeHeight, target.height);
  for (let y = 0; y < target.height; y += 1) {
    const sy = ySource.lows[y]!;
    const sr0 = sy * width;
    const sr1 = Math.min(sy + 1, height - 1) * width;
    const my = yModel.lows[y]!;
    const mr0 = my * nativeWidth;
    const mr1 = Math.min(my + 1, nativeHeight - 1) * nativeWidth;
    const fy = yModel.fractions[y]!;
    for (let x = 0; x < target.width; x += 1) {
      const sx0 = xSource.lows[x]!;
      const sx1 = Math.min(sx0 + 1, width - 1);
      const a = sr0 + sx0, b = sr0 + sx1, c = sr1 + sx0, d = sr1 + sx1;
      if (input[a * 4 + 3] !== 255 || input[b * 4 + 3] !== 255 || input[c * 4 + 3] !== 255 || input[d * 4 + 3] !== 255) continue;
      const low = 255 * Math.min(plane[a]!, plane[b]!, plane[c]!, plane[d]!);
      const high = 255 * Math.max(plane[a]!, plane[b]!, plane[c]!, plane[d]!);
      const mx0 = xModel.lows[x]!, mx1 = Math.min(mx0 + 1, nativeWidth - 1);
      const fx = xModel.fractions[x]!;
      const top = prediction[mr0 + mx0]! * (1 - fx) + prediction[mr0 + mx1]! * fx;
      const bottom = prediction[mr1 + mx0]! * (1 - fx) + prediction[mr1 + mx1]! * fx;
      const p = (y * target.width + x) * 4;
      const r = output[p]!, g = output[p + 1]!, bl = output[p + 2]!;
      const existing = luma(r, g, bl);
      // Bound the learned luminance to local source tones and keep channel differences when approaching gamut edges.
      const detail = clamp(clamp(255 * (top * (1 - fy) + bottom * fy), low, high) - existing, -36, 36);
      const delta = clamp(detail, -Math.min(r, g, bl), 255 - Math.max(r, g, bl));
      output[p] = r + delta; output[p + 1] = g + delta; output[p + 2] = bl + delta;
    }
    if (y % 32 === 31) {
      signal.throwIfAborted();
      await yieldPixelSlice();
    }
  }
  signal.throwIfAborted();
  const pixels = encodeGeneralImagePixels(target.width, target.height, new Uint8Array(output.buffer));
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
