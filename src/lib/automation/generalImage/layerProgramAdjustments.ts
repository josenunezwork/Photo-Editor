import { hasOp } from '@/engine/ops/registry';
import { buildCurveLut } from '@/engine/ops/curveMath';
import { readStudioLightField, studioLightFieldBounds } from '@/engine/ops/studioLightField';
import { hexToRgba, hsvToRgb, rgbToHsv } from '@/lib/color/color';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { CurveControlPoint, CurveMap, LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';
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

function gaussianBlurRoi(
  source: Raster,
  roi: PixelRect,
  stdDevX: number,
  stdDevY: number,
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
  const wideX = stdDevX > DIRECT_GAUSSIAN_SIGMA_MAX;
  const wideY = stdDevY > DIRECT_GAUSSIAN_SIGMA_MAX;
  const kx = makeKernel(wideX ? 0 : stdDevX);
  const ky = makeKernel(wideY ? 0 : stdDevY);
  const radX = wideX ? wideGaussianSupport(stdDevX) : (kx.length - 1) >> 1;
  const radY = wideY ? wideGaussianSupport(stdDevY) : (ky.length - 1) >> 1;
  const { width: w, height: h } = roi;
  // The write rectangle can split a continuous surface. Only the document edge extends samples.
  const { x: readX, y: readY, width: readWidth, height: readHeight } = padPixelRect(roi, source, radX, radY);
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
    const docRow = (readY + y) * source.width + readX;
    for (let x = 0; x < readWidth; x += 1) {
      const p = (docRow + x) * 4;
      srcR[x] = SRGB8_TO_LINEAR[source.data[p]!]!;
      srcG[x] = SRGB8_TO_LINEAR[source.data[p + 1]!]!;
      srcB[x] = SRGB8_TO_LINEAR[source.data[p + 2]!]!;
    }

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

/**
 * Evaluates a non-destructive `AdjustmentNodeValue` over `source` strictly inside `roi` and `alpha`
 * in linear light / GIMP math for previews and offscreen verification.
 * Pixels outside `roi` or with `alpha === 0` stay byte-identical to `source`.
 * Spatial radii are in source pixels. `spatialScale` is the raster's size over the source's size
 * (working over native for a preview, 1 at native Keep) and multiplies the Gaussian sigmas only.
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
  if (!hasOp(node.type)) {
    throw new Error(`Unsupported adjustment node type: ${String(node.type)}`);
  }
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
    const blurred = gaussianBlurRoi(source, roi, stdDevX * gridScale, stdDevY * gridScale);
    const scale = numParam(node, 'scale', node.type === 'sharpen' ? 0.6 : 0.5);
    const clarityAmount = numParam(node, 'amount', 0.3);
    const threshold = numParam(node, 'threshold', 0);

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

  // Pre-read op parameters outside the pixel loop.
  const exposureBlack = numParam(node, 'blackLevel', 0);
  const exposureGain = 2 ** numParam(node, 'exposure', 0);
  const studio = node.type === 'exposure' ? readStudioLightField(node.params.studioLightField) : null;
  const [fieldX, fieldY, fieldWidth, fieldHeight] = studioLightFieldBounds(node.params.studioLightFieldBounds);
  const studioExposure = studio ? 1 / Math.max(1 / exposureGain - exposureBlack, 1e-6) : 1;
  const studioColumns = studio && Float64Array.from({ length: roi.width * 3 }, (_, i) => {
    const x = clamp01(((roi.x + Math.floor(i / 3) + 0.5) / source.width - fieldX) / fieldWidth) * 2 - 1;
    return 2 ** (x * studio[i % 3 + 3]!);
  });
  const vibrance = numParam(node, 'vibrance', 0);
  const saturation = numParam(node, 'saturation', 0);
  const shadows = numParam(node, 'shadows', 0);
  const highlights = numParam(node, 'highlights', 0);
  const hueRanges = numArrayParam(node, 'hue', 7, 0);
  const satRanges = numArrayParam(node, 'saturation', 7, 0);
  const lightRanges = numArrayParam(node, 'lightness', 7, 0);
  const cyanRed = numArrayParam(node, 'cyanRed', 3, 0);
  const magGreen = numArrayParam(node, 'magentaGreen', 3, 0);
  const yelBlue = numArrayParam(node, 'yellowBlue', 3, 0);
  const preserveLuma = boolParam(node, 'preserveLuminosity', true);
  const amount = numParam(node, 'amount', 1);
  const desatMode = strParam(node, 'mode', 'luminance');
  const thresholdLow = numParam(node, 'low', 0.5);
  const thresholdHigh = numParam(node, 'high', 1);
  const blackWhiteWeights = [
    numParam(node, 'red', 0.4), numParam(node, 'yellow', 0.6), numParam(node, 'green', 0.4),
    numParam(node, 'cyan', 0.6), numParam(node, 'blue', 0.2), numParam(node, 'magenta', 0.8),
  ];
  const fillColor = hexToRgba(strParam(node, 'color', '#3b82f6'));
  const filterDensity = clamp01(numParam(node, 'density', 0.25));
  const splitShadow = hexToRgba(strParam(node, 'shadowColor', '#1f3a5f'));
  const splitHighlight = hexToRgba(strParam(node, 'highlightColor', '#f0c060'));
  const splitBalance = numParam(node, 'balance', 0);
  const vigMid = numParam(node, 'midpoint', 0.5);
  const vigFeather = Math.max(0.01, numParam(node, 'feather', 0.4));
  const vigCx = numParam(node, 'centerX', 0.5);
  const vigCy = numParam(node, 'centerY', 0.5);
  const vigRx = Math.max(0.001, numParam(node, 'radiusX', 1));
  const vigRy = Math.max(0.001, numParam(node, 'radiusY', 1));

  for (let ry = 0; ry < roi.height; ry += 1) {
    const matteRow = ry * roi.width;
    const docY = roi.y + ry;
    const docRow = docY * source.width + roi.x;
    const vCoord = (docY + 0.5) / source.height;
    const fieldV = studio ? clamp01((vCoord - fieldY) / fieldHeight) * 2 - 1 : 0;
    const rowRed = studio ? studioExposure * 2 ** (studio[0] + fieldV * studio[6]) : 1;
    const rowGreen = studio ? studioExposure * 2 ** (studio[1] + fieldV * studio[7]) : 1;
    const rowBlue = studio ? studioExposure * 2 ** (studio[2] + fieldV * studio[8]) : 1;
    for (let rx = 0; rx < roi.width; rx += 1) {
      const mByte = alpha === null ? 255 : alpha[matteRow + rx]!;
      if (mByte === 0) continue;
      const w = (mByte / 255) * opacity;
      const dst = (docRow + rx) * 4;
      if (out[dst + 3] === 0) continue;

      const oR = SRGB8_TO_LINEAR[source.data[dst]!]!;
      const oG = SRGB8_TO_LINEAR[source.data[dst + 1]!]!;
      const oB = SRGB8_TO_LINEAR[source.data[dst + 2]!]!;
      let tR = oR;
      let tG = oG;
      let tB = oB;

      switch (node.type) {
        case 'exposure': {
          if (studioColumns) {
            const column = rx * 3;
            tR = clamp01((oR - exposureBlack) * rowRed * studioColumns[column]!);
            tG = clamp01((oG - exposureBlack) * rowGreen * studioColumns[column + 1]!);
            tB = clamp01((oB - exposureBlack) * rowBlue * studioColumns[column + 2]!);
            break;
          }
          tR = clamp01((oR - exposureBlack) * exposureGain);
          tG = clamp01((oG - exposureBlack) * exposureGain);
          tB = clamp01((oB - exposureBlack) * exposureGain);
          break;
        }
        case 'vibrance': {
          let rS = linearToSrgb01(oR);
          let gS = linearToSrgb01(oG);
          let bS = linearToSrgb01(oB);
          const maxC = Math.max(rS, gS, bS);
          const minC = Math.min(rS, gS, bS);
          const luma = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
          const factor = Math.max(0, 1 + saturation + vibrance * (1 - (maxC - minC)));
          rS = clamp01(luma + (rS - luma) * factor);
          gS = clamp01(luma + (gS - luma) * factor);
          bS = clamp01(luma + (bS - luma) * factor);
          tR = srgb01ToLinear(rS);
          tG = srgb01ToLinear(gS);
          tB = srgb01ToLinear(bS);
          break;
        }
        case 'shadows-highlights': {
          const yS = linearToSrgb01(0.2126 * oR + 0.7152 * oG + 0.0722 * oB);
          const lift = shadows * 0.45 * (1 - yS) * (1 - yS) + highlights * 0.45 * yS * yS;
          const gain = 2 ** lift;
          tR = clamp01(oR * gain);
          tG = clamp01(oG * gain);
          tB = clamp01(oB * gain);
          break;
        }
        case 'hue-saturation': {
          const rS = linearToSrgb01(oR);
          const gS = linearToSrgb01(oG);
          const bS = linearToSrgb01(oB);
          const hsv = rgbToHsv(rS, gS, bS);
          const sector = Math.floor(((hsv.h + 30) % 360) / 60) + 1;
          const dh = (hueRanges[0]! + (hueRanges[sector] ?? 0)) * 180;
          const ds = satRanges[0]! + (satRanges[sector] ?? 0);
          const dl = lightRanges[0]! + (lightRanges[sector] ?? 0);
          const nextH = (hsv.h + dh + 360) % 360;
          const nextS = clamp01(hsv.s * (1 + ds));
          const nextV = clamp01(dl >= 0 ? hsv.v + (1 - hsv.v) * dl : hsv.v * (1 + dl));
          const rgb = hsvToRgb(nextH, nextS, nextV);
          tR = srgb01ToLinear(rgb.r);
          tG = srgb01ToLinear(rgb.g);
          tB = srgb01ToLinear(rgb.b);
          break;
        }
        case 'color-balance': {
          const rS = linearToSrgb01(oR);
          const gS = linearToSrgb01(oG);
          const bS = linearToSrgb01(oB);
          const luma = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
          const wSh = clamp01(1 - luma * 2);
          const wHi = clamp01((luma - 0.5) * 2);
          const wMid = Math.max(0, 1 - wSh - wHi);
          const shift = (arr: readonly number[]) => (arr[0]! * wSh + arr[1]! * wMid + arr[2]! * wHi) * 0.5;
          let nR = clamp01(rS + shift(cyanRed));
          let nG = clamp01(gS + shift(magGreen));
          let nB = clamp01(bS + shift(yelBlue));
          if (preserveLuma) {
            const newLuma = 0.2126 * nR + 0.7152 * nG + 0.0722 * nB;
            if (newLuma > 1e-5) {
              const ratio = luma / newLuma;
              nR = clamp01(nR * ratio);
              nG = clamp01(nG * ratio);
              nB = clamp01(nB * ratio);
            }
          }
          tR = srgb01ToLinear(nR);
          tG = srgb01ToLinear(nG);
          tB = srgb01ToLinear(nB);
          break;
        }
        case 'black-white': {
          if (catalogueRevision === ROLE_PROGRAM_SCHEMA) break;
          // The shader weights the perceptual hue before blending the result in linear light.
          const red = source.data[dst]! / 255;
          const green = source.data[dst + 1]! / 255;
          const blue = source.data[dst + 2]! / 255;
          const max = Math.max(red, green, blue);
          const min = Math.min(red, green, blue);
          const chroma = max - min;
          if (chroma === 0) continue;
          let hue: number;
          if (max === red) hue = (green - blue) / chroma;
          else if (max === green) hue = (blue - red) / chroma + 2;
          else hue = (red - green) / chroma + 4;
          if (hue < 0) hue += 6;
          const sector = Math.floor(hue);
          const first = blackWhiteWeights[sector]!;
          const second = blackWhiteWeights[(sector + 1) % blackWhiteWeights.length]!;
          const weight = first + (second - first) * (hue - sector);
          tR = tG = tB = srgb01ToLinear(min + chroma * weight);
          break;
        }
        case 'desaturate': {
          const rS = linearToSrgb01(oR);
          const gS = linearToSrgb01(oG);
          const bS = linearToSrgb01(oB);
          let grayLin: number;
          if (desatMode === 'luminance') {
            grayLin = 0.2126 * oR + 0.7152 * oG + 0.0722 * oB;
          } else {
            const grayS = desatMode === 'lightness'
              ? 0.5 * (Math.max(rS, gS, bS) + Math.min(rS, gS, bS))
              : desatMode === 'average'
                ? (rS + gS + bS) / 3
                : desatMode === 'value'
                  ? Math.max(rS, gS, bS)
                  : 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
            grayLin = srgb01ToLinear(grayS);
          }
          tR = grayLin;
          tG = grayLin;
          tB = grayLin;
          break;
        }
        case 'sepia': {
          const rS = linearToSrgb01(oR);
          const gS = linearToSrgb01(oG);
          const bS = linearToSrgb01(oB);
          const amt = clamp01(amount);
          const sR = clamp01(rS * 0.393 + gS * 0.769 + bS * 0.189);
          const sG = clamp01(rS * 0.349 + gS * 0.686 + bS * 0.168);
          const sB = clamp01(rS * 0.272 + gS * 0.534 + bS * 0.131);
          tR = srgb01ToLinear(rS + (sR - rS) * amt);
          tG = srgb01ToLinear(gS + (sG - gS) * amt);
          tB = srgb01ToLinear(bS + (sB - bS) * amt);
          break;
        }
        case 'threshold': {
          const yS = linearToSrgb01(0.2126 * oR + 0.7152 * oG + 0.0722 * oB);
          const bin = yS >= thresholdLow && yS <= thresholdHigh ? 1 : 0;
          tR = bin;
          tG = bin;
          tB = bin;
          break;
        }
        case 'photo-filter': {
          const rS = linearToSrgb01(oR);
          const gS = linearToSrgb01(oG);
          const bS = linearToSrgb01(oB);
          let nR = rS * (1 - filterDensity + filterDensity * fillColor.r);
          let nG = gS * (1 - filterDensity + filterDensity * fillColor.g);
          let nB = bS * (1 - filterDensity + filterDensity * fillColor.b);
          if (preserveLuma) {
            const oldY = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
            const newY = 0.2126 * nR + 0.7152 * nG + 0.0722 * nB;
            if (newY > 1e-5) {
              const s = oldY / newY;
              nR = clamp01(nR * s);
              nG = clamp01(nG * s);
              nB = clamp01(nB * s);
            }
          }
          tR = srgb01ToLinear(nR);
          tG = srgb01ToLinear(nG);
          tB = srgb01ToLinear(nB);
          break;
        }
        case 'split-toning': {
          const amt = clamp01(numParam(node, 'amount', 0.4));
          const yS = clamp01(linearToSrgb01(0.2126 * oR + 0.7152 * oG + 0.0722 * oB) + splitBalance * 0.25);
          const tintR = splitShadow.r * (1 - yS) + splitHighlight.r * yS;
          const tintG = splitShadow.g * (1 - yS) + splitHighlight.g * yS;
          const tintB = splitShadow.b * (1 - yS) + splitHighlight.b * yS;
          const rS = linearToSrgb01(oR);
          const gS = linearToSrgb01(oG);
          const bS = linearToSrgb01(oB);
          tR = srgb01ToLinear(rS + (tintR - rS) * amt * 0.35);
          tG = srgb01ToLinear(gS + (tintG - gS) * amt * 0.35);
          tB = srgb01ToLinear(bS + (tintB - bS) * amt * 0.35);
          break;
        }
        case 'vignette': {
          const uCoord = (roi.x + rx + 0.5) / source.width;
          const dist = Math.hypot((uCoord - vigCx) / (vigRx * 0.5), (vCoord - vigCy) / (vigRy * 0.5));
          const t = clamp01((dist - vigMid) / vigFeather);
          const falloff = t * t * (3 - 2 * t);
          const factor = Math.max(0, 1 + numParam(node, 'amount', -0.5) * falloff);
          tR = clamp01(oR * factor);
          tG = clamp01(oG * factor);
          tB = clamp01(oB * factor);
          break;
        }
        default:
          break;
      }

      out[dst] = linearToSrgb8Fast(oR + (tR - oR) * w);
      out[dst + 1] = linearToSrgb8Fast(oG + (tG - oG) * w);
      out[dst + 2] = linearToSrgb8Fast(oB + (tB - oB) * w);
    }
  }

  return { width: source.width, height: source.height, data: out };
}
