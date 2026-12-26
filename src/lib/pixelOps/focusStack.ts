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
  blendImagesByWeightProvider,
  gaussianBlurPlane,
  laplacian3x3,
  visibleLumaPlane,
} from './imagePyramid';
import type { RgbaImage } from './rgbaImage';

/** Pre-blur that turns the Laplacian into a Laplacian-of-Gaussian (noise rejection). */
export const FOCUS_SHARPNESS_SIGMA = 2;

/** Smoothing applied to the binary winner map so the pyramid blend gets soft weights. */
export const FOCUS_DECISION_SIGMA = 4;

/** `|LoG(gray)|` — the per-pixel sharpness response of one frame (GIMP_ALGORITHMS.md §8.2). */
export function focusSharpness(image: RgbaImage): Float32Array {
  const response = laplacian3x3(gaussianBlurPlane(visibleLumaPlane(image), FOCUS_SHARPNESS_SIGMA)).data;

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
export function focusStackWeights(images: readonly RgbaImage[]): Float32Array[] {
  assertMergeInputs(images);

  const { width, height } = images[0];
  const pixelCount = width * height;
  const sharpness = images.map((image) => focusSharpness(image));
  const decisions = images.map(() => new Float32Array(pixelCount));
  // `1` where at least two frames have a pixel (a real vote), `0` where one or none does.
  const contested = new Float32Array(pixelCount);
  let anyForced = false;

  const datas = images.map((image) => image.data);
  const count = images.length;

  for (let p = 0, iAlpha = 3; p < pixelCount; p += 1, iAlpha += 4) {
    let winner = -1;
    let best = -Infinity;
    let candidates = 0;

    for (let k = 0; k < count; k += 1) {
      // A transparent pixel has no detail to contribute and cannot win the argmax.
      if (datas[k][iAlpha] === 0) {
        continue;
      }

      candidates += 1;
      const score = sharpness[k][p];

      if (score > best) {
        best = score;
        winner = k;
      }
    }

    if (winner >= 0) {
      decisions[winner][p] = 1;
    }

    if (candidates >= 2) contested[p] = 1;
    else if (candidates === 1) anyForced = true;
  }

  // Where only one frame has pixels (an alignment hole in the others) the choice is forced,
  // not a sharpness vote. Smoothing it like a vote would spread that frame's weight several
  // pixels into the contested area and soften the frame that is in focus there, so the
  // decision blur is normalized over contested pixels only and forced pixels keep their
  // hard choice. Without forced pixels this is skipped and the plain blur is unchanged.
  const contestedCover = anyForced
    ? gaussianBlurPlane({ width, height, data: contested }, FOCUS_DECISION_SIGMA).data
    : null;

  return decisions.map((decision, k) => {
    let smoothed: Float32Array;

    if (contestedCover === null) {
      smoothed = gaussianBlurPlane({ width, height, data: decision }, FOCUS_DECISION_SIGMA).data;
    } else {
      const votes = new Float32Array(pixelCount);
      for (let p = 0; p < pixelCount; p += 1) votes[p] = decision[p] * contested[p];
      smoothed = gaussianBlurPlane({ width, height, data: votes }, FOCUS_DECISION_SIGMA).data;

      for (let p = 0; p < pixelCount; p += 1) {
        smoothed[p] = contested[p] === 1 ? smoothed[p] / contestedCover[p] : decision[p];
      }
    }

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
export function focusStack(images: readonly RgbaImage[]): RgbaImage {
  assertMergeInputs(images);
  if (images.length <= 2) {
    return blendImagesByWeightMaps(images, focusStackWeights(images));
  }

  // Stream sharpness argmax one frame at a time into compact winner/contested arrays (2 bytes/px)
  // instead of holding N sharpness planes + N decision planes (`8N` bytes/px) simultaneously.
  const { width, height } = images[0]!;
  const pixelCount = width * height;
  const bestScore = new Float32Array(pixelCount).fill(-Infinity);
  const winner = new Int8Array(pixelCount).fill(-1);
  const candidates = new Uint8Array(pixelCount);

  for (let k = 0; k < images.length; k += 1) {
    const img = images[k]!;
    const sharp = focusSharpness(img);
    const data = img.data;
    for (let p = 0, iAlpha = 3; p < pixelCount; p += 1, iAlpha += 4) {
      if (data[iAlpha] === 0) continue;
      candidates[p] = candidates[p]! + 1;
      const score = sharp[p]!;
      if (score > bestScore[p]!) {
        bestScore[p] = score;
        winner[p] = k;
      }
    }
  }

  let anyForced = false;
  for (let p = 0; p < pixelCount; p += 1) {
    if (candidates[p] === 1) {
      anyForced = true;
      break;
    }
  }

  let contestedCover: Float32Array | null = null;
  if (anyForced) {
    const contested = new Float32Array(pixelCount);
    for (let p = 0; p < pixelCount; p += 1) {
      if (candidates[p]! >= 2) contested[p] = 1;
    }
    contestedCover = gaussianBlurPlane({ width, height, data: contested }, FOCUS_DECISION_SIGMA).data;
  }

  const computeWeight = (k: number): Float32Array => {
    const decision = new Float32Array(pixelCount);
    if (contestedCover === null) {
      for (let p = 0; p < pixelCount; p += 1) {
        if (winner[p] === k) decision[p] = 1;
      }
      const smoothed = gaussianBlurPlane({ width, height, data: decision }, FOCUS_DECISION_SIGMA).data;
      const source = images[k]!.data;
      for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
        smoothed[p] *= source[i]! / 255;
      }
      return smoothed;
    }

    const votes = new Float32Array(pixelCount);
    for (let p = 0; p < pixelCount; p += 1) {
      if (winner[p] === k) {
        decision[p] = 1;
        if (candidates[p]! >= 2) votes[p] = 1;
      }
    }
    const smoothed = gaussianBlurPlane({ width, height, data: votes }, FOCUS_DECISION_SIGMA).data;
    const source = images[k]!.data;
    for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
      const value = candidates[p]! >= 2 ? smoothed[p]! / contestedCover[p]! : decision[p]!;
      smoothed[p] = value * (source[i]! / 255);
    }
    return smoothed;
  };

  return blendImagesByWeightProvider(images, computeWeight);
}
