/**
 * The single geometric resample and the composite onto exact white.
 *
 * Kernel: a separable tent (triangle) whose radius is `max(1, 1 / scale)`, so
 * it is bilinear when enlarging and an area-like average when reducing. It was
 * chosen over Lanczos-3 because it has no negative lobes: premultiplied
 * colour stays within [0, alpha], alpha stays within [0, 1], nothing rings
 * across the subject edge into the background, and a pixel whose whole
 * support is transparent is exactly transparent. Pixels whose centre maps
 * outside the source are transparent; at the source frame the weights are
 * renormalised over the pixels that exist.
 *
 * One set of weights is applied to premultiplied linear-light colour and to
 * alpha together, then `out = a·fg + (1 − a)·1` in linear light, encoded to
 * sRGB8. Consequences the checker relies on:
 *
 * - `a = 0` encodes linear 1.0, which is exactly 255 on every channel;
 * - `a = 1` takes the premultiplied sum unchanged, which is the same
 *   arithmetic `resampleSourceOpaque` performs on an all-opaque source, so a
 *   core pixel equals the resampled source byte for byte;
 * - at unit scale and an integer translation every weight is 0 or 1, so the
 *   copy is byte-exact.
 */
import { encodeLinear, SRGB8_TO_LINEAR } from './color';
import type { LayoutTransform } from './layout';
import { assertPlane, assertRgba, type RgbaImage, type Size } from './types';

/** Alpha within this of 0 or 1 snaps to it; float sums of normalised weights miss 1 by ~1e-16. */
const ALPHA_SNAP = 1e-6;

interface AxisWeights {
  readonly offset: Int32Array;
  readonly start: Int32Array;
  readonly count: Int32Array;
  readonly weights: Float64Array;
  readonly lo: number;
  readonly hi: number;
}

export function resampleAxisWeights(destSize: number, sourceSize: number, scale: number, translate: number, area = false): AxisWeights {
  // Integrate each source pixel over the destination footprint. Using a tent
  // this wide averages beyond that footprint and softens fine printed detail.
  const integrate = area && scale < 1;
  const radius = integrate ? 0.5 + 0.5 / scale : Math.max(1, 1 / scale);
  const halfPixel = 0.5 / scale;
  const span = Math.ceil(2 * radius) + 1;
  const offset = new Int32Array(destSize), start = new Int32Array(destSize), count = new Int32Array(destSize);
  const weights = new Float64Array(destSize * span);
  let lo = sourceSize, hi = -1;
  for (let d = 0; d < destSize; d += 1) {
    offset[d] = d * span;
    const u = (d + 0.5 - translate) / scale - 0.5;
    if (u < -0.5 || u >= sourceSize - 0.5) continue;
    const first = Math.max(0, Math.ceil(u - radius)), last = Math.min(sourceSize - 1, Math.floor(u + radius));
    let n = 0, total = 0, begin = -1;
    for (let i = first; i <= last; i += 1) {
      const w = integrate ? Math.min(i + 0.5, u + halfPixel) - Math.max(i - 0.5, u - halfPixel)
        : 1 - Math.abs(i - u) / radius;
      if (w <= 0) {
        if (begin >= 0) break;
        continue;
      }
      if (begin < 0) begin = i;
      weights[d * span + n] = w;
      total += w; n += 1;
    }
    if (n === 0) continue;
    for (let k = 0; k < n; k += 1) weights[d * span + k]! /= total;
    start[d] = begin; count[d] = n;
    if (begin < lo) lo = begin;
    if (begin + n - 1 > hi) hi = begin + n - 1;
  }
  return { offset, start, count, weights, lo, hi };
}

/** Receives each covered canvas pixel: premultiplied linear RGB and the raw alpha sum. */
type PixelSink = (index: number, alpha: number, r: number, g: number, b: number) => void;

function accumulate(source: RgbaImage, alpha: Float32Array | null, transform: LayoutTransform, sink: PixelSink, area = false): void {
  const { width: dw, height: dh } = transform.canvas;
  const sw = source.width, data = source.data;
  const xw = resampleAxisWeights(dw, sw, transform.scale, transform.translateX, area);
  const yw = resampleAxisWeights(dh, source.height, transform.scale, transform.translateY, area);
  if (xw.hi < 0 || yw.hi < 0) return;
  const columns = xw.hi - xw.lo + 1;
  const rowColour = new Float64Array(columns * 3), rowAlpha = new Float64Array(columns);
  for (let dy = 0; dy < dh; dy += 1) {
    const ny = yw.count[dy]!;
    if (ny === 0) continue;
    rowColour.fill(0); rowAlpha.fill(0);
    for (let k = 0; k < ny; k += 1) {
      const wy = yw.weights[yw.offset[dy]! + k]!, sy = yw.start[dy]! + k;
      for (let c = 0; c < columns; c += 1) {
        const sx = xw.lo + c, si = sy * sw + sx, a = alpha ? alpha[si]! : 1;
        if (a === 0) continue;
        const wa = wy * a, p = si * 4;
        rowAlpha[c]! += wa;
        rowColour[c * 3]! += wa * SRGB8_TO_LINEAR[data[p]!]!;
        rowColour[c * 3 + 1]! += wa * SRGB8_TO_LINEAR[data[p + 1]!]!;
        rowColour[c * 3 + 2]! += wa * SRGB8_TO_LINEAR[data[p + 2]!]!;
      }
    }
    for (let dx = 0; dx < dw; dx += 1) {
      const nx = xw.count[dx]!;
      if (nx === 0) continue;
      let a = 0, r = 0, g = 0, b = 0;
      for (let k = 0; k < nx; k += 1) {
        const wx = xw.weights[xw.offset[dx]! + k]!, c = xw.start[dx]! + k - xw.lo;
        a += wx * rowAlpha[c]!;
        r += wx * rowColour[c * 3]!;
        g += wx * rowColour[c * 3 + 1]!;
        b += wx * rowColour[c * 3 + 2]!;
      }
      sink(dy * dw + dx, a, r, g, b);
    }
  }
}

function snapAlpha(a: number): number {
  if (a < ALPHA_SNAP) return 0;
  if (a > 1 - ALPHA_SNAP) return 1;
  return a;
}

export interface ResampleCompositeInput {
  /** The cutout foreground (straight alpha; its own alpha channel is ignored). */
  readonly foreground: RgbaImage;
  /** The refined matte on the source grid. */
  readonly alpha: Float32Array;
  readonly transform: LayoutTransform;
}

export interface ResampleCompositeResult {
  /** Opaque composite on exact white; alpha bytes are 255. */
  readonly rgba: Uint8Array;
  /** The matte on the canvas grid, snapped so the core is exactly 1 and the background exactly 0. */
  readonly alpha: Float32Array;
  readonly size: Size;
}

export function resampleComposite(input: ResampleCompositeInput): ResampleCompositeResult {
  assertRgba(input.foreground, 'Foreground');
  assertPlane(input.alpha, input.foreground, 'Source alpha');
  const size = input.transform.canvas, pixels = size.width * size.height;
  const rgba = new Uint8Array(pixels * 4).fill(255), outAlpha = new Float32Array(pixels);
  accumulate(input.foreground, input.alpha, input.transform, (i, raw, r, g, b) => {
    const a = snapAlpha(raw);
    if (a === 0) return;
    outAlpha[i] = a;
    const white = 1 - a, p = i * 4;
    rgba[p] = encodeLinear(r + white);
    rgba[p + 1] = encodeLinear(g + white);
    rgba[p + 2] = encodeLinear(b + white);
  });
  return { rgba, alpha: outAlpha, size };
}

/**
 * The source resampled through the same transform with every pixel opaque:
 * the drift reference. Pixels outside the source get alpha byte 0.
 */
export function resampleSourceOpaque(source: RgbaImage, transform: LayoutTransform): Uint8Array {
  assertRgba(source, 'Source');
  const rgba = new Uint8Array(transform.canvas.width * transform.canvas.height * 4);
  accumulate(source, null, transform, (i, _alpha, r, g, b) => {
    const p = i * 4;
    rgba[p] = encodeLinear(r + 0);
    rgba[p + 1] = encodeLinear(g + 0);
    rgba[p + 2] = encodeLinear(b + 0);
    rgba[p + 3] = 255;
  });
  return rgba;
}


export function resampleFramingRgba(source: RgbaImage, transform: LayoutTransform, padding?: readonly [number, number, number]): Uint8Array {
  assertRgba(source, 'Source');
  const rgba = new Uint8Array(transform.canvas.width * transform.canvas.height * 4);
  const pad = padding?.map(channel => SRGB8_TO_LINEAR[channel]!);
  if (padding) {
    for (let p = 0; p < rgba.length; p += 4) {
      rgba[p] = padding[0]; rgba[p + 1] = padding[1]; rgba[p + 2] = padding[2]; rgba[p + 3] = 255;
    }
  }
  let alpha: Float32Array | null = null;
  for (let p = 3; p < source.data.length; p += 4) {
    if (source.data[p] === 255) continue;
    alpha = Float32Array.from({ length: source.width * source.height }, (_, index) => source.data[index * 4 + 3]! / 255);
    break;
  }
  accumulate(source, alpha, transform, (i, raw, r, g, b) => {
    const a = snapAlpha(raw);
    if (a === 0) return;
    const p = i * 4;
    rgba[p] = encodeLinear(pad ? r + (1 - a) * pad[0]! : r / a);
    rgba[p + 1] = encodeLinear(pad ? g + (1 - a) * pad[1]! : g / a);
    rgba[p + 2] = encodeLinear(pad ? b + (1 - a) * pad[2]! : b / a);
    rgba[p + 3] = pad ? 255 : Math.round(a * 255);
  }, true);
  return rgba;
}
