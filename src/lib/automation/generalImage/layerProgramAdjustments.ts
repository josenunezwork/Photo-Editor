import { usesEdgeSafeDetail } from '@/engine/ops/registry';
import { CLARITY_EPS, clarityGuideSigma, edgeSafeDetailLinear, linearLightness } from '@/engine/ops/edgeSafeDetail';
import { buildCurveLut } from '@/engine/ops/curveMath';
import { readStudioLightField, studioLightFieldBounds } from '@/engine/ops/studioLightField';
import { hexToRgba } from '@/lib/color/color';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { CurveControlPoint, CurveMap, LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';
import { AdjustmentUnavailableOnDeviceError, isCpuAdjustmentOp, type CpuAdjustmentOpType } from './cpuAdjustmentOps';
import type { AdjustmentNodeValue, PixelRect, Raster } from './layerProgramTypes';
import { ROLE_PROGRAM_SCHEMA } from './roleProgramTypes';
import { padPixelRect } from './nativeRoiExecution';

const LINEAR_BUCKETS = 4096;
const LINEAR_TO_SRGB8 = Uint8Array.from({ length: LINEAR_BUCKETS + 1 }, (_, i) => encodeLinear(i / LINEAR_BUCKETS));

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

function numArrayParam(node: AdjustmentNodeValue, key: string, length: number, fallback = 0): readonly number[] {
  const value = node.params[key];
  if (Array.isArray(value) && value.length === length && value.every(item => typeof item === 'number' && Number.isFinite(item))) {
    return value;
  }
  return Array.from({ length }, () => fallback);
}

function strParam(node: AdjustmentNodeValue, key: string, fallback: string): string {
  const value = node.params[key];
  return typeof value === 'string' ? value : fallback;
}

function boolParam(node: AdjustmentNodeValue, key: string, fallback: boolean): boolean {
  const value = node.params[key];
  return typeof value === 'boolean' ? value : fallback;
}

function evaluateCurvePoints(points: readonly CurveControlPoint[], x: number): number {
  if (points.length === 0) return clamp01(x);
  const sorted = points.slice().sort((a, b) => a.x - b.x);
  const cx = clamp01(x);
  if (cx <= sorted[0]!.x) return clamp01(sorted[0]!.y);
  const last = sorted[sorted.length - 1]!;
  if (cx >= last.x) return clamp01(last.y);
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (cx <= b.x) {
      const span = b.x - a.x;
      const t = span > 1e-6 ? (cx - a.x) / span : 0;
      return clamp01(a.y + t * (b.y - a.y));
    }
  }
  return clamp01(last.y);
}

function sampleEditorCurve(table: Float32Array, channel: number, value: number): number {
  const position = clamp01(value) * 255;
  const index = Math.floor(Math.min(position, 254));
  const first = table[index * 4 + channel]!;
  return first + (table[(index + 1) * 4 + channel]! - first) * (position - index);
}

function evaluateLevelsChannel(ch: LevelsChannelState | undefined, v: number): number {
  if (!ch) return clamp01(v);
  const range = Math.max(1e-5, ch.highInput - ch.lowInput);
  let t = (v - ch.lowInput) / range;
  if (ch.clampInput) t = clamp01(t);
  else t = Math.max(0, t);
  const gamma = Math.max(0.05, ch.gamma || 1);
  t = t > 0 ? t ** (1 / gamma) : 0;
  let out = ch.lowOutput + t * (ch.highOutput - ch.lowOutput);
  if (ch.clampOutput) out = clamp01(out);
  return clamp01(out);
}

/** Largest sigma on the raster grid that runs the direct kernel; wider sigmas run `wideGaussianLine`. */
const DIRECT_GAUSSIAN_SIGMA_MAX = 24;

function gaussianSupport(sigma: number): number {
  return Math.ceil(Math.max(0, Math.min(DIRECT_GAUSSIAN_SIGMA_MAX, sigma)) * 3);
}

/** Block size for the wide path: the blur on the block grid has sigma near 8. */
function wideGaussianFactor(sigma: number): number {
  return Math.max(2, Math.floor(sigma / 8));
}

function wideGaussianSmallSigma(sigma: number, factor: number): number {
  // The block average adds factor^2 / 12 of variance on the pixel grid.
  return Math.sqrt(Math.max(0, sigma * sigma - (factor * factor) / 12)) / factor;
}

/** Pixels a wide blur reads on each side: the block-grid kernel plus one block for the interpolation. */
function wideGaussianSupport(sigma: number): number {
  const factor = wideGaussianFactor(sigma);
  return (Math.ceil(wideGaussianSmallSigma(sigma, factor) * 3) + 2) * factor;
}

/**
 * Gaussian of `sigma` (above the direct cap) along lines of one axis: average blocks of `factor` pixels aligned
 * to the document grid, blur the block means with a direct kernel, and interpolate back linearly. Against a
 * direct Gaussian of the same sigma it stays within 0.001 linear (2 sRGB levels on a black-to-white step) for any
 * sigma above 24, at about 65 / factor taps per pixel. Every line of the axis has `length` samples starting at
 * document coordinate `origin`, so the kernel and the scratch lines are built once per axis.
 */
interface WideGaussianAxis {
  readonly origin: number;
  readonly last: number;
  readonly factor: number;
  readonly radius: number;
  readonly firstBlock: number;
  readonly blockCount: number;
  readonly kernel: Float32Array;
  readonly kernelSum: number;
  readonly means: Float32Array;
  readonly blurred: Float32Array;
}

function wideGaussianAxis(origin: number, length: number, sigma: number): WideGaussianAxis {
  const factor = wideGaussianFactor(sigma);
  const smallSigma = wideGaussianSmallSigma(sigma, factor);
  const radius = Math.ceil(smallSigma * 3);
  const last = length - 1;
  // Blocks run a kernel radius past both ends so the repeated end sample, not a block mean, fills the margin.
  const margin = (radius + 1) * factor;
  const firstBlock = Math.floor((origin - margin) / factor);
  const blockCount = Math.floor((origin + last + margin) / factor) - firstBlock + 1;
  const kernel = new Float32Array(radius * 2 + 1);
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
  blurred: Float32Array,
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
  for (let ry = 0; ry < roi.height; ry += 1) {
    const matteRow = ry * roi.width;
    const docRow = (roi.y + ry) * W + roi.x;
    for (let rx = 0; rx < roi.width; rx += 1) {
      const mByte = alpha === null ? 255 : alpha[matteRow + rx]!;
      if (mByte === 0) continue;
      const w = (mByte / 255) * opacity;
      const dst = (docRow + rx) * 4;
      if (out[dst + 3] === 0) continue;
      const oR = SRGB8_TO_LINEAR[data[dst]!]!;
      const oG = SRGB8_TO_LINEAR[data[dst + 1]!]!;
      const oB = SRGB8_TO_LINEAR[data[dst + 2]!]!;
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
      const bOff = (matteRow + rx) * 3;
      const baseL = clarity ? blurred[bOff]! * centre + blurred[bOff + 1]!
        : linearLightness(blurred[bOff]!, blurred[bOff + 1]!, blurred[bOff + 2]!);
      edgeSafeDetailLinear(oR, oG, oB, baseL, lMin, lMax, amount, threshold, clarity, pixel);
      out[dst] = linearToSrgb8Fast(oR + (Math.min(1, Math.max(0, pixel[0]!)) - oR) * w);
      out[dst + 1] = linearToSrgb8Fast(oG + (Math.min(1, Math.max(0, pixel[1]!)) - oG) * w);
      out[dst + 2] = linearToSrgb8Fast(oB + (Math.min(1, Math.max(0, pixel[2]!)) - oB) * w);
    }
  }
  return { width: W, height: H, data: out };
}

/** Clarity's guided-filter blurs switch to the block grid above this sigma, as the GPU switches to its pyramid. */
const GUIDE_WIDE_ABOVE = 8;

/**
 * Clarity's guided filter of lightness over `roi`, matching `applyGuidedCoefficients` in the WebGL executor: blurred
 * (L, L²) over the ROI padded by one blur reach, per-window a and b there, then their blur over the ROI. Returns a, b
 * (and a zero third plane) per ROI pixel.
 */
function guidedCoefficientsRoi(source: Raster, roi: PixelRect, sigma: number, plane: LightnessPlane): Float32Array {
  const reach = gaussianBlurReach(sigma, GUIDE_WIDE_ABOVE);
  const mid = padPixelRect(roi, source, reach, reach);
  const moments = gaussianBlurPlanes(source, mid, sigma, sigma, (y, x, width, r, g, b) => {
    const row = (y - plane.rect.y) * plane.rect.width + x - plane.rect.x;
    for (let i = 0; i < width; i += 1) {
      const l = plane.values[row + i]!;
      r[i] = l;
      g[i] = l * l;
      b[i] = 0;
    }
  }, GUIDE_WIDE_ABOVE);
  const coefficients = new Float32Array(moments.length);
  for (let i = 0; i < moments.length; i += 3) {
    const mean = moments[i]!;
    const variance = Math.max(0, moments[i + 1]! - mean * mean);
    const a = variance / (variance + CLARITY_EPS);
    coefficients[i] = a;
    coefficients[i + 1] = mean - a * mean;
  }
  return gaussianBlurPlanes(source, roi, sigma, sigma, (y, x, width, r, g, b) => {
    const row = ((y - mid.y) * mid.width + (x - mid.x)) * 3;
    for (let i = 0; i < width; i += 1) {
      r[i] = coefficients[row + i * 3]!;
      g[i] = coefficients[row + i * 3 + 1]!;
      b[i] = 0;
    }
  }, GUIDE_WIDE_ABOVE);
}

/** Oklab lightness of every pixel in `rect` (transparent ones too: the CPU blurs do not weight by alpha). */
interface LightnessPlane { readonly rect: PixelRect; readonly values: Float32Array }

function lightnessPlane(source: Raster, rect: PixelRect): LightnessPlane {
  const values = new Float32Array(rect.width * rect.height);
  for (let y = 0; y < rect.height; y += 1) {
    const docRow = (rect.y + y) * source.width + rect.x;
    for (let x = 0; x < rect.width; x += 1) {
      const p = (docRow + x) * 4;
      values[y * rect.width + x] = linearLightness(SRGB8_TO_LINEAR[source.data[p]!]!, SRGB8_TO_LINEAR[source.data[p + 1]!]!, SRGB8_TO_LINEAR[source.data[p + 2]!]!);
    }
  }
  return { rect, values };
}

/** Fills `r`, `g`, `b` with `width` samples of document row `y` starting at column `x`. */
type BlurRowReader = (y: number, x: number, width: number, r: Float32Array, g: Float32Array, b: Float32Array) => void;

/** How far a `gaussianBlurPlanes` blur at `sigma` reads past its output rectangle. */
function gaussianBlurReach(sigma: number, wideAbove = DIRECT_GAUSSIAN_SIGMA_MAX): number {
  return sigma > wideAbove ? wideGaussianSupport(sigma) : gaussianSupport(sigma);
}

/** Linear-light Gaussian blur of the raster's colour over `roi` (three planes, interleaved). */
function gaussianBlurRoi(
  source: Raster,
  roi: PixelRect,
  stdDevX: number,
  stdDevY: number,
): Float32Array {
  return gaussianBlurPlanes(source, roi, stdDevX, stdDevY, (y, x, width, r, g, b) => {
    const docRow = y * source.width + x;
    for (let i = 0; i < width; i += 1) {
      const p = (docRow + i) * 4;
      r[i] = SRGB8_TO_LINEAR[source.data[p]!]!;
      g[i] = SRGB8_TO_LINEAR[source.data[p + 1]!]!;
      b[i] = SRGB8_TO_LINEAR[source.data[p + 2]!]!;
    }
  });
}

/**
 * Gaussian blur of three planes over `roi` of a `size` surface; `readRow` supplies the samples. Only the surface edge
 * extends samples. Sigmas above `wideAbove` run the block-grid blur (within 1/255 of the exact kernel).
 */
function gaussianBlurPlanes(
  size: { readonly width: number; readonly height: number },
  roi: PixelRect,
  stdDevX: number,
  stdDevY: number,
  readRow: BlurRowReader,
  wideAbove = DIRECT_GAUSSIAN_SIGMA_MAX,
): Float32Array {
  const makeKernel = (sigma: number): Float32Array => {
    const clamped = Math.max(0, Math.min(24, sigma));
    const radius = gaussianSupport(clamped);
    if (radius < 1) return Float32Array.of(1);
    const kernel = new Float32Array(radius * 2 + 1);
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
  const wideX = stdDevX > wideAbove;
  const wideY = stdDevY > wideAbove;
  const kx = makeKernel(wideX ? 0 : stdDevX);
  const ky = makeKernel(wideY ? 0 : stdDevY);
  const radX = wideX ? wideGaussianSupport(stdDevX) : (kx.length - 1) >> 1;
  const radY = wideY ? wideGaussianSupport(stdDevY) : (ky.length - 1) >> 1;
  const { width: w, height: h } = roi;
  // The write rectangle can split a continuous surface. Only the document edge extends samples.
  const { x: readX, y: readY, width: readWidth, height: readHeight } = padPixelRect(roi, size, radX, radY);
  const offsetX = roi.x - readX;
  const offsetY = roi.y - readY;
  const srcR = new Float32Array(readWidth);
  const srcG = new Float32Array(readWidth);
  const srcB = new Float32Array(readWidth);
  const tmpR = new Float32Array(w * readHeight);
  const tmpG = new Float32Array(w * readHeight);
  const tmpB = new Float32Array(w * readHeight);
  const axisX = wideX ? wideGaussianAxis(readX, readWidth, stdDevX) : null;

  for (let y = 0; y < readHeight; y += 1) {
    readRow(readY + y, readX, readWidth, srcR, srcG, srcB);

    // The vertical pass uses the extra rows but only needs the original output columns.
    const row = y * w;
    if (axisX) {
      wideGaussianLine(axisX, srcR, offsetX, w, tmpR, row, 1);
      wideGaussianLine(axisX, srcG, offsetX, w, tmpG, row, 1);
      wideGaussianLine(axisX, srcB, offsetX, w, tmpB, row, 1);
      continue;
    }
    for (let x = 0; x < w; x += 1) {
      const centerX = x + offsetX;
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = -radX; k <= radX; k += 1) {
        const sampleX = centerX + k;
        const sx = sampleX < 0 ? 0 : sampleX >= readWidth ? readWidth - 1 : sampleX;
        const wt = kx[k + radX]!;
        r += srcR[sx]! * wt;
        g += srcG[sx]! * wt;
        b += srcB[sx]! * wt;
      }
      tmpR[row + x] = r;
      tmpG[row + x] = g;
      tmpB[row + x] = b;
    }
  }

  const out = new Float32Array(w * h * 3);
  if (wideY) {
    const column = new Float32Array(readHeight);
    const axisY = wideGaussianAxis(readY, readHeight, stdDevY);
    const channels = [tmpR, tmpG, tmpB] as const;
    for (let x = 0; x < w; x += 1) {
      for (let c = 0; c < 3; c += 1) {
        const tmp = channels[c]!;
        for (let y = 0; y < readHeight; y += 1) column[y] = tmp[y * w + x]!;
        wideGaussianLine(axisY, column, offsetY, h, out, x * 3 + c, w * 3);
      }
    }
    return out;
  }
  for (let y = 0; y < h; y += 1) {
    const centerY = y + offsetY;
    for (let x = 0; x < w; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let k = -radY; k <= radY; k += 1) {
        const sampleY = centerY + k;
        const sy = sampleY < 0 ? 0 : sampleY >= readHeight ? readHeight - 1 : sampleY;
        const wt = ky[k + radY]!;
        const idx = sy * w + x;
        r += tmpR[idx]! * wt;
        g += tmpG[idx]! * wt;
        b += tmpB[idx]! * wt;
      }
      const dst = (y * w + x) * 3;
      out[dst] = r;
      out[dst + 1] = g;
      out[dst + 2] = b;
    }
  }
  return out;
}

interface ChannelLuts {
  readonly r: Float64Array;
  readonly g: Float64Array;
  readonly b: Float64Array;
}

function buildSharedChannelLuts(mapLinear: (lin: number) => number): ChannelLuts {
  const lut = new Float64Array(256);
  for (let i = 0; i < 256; i += 1) {
    lut[i] = mapLinear(SRGB8_TO_LINEAR[i]!);
  }
  return { r: lut, g: lut, b: lut };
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
function buildChannelLutsForNode(
  node: AdjustmentNodeValue,
  curveSampling?: 'editor',
): ChannelLuts | null {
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
      const exposureGain = 2 ** numParam(node, 'exposure', 0);
      return buildSharedChannelLuts(lin => clamp01((lin - exposureBlack) * exposureGain));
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
    case 'curves': {
      const curvesParam = node.params.curves as CurveMap | undefined;
      if (!curvesParam) return null;
      const trcSpace = strParam(node, 'space', 'perceptual');
      const editorCurve = curveSampling === 'editor' ? buildCurveLut(curvesParam) : null;
      const channels = ['red', 'green', 'blue'] as const;
      const tables = channels.map((channel, index) => {
        const lut = new Float64Array(256);
        for (let i = 0; i < 256; i += 1) {
          const lin = SRGB8_TO_LINEAR[i]!;
          const input = trcSpace === 'linear' ? lin : linearToSrgb01(lin);
          // The editor applies each channel curve first and the master curve second.
          const output = editorCurve
            ? sampleEditorCurve(editorCurve, 0, sampleEditorCurve(editorCurve, index + 1, input))
            : evaluateCurvePoints(curvesParam[channel], evaluateCurvePoints(curvesParam.value, input));
          lut[i] = trcSpace === 'linear' ? clamp01(output) : srgb01ToLinear(output);
        }
        return lut;
      });
      return { r: tables[0]!, g: tables[1]!, b: tables[2]! };
    }
    case 'levels': {
      const levelsParam = node.params.levels as LevelsMap | undefined;
      if (!levelsParam) return null;
      const trcSpace = strParam(node, 'space', 'perceptual');
      const r = new Float64Array(256);
      const g = new Float64Array(256);
      const b = new Float64Array(256);
      for (let i = 0; i < 256; i += 1) {
        const lin = SRGB8_TO_LINEAR[i]!;
        const v0 = trcSpace === 'linear' ? lin : linearToSrgb01(lin);
        const v1 = evaluateLevelsChannel(levelsParam.value, v0);
        const rOut = evaluateLevelsChannel(levelsParam.red, v1);
        const gOut = evaluateLevelsChannel(levelsParam.green, v1);
        const bOut = evaluateLevelsChannel(levelsParam.blue, v1);
        r[i] = trcSpace === 'linear' ? clamp01(rOut) : srgb01ToLinear(rOut);
        g[i] = trcSpace === 'linear' ? clamp01(gOut) : srgb01ToLinear(gOut);
        b[i] = trcSpace === 'linear' ? clamp01(bOut) : srgb01ToLinear(bOut);
      }
      return { r, g, b };
    }
    case 'invert-perceptual':
      return buildSharedChannelLuts(lin => srgb01ToLinear(1 - linearToSrgb01(lin)));
    case 'invert-linear':
      return buildSharedChannelLuts(lin => 1 - lin);
    case 'posterize': {
      const posterizeLevels = Math.max(1, Math.round(numParam(node, 'levels', 8)));
      return buildSharedChannelLuts(lin =>
        srgb01ToLinear(Math.round(linearToSrgb01(lin) * posterizeLevels) / posterizeLevels));
    }
    case 'color-fill': {
      const fillColor = hexToRgba(strParam(node, 'color', '#3b82f6'));
      const fillOpacity = clamp01(numParam(node, 'opacity', 0.5));
      const fR = srgb01ToLinear(fillColor.r);
      const fG = srgb01ToLinear(fillColor.g);
      const fB = srgb01ToLinear(fillColor.b);
      const r = new Float64Array(256);
      const g = new Float64Array(256);
      const b = new Float64Array(256);
      for (let i = 0; i < 256; i += 1) {
        const lin = SRGB8_TO_LINEAR[i]!;
        r[i] = lin + (fR - lin) * fillOpacity;
        g[i] = lin + (fG - lin) * fillOpacity;
        b[i] = lin + (fB - lin) * fillOpacity;
      }
      return { r, g, b };
    }
    case 'photo-filter': {
      if (boolParam(node, 'preserveLuminosity', true)) return null;
      const fillColor = hexToRgba(strParam(node, 'color', '#3b82f6'));
      const filterDensity = clamp01(numParam(node, 'density', 0.25));
      const mR = 1 - filterDensity + filterDensity * fillColor.r;
      const mG = 1 - filterDensity + filterDensity * fillColor.g;
      const mB = 1 - filterDensity + filterDensity * fillColor.b;
      const r = new Float64Array(256);
      const g = new Float64Array(256);
      const b = new Float64Array(256);
      for (let i = 0; i < 256; i += 1) {
        const s = linearToSrgb01(SRGB8_TO_LINEAR[i]!);
        r[i] = srgb01ToLinear(s * mR);
        g[i] = srgb01ToLinear(s * mG);
        b[i] = srgb01ToLinear(s * mB);
      }
      return { r, g, b };
    }
    default:
      return null;
  }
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

/** `linearToSrgb01(SRGB8_TO_LINEAR[b])` for every byte: the exact decode-then-encode the per-pixel path used to run. */
const SRGB8_ROUNDTRIP = Float64Array.from({ length: 256 }, (_, i) => linearToSrgb01(SRGB8_TO_LINEAR[i]!));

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

/**
 * One pixel of a non-LUT op. `r`, `g`, `b` are the source bytes; the result goes to `t` (sRGB 0..1 when the kernel is
 * `srgb`, linear otherwise). Returns false to leave the pixel untouched.
 */
interface PixelKernel {
  readonly srgb: boolean;
  readonly beginRow?: (docY: number) => void;
  readonly run: (r: number, g: number, b: number, rx: number, t: Float64Array) => boolean;
}

function buildPixelKernel(
  type: CpuAdjustmentOpType,
  node: AdjustmentNodeValue,
  source: Raster,
  roi: PixelRect,
  catalogueRevision: typeof ROLE_PROGRAM_SCHEMA | undefined,
): PixelKernel {
  const RT = SRGB8_ROUNDTRIP;
  const LIN = SRGB8_TO_LINEAR;
  switch (type) {
    case 'exposure': {
      const black = numParam(node, 'blackLevel', 0);
      const gain = 2 ** numParam(node, 'exposure', 0);
      const studio = readStudioLightField(node.params.studioLightField);
      if (!studio) {
        return {
          srgb: false,
          run: (r, g, b, _rx, t) => {
            t[0] = clamp01((LIN[r]! - black) * gain);
            t[1] = clamp01((LIN[g]! - black) * gain);
            t[2] = clamp01((LIN[b]! - black) * gain);
            return true;
          },
        };
      }
      const [fieldX, fieldY, fieldWidth, fieldHeight] = studioLightFieldBounds(node.params.studioLightFieldBounds);
      const studioExposure = 1 / Math.max(1 / gain - black, 1e-6);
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
    case 'shadows-highlights': {
      const shadows = numParam(node, 'shadows', 0);
      const highlights = numParam(node, 'highlights', 0);
      return {
        srgb: false,
        run: (r, g, b, _rx, t) => {
          const oR = LIN[r]!;
          const oG = LIN[g]!;
          const oB = LIN[b]!;
          const yS = linearToSrgb01(0.2126 * oR + 0.7152 * oG + 0.0722 * oB);
          const gain = 2 ** (shadows * 0.45 * (1 - yS) * (1 - yS) + highlights * 0.45 * yS * yS);
          t[0] = clamp01(oR * gain);
          t[1] = clamp01(oG * gain);
          t[2] = clamp01(oB * gain);
          return true;
        },
      };
    }
    case 'hue-saturation': {
      const hueRanges = numArrayParam(node, 'hue', 7, 0);
      const satRanges = numArrayParam(node, 'saturation', 7, 0);
      const lightRanges = numArrayParam(node, 'lightness', 7, 0);
      // Index 0 is unused: sectors run 1..6. Same arithmetic as the old per-pixel lookups.
      const dhBy = Float64Array.from({ length: 7 }, (_, s) => (hueRanges[0]! + (hueRanges[s] ?? 0)) * 180);
      const dsBy = Float64Array.from({ length: 7 }, (_, s) => satRanges[0]! + (satRanges[s] ?? 0));
      const dlBy = Float64Array.from({ length: 7 }, (_, s) => lightRanges[0]! + (lightRanges[s] ?? 0));
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          // rgbToHsv, inlined.
          const cr = clamp01(RT[r]!);
          const cg = clamp01(RT[g]!);
          const cb = clamp01(RT[b]!);
          const max = Math.max(cr, cg, cb);
          const delta = max - Math.min(cr, cg, cb);
          let h = 0;
          if (delta !== 0) {
            if (max === cr) h = ((cg - cb) / delta) % 6;
            else if (max === cg) h = (cb - cr) / delta + 2;
            else h = (cr - cg) / delta + 4;
            h *= 60;
            if (h < 0) h += 360;
          }
          const hsvS = max === 0 ? 0 : delta / max;
          const sector = Math.floor(((h + 30) % 360) / 60) + 1;
          const dl = dlBy[sector] ?? lightRanges[0]!;
          const nextH = (h + (dhBy[sector] ?? hueRanges[0]! * 180) + 360) % 360;
          const nextS = clamp01(hsvS * (1 + (dsBy[sector] ?? satRanges[0]!)));
          const nextV = clamp01(dl >= 0 ? max + (1 - max) * dl : max * (1 + dl));
          // hsvToRgb, inlined.
          const hue = ((nextH % 360) + 360) % 360;
          const chroma = nextV * nextS;
          const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
          const m = nextV - chroma;
          let oR = 0;
          let oG = 0;
          let oB = 0;
          if (hue < 60) { oR = chroma; oG = x; }
          else if (hue < 120) { oR = x; oG = chroma; }
          else if (hue < 180) { oG = chroma; oB = x; }
          else if (hue < 240) { oG = x; oB = chroma; }
          else if (hue < 300) { oR = x; oB = chroma; }
          else { oR = chroma; oB = x; }
          t[0] = oR + m;
          t[1] = oG + m;
          t[2] = oB + m;
          return true;
        },
      };
    }
    case 'color-balance': {
      const cyanRed = numArrayParam(node, 'cyanRed', 3, 0);
      const magGreen = numArrayParam(node, 'magentaGreen', 3, 0);
      const yelBlue = numArrayParam(node, 'yellowBlue', 3, 0);
      const preserveLuma = boolParam(node, 'preserveLuminosity', true);
      const [cr0, cr1, cr2] = [cyanRed[0]!, cyanRed[1]!, cyanRed[2]!];
      const [mg0, mg1, mg2] = [magGreen[0]!, magGreen[1]!, magGreen[2]!];
      const [yb0, yb1, yb2] = [yelBlue[0]!, yelBlue[1]!, yelBlue[2]!];
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          const luma = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
          const wSh = clamp01(1 - luma * 2);
          const wHi = clamp01((luma - 0.5) * 2);
          const wMid = Math.max(0, 1 - wSh - wHi);
          let nR = clamp01(rS + (cr0 * wSh + cr1 * wMid + cr2 * wHi) * 0.5);
          let nG = clamp01(gS + (mg0 * wSh + mg1 * wMid + mg2 * wHi) * 0.5);
          let nB = clamp01(bS + (yb0 * wSh + yb1 * wMid + yb2 * wHi) * 0.5);
          if (preserveLuma) {
            const newLuma = 0.2126 * nR + 0.7152 * nG + 0.0722 * nB;
            if (newLuma > 1e-5) {
              const ratio = luma / newLuma;
              nR = clamp01(nR * ratio);
              nG = clamp01(nG * ratio);
              nB = clamp01(nB * ratio);
            }
          }
          t[0] = nR;
          t[1] = nG;
          t[2] = nB;
          return true;
        },
      };
    }
    case 'black-white': {
      if (catalogueRevision === ROLE_PROGRAM_SCHEMA) {
        // The role-program catalogue leaves the tone alone; the pixel still takes the linear round trip.
        return {
          srgb: false,
          run: (r, g, b, _rx, t) => {
            t[0] = LIN[r]!;
            t[1] = LIN[g]!;
            t[2] = LIN[b]!;
            return true;
          },
        };
      }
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
      if (mode === 'luminance') {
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
      const low = numParam(node, 'low', 0.5);
      const high = numParam(node, 'high', 1);
      // Compare in linear light; only a luma within `GUARD` of an edge (or of black/white, where the sRGB encode
      // clamps) takes the exact sRGB comparison, so the result equals comparing the encoded luma everywhere.
      const lowLin = srgb01ToLinear(low);
      const highLin = srgb01ToLinear(high);
      const GUARD = 1e-9;
      return {
        srgb: false,
        run: (r, g, b, _rx, t) => {
          const yL = 0.2126 * LIN[r]! + 0.7152 * LIN[g]! + 0.0722 * LIN[b]!;
          let bin: number;
          if (
            Math.abs(yL - lowLin) < GUARD || Math.abs(yL - highLin) < GUARD || yL < GUARD || yL > 1 - GUARD
          ) {
            const yS = linearToSrgb01(yL);
            bin = yS >= low && yS <= high ? 1 : 0;
          } else {
            bin = yL >= lowLin && yL <= highLin ? 1 : 0;
          }
          t[0] = bin;
          t[1] = bin;
          t[2] = bin;
          return true;
        },
      };
    }
    case 'photo-filter': {
      const preserveLuma = boolParam(node, 'preserveLuminosity', true);
      const fill = hexToRgba(strParam(node, 'color', '#3b82f6'));
      const density = clamp01(numParam(node, 'density', 0.25));
      const kR = 1 - density + density * fill.r;
      const kG = 1 - density + density * fill.g;
      const kB = 1 - density + density * fill.b;
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          let nR = rS * kR;
          let nG = gS * kG;
          let nB = bS * kB;
          if (preserveLuma) {
            const newY = 0.2126 * nR + 0.7152 * nG + 0.0722 * nB;
            if (newY > 1e-5) {
              const s = (0.2126 * rS + 0.7152 * gS + 0.0722 * bS) / newY;
              nR = clamp01(nR * s);
              nG = clamp01(nG * s);
              nB = clamp01(nB * s);
            }
          }
          t[0] = nR;
          t[1] = nG;
          t[2] = nB;
          return true;
        },
      };
    }
    case 'split-toning': {
      const amt = clamp01(numParam(node, 'amount', 0.4));
      const shadow = hexToRgba(strParam(node, 'shadowColor', '#1f3a5f'));
      const highlight = hexToRgba(strParam(node, 'highlightColor', '#f0c060'));
      const balance = numParam(node, 'balance', 0);
      return {
        srgb: true,
        run: (r, g, b, _rx, t) => {
          const yS = clamp01(linearToSrgb01(0.2126 * LIN[r]! + 0.7152 * LIN[g]! + 0.0722 * LIN[b]!) + balance * 0.25);
          const tintR = shadow.r * (1 - yS) + highlight.r * yS;
          const tintG = shadow.g * (1 - yS) + highlight.g * yS;
          const tintB = shadow.b * (1 - yS) + highlight.b * yS;
          const rS = RT[r]!;
          const gS = RT[g]!;
          const bS = RT[b]!;
          t[0] = rS + (tintR - rS) * amt * 0.35;
          t[1] = gS + (tintG - gS) * amt * 0.35;
          t[2] = bS + (tintB - bS) * amt * 0.35;
          return true;
        },
      };
    }
    case 'vignette': {
      const mid = numParam(node, 'midpoint', 0.5);
      const feather = Math.max(0.01, numParam(node, 'feather', 0.4));
      const cx = numParam(node, 'centerX', 0.5);
      const cy = numParam(node, 'centerY', 0.5);
      const rxHalf = Math.max(0.001, numParam(node, 'radiusX', 1)) * 0.5;
      const ryHalf = Math.max(0.001, numParam(node, 'radiusY', 1)) * 0.5;
      const amount = numParam(node, 'amount', -0.5);
      const dxByColumn = Float64Array.from({ length: roi.width }, (_, i) => ((roi.x + i + 0.5) / source.width - cx) / rxHalf);
      let dy = 0;
      return {
        srgb: false,
        beginRow: docY => {
          dy = ((docY + 0.5) / source.height - cy) / ryHalf;
        },
        run: (r, g, b, rx, t) => {
          const k = clamp01((Math.hypot(dxByColumn[rx]!, dy) - mid) / feather);
          const factor = Math.max(0, 1 + amount * (k * k * (3 - 2 * k)));
          t[0] = clamp01(LIN[r]! * factor);
          t[1] = clamp01(LIN[g]! * factor);
          t[2] = clamp01(LIN[b]! * factor);
          return true;
        },
      };
    }
    // With their map these ran as channel tables; without one they are the identity.
    case 'curves':
    case 'levels':
      return {
        srgb: false,
        run: (r, g, b, _rx, t) => {
          t[0] = LIN[r]!;
          t[1] = LIN[g]!;
          t[2] = LIN[b]!;
          return true;
        },
      };
    // Always drawn before the pixel kernels, as channel tables or convolutions.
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

/**
 * Evaluates a non-destructive `AdjustmentNodeValue` over `source` strictly inside `roi` and `alpha`
 * in linear light / GIMP math for previews and offscreen verification.
 * Pixels outside `roi` or with `alpha === 0` stay byte-identical to `source`.
 * Spatial radii are in source pixels. `spatialScale` is the raster's size over the source's size
 * (working over native for a preview, 1 at native Keep) and multiplies the Gaussian sigmas only.
 * Throws `AdjustmentUnavailableOnDeviceError` for an operation the CPU path cannot draw.
 */
export function applyAdjustmentNodeToRaster(
  source: Raster,
  roi: PixelRect,
  alpha: Uint8Array | null,
  node: AdjustmentNodeValue,
  catalogueRevision?: typeof ROLE_PROGRAM_SCHEMA,
  curveSampling?: 'editor',
  spatialScale = 1,
): Raster {
  const { type } = node;
  if (!isCpuAdjustmentOp(type)) throw new AdjustmentUnavailableOnDeviceError(String(type));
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
    const gridScale = Number.isFinite(spatialScale) && spatialScale > 0 ? spatialScale : 1;
    const scale = numParam(node, 'scale', node.type === 'sharpen' ? 0.6 : 0.5);
    const clarityAmount = numParam(node, 'amount', 0.3);
    const threshold = numParam(node, 'threshold', 0);
    if (usesEdgeSafeDetail(node.type, node.params)) {
      if (node.type === 'clarity') {
        const sigma = clarityGuideSigma(numParam(node, 'radius', 40)) * gridScale;
        // One lightness plane covers both guided blurs (two reaches) and the 3x3 ring.
        const reach = Math.max(1, 2 * gaussianBlurReach(sigma, GUIDE_WIDE_ABOVE));
        const plane = lightnessPlane(source, padPixelRect(roi, source, reach, reach));
        const guided = guidedCoefficientsRoi(source, roi, sigma, plane);
        return applyEdgeSafeDetailRoi(source, out, roi, alpha, opacity, guided, plane, clarityAmount, 0, true);
      }
      const blurredForSharpen = gaussianBlurRoi(source, roi, stdDevX * gridScale, stdDevY * gridScale);
      const plane = lightnessPlane(source, padPixelRect(roi, source, 1, 1));
      return applyEdgeSafeDetailRoi(source, out, roi, alpha, opacity, blurredForSharpen, plane, scale, threshold, false);
    }
    const blurred = gaussianBlurRoi(source, roi, stdDevX * gridScale, stdDevY * gridScale);

    for (let ry = 0; ry < roi.height; ry += 1) {
      const matteRow = ry * roi.width;
      const docRow = (roi.y + ry) * source.width + roi.x;
      for (let rx = 0; rx < roi.width; rx += 1) {
        const mByte = alpha === null ? 255 : alpha[matteRow + rx]!;
        if (mByte === 0) continue;
        const w = (mByte / 255) * opacity;
        const dst = (docRow + rx) * 4;
        if (out[dst + 3] === 0) continue;
        const oR = SRGB8_TO_LINEAR[source.data[dst]!]!;
        const oG = SRGB8_TO_LINEAR[source.data[dst + 1]!]!;
        const oB = SRGB8_TO_LINEAR[source.data[dst + 2]!]!;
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
          const dR = oR - tR;
          const dG = oG - tG;
          const dB = oB - tB;
          const mag = Math.max(Math.abs(dR), Math.abs(dG), Math.abs(dB));
          if (mag <= threshold) {
            tR = oR;
            tG = oG;
            tB = oB;
          } else {
            tR = clamp01(oR + dR * scale);
            tG = clamp01(oG + dG * scale);
            tB = clamp01(oB + dB * scale);
          }
        }
        out[dst] = linearToSrgb8Fast(oR + (tR - oR) * w);
        out[dst + 1] = linearToSrgb8Fast(oG + (tG - oG) * w);
        out[dst + 2] = linearToSrgb8Fast(oB + (tB - oB) * w);
      }
    }
    return { width: source.width, height: source.height, data: out };
  }

  const channelLuts = buildChannelLutsForNode(node, curveSampling);
  if (channelLuts) {
    return applyChannelLuts(source, out, roi, alpha, opacity, channelLuts);
  }

  return applyPixelKernel(source, out, roi, alpha, opacity, buildPixelKernel(type, node, source, roi, catalogueRevision));
}
