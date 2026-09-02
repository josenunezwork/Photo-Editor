/**
 * Focal-aware cover/contain fitting for Design Spec V2 image elements.
 *
 * V1 has exactly one image behaviour: a centre cover crop of the document
 * composite (`coverCrop.ts`). V2 admits several images, either fit, and a focal
 * point — and the whole thing still has to be one deterministic, allocation-
 * bounded, straight-sRGB resampler, because DT3's evaluators measure its output
 * and a resampler with two code paths measures two different things.
 *
 * ## One formula for both fits
 *
 * `focalPm` is the point of interest as permille of **both** the source image
 * and the destination frame, and the fit aligns the two. That is CSS
 * `object-position`, and it is what collapses cover and contain into one
 * expression: with
 *
 *     scale       = cover ? max(fw/sw, fh/sh) : min(fw/sw, fh/sh)
 *     windowWidth = fw / scale                      // source px visible across the frame
 *     left        = (sw - windowWidth) * focalX
 *
 * `left` is negative-or-zero for contain (the window is wider than the source,
 * so the source is inset) and zero-or-positive for cover (the window is narrower,
 * so the source is cropped). No branch, and no clamp is needed in either
 * direction — `focalX ∈ [0,1]` puts `left` inside its own legal range by
 * construction.
 *
 * At `focalPm = (5000, 5000)` and `fit: 'cover'` this reduces, term for term and
 * in the same floating-point association, to `coverCropStudioRgba8V1`.
 * `imageFitV2.test.ts` asserts byte-identity rather than similarity, because
 * "the V2 path resamples slightly differently" is the kind of drift nobody finds
 * until a golden render moves.
 *
 * ## Sampling
 *
 * Bilinear at pixel centres, weighted in **linear light with premultiplied
 * alpha** and written back as straight sRGB8 — V1's sampler exactly. Averaging
 * sRGB bytes directly darkens gradients, and averaging straight colour across an
 * alpha edge drags the transparent side's colour into the opaque side.
 */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { StudioRgba8PixelsV1 } from '@/lib/automation/studio/coverCrop';

const SRGB_BYTE_TO_LINEAR = (() => {
  const values = new Float32Array(256);
  for (let value = 0; value < values.length; value += 1) values[value] = srgbToLinearChannel(value / 255);
  return values;
})();

export type DesignImageFitV2 = 'cover' | 'contain';

export interface DesignFocalPointV2 {
  /** Permille of the source width and of the frame width alike. */
  readonly x: number;
  readonly y: number;
}

function rgbaByteLength(width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) return null;
  const pixels = width * height;
  const bytes = pixels * 4;
  return Number.isSafeInteger(pixels) && Number.isSafeInteger(bytes) ? bytes : null;
}

/**
 * Fit `source` into a `width × height` frame.
 *
 * Returns `null` — never a partial buffer — for a malformed source, an
 * unrepresentable output size, or an output over `maximumBytes`. Pixels the
 * source does not reach (the letterbox of a `contain` fit) are fully
 * transparent; there is no fill colour, because a background is a spec element
 * in V2 and inventing one here would hide a spec that forgot to declare it.
 */
export function fitStudioRgba8V2(
  source: StudioRgba8PixelsV1,
  width: number,
  height: number,
  options: Readonly<{ readonly fit: DesignImageFitV2; readonly focal: DesignFocalPointV2 | null }>,
  maximumBytes: number,
): Uint8Array | null {
  const sourceBytes = rgbaByteLength(source.width, source.height);
  const outputBytes = rgbaByteLength(width, height);
  if (sourceBytes === null || outputBytes === null || source.pixels.byteLength !== sourceBytes
    || !Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || outputBytes > maximumBytes) return null;

  const cover = options.fit === 'cover';
  const scale = cover
    ? Math.max(width / source.width, height / source.height)
    : Math.min(width / source.width, height / source.height);
  if (!Number.isFinite(scale) || scale <= 0) return null;
  const windowWidth = width / scale;
  const windowHeight = height / scale;
  // Multiplying by the permille fraction rather than dividing by two keeps the
  // centred case bit-identical to V1's `(source.width - cropWidth) / 2`.
  const focalX = options.focal ? options.focal.x / 10_000 : 0.5;
  const focalY = options.focal ? options.focal.y / 10_000 : 0.5;
  const left = (source.width - windowWidth) * focalX;
  const top = (source.height - windowHeight) * focalY;
  const output = new Uint8Array(outputBytes);

  for (let y = 0; y < height; y += 1) {
    const rawY = top + ((y + 0.5) / scale) - 0.5;
    // A contain fit is the only case where a destination pixel can fall outside
    // the source; the row/column tests are hoisted so the inner loop stays the
    // same arithmetic V1 runs.
    const rowOutside = !cover && (rawY < -0.5 || rawY > source.height - 0.5);
    if (rowOutside) continue;
    const sourceY = Math.min(source.height - 1, Math.max(0, rawY));
    const y0 = Math.floor(sourceY);
    const y1 = Math.min(source.height - 1, y0 + 1);
    const yWeight = sourceY - y0;
    for (let x = 0; x < width; x += 1) {
      const rawX = left + ((x + 0.5) / scale) - 0.5;
      if (!cover && (rawX < -0.5 || rawX > source.width - 0.5)) continue;
      const sourceX = Math.min(source.width - 1, Math.max(0, rawX));
      const x0 = Math.floor(sourceX);
      const x1 = Math.min(source.width - 1, x0 + 1);
      const xWeight = sourceX - x0;
      const destination = (y * width + x) * 4;
      const upperLeft = (y0 * source.width + x0) * 4;
      const upperRight = (y0 * source.width + x1) * 4;
      const lowerLeft = (y1 * source.width + x0) * 4;
      const lowerRight = (y1 * source.width + x1) * 4;
      const inverseX = 1 - xWeight;
      const inverseY = 1 - yWeight;
      const upperLeftWeight = inverseX * inverseY;
      const upperRightWeight = xWeight * inverseY;
      const lowerLeftWeight = inverseX * yWeight;
      const lowerRightWeight = xWeight * yWeight;
      const upperLeftAlpha = source.pixels[upperLeft + 3]! / 255;
      const upperRightAlpha = source.pixels[upperRight + 3]! / 255;
      const lowerLeftAlpha = source.pixels[lowerLeft + 3]! / 255;
      const lowerRightAlpha = source.pixels[lowerRight + 3]! / 255;
      const alpha = (upperLeftAlpha * upperLeftWeight) + (upperRightAlpha * upperRightWeight)
        + (lowerLeftAlpha * lowerLeftWeight) + (lowerRightAlpha * lowerRightWeight);
      output[destination + 3] = Math.round(alpha * 255);
      for (let channel = 0; channel < 3; channel += 1) {
        const premultiplied = (SRGB_BYTE_TO_LINEAR[source.pixels[upperLeft + channel]!]! * upperLeftAlpha * upperLeftWeight)
          + (SRGB_BYTE_TO_LINEAR[source.pixels[upperRight + channel]!]! * upperRightAlpha * upperRightWeight)
          + (SRGB_BYTE_TO_LINEAR[source.pixels[lowerLeft + channel]!]! * lowerLeftAlpha * lowerLeftWeight)
          + (SRGB_BYTE_TO_LINEAR[source.pixels[lowerRight + channel]!]! * lowerRightAlpha * lowerRightWeight);
        const straightLinear = alpha > 0 ? premultiplied / alpha : 0;
        output[destination + channel] = Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(straightLinear))) * 255);
      }
    }
  }
  return output;
}

/**
 * Signed distance from a point to a rounded rectangle, negative inside. The
 * standard `q = |p - c| - (half - r)` construction: exact for every corner and
 * every edge, with no per-corner special cases to get wrong.
 */
function roundedRectDistance(px: number, py: number, halfWidth: number, halfHeight: number, radius: number): number {
  const qx = Math.abs(px - halfWidth) - (halfWidth - radius);
  const qy = Math.abs(py - halfHeight) - (halfHeight - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

/**
 * Multiply straight alpha by rounded-rect coverage, in place.
 *
 * Only the corner bands are walked: coverage is exactly 1 everywhere more than a
 * pixel inside the corner arcs, and a full-canvas sweep per image element would
 * be four million pointless distance evaluations at the preparation ceiling. The
 * bands are cut so they cannot overlap, because applying the mask to one pixel
 * twice would square its coverage and leave a visibly darker seam.
 *
 * Alpha only: the pixels are straight (un-premultiplied), so the colour channels
 * are already correct at every coverage.
 */
export function applyRoundedCornerAlphaV2(
  pixels: Uint8Array,
  width: number,
  height: number,
  radiusPx: number,
): void {
  const radius = Math.min(radiusPx, width / 2, height / 2);
  if (!(radius > 0) || pixels.byteLength !== width * height * 4) return;
  const halfWidth = width / 2;
  const halfHeight = height / 2;
  const band = Math.min(Math.ceil(radius) + 1, width, height);

  const applySpan = (y: number, fromX: number, toX: number): void => {
    for (let x = fromX; x < toX; x += 1) {
      const distance = roundedRectDistance(x + 0.5, y + 0.5, halfWidth, halfHeight, radius);
      const coverage = Math.min(1, Math.max(0, 0.5 - distance));
      if (coverage >= 1) continue;
      const index = ((y * width) + x) * 4 + 3;
      pixels[index] = Math.round(pixels[index]! * coverage);
    }
  };

  const topEnd = Math.min(band, height);
  const bottomStart = Math.max(topEnd, height - band);
  const leftEnd = Math.min(band, width);
  const rightStart = Math.max(leftEnd, width - band);
  for (let y = 0; y < topEnd; y += 1) applySpan(y, 0, width);
  for (let y = bottomStart; y < height; y += 1) applySpan(y, 0, width);
  for (let y = topEnd; y < bottomStart; y += 1) {
    applySpan(y, 0, leftEnd);
    applySpan(y, rightStart, width);
  }
}
