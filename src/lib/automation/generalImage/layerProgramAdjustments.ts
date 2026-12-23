import { usesEdgeSafeDetail } from '@/engine/ops/registry';
import { CLARITY_EPS, clarityGuideSigma, edgeSafeDetailLinear, linearLightness } from '@/engine/ops/edgeSafeDetail';
import { buildCurveLut, colorParam, curveParam, gaussianHalfUnbounded, levelsParam } from '@/engine/ops/curveMath';
import { exactGaussianDirectFits, gaussianPyramidPlan } from '@/engine/ops/gaussianPyramid';
import { readStudioLightField, studioLightFieldBounds } from '@/engine/ops/studioLightField';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { LevelsChannelState } from '@/model/AdjustmentNode';
import { AdjustmentUnavailableOnDeviceError, cpuDrawsAdjustment, type CpuAdjustmentOpType } from './cpuAdjustmentOps';
import type { AdjustmentNodeValue, PixelRect, Raster } from './layerProgramTypes';
import { padPixelRect } from './nativeRoiExecution';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Half floats, sRGB and parameters — Values as the editor stores them, sRGB conversion, node parameters, curve and level reads.
//   2. Wide Gaussian — The block-grid blur along one axis for sigmas past the direct kernel.
//   3. Edge-safe detail — Sharpen and Clarity on Oklab lightness, and the guided filter coefficients.
//   4. Blurs and the pyramid — Direct and wide blurs over the ROI, and the pyramid the editor uses on large surfaces.
//   5. Channel tables — Operations that map each channel alone, as one table per channel.
//   6. sRGB byte steps — sRGB value of every byte, and the quick lookup from an sRGB result to its byte.
//   7. Pixel kernels — HSL, Lab, shadows-highlights and the other operations that mix channels.
//   8. Entry point — Picks the path for one adjustment node and draws it.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Half floats, sRGB and parameters ────────────────────────────────

const LINEAR_BUCKETS = 4096;
const LINEAR_TO_SRGB8 = Uint8Array.from({ length: LINEAR_BUCKETS + 1 }, (_, i) => encodeLinear(i / LINEAR_BUCKETS));

/**
 * Cuts values to half floats in place, as the editor does when it stores a layer or the result of a blur pass. A sharpen or
 * a guided filter subtracts two nearly equal values, so without this dark results drift by several levels. GPUs differ
 * in the last bit; this is the rounding towards zero of Apple's, where the recorded shader output was made.
 */
function storeAsHalfFloats(values: Float32Array): void {
  const bits = new Int32Array(values.buffer, values.byteOffset, values.length);
  for (let i = 0; i < bits.length; i += 1) bits[i] = bits[i]! & -8192;
}

function halfFloatTable(value: (byte: number) => number): Float32Array {
  const table = Float32Array.from({ length: 256 }, (_, i) => value(i));
  storeAsHalfFloats(table);
  return table;
}

/** Linear light and coverage of every byte as the editor's layer texture holds them. */
const EDITOR_LINEAR = halfFloatTable(i => SRGB8_TO_LINEAR[i]!);
const EDITOR_COVERAGE = halfFloatTable(i => i / 255);

function clamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function linearToSrgb8Fast(v: number): number {
  if (!(v > 0)) return 0;
  if (v >= 1) return 255;
  return LINEAR_TO_SRGB8[Math.round(v * LINEAR_BUCKETS)] ?? encodeLinear(v);
}

function linearToSrgb01(v: number): number {
  const c = clamp01(v);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

function srgb01ToLinear(v: number): number {
  const c = clamp01(v);
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function numParam(node: AdjustmentNodeValue, key: string, fallback: number): number {
  const value = node.params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** Missing or non-numeric entries read as 0, as the editor's uniforms do. */
function numArrayParam(node: AdjustmentNodeValue, key: string, length: number): readonly number[] {
  const value: unknown = node.params[key];
  const list: readonly unknown[] = Array.isArray(value) ? value : [];
  return Array.from({ length }, (_, i) => {
    const item = list[i];
    return typeof item === 'number' && Number.isFinite(item) ? item : 0;
  });
}

function strParam(node: AdjustmentNodeValue, key: string, fallback: string): string {
  const value = node.params[key];
  return typeof value === 'string' ? value : fallback;
}

function boolParam(node: AdjustmentNodeValue, key: string, fallback: boolean): boolean {
  const value = node.params[key];
  return typeof value === 'boolean' ? value : fallback;
}

/** One channel of `buildCurveLut`'s table, read as `curveMap` in the curves shader reads it. */
function sampleEditorCurve(table: Float32Array, channel: number, value: number): number {
  const position = clamp01(value) * 255;
  const index = Math.floor(Math.min(position, 254));
  const first = table[index * 4 + channel]!;
  return first + (table[(index + 1) * 4 + channel]! - first) * (position - index);
}

/** `mapLevel` of the levels shader, branch for branch. */
function mapLevel(ch: LevelsChannelState, value: number): number {
  let v = value;
  if (ch.highInput !== ch.lowInput) v = (v - ch.lowInput) / (ch.highInput - ch.lowInput);
  if (ch.clampInput) v = clamp01(v);
  const invGamma = 1 / Math.max(ch.gamma, 1e-6);
  if (invGamma !== 1 && v > 0) v **= invGamma;
  if (ch.highOutput >= ch.lowOutput) v = v * (ch.highOutput - ch.lowOutput) + ch.lowOutput;
  return ch.clampOutput ? clamp01(v) : v;
}

// ── 2. Wide Gaussian ───────────────────────────────────────────────────

/** Largest sigma on the raster grid that runs the direct kernel; wider sigmas run `wideGaussianLine`. */
const DIRECT_GAUSSIAN_SIGMA_MAX = 24;

function gaussianSupport(sigma: number): number {
  return gaussianHalfUnbounded(Math.max(0, Math.min(DIRECT_GAUSSIAN_SIGMA_MAX, sigma)));
}

/**
 * Block size for the wide path. The blur on the block grid has a sigma of 12 or more: a sharpen or Clarity multiplies
 * the blur's error, and in shadows 0.0006 linear, which a grid twice as coarse gives, already shows as several levels.
 */
function wideGaussianFactor(sigma: number): number {
  return Math.max(2, Math.floor(sigma / 16));
}

function wideGaussianSmallSigma(sigma: number, factor: number): number {
  // The block average and the linear interpolation back together add factor^2 / 4 of variance on the pixel grid.
  return Math.sqrt(Math.max(0, sigma * sigma - (factor * factor) / 4)) / factor;
}

/** Pixels a wide blur reads on each side: the block-grid kernel plus one block for the interpolation. */
function wideGaussianSupport(sigma: number): number {
  const factor = wideGaussianFactor(sigma);
  return (gaussianHalfUnbounded(wideGaussianSmallSigma(sigma, factor)) + 2) * factor;
}

/**
 * Gaussian of `sigma` (above the direct cap) along lines of one axis: average blocks of `factor` pixels aligned
 * to the document grid, blur the block means with a direct kernel, and interpolate back linearly. Against a
 * direct Gaussian of the same sigma it stays within 0.00015 linear on a black-to-white step. Every line of the axis has `length` samples starting at
 * document coordinate `origin`, so the kernel and the scratch lines are built once per axis.
 */
interface WideGaussianAxis {
  readonly origin: number;
  readonly last: number;
  readonly factor: number;
  readonly radius: number;
  readonly firstBlock: number;
  readonly blockCount: number;
  readonly kernel: Float64Array;
  readonly kernelSum: number;
  readonly means: Float32Array;
  readonly blurred: Float32Array;
}

function wideGaussianAxis(origin: number, length: number, sigma: number): WideGaussianAxis {
  const factor = wideGaussianFactor(sigma);
  const smallSigma = wideGaussianSmallSigma(sigma, factor);
  const radius = gaussianHalfUnbounded(smallSigma);
  const last = length - 1;
  // Blocks run a kernel radius past both ends so the repeated end sample, not a block mean, fills the margin.
  const margin = (radius + 1) * factor;
  const firstBlock = Math.floor((origin - margin) / factor);
  const blockCount = Math.floor((origin + last + margin) / factor) - firstBlock + 1;
  const kernel = new Float64Array(radius * 2 + 1);
  let kernelSum = 0;
  for (let k = -radius; k <= radius; k += 1) {
    const weight = Math.exp(-(k * k) / (2 * smallSigma * smallSigma));
    kernel[k + radius] = weight;
    kernelSum += weight;
  }
  return { origin, last, factor, radius, firstBlock, blockCount, kernel, kernelSum,
    means: new Float32Array(blockCount), blurred: new Float32Array(blockCount) };
}

/** One line of `axis`: `line[i]` is the sample at `origin + i`; past the ends the end sample repeats, as the direct path does. */
function wideGaussianLine(
  axis: WideGaussianAxis,
  line: Float32Array,
  outStart: number,
  outCount: number,
  out: Float32Array,
  outOffset: number,
  outStride: number,
): void {
  const { origin, last, factor, radius, firstBlock, blockCount, kernel, kernelSum, means, blurred } = axis;
  for (let b = 0; b < blockCount; b += 1) {
    const start = (firstBlock + b) * factor - origin;
    let sum = 0;
    for (let j = 0; j < factor; j += 1) {
      const i = start + j;
      sum += line[i < 0 ? 0 : i > last ? last : i]!;
    }
    means[b] = sum / factor;
  }
  for (let b = 0; b < blockCount; b += 1) {
    let acc = 0;
    for (let k = -radius; k <= radius; k += 1) {
      const i = b + k;
      acc += means[i < 0 ? 0 : i >= blockCount ? blockCount - 1 : i]! * kernel[k + radius]!;
    }
    blurred[b] = acc / kernelSum;
  }
  for (let n = 0; n < outCount; n += 1) {
    const position = (origin + outStart + n + 0.5) / factor - 0.5 - firstBlock;
    const lower = Math.floor(position);
    const t = position - lower;
    const a = blurred[lower < 0 ? 0 : lower >= blockCount ? blockCount - 1 : lower]!;
    const upper = lower + 1;
    const c = blurred[upper < 0 ? 0 : upper >= blockCount ? blockCount - 1 : upper]!;
    out[outOffset + n * outStride] = a + (c - a) * t;
  }
}

/** `wideGaussianLine` down every column of a `width`-wide plane at once: whole rows at a time, as memory is laid out. */
function wideGaussianRows(
  axis: WideGaussianAxis,
  plane: Float32Array,
  width: number,
  outStart: number,
  outCount: number,
  out: Float32Array,
  outOffset: number,
  outStride: number,
): void {
  const { origin, last, factor, radius, firstBlock, blockCount, kernel, kernelSum } = axis;
  const means = new Float32Array(blockCount * width);
  const blurred = new Float32Array(blockCount * width);
  const sums = new Float64Array(width);
  for (let b = 0; b < blockCount; b += 1) {
    sums.fill(0);
    for (let j = 0; j < factor; j += 1) {
      const row = Math.max(0, Math.min(last, (firstBlock + b) * factor - origin + j)) * width;
      for (let x = 0; x < width; x += 1) sums[x] = sums[x]! + plane[row + x]!;
    }
    for (let x = 0; x < width; x += 1) means[b * width + x] = sums[x]! / factor;
  }
  for (let b = 0; b < blockCount; b += 1) {
    sums.fill(0);
    for (let k = -radius; k <= radius; k += 1) {
      const weight = kernel[k + radius]!;
      const row = Math.max(0, Math.min(blockCount - 1, b + k)) * width;
      for (let x = 0; x < width; x += 1) sums[x] = sums[x]! + means[row + x]! * weight;
    }
    for (let x = 0; x < width; x += 1) blurred[b * width + x] = sums[x]! / kernelSum;
  }
  for (let n = 0; n < outCount; n += 1) {
    const position = (origin + outStart + n + 0.5) / factor - 0.5 - firstBlock;
    const lower = Math.floor(position);
    const t = position - lower;
    const a = Math.max(0, Math.min(blockCount - 1, lower)) * width;
    const c = Math.max(0, Math.min(blockCount - 1, lower + 1)) * width;
    for (let x = 0, dst = n * width * outStride + outOffset; x < width; x += 1, dst += outStride) {
      out[dst] = blurred[a + x]! + (blurred[c + x]! - blurred[a + x]!) * t;
    }
  }
}

// ── 3. Edge-safe detail ────────────────────────────────────────────────

/**
 * Sharpen and Clarity nodes with `edgeSafe: 1`, matching `edgeSafeDetailFragmentShader`: Oklab lightness only, kept within
 * a margin of the 3x3 neighbours' lightness range (transparent neighbours left out, edge pixels repeated). `blurred`
 * holds, per ROI pixel, the blurred linear RGB (Sharpen) or the guided filter's blurred coefficients a, b (Clarity).
 */
function applyEdgeSafeDetailRoi(
  source: Raster,
  out: Raster['data'],
  roi: PixelRect,
  alpha: Uint8Array | null,
  opacity: number,
  blurred: PlaneValues,
  plane: LightnessPlane,
  amount: number,
  threshold: number,
  clarity: boolean,
): Raster {
  const W = source.width;
  const H = source.height;
  const data = source.data;
  // Lightness of the ROI plus a one-pixel ring (clamped to the raster); NaN marks a transparent pixel.
  const lw = roi.width + 2;
  const lightness = new Float32Array(lw * (roi.height + 2));
  for (let ly = 0; ly < roi.height + 2; ly += 1) {
    const sy = Math.min(H - 1, Math.max(0, roi.y + ly - 1));
    for (let lx = 0; lx < lw; lx += 1) {
      const sx = Math.min(W - 1, Math.max(0, roi.x + lx - 1));
      lightness[ly * lw + lx] = data[(sy * W + sx) * 4 + 3] === 0 ? Number.NaN
        : plane.values[(sy - plane.rect.y) * plane.rect.width + sx - plane.rect.x]!;
    }
  }
  const pixel = new Float64Array(3);
  const { values, stride } = blurred;
  for (let ry = 0; ry < roi.height; ry += 1) {
    const matteRow = ry * roi.width;
    const docRow = (roi.y + ry) * W + roi.x;
    for (let rx = 0; rx < roi.width; rx += 1) {
      const mByte = alpha === null ? 255 : alpha[matteRow + rx]!;
      if (mByte === 0) continue;
      const w = (mByte / 255) * opacity;
      const dst = (docRow + rx) * 4;
      if (out[dst + 3] === 0) continue;
      const oR = EDITOR_LINEAR[data[dst]!]!;
      const oG = EDITOR_LINEAR[data[dst + 1]!]!;
      const oB = EDITOR_LINEAR[data[dst + 2]!]!;
      const centre = lightness[(ry + 1) * lw + rx + 1]!;
      let lMin = centre;
      let lMax = centre;
      for (let dy = 0; dy < 3; dy += 1) {
        for (let dx = 0; dx < 3; dx += 1) {
          const l = lightness[(ry + dy) * lw + rx + dx]!;
          if (l < lMin) lMin = l;
          if (l > lMax) lMax = l;
        }
      }
      const at = (matteRow + rx) * stride;
      const baseL = clarity ? values[at]! * centre + values[at + 1]!
        : linearLightness(values[at]!, values[at + 1]!, values[at + 2]!);
      edgeSafeDetailLinear(oR, oG, oB, baseL, lMin, lMax, amount, threshold, clarity, pixel);
      out[dst] = linearToSrgb8Fast(oR + (Math.min(1, Math.max(0, pixel[0]!)) - oR) * w);
      out[dst + 1] = linearToSrgb8Fast(oG + (Math.min(1, Math.max(0, pixel[1]!)) - oG) * w);
      out[dst + 2] = linearToSrgb8Fast(oB + (Math.min(1, Math.max(0, pixel[2]!)) - oB) * w);
    }
  }
  return { width: W, height: H, data: out };
}

/**
 * Clarity's guided filter of lightness over `roi`, matching `applyGuidedCoefficients` in the WebGL executor: blurred
 * (L, L²) over the ROI padded by one blur reach, per-window a and b there, then their blur over the ROI. Returns a, b
 * per ROI pixel.
 */
function guidedCoefficientsRoi(source: Raster, roi: PixelRect, sigma: number, plane: LightnessPlane): PlaneValues {
  const reach = editorBlurReach(source, sigma);
  const mid = padPixelRect(roi, source, reach, reach);
  // Like the editor's blurs these count each pixel by its alpha; the third plane carries the weight.
  const covered = !isOpaque(source);
  const uncover = (planes: Float32Array): Float32Array => {
    for (let i = 0; covered && i < planes.length; i += 3) {
      const weight = planes[i + 2]!;
      if (!(weight > 1e-6)) continue;
      planes[i] = planes[i]! / weight;
      planes[i + 1] = planes[i + 1]! / weight;
    }
    storeAsHalfFloats(planes);
    return planes;
  };
  const planeCount = covered ? 3 : 2;
  const guide = new Float32Array(2);
  const moments = uncover(editorBlurPlanes(source, mid, sigma, sigma, planeCount, (y, x, width, first, second, weights) => {
    const row = (y - plane.rect.y) * plane.rect.width + x - plane.rect.x;
    const p = (y * source.width + x) * 4 + 3;
    for (let i = 0; i < width; i += 1) {
      const l = plane.values[row + i]!;
      guide[0] = l;
      guide[1] = l * l;
      storeAsHalfFloats(guide);
      const weight = weights ? EDITOR_COVERAGE[source.data[p + i * 4]!]! : 1;
      first![i] = guide[0]! * weight;
      second![i] = guide[1]! * weight;
      if (weights) weights[i] = weight;
    }
  }));
  const coefficients = new Float32Array(mid.width * mid.height * 2);
  for (let i = 0, m = 0; i < coefficients.length; i += 2, m += planeCount) {
    const mean = moments[m]!;
    const variance = Math.max(0, moments[m + 1]! - mean * mean);
    const a = variance / (variance + CLARITY_EPS);
    coefficients[i] = a;
    coefficients[i + 1] = mean - a * mean;
  }
  storeAsHalfFloats(coefficients);
  const blurred = uncover(editorBlurPlanes(source, roi, sigma, sigma, planeCount, (y, x, width, first, second, weights) => {
    const row = ((y - mid.y) * mid.width + (x - mid.x)) * 2;
    const p = (y * source.width + x) * 4 + 3;
    for (let i = 0; i < width; i += 1) {
      const weight = weights ? EDITOR_COVERAGE[source.data[p + i * 4]!]! : 1;
      first![i] = coefficients[row + i * 2]! * weight;
      second![i] = coefficients[row + i * 2 + 1]! * weight;
      if (weights) weights[i] = weight;
    }
  }));
  return { values: blurred, stride: planeCount };
}

/** Interleaved values per ROI pixel: `stride` numbers each. */
interface PlaneValues { readonly values: Float32Array; readonly stride: number }

/** Oklab lightness of every pixel in `rect`, transparent ones too. */
interface LightnessPlane { readonly rect: PixelRect; readonly values: Float32Array }

function lightnessPlane(source: Raster, rect: PixelRect): LightnessPlane {
  const values = new Float32Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y += 1) {
    const docRow = (rect.y + y) * source.width + rect.x;
    for (let x = 0; x < rect.width; x += 1) {
      const p = (docRow + x) * 4;
      values[y * rect.width + x] = linearLightness(EDITOR_LINEAR[source.data[p]!]!, EDITOR_LINEAR[source.data[p + 1]!]!, EDITOR_LINEAR[source.data[p + 2]!]!);
    }
  }
  return { rect, values };
}

// ── 4. Blurs and the pyramid ───────────────────────────────────────────

/** Fills each plane with `width` samples of document row `y` starting at column `x`. */
type BlurRowReader = (y: number, x: number, width: number, ...planes: Float32Array[]) => void;

/** How far an `editorBlurPlanes` blur of `size` at `sigma` reads past its output rectangle. */
function editorBlurReach(size: SurfaceSize, sigma: number): number {
  if (blursOnPyramid(size, sigma, sigma)) return Math.max(size.width, size.height);
  return sigma > DIRECT_GAUSSIAN_SIGMA_MAX ? wideGaussianSupport(sigma) : gaussianSupport(sigma);
}

function isOpaque({ data }: Raster): boolean {
  for (let p = 3; p < data.length; p += 4) if (data[p] !== 255) return false;
  return true;
}

/**
 * Linear-light Gaussian blur of the raster's colour over `roi` (three planes, interleaved). In a photo with any
 * transparency each sample counts by its alpha, so hidden colour never bleeds in, and `coverage` is the blurred alpha.
 */
function gaussianBlurRoi(
  source: Raster,
  roi: PixelRect,
  stdDevX: number,
  stdDevY: number,
): { readonly colour: Float32Array; readonly coverage: Float32Array | null } {
  const { data } = source;
  if (isOpaque(source)) {
    const colour = editorBlurPlanes(source, roi, stdDevX, stdDevY, 3, (y, x, width, r, g, b) => {
      for (let i = 0, p = (y * source.width + x) * 4; i < width; i += 1, p += 4) {
        r![i] = EDITOR_LINEAR[data[p]!]!;
        g![i] = EDITOR_LINEAR[data[p + 1]!]!;
        b![i] = EDITOR_LINEAR[data[p + 2]!]!;
      }
    });
    storeAsHalfFloats(colour);
    return { colour, coverage: null };
  }
  const blurred = editorBlurPlanes(source, roi, stdDevX, stdDevY, 4, (y, x, width, r, g, b, a) => {
    for (let i = 0, p = (y * source.width + x) * 4; i < width; i += 1, p += 4) {
      const covered = EDITOR_COVERAGE[data[p + 3]!]!;
      r![i] = EDITOR_LINEAR[data[p]!]! * covered;
      g![i] = EDITOR_LINEAR[data[p + 1]!]! * covered;
      b![i] = EDITOR_LINEAR[data[p + 2]!]! * covered;
      a![i] = covered;
    }
  });
  const count = roi.width * roi.height;
  const colour = new Float32Array(count * 3);
  const coverage = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    const covered = blurred[i * 4 + 3]!;
    const weight = covered > 1e-6 ? 1 / covered : 1;
    coverage[i] = covered;
    for (let c = 0; c < 3; c += 1) colour[i * 3 + c] = blurred[i * 4 + c]! * weight;
  }
  storeAsHalfFloats(colour);
  return { colour, coverage };
}

/**
 * Gaussian blur of `planeCount` planes over `roi` of a `size` surface, interleaved; `readRow` supplies the samples.
 * Only the surface edge extends samples. The result is not yet cut to half floats: the editor divides by the coverage before it stores.
 */
function gaussianBlurPlanes(
  size: SurfaceSize,
  roi: PixelRect,
  stdDevX: number,
  stdDevY: number,
  planeCount: number,
  readRow: BlurRowReader,
): Float32Array {
  // Doubles, so the weights of a flat area sum to its exact value and `storeAsHalfFloats` does not cut it down a step.
  const makeKernel = (sigma: number): Float64Array => {
    const clamped = Math.max(0, Math.min(DIRECT_GAUSSIAN_SIGMA_MAX, sigma));
    const radius = gaussianSupport(clamped);
    if (radius < 1) return Float64Array.of(1);
    const kernel = new Float64Array(radius * 2 + 1);
    let sum = 0;
    const inv2s2 = 1 / (2 * clamped * clamped);
    for (let k = -radius; k <= radius; k += 1) {
      const weight = Math.exp(-(k * k) * inv2s2);
      kernel[k + radius] = weight;
      sum += weight;
    }
    for (let i = 0; i < kernel.length; i += 1) kernel[i] = kernel[i]! / sum;
    return kernel;
  };

  // Sigmas at or below the cap keep the direct kernel; wider ones run `wideGaussianLine` per line of the axis.
  const wideX = stdDevX > DIRECT_GAUSSIAN_SIGMA_MAX;
  const wideY = stdDevY > DIRECT_GAUSSIAN_SIGMA_MAX;
  const kx = makeKernel(wideX ? 0 : stdDevX);
  const ky = makeKernel(wideY ? 0 : stdDevY);
  const radX = wideX ? wideGaussianSupport(stdDevX) : (kx.length - 1) >> 1;
  const radY = wideY ? wideGaussianSupport(stdDevY) : (ky.length - 1) >> 1;
  const { width: w, height: h } = roi;
  // The write rectangle can split a continuous surface. Only the document edge extends samples.
  const { x: readX, y: readY, width: readWidth, height: readHeight } = padPixelRect(roi, size, radX, radY);
  const offsetX = roi.x - readX;
  const offsetY = roi.y - readY;
  const lines = Array.from({ length: planeCount }, () => new Float32Array(readWidth));
  const passed = Array.from({ length: planeCount }, () => new Float32Array(w * readHeight));
  const axisX = wideX ? wideGaussianAxis(readX, readWidth, stdDevX) : null;
  const padded = new Float32Array(axisX ? 0 : w + radX * 2);
  const sums = new Float64Array(w);

  for (let y = 0; y < readHeight; y += 1) {
    readRow(readY + y, readX, readWidth, ...lines);
    // The vertical pass uses the extra rows but only needs the original output columns.
    const row = y * w;
    for (let c = 0; c < planeCount; c += 1) {
      const line = lines[c]!;
      const to = passed[c]!;
      if (axisX) {
        wideGaussianLine(axisX, line, offsetX, w, to, row, 1);
        continue;
      }
      for (let i = 0; i < padded.length; i += 1) {
        padded[i] = line[Math.max(0, Math.min(readWidth - 1, offsetX - radX + i))]!;
      }
      sums.fill(0);
      for (let k = 0; k < kx.length; k += 1) {
        const weight = kx[k]!;
        for (let x = 0; x < w; x += 1) sums[x] = sums[x]! + padded[x + k]! * weight;
      }
      to.set(sums, row);
    }
  }
  if (!wideX && radX > 0) passed.forEach(storeAsHalfFloats);

  const out = new Float32Array(w * h * planeCount);
  for (let c = 0; c < planeCount; c += 1) {
    const from = passed[c]!;
    if (wideY) {
      wideGaussianRows(wideGaussianAxis(readY, readHeight, stdDevY), from, w, offsetY, h, out, c, planeCount);
      continue;
    }
    for (let y = 0; y < h; y += 1) {
      sums.fill(0);
      for (let k = 0; k < ky.length; k += 1) {
        const weight = ky[k]!;
        const row = Math.max(0, Math.min(readHeight - 1, y + offsetY - radY + k)) * w;
        for (let x = 0; x < w; x += 1) sums[x] = sums[x]! + from[row + x]! * weight;
      }
      for (let x = 0, dst = y * w * planeCount + c; x < w; x += 1, dst += planeCount) out[dst] = sums[x]!;
    }
  }
  return out;
}

interface SurfaceSize { readonly width: number; readonly height: number }

/** Whether the editor's export blurs this surface on its pyramid: the exact kernel is over its budget there. */
function blursOnPyramid({ width, height }: SurfaceSize, stdDevX: number, stdDevY: number): boolean {
  return !exactGaussianDirectFits(width, height, gaussianHalfUnbounded(stdDevX), gaussianHalfUnbounded(stdDevY))
    && gaussianPyramidPlan(stdDevX, stdDevY, width, height).levels > 0;
}

/** `gaussianBlurPlanes`, or the editor's pyramid where the editor's full-size result uses it. Same contract. */
function editorBlurPlanes(size: SurfaceSize, roi: PixelRect, stdDevX: number, stdDevY: number, planeCount: number, readRow: BlurRowReader): Float32Array {
  return (blursOnPyramid(size, stdDevX, stdDevY) ? pyramidBlurPlanes : gaussianBlurPlanes)(size, roi, stdDevX, stdDevY, planeCount, readRow);
}

/**
 * The executor's `applyGaussianBlurPyramid`, pass for pass. Every pass cuts to half floats, and those cuts add up to a
 * slightly darker blur that Clarity multiplies into several levels over most of a large photo, so an exact Gaussian
 * does not match it. The pyramid is laid out from the bottom row, as the editor's textures are, over the whole surface.
 */
function pyramidBlurPlanes(size: SurfaceSize, roi: PixelRect, stdDevX: number, stdDevY: number, planeCount: number, readRow: BlurRowReader): Float32Array {
  const { levels, dims, residualSigmaX, residualSigmaY } = gaussianPyramidPlan(stdDevX, stdDevY, size.width, size.height);
  let planes: Float32Array[] = Array.from({ length: planeCount }, () => new Float32Array(size.width * size.height));
  for (let y = 0; y < size.height; y += 1) {
    readRow(size.height - 1 - y, 0, size.width, ...planes.map(plane => plane.subarray(y * size.width, (y + 1) * size.width)));
  }
  for (let level = 0; level < levels; level += 1) {
    planes = planes.map(plane => pyramidDown(plane, dims[level]!, dims[level + 1]!));
  }
  const small = dims[levels]!;
  const blurred = gaussianBlurPlanes(small, { x: 0, y: 0, ...small }, residualSigmaX, residualSigmaY, planeCount, (y, x, width, ...rows) => {
    rows.forEach((row, c) => { row.set(planes[c]!.subarray(y * small.width + x, y * small.width + x + width)); });
  });
  storeAsHalfFloats(blurred);
  planes = Array.from({ length: planeCount }, (_, c) => Float32Array.from({ length: small.width * small.height }, (_value, i) => blurred[i * planeCount + c]!));
  for (let level = levels - 1; level > 0; level -= 1) {
    planes = planes.map(plane => {
      const up = new Float32Array(dims[level]!.width * dims[level]!.height);
      pyramidUp(plane, dims[level + 1]!, dims[level]!, { x: 0, y: 0, ...dims[level]! }, up, 0, 1);
      storeAsHalfFloats(up);
      return up;
    });
  }
  const out = new Float32Array(roi.width * roi.height * planeCount);
  const fromBottom = { ...roi, y: size.height - roi.y - roi.height };
  const rowStep = roi.width * planeCount;
  planes.forEach((plane, c) => { pyramidUp(plane, dims[1]!, size, fromBottom, out, (roi.height - 1) * rowStep + c, planeCount, -rowStep); });
  return out;
}

/** `downsampleFragmentShader`: [1, 3, 3, 1] / 8 along each axis that shrinks, with one repeated edge sample. */
function pyramidDown(from: Float32Array, src: SurfaceSize, dst: SurfaceSize): Float32Array {
  const rows = dst.width === src.width ? from : new Float32Array(dst.width * src.height);
  if (rows !== from) {
    for (let y = 0; y < src.height; y += 1) {
      const row = y * src.width;
      const last = row + src.width - 1;
      for (let x = 0, at = y * dst.width; x < dst.width; x += 1, at += 1) {
        const i = row + 2 * x - 3;
        rows[at] = 0.125 * (from[i < row ? row : i > last ? last : i]! + from[i + 3 < row ? row : i + 3 > last ? last : i + 3]!)
          + 0.375 * (from[i + 1 < row ? row : i + 1 > last ? last : i + 1]! + from[i + 2 < row ? row : i + 2 > last ? last : i + 2]!);
      }
    }
  }
  const out = dst.height === src.height ? (rows === from ? from.slice() : rows) : new Float32Array(dst.width * dst.height);
  if (dst.height !== src.height) {
    const rowOf = (y: number) => Math.max(0, Math.min(src.height - 1, y)) * dst.width;
    for (let y = 0; y < dst.height; y += 1) {
      const [a, b, c, d] = [rowOf(2 * y - 3), rowOf(2 * y - 2), rowOf(2 * y - 1), rowOf(2 * y)];
      for (let x = 0, at = y * dst.width; x < dst.width; x += 1, at += 1) {
        out[at] = 0.125 * (rows[a + x]! + rows[d + x]!) + 0.375 * (rows[b + x]! + rows[c + x]!);
      }
    }
  }
  storeAsHalfFloats(out);
  return out;
}

/** `upsampleFragmentShader` over `rect` of `dst`: 3/4 and 1/4 of the two nearest samples along each axis that grows. */
function pyramidUp(from: Float32Array, src: SurfaceSize, dst: SurfaceSize, rect: PixelRect, out: Float32Array,
  offset: number, stride: number, rowStep = rect.width * stride): void {
  const place = (at: number, grows: boolean, extent: number) => {
    const position = grows ? at * 0.5 + 0.75 : at;
    const base = Math.floor(position);
    return { a: Math.min(extent - 1, base), b: Math.min(extent - 1, base + 1), t: position - base };
  };
  const columns = Array.from({ length: rect.width }, (_, i) => place(rect.x + i, dst.width !== src.width, src.width));
  const left = Int32Array.from(columns, column => column.a);
  const right = Int32Array.from(columns, column => column.b);
  const share = Float64Array.from(columns, column => column.t);
  for (let y = 0; y < rect.height; y += 1) {
    const { a, b, t } = place(rect.y + y, dst.height !== src.height, src.height);
    const low = a * src.width;
    const high = b * src.width;
    for (let x = 0, at = offset + y * rowStep; x < rect.width; x += 1, at += stride) {
      const l = left[x]!;
      const r = right[x]!;
      const s = share[x]!;
      const first = from[low + l]! + (from[low + r]! - from[low + l]!) * s;
      const second = from[high + l]! + (from[high + r]! - from[high + l]!) * s;
      out[at] = first + (second - first) * t;
    }
  }
}

// ── 5. Channel tables ──────────────────────────────────────────────────

/** Linear results per source byte, not clamped: the fade by matte and opacity comes first, as in the editor. */
interface ChannelLuts {
  readonly r: Float64Array;
  readonly g: Float64Array;
  readonly b: Float64Array;
}

function buildSharedChannelLuts(mapLinear: (lin: number) => number): ChannelLuts {
  const lut = new Float64Array(256);
  for (let i = 0; i < 256; i += 1) {
    lut[i] = mapLinear(EDITOR_LINEAR[i]!);
  }
  return { r: lut, g: lut, b: lut };
}

/** One table per channel from an sRGB-domain or linear-domain map. */
function buildChannelLuts(linear: boolean, map: (value: number, channel: 0 | 1 | 2) => number): ChannelLuts {
  const table = (channel: 0 | 1 | 2) => Float64Array.from({ length: 256 }, (_, i) =>
    linear ? map(EDITOR_LINEAR[i]!, channel) : srgb01ToLinear(map(EDITOR_SRGB[i]!, channel)));
  return { r: table(0), g: table(1), b: table(2) };
}

function buildOpaqueByteLut(lut: Float64Array, opacity: number): Uint8Array {
  const bytes = new Uint8Array(256);
  for (let i = 0; i < 256; i += 1) {
    const o = SRGB8_TO_LINEAR[i]!;
    bytes[i] = linearToSrgb8Fast(o + (lut[i]! - o) * opacity);
  }
  return bytes;
}

/**
 * Builds 256-entry linear target LUTs once per node for channel-independent ops, avoiding
 * per-pixel closures and sRGB/linear power calls. Returns null for spatially varying or
 * cross-channel ops (e.g. exposure with a studioLightField, photo-filter with preserveLuminosity).
 */
function buildChannelLutsForNode(node: AdjustmentNodeValue): ChannelLuts | null {
  switch (node.type) {
    case 'brightness-contrast': {
      const bcBright = numParam(node, 'brightness', 0) * 0.5;
      const bcSlant = Math.tan((numParam(node, 'contrast', 0) + 1) * (Math.PI / 4));
      return buildSharedChannelLuts(lin => {
        let s = linearToSrgb01(lin);
        s = bcBright < 0 ? s * (1 + bcBright) : s + (1 - s) * bcBright;
        s = (s - 0.5) * bcSlant + 0.5;
        return srgb01ToLinear(s);
      });
    }
    case 'exposure': {
      if (readStudioLightField(node.params.studioLightField)) return null;
      const exposureBlack = numParam(node, 'blackLevel', 0);
      const exposureGain = exposureNodeGain(node, exposureBlack);
      const lut = Float64Array.from(EDITOR_LINEAR, value => (value - exposureBlack) * exposureGain);
      return { r: lut, g: lut, b: lut };
    }
    case 'color-temperature': {
      const temp = numParam(node, 'temperature', 0);
      const tint = numParam(node, 'tint', 0);
      const gR = 1 + 0.3 * temp + 0.06 * tint;
      const gG = 1 - 0.12 * tint;
      const gB = 1 - 0.3 * temp + 0.06 * tint;
      const r = new Float64Array(256);
      const g = new Float64Array(256);
      const b = new Float64Array(256);
      for (let i = 0; i < 256; i += 1) {
        const s = linearToSrgb01(SRGB8_TO_LINEAR[i]!);
        r[i] = srgb01ToLinear(s * gR);
        g[i] = srgb01ToLinear(s * gG);
        b[i] = srgb01ToLinear(s * gB);
      }
      return { r, g, b };
    }
    // Curves and Levels: each channel's own map first, then the master map.
    case 'curves': {
      const table = buildCurveLut(curveParam(node.params.curves));
      return buildChannelLuts(strParam(node, 'space', 'perceptual') === 'linear', (value, channel) =>
        sampleEditorCurve(table, 0, sampleEditorCurve(table, channel + 1, value)));
    }
    case 'levels': {
      const levels = levelsParam(node.params.levels);
      const channels = [levels.red, levels.green, levels.blue] as const;
      return buildChannelLuts(strParam(node, 'space', 'perceptual') === 'linear', (value, channel) =>
        mapLevel(levels.value, mapLevel(channels[channel], value)));
    }
    case 'invert-perceptual':
      return buildSharedChannelLuts(lin => srgb01ToLinear(1 - linearToSrgb01(lin)));
    case 'invert-linear':
      return buildSharedChannelLuts(lin => 1 - lin);
    case 'posterize': {
      const posterizeLevels = Math.max(1, numParam(node, 'levels', 8));
      const lut = Float64Array.from({ length: 256 }, (_, i) =>
        srgb01ToLinear(Math.floor(EDITOR_SRGB[i]! * posterizeLevels + 0.5) / posterizeLevels));
      return { r: lut, g: lut, b: lut };
    }
    case 'color-fill': {
      const fill = colorParam(node, 'color', '#3b82f6');
      const amount = numParam(node, 'opacity', 0.5);
      return buildChannelLuts(false, (value, channel) => value + (fill[channel] - value) * amount);
    }
    case 'photo-filter': {
      if (boolParam(node, 'preserveLuminosity', true)) return null;
      const gains = photoFilterGains(node);
      return buildChannelLuts(false, (value, channel) => value * gains[channel]);
    }
    default:
      return null;
  }
}

/** Channel gains of the photo-filter shader: the colour scaled to luma 1, mixed in by density. */
function photoFilterGains(node: AdjustmentNodeValue): readonly [number, number, number] {
  const density = numParam(node, 'density', 0.25);
  const [r, g, b] = unitLumaColour(colorParam(node, 'color', '#ec8a00'));
  return [1 + (r - 1) * density, 1 + (g - 1) * density, 1 + (b - 1) * density];
}

function unitLumaColour([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const luma = Math.max(1e-4, 0.2126 * r + 0.7152 * g + 0.0722 * b);
  return [r / luma, g / luma, b / luma];
}

/** GEGL exposure: white (2^-exposure) stays white whatever the black level. */
function exposureNodeGain(node: AdjustmentNodeValue, black: number): number {
  return 1 / Math.max(2 ** -numParam(node, 'exposure', 0) - black, 1e-6);
}

/**
 * Writes a result that also moves alpha, faded by `w` between straight-alpha pixels as `mix_straight_alpha` does.
 * The only path that may write a pixel whose source alpha is 0: the node itself makes it visible.
 */
function writeWithAlpha(out: Uint8Array, dst: number, r: number, g: number, b: number, a: number, w: number): void {
  if (w >= 1) {
    out[dst] = linearToSrgb8Fast(r);
    out[dst + 1] = linearToSrgb8Fast(g);
    out[dst + 2] = linearToSrgb8Fast(b);
    out[dst + 3] = Math.round(clamp01(a) * 255);
    return;
  }
  const from = (out[dst + 3]! / 255) * (1 - w);
  const to = a * w;
  const mixed = from + to;
  if (!(mixed > 1e-6)) {
    out.fill(0, dst, dst + 4);
    return;
  }
  out[dst] = linearToSrgb8Fast((SRGB8_TO_LINEAR[out[dst]!]! * from + r * to) / mixed);
  out[dst + 1] = linearToSrgb8Fast((SRGB8_TO_LINEAR[out[dst + 1]!]! * from + g * to) / mixed);
  out[dst + 2] = linearToSrgb8Fast((SRGB8_TO_LINEAR[out[dst + 2]!]! * from + b * to) / mixed);
  out[dst + 3] = Math.round(clamp01(mixed) * 255);
}

function applyChannelLuts(
  source: Raster,
  out: Uint8Array,
  roi: PixelRect,
  alpha: Uint8Array | null,
  opacity: number,
  luts: ChannelLuts,
): Raster {
  const { r: lutR, g: lutG, b: lutB } = luts;
  const byteLutR = buildOpaqueByteLut(lutR, opacity);
  const byteLutG = lutG === lutR ? byteLutR : buildOpaqueByteLut(lutG, opacity);
  const byteLutB = lutB === lutR ? byteLutR : lutB === lutG ? byteLutG : buildOpaqueByteLut(lutB, opacity);
  const src = source.data;
  const srcWidth = source.width;
  const roiWidth = roi.width;
  const roiHeight = roi.height;

  if (alpha === null) {
    const roiWidth4 = roiWidth * 4;
    for (let ry = 0; ry < roiHeight; ry += 1) {
      let dst = ((roi.y + ry) * srcWidth + roi.x) * 4;
      const rowEnd = dst + roiWidth4;
      for (; dst < rowEnd; dst += 4) {
        if (out[dst + 3] === 0) continue;
        out[dst] = byteLutR[src[dst]!]!;
        out[dst + 1] = byteLutG[src[dst + 1]!]!;
        out[dst + 2] = byteLutB[src[dst + 2]!]!;
      }
    }
    return { width: srcWidth, height: source.height, data: out };
  }

  for (let ry = 0; ry < roiHeight; ry += 1) {
    const matteRow = ry * roiWidth;
    const docRow = (roi.y + ry) * srcWidth + roi.x;
    for (let rx = 0; rx < roiWidth; rx += 1) {
      const mByte = alpha[matteRow + rx]!;
      if (mByte === 0) continue;
      const dst = (docRow + rx) * 4;
      if (out[dst + 3] === 0) continue;
      if (mByte === 255) {
        out[dst] = byteLutR[src[dst]!]!;
        out[dst + 1] = byteLutG[src[dst + 1]!]!;
        out[dst + 2] = byteLutB[src[dst + 2]!]!;
      } else {
        const w = (mByte / 255) * opacity;
        const bR = src[dst]!;
        const bG = src[dst + 1]!;
        const bB = src[dst + 2]!;
        const oR = SRGB8_TO_LINEAR[bR]!;
        const oG = SRGB8_TO_LINEAR[bG]!;
        const oB = SRGB8_TO_LINEAR[bB]!;
        out[dst] = linearToSrgb8Fast(oR + (lutR[bR]! - oR) * w);
        out[dst + 1] = linearToSrgb8Fast(oG + (lutG[bG]! - oG) * w);
        out[dst + 2] = linearToSrgb8Fast(oB + (lutB[bB]! - oB) * w);
      }
    }
  }
  return { width: srcWidth, height: source.height, data: out };
}

// ── 6. sRGB byte steps ─────────────────────────────────────────────────

/** `linearToSrgb01(SRGB8_TO_LINEAR[b])` for every byte: the exact decode-then-encode the per-pixel path used to run. */
const SRGB8_ROUNDTRIP = Float64Array.from({ length: 256 }, (_, i) => linearToSrgb01(SRGB8_TO_LINEAR[i]!));

/**
 * sRGB 0..1 of every byte as a shader reads it back from a half-float layer. Operations that cut at a value (Threshold,
 * Posterize, the hue ranges) use it, so a colour exactly on a cut falls on the editor's side of it.
 */
const EDITOR_SRGB = Float64Array.from({ length: 256 }, (_, i) => linearToSrgb01(EDITOR_LINEAR[i]!));

const SRGB_BYTE_CELLS = 16384;
let srgbByteSteps = null as { readonly cells: Uint8Array; readonly steps: Float64Array } | null;

/** The byte the old path wrote for a weight-1 sRGB-domain result: `linearToSrgb8Fast(srgb01ToLinear(x))`. */
function referenceSrgbByte(x: number): number {
  return linearToSrgb8Fast(srgb01ToLinear(x));
}

/**
 * `referenceSrgbByte` is a non-decreasing step function of x on [0, 1]. `steps[k]` is the smallest double whose byte
 * is at least k, found by bisection on the reference itself, so a lookup agrees with it for every input.
 */
function buildSrgbByteSteps(): { readonly cells: Uint8Array; readonly steps: Float64Array } {
  const steps = new Float64Array(257).fill(Infinity);
  steps[0] = 0;
  for (let k = 1; k < 256; k += 1) {
    if (referenceSrgbByte(1) < k) continue;
    let lo = 0;
    let hi = 1;
    for (let guard = 0; guard < 200; guard += 1) {
      const mid = lo + (hi - lo) / 2;
      if (mid <= lo || mid >= hi) break;
      if (referenceSrgbByte(mid) >= k) hi = mid;
      else lo = mid;
    }
    steps[k] = referenceSrgbByte(lo) >= k ? lo : hi;
  }
  const cells = new Uint8Array(SRGB_BYTE_CELLS + 1);
  for (let i = 0; i <= SRGB_BYTE_CELLS; i += 1) cells[i] = referenceSrgbByte(i / SRGB_BYTE_CELLS);
  return { cells, steps };
}

/** Byte for a weight-1 sRGB-domain result, without a power call. Identical to `referenceSrgbByte`. */
function srgbResultByte(x: number): number {
  if (!(x > 0)) return 0;
  if (x >= 1) return referenceSrgbByte(1);
  const tables = srgbByteSteps ?? (srgbByteSteps = buildSrgbByteSteps());
  const { cells, steps } = tables;
  let k = cells[(x * SRGB_BYTE_CELLS) | 0]!;
  while (k < 255 && x >= steps[k + 1]!) k += 1;
  return k;
}

/** Test seam: the table-driven byte and the reference it must equal. */
export const srgbResultByteForTest = { fast: srgbResultByte, reference: referenceSrgbByte };

// ── 7. Pixel kernels ───────────────────────────────────────────────────

/**
 * One pixel of a non-LUT op. `r`, `g`, `b` are the source bytes; the result goes to `t` (sRGB 0..1 when the kernel is
 * `srgb`, linear otherwise). A linear result is not clamped here: the editor fades by matte and opacity first.
 * Returns false to leave the pixel untouched.
 */
interface PixelKernel {
  readonly srgb: boolean;
  readonly beginRow?: (docY: number) => void;
  readonly run: (r: number, g: number, b: number, rx: number, t: Float64Array) => boolean;
}

/** `rgb2hsl` of the colour shaders, hue 0..1, written to `out` as [h, s, l]. */
function rgbToHsl(r: number, g: number, b: number, out: Float64Array): void {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) * 0.5;
  out[2] = l;
  if (!(d > 1e-6)) {
    out[0] = 0;
    out[1] = 0;
    return;
  }
  out[1] = d / (l > 0.5 ? 2 - max - min : max + min);
  out[0] = (max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4) / 6;
}

function hslChannel(p: number, q: number, hue: number): number {
  const h = hue < 0 ? hue + 1 : hue > 1 ? hue - 1 : hue;
  if (h < 1 / 6) return p + (q - p) * 6 * h;
  if (h < 1 / 2) return q;
  if (h < 2 / 3) return p + (q - p) * (2 / 3 - h) * 6;
  return p;
}

/** `hsl2rgb` of the colour shaders. */
function hslToRgb(hue: number, s: number, l: number, out: Float64Array): void {
  if (s < 1e-7) {
    out[0] = l;
    out[1] = l;
    out[2] = l;
    return;
  }
  const h = hue - Math.floor(hue);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  out[0] = hslChannel(p, q, h + 1 / 3);
  out[1] = hslChannel(p, q, h);
  out[2] = hslChannel(p, q, h - 1 / 3);
}

const LAB_EPSILON = 216 / 24389;
const LAB_KAPPA = 24389 / 27;
/** Inverse of the linear RGB to XYZ (D50) matrix written out in `shadowsHighlightsKernel`, by rows. */
const XYZ_TO_RGB: readonly number[] = [
  3.13427484544594, -1.6172757316321, -0.49072427693919,
  -0.97879561107382, 1.91616171337446, 0.03345333264434,
  0.07197700741693, -0.22898497887461, 1.40571821603061,
];
const LAB_WHITE_X = 0.96420288;
const LAB_WHITE_Z = 0.8249054;

const LAB_F_STEPS = 8192;
const LAB_F = Float64Array.from({ length: LAB_F_STEPS + 2 }, (_, i) => {
  const t = i / LAB_F_STEPS;
  return t > LAB_EPSILON ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;
});

/** The Lab curve of a linear value, interpolated between table entries: within 2e-6 of a cube root, at a fraction of its time. */
function labF(t: number): number {
  if (!(t >= 0 && t <= 1)) return t > 1 ? Math.cbrt(t) : (LAB_KAPPA * t + 16) / 116;
  const position = t * LAB_F_STEPS;
  const lower = Math.floor(position);
  return LAB_F[lower]! + (LAB_F[lower + 1]! - LAB_F[lower]!) * (position - lower);
}

function labInverse(t: number): number {
  const cube = t * t * t;
  return cube > LAB_EPSILON ? cube : (116 * t - 16) / LAB_KAPPA;
}

/** `correctRegion` of the shadows-highlights shader on `lab` in place. */
function correctRegion(lab: Float64Array, mask: number, strength: number, weight: number, highlights: boolean): void {
  let remaining = 4 * strength * strength;
  const direction = (highlights ? -strength : strength) < 0 ? -1 : 1;
  const cc = highlights ? 0.5 : direction * 0.5 + 0.5;
  for (let i = 0; i < 4 && remaining > 0; i += 1) {
    const t = Math.min(remaining, 1) * weight;
    remaining -= 1;
    const l = lab[0]!;
    const r = (l < 0 ? -1 : 1) / Math.max(Math.abs(l), 0.01);
    const side = 1 - l < 0 ? -1 : 1;
    const u = side / Math.max(Math.abs(1 - l), 0.01);
    const v = (mask - 0.5) * direction * side + 0.5;
    const blended = l > 0.5 ? 1 - (1 - 2 * (l - 0.5)) * (1 - v) : 2 * l * v;
    const next = l * (1 - t) + blended * t;
    const chroma = highlights ? next * r * (1 - cc) + (1 - next) * u * cc : next * r * cc + (1 - next) * u * (1 - cc);
    const scale = 1 - t + chroma * t;
    lab[0] = next;
    lab[1] = lab[1]! * scale;
    lab[2] = lab[2]! * scale;
  }
}

/**
 * The editor's shadows-highlights shader: a Lab correction steered by the lightness of a blurred copy. Only the
 * blurred luminance is needed, so one blurred plane (and coverage, for a cut-out) stands in for the blurred photo.
 */
function shadowsHighlightsKernel(node: AdjustmentNodeValue, source: Raster, roi: PixelRect, spatialScale: number): PixelKernel {
  const LIN = SRGB8_TO_LINEAR;
  const shadows = Math.max(-1, Math.min(1, numParam(node, 'shadows', 0)));
  const highlights = Math.max(-1, Math.min(1, numParam(node, 'highlights', 0)));
  if (shadows === 0 && highlights === 0) return { srgb: false, run: () => false };
  const radius = numParam(node, 'radius', 0);
  const sigma = Math.max(0.1, Math.min(1500, radius <= 0 ? Math.min(source.width, source.height) * 0.05 : radius * spatialScale));
  const covered = !isOpaque(source);
  const planes = covered ? 2 : 1;
  const blurred = editorBlurPlanes(source, roi, sigma, sigma, planes, (y, x, width, plane, coverage) => {
    let p = (y * source.width + x) * 4;
    for (let i = 0; i < width; i += 1, p += 4) {
      const luminance = 0.22248840332 * LIN[source.data[p]!]! + 0.71690368652 * LIN[source.data[p + 1]!]! + 0.06060791016 * LIN[source.data[p + 2]!]!;
      const a = covered ? EDITOR_COVERAGE[source.data[p + 3]!]! : 1;
      plane![i] = luminance * a;
      if (coverage) coverage[i] = a;
    }
  });
  const lab = new Float64Array(3);
  let row = 0;
  return {
    srgb: false,
    beginRow: docY => {
      row = (docY - roi.y) * roi.width;
    },
    run: (r, g, b, rx, t) => {
      const at = (row + rx) * planes;
      const coverage = covered ? blurred[at + 1]! : 1;
      const y = coverage > 1e-6 ? blurred[at]! / coverage : blurred[at]!;
      const mask = 1 - (116 * labF(y) - 16) / 100;
      const doHighlights = highlights !== 0 && mask < 0.5;
      const doShadows = shadows !== 0 && mask > 0.5;
      if (!doHighlights && !doShadows) return false;
      const lR = LIN[r]!;
      const lG = LIN[g]!;
      const lB = LIN[b]!;
      const fx = labF((0.43603515625 * lR + 0.38511657715 * lG + 0.14305114746 * lB) / LAB_WHITE_X);
      const fy = labF(0.22248840332 * lR + 0.71690368652 * lG + 0.06060791016 * lB);
      const fz = labF((0.013916015625 * lR + 0.097061157227 * lG + 0.713928222656 * lB) / LAB_WHITE_Z);
      lab[0] = (116 * fy - 16) / 100;
      lab[1] = (500 * (fx - fy)) / 128;
      lab[2] = (200 * (fy - fz)) / 128;
      if (doHighlights) correctRegion(lab, mask, highlights, Math.min(1, 1 - mask / 0.5), true);
      if (doShadows) correctRegion(lab, mask, shadows, Math.min(1, (mask - 0.5) / 0.5), false);
      const l = lab[0]! * 100;
      const f = (l + 16) / 116;
      const X = labInverse(f + (lab[1]! * 128) / 500) * LAB_WHITE_X;
      const Y = l > 8 ? f * f * f : l / LAB_KAPPA;
      const Z = labInverse(f - (lab[2]! * 128) / 200) * LAB_WHITE_Z;
      t[0] = XYZ_TO_RGB[0]! * X + XYZ_TO_RGB[1]! * Y + XYZ_TO_RGB[2]! * Z;
      t[1] = XYZ_TO_RGB[3]! * X + XYZ_TO_RGB[4]! * Y + XYZ_TO_RGB[5]! * Z;
      t[2] = XYZ_TO_RGB[6]! * X + XYZ_TO_RGB[7]! * Y + XYZ_TO_RGB[8]! * Z;
      return true;
    },
  };
}

function buildPixelKernel(
  type: CpuAdjustmentOpType,
  node: AdjustmentNodeValue,
  source: Raster,
  roi: PixelRect,
  spatialScale: number,
): PixelKernel {
  const RT = SRGB8_ROUNDTRIP;
  const LIN = SRGB8_TO_LINEAR;
  switch (type) {
    case 'exposure': {
      const black = numParam(node, 'blackLevel', 0);
      const studio = readStudioLightField(node.params.studioLightField);
      if (!studio) throw new AdjustmentUnavailableOnDeviceError(type);
      const [fieldX, fieldY, fieldWidth, fieldHeight] = studioLightFieldBounds(node.params.studioLightFieldBounds);
      const studioExposure = exposureNodeGain(node, black);
      const columns = Float64Array.from({ length: roi.width * 3 }, (_, i) => {
        const x = clamp01(((roi.x + Math.floor(i / 3) + 0.5) / source.width - fieldX) / fieldWidth) * 2 - 1;
        return 2 ** (x * studio[i % 3 + 3]!);
      });
      let rowRed = 1;
      let rowGreen = 1;
      let rowBlue = 1;
      return {
        srgb: false,
        beginRow: docY => {
          const vCoord = (docY + 0.5) / source.height;
          const fieldV = clamp01((vCoord - fieldY) / fieldHeight) * 2 - 1;
          rowRed = studioExposure * 2 ** (studio[0] + fieldV * studio[6]);
          rowGreen = studioExposure * 2 ** (studio[1] + fieldV * studio[7]);
          rowBlue = studioExposure * 2 ** (studio[2] + fieldV * studio[8]);
        },
        run: (r, g, b, rx, t) => {
          const column = rx * 3;
          t[0] = clamp01((LIN[r]! - black) * rowRed * columns[column]!);
          t[1] = clamp01((LIN[g]! - black) * rowGreen * columns[column + 1]!);
          t[2] = clamp01((LIN[b]! - black) * rowBlue * columns[column + 2]!);
          return true;
        },
      };
    }
    case 'vibrance': {
      const vibrance = numParam(node, 'vibrance', 0);
      const saturation = numParam(node, 'saturation', 0);
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          const luma = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
          const factor = Math.max(0, 1 + saturation + vibrance * (1 - (Math.max(rS, gS, bS) - Math.min(rS, gS, bS))));
          t[0] = clamp01(luma + (rS - luma) * factor);
          t[1] = clamp01(luma + (gS - luma) * factor);
          t[2] = clamp01(luma + (bS - luma) * factor);
          return true;
        },
      };
    }
    case 'shadows-highlights':
      return shadowsHighlightsKernel(node, source, roi, spatialScale);
    case 'hue-saturation': {
      const hue = numArrayParam(node, 'hue', 7);
      const saturation = numArrayParam(node, 'saturation', 7);
      const lightness = numArrayParam(node, 'lightness', 7);
      const overlap = numParam(node, 'overlap', 0);
      const hsl = new Float64Array(3);
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          rgbToHsl(EDITOR_SRGB[r]!, EDITOR_SRGB[g]!, EDITOR_SRGB[b]!, hsl);
          const h6 = hsl[0]! * 6;
          // The first hue range whose upper edge, widened by the overlap, lies past this hue; near the edge it blends.
          const range = Math.min(6, Math.max(0, Math.floor(h6 - 0.5 - overlap) + 1));
          const edge = range + 0.5;
          const own = (range % 6) + 1;
          let shift = hue[own]!;
          if (overlap > 0 && h6 > edge - overlap) {
            const next = (h6 - edge + overlap) / (2 * overlap);
            shift = shift * (1 - next) + hue[((range + 1) % 6) + 1]! * next;
          }
          const lift = lightness[0]! + lightness[own]!;
          const l = hsl[2]!;
          hslToRgb(
            hsl[0]! + (hue[0]! + shift) * 0.5,
            clamp01(hsl[1]! * (1 + saturation[0]! + saturation[own]!)),
            lift < 0 ? l * (lift + 1) : l + lift * (1 - l),
            t,
          );
          return true;
        },
      };
    }
    case 'color-balance': {
      const [redLow, redMid, redHigh] = numArrayParam(node, 'cyanRed', 3) as [number, number, number];
      const [greenLow, greenMid, greenHigh] = numArrayParam(node, 'magentaGreen', 3) as [number, number, number];
      const [blueLow, blueMid, blueHigh] = numArrayParam(node, 'yellowBlue', 3) as [number, number, number];
      const preserveLuminosity = boolParam(node, 'preserveLuminosity', true);
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          const l = (Math.max(rS, gS, bS) + Math.min(rS, gS, bS)) * 0.5;
          const low = clamp01((l - 0.333) / -0.25 + 0.5) * 0.7;
          const mid = clamp01((l - 0.333) / 0.25 + 0.5) * clamp01((l + 0.333 - 1) / -0.25 + 0.5) * 0.7;
          const high = clamp01((l + 0.333 - 1) / 0.25 + 0.5) * 0.7;
          t[0] = clamp01(rS + redLow * low + redMid * mid + redHigh * high);
          t[1] = clamp01(gS + greenLow * low + greenMid * mid + greenHigh * high);
          t[2] = clamp01(bS + blueLow * low + blueMid * mid + blueHigh * high);
          if (preserveLuminosity) {
            // The shader swaps the old lightness into HSL. With hue and saturation kept, that scales each channel's
            // distance from the lightness by the ratio of the chroma the two lightnesses allow.
            const max = Math.max(t[0]!, t[1]!, t[2]!);
            const min = Math.min(t[0]!, t[1]!, t[2]!);
            const moved = (max + min) * 0.5;
            const scale = max - min > 1e-6 ? (1 - Math.abs(2 * l - 1)) / (1 - Math.abs(2 * moved - 1)) : 0;
            t[0] = l + (t[0]! - moved) * scale;
            t[1] = l + (t[1]! - moved) * scale;
            t[2] = l + (t[2]! - moved) * scale;
          }
          return true;
        },
      };
    }
    case 'black-white': {
      const weights = [
        numParam(node, 'red', 0.4), numParam(node, 'yellow', 0.6), numParam(node, 'green', 0.4),
        numParam(node, 'cyan', 0.6), numParam(node, 'blue', 0.2), numParam(node, 'magenta', 0.8),
      ];
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          // The shader weights the perceptual hue before blending the result in linear light.
          const red = r / 255;
          const green = g / 255;
          const blue = b / 255;
          const max = Math.max(red, green, blue);
          const min = Math.min(red, green, blue);
          const chroma = max - min;
          if (chroma === 0) return false;
          let hue: number;
          if (max === red) hue = (green - blue) / chroma;
          else if (max === green) hue = (blue - red) / chroma + 2;
          else hue = (red - green) / chroma + 4;
          if (hue < 0) hue += 6;
          const sector = Math.floor(hue);
          const first = weights[sector]!;
          const second = weights[(sector + 1) % weights.length]!;
          const v = min + chroma * (first + (second - first) * (hue - sector));
          t[0] = v;
          t[1] = v;
          t[2] = v;
          return true;
        },
      };
    }
    case 'desaturate': {
      const mode = strParam(node, 'mode', 'luminance');
      // Any other word reads as luminance, as in the editor.
      if (!['luma', 'lightness', 'average', 'value'].includes(mode)) {
        return {
          srgb: false,
          run: (r, g, b, _rx, t) => {
            const gray = 0.2126 * LIN[r]! + 0.7152 * LIN[g]! + 0.0722 * LIN[b]!;
            t[0] = gray;
            t[1] = gray;
            t[2] = gray;
            return true;
          },
        };
      }
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          const gray = mode === 'lightness'
            ? 0.5 * (Math.max(rS, gS, bS) + Math.min(rS, gS, bS))
            : mode === 'average'
              ? (rS + gS + bS) / 3
              : mode === 'value'
                ? Math.max(rS, gS, bS)
                : 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
          t[0] = gray;
          t[1] = gray;
          t[2] = gray;
          return true;
        },
      };
    }
    case 'sepia': {
      const amt = clamp01(numParam(node, 'amount', 1));
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          t[0] = rS + (clamp01(rS * 0.393 + gS * 0.769 + bS * 0.189) - rS) * amt;
          t[1] = gS + (clamp01(rS * 0.349 + gS * 0.686 + bS * 0.168) - gS) * amt;
          t[2] = bS + (clamp01(rS * 0.272 + gS * 0.534 + bS * 0.131) - bS) * amt;
          return true;
        },
      };
    }
    case 'threshold': {
      const low = Math.fround(numParam(node, 'low', 0.5));
      const high = Math.fround(numParam(node, 'high', 1));
      return {
        srgb: false,
        run: (r, g, b, _rx, t) => {
          // In the shader's 32-bit floats sRGB white comes out one step below 1, so a Low of 1 leaves white out.
          const luma = Math.min(1 - 2 ** -24, Math.fround(0.2126 * EDITOR_SRGB[r]! + 0.7152 * EDITOR_SRGB[g]! + 0.0722 * EDITOR_SRGB[b]!));
          const bin = luma >= low && luma <= high ? 1 : 0;
          t[0] = bin;
          t[1] = bin;
          t[2] = bin;
          return true;
        },
      };
    }
    case 'photo-filter': {
      const [gainR, gainG, gainB] = photoFilterGains(node);
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          const nR = rS * gainR;
          const nG = gS * gainG;
          const nB = bS * gainB;
          const keep = (0.2126 * rS + 0.7152 * gS + 0.0722 * bS) / Math.max(1e-4, 0.2126 * nR + 0.7152 * nG + 0.0722 * nB);
          t[0] = nR * keep;
          t[1] = nG * keep;
          t[2] = nB * keep;
          return true;
        },
      };
    }
    case 'split-toning': {
      const amount = numParam(node, 'amount', 0.4);
      const shift = numParam(node, 'balance', 0) * 0.5;
      const [sR, sG, sB] = unitLumaColour(colorParam(node, 'shadowColor', '#1f3a5f'));
      const [hR, hG, hB] = unitLumaColour(colorParam(node, 'highlightColor', '#f0c060'));
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          const tone = clamp01(0.2126 * rS + 0.7152 * gS + 0.0722 * bS + shift);
          t[0] = rS * (1 + (sR + (hR - sR) * tone - 1) * amount);
          t[1] = gS * (1 + (sG + (hG - sG) * tone - 1) * amount);
          t[2] = bS * (1 + (sB + (hB - sB) * tone - 1) * amount);
          return true;
        },
      };
    }
    case 'vignette': {
      const amount = numParam(node, 'amount', -0.5);
      const inner = numParam(node, 'midpoint', 0.5);
      const feather = Math.max(0.001, numParam(node, 'feather', 0.4));
      const centreX = numParam(node, 'centerX', 0.5);
      const centreY = numParam(node, 'centerY', 0.5);
      // Roundness 1 follows the frame's shape; 0 is a circle in pixels.
      const roundness = clamp01(numParam(node, 'roundness', 0.5));
      const aspect = source.width / Math.max(1, source.height);
      const scaleX = (aspect + (1 - aspect) * roundness) / Math.max(0.001, numParam(node, 'radiusX', 1));
      const scaleY = 1 / Math.max(0.001, numParam(node, 'radiusY', 1));
      const columns = Float64Array.from({ length: roi.width }, (_, i) => (((roi.x + i + 0.5) / source.width - centreX) * scaleX) ** 2);
      let row = 0;
      return {
        srgb: false,
        beginRow: docY => {
          row = (((docY + 0.5) / source.height - centreY) * scaleY) ** 2;
        },
        run: (r, g, b, rx, t) => {
          const k = clamp01((Math.sqrt(columns[rx]! + row) * 1.41421356 - inner) / feather);
          const factor = Math.max(0, 1 + amount * (k * k * (3 - 2 * k)));
          t[0] = LIN[r]! * factor;
          t[1] = LIN[g]! * factor;
          t[2] = LIN[b]! * factor;
          return true;
        },
      };
    }
    // Always drawn before the pixel kernels, as channel tables or convolutions.
    case 'curves':
    case 'levels':
    case 'brightness-contrast':
    case 'color-temperature':
    case 'invert-perceptual':
    case 'invert-linear':
    case 'posterize':
    case 'color-fill':
    case 'gaussian-blur':
    case 'unsharp-mask':
    case 'sharpen':
    case 'clarity':
      throw new AdjustmentUnavailableOnDeviceError(type);
    default: {
      // An operation marked drawable without a case here does not typecheck. Never return the pixels unchanged.
      const missing: never = type;
      throw new AdjustmentUnavailableOnDeviceError(String(missing));
    }
  }
}

/** Runs one kernel over the ROI. Pixels outside the matte or with zero alpha are never written. */
function applyPixelKernel(
  source: Raster,
  out: Uint8Array,
  roi: PixelRect,
  alpha: Uint8Array | null,
  opacity: number,
  kernel: PixelKernel,
): Raster {
  const src = source.data;
  const t = new Float64Array(3);
  const { srgb, beginRow, run } = kernel;
  for (let ry = 0; ry < roi.height; ry += 1) {
    const matteRow = ry * roi.width;
    const docRow = (roi.y + ry) * source.width + roi.x;
    if (beginRow) beginRow(roi.y + ry);
    for (let rx = 0; rx < roi.width; rx += 1) {
      const mByte = alpha === null ? 255 : alpha[matteRow + rx]!;
      if (mByte === 0) continue;
      const dst = (docRow + rx) * 4;
      if (out[dst + 3] === 0) continue;
      const sr = src[dst]!;
      const sg = src[dst + 1]!;
      const sb = src[dst + 2]!;
      if (!run(sr, sg, sb, rx, t)) continue;
      const w = (mByte / 255) * opacity;
      if (srgb && w === 1) {
        out[dst] = srgbResultByte(t[0]!);
        out[dst + 1] = srgbResultByte(t[1]!);
        out[dst + 2] = srgbResultByte(t[2]!);
        continue;
      }
      const oR = SRGB8_TO_LINEAR[sr]!;
      const oG = SRGB8_TO_LINEAR[sg]!;
      const oB = SRGB8_TO_LINEAR[sb]!;
      const tR = srgb ? srgb01ToLinear(t[0]!) : t[0]!;
      const tG = srgb ? srgb01ToLinear(t[1]!) : t[1]!;
      const tB = srgb ? srgb01ToLinear(t[2]!) : t[2]!;
      out[dst] = linearToSrgb8Fast(oR + (tR - oR) * w);
      out[dst + 1] = linearToSrgb8Fast(oG + (tG - oG) * w);
      out[dst + 2] = linearToSrgb8Fast(oB + (tB - oB) * w);
    }
  }
  return { width: source.width, height: source.height, data: out };
}

// ── 8. Entry point ─────────────────────────────────────────────────────

/**
 * Draws a non-destructive `AdjustmentNodeValue` over `source`, strictly inside `roi` and `alpha`, with the pixels the
 * editor's shaders draw: change a kernel only with its shader (`layerProgramAdjustments.parity.test.ts`).
 * Pixels outside `roi` or with `alpha === 0` stay byte-identical to `source`.
 * Older callers still pass `_curveSampling`; every caller now gets the editor's curve.
 * Spatial radii are in source pixels. `spatialScale` is the raster's size over the source's size
 * (working over native for a preview, 1 at native Keep) and multiplies radii given in pixels only.
 * Throws `AdjustmentUnavailableOnDeviceError` for an operation the CPU path cannot draw.
 */
export function applyAdjustmentNodeToRaster(
  source: Raster,
  roi: PixelRect,
  alpha: Uint8Array | null,
  node: AdjustmentNodeValue,
  _curveSampling?: 'editor',
  spatialScale = 1,
): Raster {
  if (!cpuDrawsAdjustment(node)) throw new AdjustmentUnavailableOnDeviceError(String(node.type));
  const opacity = clamp01(node.opacity ?? 1);
  if (opacity <= 0) {
    return { width: source.width, height: source.height, data: source.data.slice() };
  }
  if (
    roi.x < 0
    || roi.y < 0
    || roi.width < 1
    || roi.height < 1
    || roi.x + roi.width > source.width
    || roi.y + roi.height > source.height
    || (alpha !== null && alpha.length !== roi.width * roi.height)
  ) {
    throw new RangeError('Adjustment ROI or matte dimensions do not match source raster.');
  }

  const gridScale = Number.isFinite(spatialScale) && spatialScale > 0 ? spatialScale : 1;
  const out = source.data.slice();

  // Keep convolution context separate from the matte and opacity that authorize writes.
  if (node.type === 'gaussian-blur' || node.type === 'unsharp-mask' || node.type === 'sharpen' || node.type === 'clarity') {
    const stdDevX = node.type === 'gaussian-blur'
      ? numParam(node, 'stdDevX', 1.5)
      : node.type === 'clarity'
        // WebGL applyClarity blurs with sigma = max(1, radius).
        ? Math.max(1, numParam(node, 'radius', 40))
        : numParam(node, 'stdDev', node.type === 'sharpen' ? 0.75 : 3);
    const stdDevY = node.type === 'gaussian-blur' ? numParam(node, 'stdDevY', 1.5) : stdDevX;
    // Sigmas past 24 px on this raster's grid, after scaling, run the block-grid blur.
    const scale = numParam(node, 'scale', node.type === 'sharpen' ? 0.6 : 0.5);
    const clarityAmount = numParam(node, 'amount', 0.3);
    const threshold = numParam(node, 'threshold', 0);
    if (usesEdgeSafeDetail(node.type, node.params)) {
      if (node.type === 'clarity') {
        const sigma = clarityGuideSigma(numParam(node, 'radius', 40)) * gridScale;
        // One lightness plane covers both guided blurs (two reaches) and the 3x3 ring.
        const reach = Math.max(1, 2 * editorBlurReach(source, sigma));
        const plane = lightnessPlane(source, padPixelRect(roi, source, reach, reach));
        const guided = guidedCoefficientsRoi(source, roi, sigma, plane);
        return applyEdgeSafeDetailRoi(source, out, roi, alpha, opacity, guided, plane, clarityAmount, 0, true);
      }
      const { colour: blurredForSharpen } = gaussianBlurRoi(source, roi, stdDevX * gridScale, stdDevY * gridScale);
      const plane = lightnessPlane(source, padPixelRect(roi, source, 1, 1));
      return applyEdgeSafeDetailRoi(source, out, roi, alpha, opacity, { values: blurredForSharpen, stride: 3 }, plane, scale, threshold, false);
    }
    const { colour: blurred, coverage } = gaussianBlurRoi(source, roi, stdDevX * gridScale, stdDevY * gridScale);
    // Blurring a cut-out softens its edge too.
    const softened = node.type === 'gaussian-blur' ? coverage : null;

    for (let ry = 0; ry < roi.height; ry += 1) {
      const matteRow = ry * roi.width;
      const docRow = (roi.y + ry) * source.width + roi.x;
      for (let rx = 0; rx < roi.width; rx += 1) {
        const mByte = alpha === null ? 255 : alpha[matteRow + rx]!;
        if (mByte === 0) continue;
        const w = (mByte / 255) * opacity;
        const dst = (docRow + rx) * 4;
        if (softened) {
          const at = (matteRow + rx) * 3;
          writeWithAlpha(out, dst, blurred[at]!, blurred[at + 1]!, blurred[at + 2]!, softened[matteRow + rx]!, w);
          continue;
        }
        if (out[dst + 3] === 0) continue;
        const oR = EDITOR_LINEAR[source.data[dst]!]!;
        const oG = EDITOR_LINEAR[source.data[dst + 1]!]!;
        const oB = EDITOR_LINEAR[source.data[dst + 2]!]!;
        const bOff = (matteRow + rx) * 3;
        let tR = blurred[bOff]!;
        let tG = blurred[bOff + 1]!;
        let tB = blurred[bOff + 2]!;
        if (node.type === 'clarity') {
          // clarityFragmentShader: mid-tones (by sRGB luma) take the full gain, black and white half of it.
          const luma = linearToSrgb01(oR) * 0.2126 + linearToSrgb01(oG) * 0.7152 + linearToSrgb01(oB) * 0.0722;
          const gain = clarityAmount * (0.5 + 0.5 * (1 - Math.abs(luma * 2 - 1))) * 2;
          tR = Math.max(0, oR + (oR - tR) * gain);
          tG = Math.max(0, oG + (oG - tG) * gain);
          tB = Math.max(0, oB + (oB - tB) * gain);
        } else if (node.type !== 'gaussian-blur') {
          // unsharpFragmentShader: each channel passes the threshold by itself.
          const dR = oR - tR;
          const dG = oG - tG;
          const dB = oB - tB;
          tR = threshold <= 0 || Math.abs(dR) >= threshold ? Math.max(0, oR + dR * scale) : oR;
          tG = threshold <= 0 || Math.abs(dG) >= threshold ? Math.max(0, oG + dG * scale) : oG;
          tB = threshold <= 0 || Math.abs(dB) >= threshold ? Math.max(0, oB + dB * scale) : oB;
        }
        out[dst] = linearToSrgb8Fast(oR + (tR - oR) * w);
        out[dst + 1] = linearToSrgb8Fast(oG + (tG - oG) * w);
        out[dst + 2] = linearToSrgb8Fast(oB + (tB - oB) * w);
      }
    }
    return { width: source.width, height: source.height, data: out };
  }

  const channelLuts = buildChannelLutsForNode(node);
  if (channelLuts) {
    return applyChannelLuts(source, out, roi, alpha, opacity, channelLuts);
  }

  return applyPixelKernel(source, out, roi, alpha, opacity, buildPixelKernel(node.type, node, source, roi, gridScale));
}
