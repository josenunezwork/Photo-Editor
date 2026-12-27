import type { StrokeCoverageReader } from '@/engine/gl/rasterTileRects';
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

/** What one full-strength pass does: `result = self + gain * (gaussian(sigma) - self)`, so a negative gain sharpens. */
export interface ConvolveKernel {
  /** Standard deviation in drawable pixels; 0 leaves the pixels alone. */
  readonly sigma: number;
  readonly gain: number;
  /** How far the kernel reads past a pixel. */
  readonly radius: number;
}

/** Bounds the kernel's reach, and with it the shader's loop, on very large drawables. */
export const CONVOLVE_MAX_RADIUS = 48;

/**
 * The kernel for `rate` (0-100) on a drawable of this size. Its width follows the photo's long side, because a kernel
 * fixed in pixels disappears at 10 MP, where the photo is seen reduced: Blur at 50% is sigma 2.5 at 4500 px and 6.2 at 100%.
 */
export function convolveKernel(mode: ConvolveMode, rate: number, width: number, height: number): ConvolveKernel {
  const strength = Math.min(Math.max(rate, 0) / 50, 2) ** 1.3;
  if (strength === 0) return { sigma: 0, gain: 0, radius: 0 };
  const longSide = Math.max(width, height);
  const sigma = mode === 'blur'
    ? Math.min(CONVOLVE_MAX_RADIUS / 3, strength * Math.max(1.2, longSide / 1800))
    : Math.min(4, Math.max(1, longSide / 3000));
  return { sigma, gain: mode === 'blur' ? 1 : -0.8 * strength, radius: Math.ceil(sigma * 3) };
}

/** One side of the normalised gaussian: the weight at each distance from 0 to the radius. */
function kernelWeights({ sigma, radius }: ConvolveKernel): Float64Array {
  const weights = new Float64Array(radius + 1);
  let total = 0;
  for (let distance = 0; distance <= radius; distance += 1) {
    const weight = sigma > 0 ? Math.exp(-(distance * distance) / (2 * sigma * sigma)) : 1;
    weights[distance] = weight;
    total += distance === 0 ? weight : 2 * weight;
  }
  return weights.map((weight) => weight / total);
}

/**
 * The source window {@link convolveRegion} reads for `rect`: `rect` grown by the kernel's radius and clipped to the
 * drawable, since edge taps clamp to it.
 */
export function convolveSourceRect(rect: StrokeDirtyRect, width: number, height: number, radius: number): StrokeDirtyRect {
  const x0 = Math.max(0, rect.x - radius);
  const y0 = Math.max(0, rect.y - radius);
  const x1 = Math.min(width, rect.x + rect.w + radius);
  const y1 = Math.min(height, rect.y + rect.h + radius);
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
 * {@link convolveSourceRect}. RGB is convolved in 8-bit sRGB by a separable
 * gaussian, each tap weighted by its alpha so the colour stored under
 * transparent texels never reaches a visible edge: the weight a clear tap gives
 * up goes to the pixel's own colour. Alpha is copied unchanged, and uncovered or
 * fully transparent pixels are copied from the source. `out` is reused when
 * large enough; the returned view is exactly `rect.w * rect.h * 4` bytes, which
 * the region upload requires.
 */
export function convolveRegion(
  source: ConvolveSourceWindow,
  width: number,
  height: number,
  coverage: ArrayLike<number>,
  rect: StrokeDirtyRect,
  kernel: ConvolveKernel,
  out?: Uint8Array,
  opacity = 1,
  edgeMask?: ((x: number, y: number) => number) | null,
): Uint8Array {
  const { x: rx, y: ry, w: rw, h: rh } = rect;
  const bytes = rw * rh * 4;
  const buffer = out && out.length >= bytes ? out : new Uint8Array(bytes);
  const output = buffer.length === bytes ? buffer : buffer.subarray(0, bytes);
  if (rw <= 0 || rh <= 0) return output;

  const { gain, radius } = kernel;
  const needed = convolveSourceRect(rect, width, height, radius);
  if (rx < 0 || ry < 0 || rx + rw > width || ry + rh > height
    || source.x > needed.x || source.y > needed.y
    || source.x + source.width < needed.x + needed.w || source.y + source.height < needed.y + needed.h
    || source.data.length < source.width * source.height * 4 || coverage.length < rw * rh) {
    throw new Error('Convolve region lies outside its source window.');
  }

  const src = source.data;
  const srcAt = (x: number, y: number): number => ((y - source.y) * source.width + x - source.x) * 4;
  const rowBytes = rw * 4;
  for (let row = 0; row < rh; row += 1) {
    const srcStart = srcAt(rx, ry + row);
    output.set(src.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
  }
  const clampedOpacity = Math.min(1, Math.max(0, opacity));
  if (clampedOpacity <= 0 || gain === 0) return output;

  const weights = kernelWeights(kernel);
  const tapCount = radius * 2 + 1;
  const fullWeights = Float64Array.from({ length: tapCount }, (_, tap) => weights[Math.abs(tap - radius)]!);

  // Tile large sparse rects into 64 px blocks so uncovered regions skip edgeMask evaluation and horizontal passes.
  const stride = edgeMask ? 5 : 4;
  const blockSize = Math.max(rw, rh) <= 128 ? 128 : 64;
  let maskWin: Float32Array | null = null;
  let across: Float32Array | null = null;

  for (let by0 = 0; by0 < rh; by0 += blockSize) {
    const by1 = Math.min(rh, by0 + blockSize);
    for (let bx0 = 0; bx0 < rw; bx0 += blockSize) {
      const bx1 = Math.min(rw, bx0 + blockSize);
      let cx0 = bx1;
      let cx1 = bx0;
      let cy0 = by1;
      let cy1 = by0;
      for (let row = by0; row < by1; row += 1) {
        const covRow = row * rw;
        const srcRow = srcAt(rx, ry + row);
        for (let col = bx0; col < bx1; col += 1) {
          if (!(coverage[covRow + col]! > 0) || src[srcRow + col * 4 + 3] === 0) continue;
          cx0 = Math.min(cx0, col);
          cx1 = Math.max(cx1, col + 1);
          cy0 = Math.min(cy0, row);
          cy1 = row + 1;
        }
      }
      if (cx1 <= cx0) continue;

      const bw = cx1 - cx0;
      const { x: nx0, y: ny0, w: nw, h: nh } = convolveSourceRect({ x: rx + cx0, y: ry + cy0, w: bw, h: cy1 - cy0 }, width, height, radius);

      if (edgeMask) {
        const maskLen = nw * nh;
        if (!maskWin || maskWin.length < maskLen) maskWin = new Float32Array(maskLen);
        for (let row = 0; row < nh; row += 1) {
          const y = ny0 + row;
          const rowOffset = row * nw;
          for (let col = 0; col < nw; col += 1) {
            maskWin[rowOffset + col] = Math.min(1, Math.max(0, edgeMask(nx0 + col, y)));
          }
        }
      }

      const acrossLen = bw * nh * stride;
      if (!across || across.length < acrossLen) across = new Float32Array(acrossLen);

      // Across: alpha-weighted colour and alpha (plus edge-mask weight when edge-kept), for the rows the vertical pass reads.
      for (let row = 0; row < nh; row += 1) {
        const start = srcAt(0, ny0 + row);
        const maskRow = row * nw - nx0;
        const acrossRowOffset = row * bw * stride;
        for (let col = 0; col < bw; col += 1) {
          const x = rx + cx0 + col;
          let r = 0, g = 0, b = 0, a = 0, mSum = 0;
          for (let t = 0; t < tapCount; t += 1) {
            const tx = Math.min(width - 1, Math.max(0, x + t - radius));
            const m = maskWin ? maskWin[maskRow + tx]! : 1;
            if (m === 0) continue;
            const tap = start + tx * 4;
            const base = fullWeights[t]! * m;
            const weight = base * (src[tap + 3]! / 255);
            r += src[tap]! * weight;
            g += src[tap + 1]! * weight;
            b += src[tap + 2]! * weight;
            a += weight;
            if (maskWin) mSum += base;
          }
          const target = acrossRowOffset + col * stride;
          across[target] = r;
          across[target + 1] = g;
          across[target + 2] = b;
          across[target + 3] = a;
          if (maskWin) across[target + 4] = mSum;
        }
      }

      for (let row = cy0; row < cy1; row += 1) {
        const y = ry + row;
        const covRow = row * rw;
        const outRow = row * rowBytes;
        const srcRow = srcAt(rx, y);
        for (let col = cx0; col < cx1; col += 1) {
          const amount = Math.min(1, coverage[covRow + col] ?? 0) * clampedOpacity;
          const self = srcRow + col * 4;
          // Nothing of a clear texel is visible; its stored colour is not image content.
          if (!(amount > 0) || src[self + 3] === 0) continue;
          let r = 0, g = 0, b = 0, a = 0, mSum = 0;
          for (let t = 0; t < tapCount; t += 1) {
            const tap = ((Math.min(height - 1, Math.max(0, y + t - radius)) - ny0) * bw + col - cx0) * stride;
            const weight = fullWeights[t]!;
            r += across[tap]! * weight;
            g += across[tap + 1]! * weight;
            b += across[tap + 2]! * weight;
            a += across[tap + 3]! * weight;
            if (maskWin) mSum += across[tap + 4]! * weight;
          }
          const invM = maskWin ? (mSum > 1e-4 ? 1 / mSum : 0) : 1;
          const alphaNorm = a * invM;
          const target = outRow + col * 4;
          const mixed = (channel: number, blurred: number): number => {
            const own = src[self + channel]!;
            const filtered = Math.min(255, Math.max(0, own + gain * (blurred * invM - own * alphaNorm)));
            return Math.round(own + (filtered - own) * amount);
          };
          output[target] = mixed(0, r);
          output[target + 1] = mixed(1, g);
          output[target + 2] = mixed(2, b);
        }
      }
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
  kernel: ConvolveKernel,
  opacity = 1,
  edgeMask?: ((x: number, y: number) => number) | null,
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
  const pixels = convolveRegion(whole, width, height, regionCoverage, region, kernel, undefined, opacity, edgeMask);
  for (let row = 0; row < region.h; row += 1) {
    output.set(pixels.subarray(row * region.w * 4, (row + 1) * region.w * 4), ((region.y + row) * width + region.x) * 4);
  }
  return output;
}
