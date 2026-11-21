import type { PixelBuffer } from './encode';
import { checkedRgba8BufferByteLength } from '@/lib/dimensions';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

const SRGB8_TO_LINEAR = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));
const encodeLinear = (linear: number) => Math.round(linearToSrgbChannel(linear) * 255);

interface Weights { start: number; values: Float64Array }
function weights(source: number, target: number): Weights[] {
  const ratio = source / target;
  const radius = Math.max(1, ratio);
  return Array.from({ length: target }, (_, i) => {
    const center = (i + .5) * ratio - .5;
    const start = Math.max(0, Math.ceil(center - radius));
    const end = Math.min(source - 1, Math.floor(center + radius));
    const values = new Float64Array(end - start + 1);
    let sum = 0;
    for (let j = 0; j < values.length; j++) { values[j] = Math.max(0, 1 - Math.abs(start + j - center) / radius); sum += values[j]!; }
    for (let j = 0; j < values.length; j++) values[j]! /= sum;
    return { start, values };
  });
}

/** A tent in premultiplied linear light avoids halos and preserves straight-alpha output. */
export function resizeExportPixels(source: PixelBuffer, width: number, height: number): PixelBuffer {
  if (width === source.width && height === source.height) return source;
  const data = new Uint8Array(checkedRgba8BufferByteLength(width, height, 'Export image'));
  const xWeights = weights(source.width, width), yWeights = weights(source.height, height);
  const row = new Float64Array(source.width * 4);
  for (let y = 0; y < height; y++) {
    row.fill(0);
    const yw = yWeights[y]!;
    for (let k = 0; k < yw.values.length; k++) {
      const weight = yw.values[k]!, offset = (yw.start + k) * source.width * 4;
      for (let x = 0; x < source.width; x++) {
        const p = x * 4, a = source.data[offset + p + 3]! / 255 * weight;
        row[p]! += SRGB8_TO_LINEAR[source.data[offset + p]!]! * a;
        row[p + 1]! += SRGB8_TO_LINEAR[source.data[offset + p + 1]!]! * a;
        row[p + 2]! += SRGB8_TO_LINEAR[source.data[offset + p + 2]!]! * a;
        row[p + 3]! += a;
      }
    }
    for (let x = 0; x < width; x++) {
      const xw = xWeights[x]!;
      let r = 0, g = 0, b = 0, a = 0;
      for (let k = 0; k < xw.values.length; k++) {
        const p = (xw.start + k) * 4, weight = xw.values[k]!;
        r += row[p]! * weight; g += row[p + 1]! * weight; b += row[p + 2]! * weight; a += row[p + 3]! * weight;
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
