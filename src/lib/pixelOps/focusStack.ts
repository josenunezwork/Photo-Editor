/**
 * Focus Stacking — combine a focus bracket into one frame that is sharp everywhere.
 *
 * Macro and product photography routinely cannot get the whole subject inside one depth of
 * field, so the shot is taken as a series with the focal plane stepped through the subject.
 * Focus stacking asks, per pixel, *which frame is in focus here*, and assembles the answer.
 *
 * Sharpness is measured as a Laplacian-of-Gaussian response: the Gaussian pre-blur is what
 * separates real detail from sensor noise, which a raw Laplacian cannot tell apart — without
 * it the noisiest frame wins everywhere. The raw per-pixel winner map is binary and speckled,
 * so it is Gaussian-smoothed into a soft selection before the shared Laplacian-pyramid blend
 * (`imagePyramid.ts`) does the actual compositing.
 *
 * Pure, deterministic, no GPU. Math pinned in GIMP_ALGORITHMS.md §8.2.
 *
 * This module is heavy and MUST stay dynamically imported at its call site — it is not part
 * of the entry chunk and `scripts/check-bundle-budget.ts` enforces that.
 */

import {
  assertMergeInputs,
  blendImagesByWeightMaps,
  gaussianBlurPlane,
  laplacian3x3,
  lumaPlane,
} from './imagePyramid';
import type { CarveImage } from '@/lib/seamCarving';

/** Pre-blur that turns the Laplacian into a Laplacian-of-Gaussian (noise rejection). */
export const FOCUS_SHARPNESS_SIGMA = 2;

/** Smoothing applied to the binary winner map so the pyramid blend gets soft weights. */
export const FOCUS_DECISION_SIGMA = 4;

/** `|LoG(gray)|` — the per-pixel sharpness response of one frame (GIMP_ALGORITHMS.md §8.2). */
export function focusSharpness(image: CarveImage): Float32Array {
  const response = laplacian3x3(gaussianBlurPlane(lumaPlane(image), FOCUS_SHARPNESS_SIGMA)).data;

  for (let p = 0; p < response.length; p += 1) {
    response[p] = Math.abs(response[p]);
  }

  return response;
}

/**
 * Per-image weight maps: winner-take-all on sharpness, smoothed, alpha-gated. Not yet
 * normalized across the stack — `blendImagesByWeightMaps` does that.
 *
 * Ties resolve to the lowest image index, which is what makes a flat or synthetic region
 * deterministic instead of dependent on iteration order.
 */
export function focusStackWeights(images: readonly CarveImage[]): Float32Array[] {
  assertMergeInputs(images);

  const { width, height } = images[0];
  const pixelCount = width * height;
  const sharpness = images.map((image) => focusSharpness(image));
  const decisions = images.map(() => new Float32Array(pixelCount));

  for (let p = 0; p < pixelCount; p += 1) {
    let winner = -1;
    let best = -Infinity;

    for (let k = 0; k < images.length; k += 1) {
      // A transparent pixel has no detail to contribute and cannot win the argmax.
      if (images[k].data[p * 4 + 3] === 0) {
        continue;
      }

      const score = sharpness[k][p];

      if (score > best) {
        best = score;
        winner = k;
      }
    }

    if (winner >= 0) {
      decisions[winner][p] = 1;
    }
  }

  return decisions.map((decision, k) => {
    const smoothed = gaussianBlurPlane({ width, height, data: decision }, FOCUS_DECISION_SIGMA).data;
    const source = images[k].data;

    // §8.4: alpha multiplies the weight. Re-applied after smoothing so a soft winner map
    // cannot bleed one frame's weight into a region where that frame has no pixels.
    for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
      smoothed[p] *= source[i] / 255;
    }

    return smoothed;
  });
}

/**
 * Stack 2–8 aligned, document-sized frames into one all-in-focus image.
 *
 * Inputs are assumed already aligned; this does not register or scale-correct them, and a
 * focus bracket shot without a rail *does* change magnification between frames
 * (GIMP_ALGORITHMS.md §8.5). Throws `MergeInputError` on a bad input set.
 */
export function focusStack(images: readonly CarveImage[]): CarveImage {
  assertMergeInputs(images);
  return blendImagesByWeightMaps(images, focusStackWeights(images));
}
