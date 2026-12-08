import type { StrokeCoverageReader } from '@/engine/gl/rawTextureTileSnapshot';
import type { StrokeDirtyRect } from '@/tools/paint/brush';

export type ConvolveMode = 'blur' | 'sharpen';

/**
 * A packed sRGB RGBA8 window of the stroke-start pixels whose top-left texel
 * sits at (`x`, `y`) in drawable space. A whole-drawable buffer is the window
 * at the origin.
 */
export interface ConvolveSourceWindow {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

function isCoverageReader(value: ArrayLike<number> | StrokeCoverageReader): value is StrokeCoverageReader {
  return typeof (value as StrokeCoverageReader).coverageAt === 'function';
}

export function convolveCenterWeight(mode: ConvolveMode, rate: number): number {
  const percent = Math.min(Math.max(rate, 0) / 100, 1);
  return mode === 'blur'
    ? 64 + percent * (0.25 - 64)
    : -512 + percent * (-64 - -512);
}

/**
 * The source window {@link convolveRegion} reads for `rect`: the 3x3 kernel
 * reaches one pixel past it, and edge taps clamp to the drawable, so the
 * window is `rect` grown by one pixel and clipped to the drawable.
 */
export function convolveSourceRect(rect: StrokeDirtyRect, width: number, height: number): StrokeDirtyRect {
  const x0 = Math.max(0, rect.x - 1);
  const y0 = Math.max(0, rect.y - 1);
  const x1 = Math.min(width, rect.x + rect.w + 1);
  const y1 = Math.min(height, rect.y + rect.h + 1);
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/**
 * Recompute the Convolve brush result inside `rect` only, from pristine
 * stroke-start pixels, into a rect-packed RGBA8 buffer. The result at a pixel
 * depends on nothing but the source and that pixel's coverage, so a frame that
 * convolves just the pixels whose coverage changed, over earlier frames' output,
 * equals recomputing the whole stroke — the cost follows the brush, not the
 * photo or the stroke's length.
 *
 * `coverage` is rect-packed (`rect.w` wide). `source` must contain
 * {@link convolveSourceRect}. RGB is convolved in 8-bit sRGB with GIMP's
 * blur/sharpen matrix, each neighbour weighted by its alpha so the colour
 * stored under transparent texels never reaches a visible edge; alpha is
 * copied unchanged, and uncovered or fully transparent pixels are copied from
 * the source. `out` is reused when large enough; the returned view
 * is exactly `rect.w * rect.h * 4` bytes, which the region upload requires.
 */
export function convolveRegion(
  source: ConvolveSourceWindow,
  width: number,
  height: number,
  coverage: ArrayLike<number>,
  rect: StrokeDirtyRect,
  mode: ConvolveMode,
  rate: number,
  out?: Uint8Array,
): Uint8Array {
  const { x: rx, y: ry, w: rw, h: rh } = rect;
  const bytes = rw * rh * 4;
  const buffer = out && out.length >= bytes ? out : new Uint8Array(bytes);
  const output = buffer.length === bytes ? buffer : buffer.subarray(0, bytes);
  if (rw <= 0 || rh <= 0) return output;

  const needed = convolveSourceRect(rect, width, height);
  if (rx < 0 || ry < 0 || rx + rw > width || ry + rh > height
    || source.x > needed.x || source.y > needed.y
    || source.x + source.width < needed.x + needed.w || source.y + source.height < needed.y + needed.h
    || source.data.length < source.width * source.height * 4 || coverage.length < rw * rh) {
    throw new Error('Convolve region lies outside its source window.');
  }

  const src = source.data;
  const stride = source.width * 4;
  const center = convolveCenterWeight(mode, rate);
  const divisor = center + 8;
  const maxX = width - 1;
  const maxY = height - 1;
  const taps = new Int32Array(8);
  const tapAlpha = new Float64Array(8);

  for (let row = 0; row < rh; row += 1) {
    const y = ry + row;
    const rowCenter = (y - source.y) * stride;
    const rowAbove = ((y > 0 ? y - 1 : 0) - source.y) * stride;
    const rowBelow = ((y < maxY ? y + 1 : maxY) - source.y) * stride;
    const coverageRow = row * rw;
    let target = row * rw * 4;
    for (let col = 0; col < rw; col += 1, target += 4) {
      const x = rx + col;
      const xCenter = (x - source.x) * 4;
      const self = rowCenter + xCenter;
      const amount = Math.min(1, Math.max(0, coverage[coverageRow + col] ?? 0));
      if (amount <= 0) {
        output[target] = src[self]!;
        output[target + 1] = src[self + 1]!;
        output[target + 2] = src[self + 2]!;
        output[target + 3] = src[self + 3]!;
        continue;
      }
      if (src[self + 3] === 0) {
        // Nothing of this texel is visible; its stored colour is not image content.
        output[target] = src[self]!;
        output[target + 1] = src[self + 1]!;
        output[target + 2] = src[self + 2]!;
        output[target + 3] = 0;
        continue;
      }
      const xLeft = ((x > 0 ? x - 1 : 0) - source.x) * 4;
      const xRight = ((x < maxX ? x + 1 : maxX) - source.x) * 4;
      // The taps keep the order the whole-stroke reference used, so a region
      // frame and `convolveStroke` round to the same byte.
      taps[0] = rowAbove + xLeft;
      taps[1] = rowAbove + xCenter;
      taps[2] = rowAbove + xRight;
      taps[3] = rowCenter + xLeft;
      taps[4] = rowCenter + xRight;
      taps[5] = rowBelow + xLeft;
      taps[6] = rowBelow + xCenter;
      taps[7] = rowBelow + xRight;
      let opaque = true;
      for (let tap = 0; tap < 8; tap += 1) {
        const alpha = src[taps[tap]! + 3]!;
        tapAlpha[tap] = alpha / 255;
        if (alpha !== 255) opaque = false;
      }
      for (let channel = 0; channel < 3; channel += 1) {
        const original = src[self + channel]!;
        let sum = original * center;
        if (opaque) {
          for (let tap = 0; tap < 8; tap += 1) sum += src[taps[tap]! + channel]!;
        } else {
          // A neighbour counts as far as it is visible: the stored colour under
          // alpha 0 is not part of the picture, so the rest of the tap is the
          // pixel's own colour, which leaves the kernel's weight unchanged.
          for (let tap = 0; tap < 8; tap += 1) {
            sum += original + (src[taps[tap]! + channel]! - original) * tapAlpha[tap]!;
          }
        }
        const filtered = Math.min(255, Math.max(0, sum / divisor));
        output[target + channel] = Math.round(original + (filtered - original) * amount);
      }
      output[target + 3] = src[self + 3]!;
    }
  }

  return output;
}

/**
 * Recompute a Convolve brush result for the whole drawable from pristine
 * stroke-start pixels: the source everywhere, convolved inside `rect`. This is
 * the whole-drawable fallback and the reference the region frames must match;
 * a live stroke uses {@link convolveRegion}.
 */
export function convolveStroke(
  source: ArrayLike<number>,
  width: number,
  height: number,
  coverage: ArrayLike<number> | StrokeCoverageReader,
  rect: StrokeDirtyRect | null,
  mode: ConvolveMode,
  rate: number,
): Uint8Array {
  const output = new Uint8Array(width * height * 4);
  if (source instanceof Uint8Array && source.length >= output.length) {
    output.set(source.subarray(0, output.length));
  } else {
    for (let index = 0; index < output.length; index += 1) {
      output[index] = source[index] ?? 0;
    }
  }

  if (!rect || width <= 0 || height <= 0) return output;
  const x0 = Math.max(0, rect.x);
  const y0 = Math.max(0, rect.y);
  const x1 = Math.min(width, rect.x + rect.w);
  const y1 = Math.min(height, rect.y + rect.h);
  if (x1 <= x0 || y1 <= y0) return output;
  const region = { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };

  const regionCoverage = new Float32Array(region.w * region.h);
  const reader = isCoverageReader(coverage) ? coverage : null;
  for (let row = 0; row < region.h; row += 1) {
    for (let col = 0; col < region.w; col += 1) {
      const x = region.x + col;
      const y = region.y + row;
      regionCoverage[row * region.w + col] = reader
        ? reader.coverageAt(x, y)
        : ((coverage as ArrayLike<number>)[y * width + x] ?? 0);
    }
  }

  // `output` still holds the source here and the region result lands in its own
  // buffer, so the whole drawable can serve as the source window without a copy.
  const whole: ConvolveSourceWindow = { x: 0, y: 0, width, height, data: output };
  const pixels = convolveRegion(whole, width, height, regionCoverage, region, mode, rate);
  for (let row = 0; row < region.h; row += 1) {
    output.set(pixels.subarray(row * region.w * 4, (row + 1) * region.w * 4), ((region.y + row) * width + region.x) * 4);
  }
  return output;
}
