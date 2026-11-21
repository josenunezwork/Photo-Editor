import type { PixelBuffer } from './encode';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
const encodeLinear = (linear: number) => Math.round(linearToSrgbChannel(linear) * 255);

interface Weights {
  start: number;
  values: Float64Array;
  coreStart: number;
  coreEnd: number;
}

function sinc(value: number): number {
  if (value === 0) return 1;
  const radians = Math.PI * value;
  return Math.sin(radians) / radians;
}

function weights(source: number, target: number): Weights[] {
  const ratio = source / target;
  const reducing = ratio > 1;
  const radius = reducing ? 3 * ratio : 1;
  return Array.from({ length: target }, (_, i) => {
    const center = (i + .5) * ratio - .5;
    const start = Math.max(0, Math.ceil(center - radius));
    const end = Math.min(source - 1, Math.floor(center + radius));
    const values = new Float64Array(end - start + 1);
    let sum = 0;
    for (let j = 0; j < values.length; j++) {
      const distance = Math.abs(start + j - center);
      const position = distance / ratio;
      values[j] = reducing ? (position < 3 ? sinc(position) * sinc(position / 3) : 0) : 1 - distance;
      sum += values[j]!;
    }
    for (let j = 0; j < values.length; j++) values[j]! /= sum;
    const coreStart = Math.max(start, Math.floor(center - ratio) + 1);
    const coreEnd = Math.min(end + 1, Math.ceil(center + ratio));
    return { start, values, coreStart, coreEnd };
  });
}

function bound(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

/** Filter premultiplied linear light so edges do not pick up hidden RGB. */
export function resizeExportPixels(source: PixelBuffer, width: number, height: number): PixelBuffer {
  if (width === source.width && height === source.height) return source;
  const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'Export image'));
  const xWeights = weights(source.width, width), yWeights = weights(source.height, height);
  const row = new Float64Array(source.width * 4);
  const verticalBounds = height < source.height ? { low: new Float64Array(row.length), high: new Float64Array(row.length) } : null;
  const horizontalBounds = width < source.width;
  for (let y = 0; y < height; y++) {
    row.fill(0);
    verticalBounds?.low.fill(1);
    verticalBounds?.high.fill(0);
    const yw = yWeights[y]!;
    for (let k = 0; k < yw.values.length; k++) {
      const sourceY = yw.start + k;
      const weight = yw.values[k]!, offset = sourceY * row.length;
      const bounds = sourceY >= yw.coreStart && sourceY < yw.coreEnd ? verticalBounds : null;
      for (let x = 0; x < source.width; x++) {
        const p = x * 4, at = offset + p;
        const a = source.data[at + 3]! / 255;
        const r = SRGB8_TO_LINEAR[source.data[at]!]!;
        const g = SRGB8_TO_LINEAR[source.data[at + 1]!]!;
        const b = SRGB8_TO_LINEAR[source.data[at + 2]!]!;
        const weightedAlpha = a * weight;
        row[p]! += r * weightedAlpha;
        row[p + 1]! += g * weightedAlpha;
        row[p + 2]! += b * weightedAlpha;
        row[p + 3]! += weightedAlpha;
        if (bounds) {
          const { low, high } = bounds;
          low[p] = Math.min(low[p]!, r * a); high[p] = Math.max(high[p]!, r * a);
          low[p + 1] = Math.min(low[p + 1]!, g * a); high[p + 1] = Math.max(high[p + 1]!, g * a);
          low[p + 2] = Math.min(low[p + 2]!, b * a); high[p + 2] = Math.max(high[p + 2]!, b * a);
          low[p + 3] = Math.min(low[p + 3]!, a); high[p + 3] = Math.max(high[p + 3]!, a);
        }
      }
    }
    // Limit the wider Lanczos lobes to the range under the tent's original
    // footprint. A uniform background or zero-coverage run stays exact.
    if (verticalBounds) {
      const { low, high } = verticalBounds;
      for (let p = 0; p < row.length; p += 4) {
        const a = bound(row[p + 3]!, low[p + 3]!, high[p + 3]!);
        row[p] = Math.min(a, bound(row[p]!, low[p]!, high[p]!));
        row[p + 1] = Math.min(a, bound(row[p + 1]!, low[p + 1]!, high[p + 1]!));
        row[p + 2] = Math.min(a, bound(row[p + 2]!, low[p + 2]!, high[p + 2]!));
        row[p + 3] = a;
      }
    }
    for (let x = 0; x < width; x++) {
      const xw = xWeights[x]!;
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < xw.values.length; k++) {
        const p = (xw.start + k) * 4, weight = xw.values[k]!;
        r += row[p]! * weight; g += row[p + 1]! * weight; b += row[p + 2]! * weight; a += row[p + 3]! * weight;
      }
      if (horizontalBounds) {
        let lowR = 1, lowG = 1, lowB = 1, lowA = 1;
        let highR = 0, highG = 0, highB = 0, highA = 0;
        for (let k = xw.coreStart; k < xw.coreEnd; k++) {
          const p = k * 4;
          lowR = Math.min(lowR, row[p]!); highR = Math.max(highR, row[p]!);
          lowG = Math.min(lowG, row[p + 1]!); highG = Math.max(highG, row[p + 1]!);
          lowB = Math.min(lowB, row[p + 2]!); highB = Math.max(highB, row[p + 2]!);
          lowA = Math.min(lowA, row[p + 3]!); highA = Math.max(highA, row[p + 3]!);
        }
        r = bound(r, lowR, highR); g = bound(g, lowG, highG);
        b = bound(b, lowB, highB); a = bound(a, lowA, highA);
      }
      const p = (y * width + x) * 4;
      if (a > 0) { data[p] = encodeLinear(r / a); data[p + 1] = encodeLinear(g / a); data[p + 2] = encodeLinear(b / a); }
      data[p + 3] = Math.round(a * 255);
    }
  }
  return { width, height, data };
}

/** Letterbox rather than crop a product whose edges may matter to a listing. */
export function squareExportPixels(source: PixelBuffer, edge: number, matte: readonly [number, number, number]): PixelBuffer {
  assertSquareEdge(edge);
  const scale = edge / Math.max(source.width, source.height);
  const fitted = resizeExportPixels(source, Math.max(1, Math.round(source.width * scale)), Math.max(1, Math.round(source.height * scale)));
  return padExportPixelsToSquare(fitted, edge, matte);
}

function assertSquareEdge(edge: number): void {
  if (!Number.isSafeInteger(edge) || edge < 1 || edge > 32768) throw new Error('Choose a positive square size in pixels.');
}

export function padExportPixelsToSquare(
  source: PixelBuffer, edge: number, matte?: readonly [number, number, number],
): PixelBuffer {
  assertSquareEdge(edge);
  if (source.width > edge || source.height > edge) throw new Error('The image does not fit the square export size.');
  if (source.width === edge && source.height === edge) return source;
  const data = new Uint8Array(checkedRgba8BufferByteLength(edge, edge, 'Export image'));
  if (matte) {
    for (let p = 0; p < data.length; p += 4) {
      data[p] = matte[0]; data[p + 1] = matte[1]; data[p + 2] = matte[2]; data[p + 3] = 255;
    }
  }
  const left = Math.floor((edge - source.width) / 2), top = Math.floor((edge - source.height) / 2);
  const stride = source.width * 4;
  for (let y = 0; y < source.height; y++) {
    data.set(source.data.subarray(y * stride, (y + 1) * stride), ((top + y) * edge + left) * 4);
  }
  return { width: edge, height: edge, data };
}
