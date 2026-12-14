/**
 * Exposure Fusion — Mertens, Kautz & Van Reeth, *"Exposure Fusion"* (Pacific Graphics 2007).
 *
 * The classic HDR route recovers a radiance map from a bracket and then tone-maps it back
 * down for display. Exposure fusion skips both steps: it blends the bracket directly in the
 * display domain, weighting every pixel of every exposure by how *good* that pixel is —
 * well-resolved (contrast), unclipped (saturation), and near mid-grey (well-exposedness).
 * The result is a single well-exposed image with no camera response curve, no radiance
 * units, and no tone-mapping parameters.
 *
 * Pure, deterministic, no GPU. Math pinned in GIMP_ALGORITHMS.md §8.1.
 *
 * This module is heavy and MUST stay dynamically imported at its call site — it is not part
 * of the entry chunk and `scripts/check-bundle-budget.ts` enforces that.
 */

import {
  assertMergeInputs,
  blendImagesByWeightMaps,
  laplacian3x3,
  visibleLumaPlane,
} from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

/**
 * Guards the weight product against a single zero measure annihilating a pixel that the
 * other two rate highly, and guarantees a strictly positive total for any opaque input.
 */
export const FUSION_WEIGHT_EPSILON = 1e-12;

/** The paper's well-exposedness Gaussian width, centred on mid-grey. */
export const FUSION_WELL_EXPOSED_SIGMA = 0.2;

/**
 * Per-pixel fusion weight for one exposure, before cross-image normalization
 * (GIMP_ALGORITHMS.md §8.1). Alpha is folded in here per §8.4, so a transparent pixel
 * contributes nothing.
 */
export function exposureFusionWeights(image: RgbaImage): Float32Array {
  const { width, height, data } = image;
  const pixelCount = width * height;
  const contrast = laplacian3x3(visibleLumaPlane(image)).data;
  const weights = new Float32Array(pixelCount);
  const wellExposedDenominator = 2 * FUSION_WELL_EXPOSED_SIGMA * FUSION_WELL_EXPOSED_SIGMA;

  for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
    const r = data[i] / 255;
    const g = data[i + 1] / 255;
    const b = data[i + 2] / 255;
    const alpha = data[i + 3] / 255;

    const mean = (r + g + b) / 3;
    const dr = r - mean;
    const dg = g - mean;
    const db = b - mean;
    const saturation = Math.sqrt((dr * dr + dg * dg + db * db) / 3);

    const er = r - 0.5;
    const eg = g - 0.5;
    const eb = b - 0.5;
    const wellExposed = Math.exp(-(er * er + eg * eg + eb * eb) / wellExposedDenominator);

    weights[p] = (Math.abs(contrast[p]) + FUSION_WEIGHT_EPSILON)
      * (saturation + FUSION_WEIGHT_EPSILON)
      * (wellExposed + FUSION_WEIGHT_EPSILON)
      * alpha;
  }

  return weights;
}

/**
 * Fuse 2–8 aligned, document-sized exposures into one image.
 *
 * Inputs are assumed already aligned; this does not register, warp, or de-ghost them
 * (GIMP_ALGORITHMS.md §8.5). Throws `MergeInputError` on a bad input set.
 */
export function fuseExposures(images: readonly RgbaImage[]): RgbaImage {
  assertMergeInputs(images);
  return blendImagesByWeightMaps(images, images.map((image) => exposureFusionWeights(image)));
}
