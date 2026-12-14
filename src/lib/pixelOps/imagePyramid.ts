/**
 * Laplacian-pyramid image blending — the shared engine behind Exposure Fusion
 * (`exposureFusion.ts`) and Focus Stacking (`focusStack.ts`).
 *
 * Both merges reduce to the same problem: N aligned images plus N per-pixel weight maps,
 * blended into one. Averaging with those weights directly produces seams and halos,
 * because the weights vary at a different spatial frequency than the image content. Burt
 * & Adelson's answer (*"A Multiresolution Spline With Application to Image Mosaics"*,
 * 1983) is to do the blend once per frequency band: blend the **Laplacian** pyramid of
 * each image using the **Gaussian** pyramid of its weight map, then collapse.
 *
 * Everything here is pure, deterministic, and allocation-disciplined (typed arrays, no
 * per-pixel object churn). The math is pinned in GIMP_ALGORITHMS.md §8.3.
 *
 * NOTE ON REUSE: `src/engine/ops/gaussianPyramid.ts` sounds related and is not — it plans
 * *level counts and dimensions* for the GPU's large-sigma blur and never touches pixels.
 * There was nothing to share.
 */

import type { RgbaImage } from './rgbaImage';
import { countNoun } from '@/lib/shell/copyFormat';

/** A single-channel float image plane. Values are unconstrained (Laplacian levels are signed). */
export interface FloatPlane {
  readonly width: number;
  readonly height: number;
  readonly data: Float32Array;
}

/** Burt & Adelson's separable 5-tap generating kernel, `[1, 4, 6, 4, 1] / 16`. */
const PYRAMID_KERNEL_SUM = 16;

/**
 * Level cap. Depth is what decides how coarse the coarsest blended band is; past ~8
 * levels the residual is a handful of pixels and further levels only cost time.
 */
export const MAX_PYRAMID_DEPTH = 8;

/** GIMP_ALGORITHMS.md §8.3: `clamp(floor(log2(min(w, h))) - 1, 1, 8)`. */
export function pyramidDepth(width: number, height: number): number {
  const shortest = Math.max(1, Math.min(width, height));
  return Math.max(1, Math.min(MAX_PYRAMID_DEPTH, Math.floor(Math.log2(shortest)) - 1));
}

/** Dimensions of each pyramid level, level 0 first. Length is always `depth`. */
export function pyramidLevelDims(width: number, height: number, depth: number): Array<{ width: number; height: number }> {
  const dims: Array<{ width: number; height: number }> = [];
  let w = width;
  let h = height;

  for (let level = 0; level < depth; level += 1) {
    dims.push({ width: w, height: h });
    w = Math.max(1, Math.ceil(w / 2));
    h = Math.max(1, Math.ceil(h / 2));
  }

  return dims;
}

function clampIndex(value: number, max: number): number {
  if (value < 0) return 0;
  if (value > max) return max;
  return value;
}

/**
 * Blur with the 5-tap kernel and drop every other sample, fused into one pass per axis
 * (the discarded columns are never blurred). Edges replicate.
 */
export function reducePlane(plane: FloatPlane): FloatPlane {
  const { width, height, data } = plane;
  const outWidth = Math.max(1, Math.ceil(width / 2));
  const outHeight = Math.max(1, Math.ceil(height / 2));
  const maxX = width - 1;
  const maxY = height - 1;
  const horizontal = new Float32Array(outWidth * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const outRow = y * outWidth;

    for (let x = 0; x < outWidth; x += 1) {
      const centre = x * 2;
      horizontal[outRow + x] = (
        data[row + clampIndex(centre - 2, maxX)]
        + 4 * data[row + clampIndex(centre - 1, maxX)]
        + 6 * data[row + clampIndex(centre, maxX)]
        + 4 * data[row + clampIndex(centre + 1, maxX)]
        + data[row + clampIndex(centre + 2, maxX)]
      ) / PYRAMID_KERNEL_SUM;
    }
  }

  const out = new Float32Array(outWidth * outHeight);

  for (let y = 0; y < outHeight; y += 1) {
    const centre = y * 2;
    const r0 = clampIndex(centre - 2, maxY) * outWidth;
    const r1 = clampIndex(centre - 1, maxY) * outWidth;
    const r2 = clampIndex(centre, maxY) * outWidth;
    const r3 = clampIndex(centre + 1, maxY) * outWidth;
    const r4 = clampIndex(centre + 2, maxY) * outWidth;
    const outRow = y * outWidth;

    for (let x = 0; x < outWidth; x += 1) {
      out[outRow + x] = (
        horizontal[r0 + x]
        + 4 * horizontal[r1 + x]
        + 6 * horizontal[r2 + x]
        + 4 * horizontal[r3 + x]
        + horizontal[r4 + x]
      ) / PYRAMID_KERNEL_SUM;
    }
  }

  return { width: outWidth, height: outHeight, data: out };
}

/**
 * Bilinear upsample to an explicit target size (the target is always the next level up,
 * which `ceil` halving makes ambiguous from the source size alone).
 *
 * `expand` is used identically when building the Laplacian levels and when collapsing
 * them, which is what makes `collapse(build(I)) === I`; a "better" expand on one side
 * only would break that identity.
 */
export function expandPlane(plane: FloatPlane, width: number, height: number): FloatPlane {
  const out = new Float32Array(width * height);
  const { width: srcWidth, height: srcHeight, data } = plane;
  const maxX = srcWidth - 1;
  const maxY = srcHeight - 1;
  const scaleX = srcWidth / width;
  const scaleY = srcHeight / height;

  for (let y = 0; y < height; y += 1) {
    let sy = (y + 0.5) * scaleY - 0.5;
    if (sy < 0) sy = 0;
    else if (sy > maxY) sy = maxY;
    const y0 = Math.floor(sy);
    const y1 = y0 < maxY ? y0 + 1 : maxY;
    const fy = sy - y0;
    const rowA = y0 * srcWidth;
    const rowB = y1 * srcWidth;
    const outRow = y * width;

    for (let x = 0; x < width; x += 1) {
      let sx = (x + 0.5) * scaleX - 0.5;
      if (sx < 0) sx = 0;
      else if (sx > maxX) sx = maxX;
      const x0 = Math.floor(sx);
      const x1 = x0 < maxX ? x0 + 1 : maxX;
      const fx = sx - x0;
      const top = data[rowA + x0] + (data[rowA + x1] - data[rowA + x0]) * fx;
      const bottom = data[rowB + x0] + (data[rowB + x1] - data[rowB + x0]) * fx;
      out[outRow + x] = top + (bottom - top) * fy;
    }
  }

  return { width, height, data: out };
}

/** `G_0 = I`, `G_{l+1} = reduce(G_l)`. Returns exactly `depth` levels. */
export function buildGaussianPyramid(plane: FloatPlane, depth: number): FloatPlane[] {
  const levels: FloatPlane[] = [plane];

  for (let level = 1; level < depth; level += 1) {
    levels.push(reducePlane(levels[level - 1]));
  }

  return levels;
}

/**
 * `L_l = G_l - expand(G_{l+1})`, with the coarsest level kept as the raw Gaussian
 * residual so the collapse is exact rather than merely close.
 */
export function buildLaplacianPyramid(plane: FloatPlane, depth: number): FloatPlane[] {
  const gaussian = buildGaussianPyramid(plane, depth);
  const levels: FloatPlane[] = [];

  for (let level = 0; level < depth - 1; level += 1) {
    const current = gaussian[level];
    const coarser = expandPlane(gaussian[level + 1], current.width, current.height);
    const data = new Float32Array(current.width * current.height);

    for (let i = 0; i < data.length; i += 1) {
      data[i] = current.data[i] - coarser.data[i];
    }

    levels.push({ width: current.width, height: current.height, data });
  }

  levels.push(gaussian[depth - 1]);
  return levels;
}

/** Inverse of `buildLaplacianPyramid`: fold the residual back up through every band. */
export function collapsePyramid(levels: readonly FloatPlane[]): FloatPlane {
  let current = levels[levels.length - 1];

  for (let level = levels.length - 2; level >= 0; level -= 1) {
    const target = levels[level];
    const expanded = expandPlane(current, target.width, target.height);
    const data = new Float32Array(target.width * target.height);

    for (let i = 0; i < data.length; i += 1) {
      data[i] = target.data[i] + expanded.data[i];
    }

    current = { width: target.width, height: target.height, data };
  }

  return current;
}

/** Separable Gaussian blur with a replicate-edge kernel truncated at 3σ. */
export function gaussianBlurPlane(plane: FloatPlane, sigma: number): FloatPlane {
  if (!(sigma > 0)) {
    return { width: plane.width, height: plane.height, data: new Float32Array(plane.data) };
  }

  const radius = Math.max(1, Math.ceil(sigma * 3));
  const kernel = new Float32Array(radius * 2 + 1);
  const denominator = 2 * sigma * sigma;
  let total = 0;

  for (let i = -radius; i <= radius; i += 1) {
    const weight = Math.exp(-(i * i) / denominator);
    kernel[i + radius] = weight;
    total += weight;
  }

  for (let i = 0; i < kernel.length; i += 1) {
    kernel[i] /= total;
  }

  const { width, height, data } = plane;
  const maxX = width - 1;
  const maxY = height - 1;
  const horizontal = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < width; x += 1) {
      let sum = 0;

      for (let i = -radius; i <= radius; i += 1) {
        sum += kernel[i + radius] * data[row + clampIndex(x + i, maxX)];
      }

      horizontal[row + x] = sum;
    }
  }

  const out = new Float32Array(width * height);

  for (let y = 0; y < height; y += 1) {
    const outRow = y * width;

    for (let x = 0; x < width; x += 1) {
      let sum = 0;

      for (let i = -radius; i <= radius; i += 1) {
        sum += kernel[i + radius] * horizontal[clampIndex(y + i, maxY) * width + x];
      }

      out[outRow + x] = sum;
    }
  }

  return { width, height, data: out };
}

/** The 4-neighbour discrete Laplacian `[[0,1,0],[1,-4,1],[0,1,0]]`, replicate-edge. */
export function laplacian3x3(plane: FloatPlane): FloatPlane {
  const { width, height, data } = plane;
  const out = new Float32Array(width * height);
  const maxX = width - 1;
  const maxY = height - 1;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const up = clampIndex(y - 1, maxY) * width;
    const down = clampIndex(y + 1, maxY) * width;

    for (let x = 0; x < width; x += 1) {
      out[row + x] = data[up + x]
        + data[down + x]
        + data[row + clampIndex(x - 1, maxX)]
        + data[row + clampIndex(x + 1, maxX)]
        - 4 * data[row + x];
    }
  }

  return { width, height, data: out };
}

/** Rec. 709 luma of the gamma-domain sRGB bytes, scaled to `0..1` (GIMP_ALGORITHMS.md §8.0). */
export function lumaPlane(image: RgbaImage): FloatPlane {
  const { width, height, data } = image;
  const out = new Float32Array(width * height);

  for (let p = 0, i = 0; p < out.length; p += 1, i += 4) {
    out[p] = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
  }

  return { width, height, data: out };
}

/**
 * `1` where the pixel has any alpha, `0` where it is fully transparent; `null` when no pixel
 * is fully transparent (the common case, which then skips every fill below).
 */
function visibilityMask(image: RgbaImage): Uint8Array | null {
  const { data } = image;
  const pixelCount = image.width * image.height;
  let mask = null as Uint8Array | null;

  for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
    if (data[i] === 0) {
      if (mask === null) {
        mask = new Uint8Array(pixelCount).fill(1);
      }
      mask[p] = 0;
    }
  }

  return mask;
}

/**
 * Replace every hidden (`visible[p] === 0`) sample with a smooth extrapolation of the
 * visible ones, by push-pull: reduce `value·mask` and `mask` together, then fill each level's
 * empty samples from the expanded coarser level. Visible samples are returned exactly and
 * hidden input values are never read, so the result does not depend on what sits under a
 * transparent pixel. With no visible sample at all the result is zero.
 *
 * Why: an aligned frame has `(0,0,0,0)` columns where alignment shifted it. Read as-is, they
 * put a hard step into every derivative measure (sharpness, contrast) and into every pyramid
 * band next to the hole.
 */
export function fillHiddenPlane(plane: FloatPlane, visible: Uint8Array): FloatPlane {
  const { width, height } = plane;
  const masked = new Float32Array(width * height);
  const mask = new Float32Array(width * height);

  for (let p = 0; p < masked.length; p += 1) {
    if (visible[p] !== 0) {
      masked[p] = plane.data[p];
      mask[p] = 1;
    }
  }

  const values: FloatPlane[] = [{ width, height, data: masked }];
  const masks: FloatPlane[] = [{ width, height, data: mask }];

  // Reduce until every sample at the coarsest level sees a visible pixel, or 1×1.
  for (;;) {
    const top = masks[masks.length - 1];
    if ((top.width === 1 && top.height === 1) || top.data.every((m) => m > 0)) break;
    values.push(reducePlane(values[values.length - 1]));
    masks.push(reducePlane(top));
  }

  let filled = null as FloatPlane | null;

  for (let level = values.length - 1; level >= 0; level -= 1) {
    const v = values[level];
    const m = masks[level].data;
    const up = filled === null ? null : expandPlane(filled, v.width, v.height).data;
    const data = new Float32Array(v.width * v.height);

    for (let i = 0; i < data.length; i += 1) {
      if (m[i] > 0) data[i] = v.data[i] / m[i];
      else if (up !== null) data[i] = up[i];
    }

    filled = { width: v.width, height: v.height, data };
  }

  const out = (filled as FloatPlane).data;

  // Level 0 visible samples are `v / 1`; copy them back verbatim so no float detour can move them.
  for (let p = 0; p < out.length; p += 1) {
    if (visible[p] !== 0) out[p] = plane.data[p];
  }

  return { width, height, data: out };
}

/**
 * `lumaPlane` with fully transparent pixels filled from their visible neighbours
 * (`fillHiddenPlane`), so a hole is not read as a 0→luma edge. Identical to `lumaPlane`
 * for an image without fully transparent pixels.
 */
export function visibleLumaPlane(image: RgbaImage): FloatPlane {
  const luma = lumaPlane(image);
  const visible = visibilityMask(image);
  return visible === null ? luma : fillHiddenPlane(luma, visible);
}

function channelPlane(image: RgbaImage, channel: number, visible: Uint8Array | null): FloatPlane {
  const { width, height, data } = image;
  const out = new Float32Array(width * height);

  for (let p = 0, i = channel; p < out.length; p += 1, i += 4) {
    out[p] = data[i] / 255;
  }

  const plane = { width, height, data: out };
  return visible === null ? plane : fillHiddenPlane(plane, visible);
}

/** Thrown by `assertMergeInputs` so callers can surface one friendly message. */
export class MergeInputError extends Error {}

export const MERGE_MIN_INPUTS = 2;
export const MERGE_MAX_INPUTS = 8;

/**
 * Input contract shared by both merges (GIMP_ALGORITHMS.md §8.0): 2–8 images, all exactly
 * the same size, all non-empty. Alignment is assumed and never checked — see §8.5.
 */
export function assertMergeInputs(images: readonly RgbaImage[]): void {
  if (images.length < MERGE_MIN_INPUTS || images.length > MERGE_MAX_INPUTS) {
    throw new MergeInputError(
      'A multi-image merge needs between ' + MERGE_MIN_INPUTS.toString()
      + ' and ' + countNoun(MERGE_MAX_INPUTS, 'image') + '; got ' + images.length.toString() + '.',
    );
  }

  const first = images[0];

  if (first.width < 1 || first.height < 1) {
    throw new MergeInputError('A multi-image merge needs images with a non-zero size.');
  }

  for (const image of images) {
    if (image.width !== first.width || image.height !== first.height) {
      throw new MergeInputError('A multi-image merge needs every image at the same size.');
    }

    if (image.data.length !== image.width * image.height * 4) {
      throw new MergeInputError('A multi-image merge input has a truncated RGBA buffer.');
    }
  }
}

/**
 * Normalize the raw weight stack in place across images (GIMP_ALGORITHMS.md §8.1/§8.4).
 * Returns the per-pixel coverage flag: `0` wherever every input scored zero, which is the
 * signal that the output pixel must be fully transparent rather than an arbitrary average.
 */
export function normalizeWeightStack(weights: readonly Float32Array[], pixelCount: number): Uint8Array {
  const covered = new Uint8Array(pixelCount);

  for (let p = 0; p < pixelCount; p += 1) {
    let total = 0;

    for (let k = 0; k < weights.length; k += 1) {
      total += weights[k][p];
    }

    if (total > 0) {
      covered[p] = 1;
      const inverse = 1 / total;

      for (let k = 0; k < weights.length; k += 1) {
        weights[k][p] *= inverse;
      }
    } else {
      for (let k = 0; k < weights.length; k += 1) {
        weights[k][p] = 0;
      }
    }
  }

  return covered;
}

/**
 * The shared blend (GIMP_ALGORITHMS.md §8.3/§8.4). `rawWeights` are un-normalized and are
 * consumed destructively — callers hand over ownership.
 *
 * Loop order is image-outer / channel-inner on purpose: it keeps exactly one weight
 * pyramid and one channel pyramid alive at a time, so peak memory is three accumulator
 * pyramids rather than `3N` of them. At the 8-image cap that is the difference between
 * ~370 MB and ~1.5 GB on a 12-megapixel document.
 */
export function blendImagesByWeightMaps(
  images: readonly RgbaImage[],
  rawWeights: readonly Float32Array[],
): RgbaImage {
  assertMergeInputs(images);

  if (rawWeights.length !== images.length) {
    throw new MergeInputError('A multi-image merge needs one weight map per image.');
  }

  const { width, height } = images[0];
  const pixelCount = width * height;

  for (const weights of rawWeights) {
    if (weights.length !== pixelCount) {
      throw new MergeInputError('A multi-image merge weight map does not match the image size.');
    }
  }

  const covered = normalizeWeightStack(rawWeights, pixelCount);
  const depth = pyramidDepth(width, height);
  const dims = pyramidLevelDims(width, height, depth);
  const accumulators: FloatPlane[][] = [0, 1, 2].map(() => dims.map((dim) => ({
    width: dim.width,
    height: dim.height,
    data: new Float32Array(dim.width * dim.height),
  })));
  const alpha = new Float32Array(pixelCount);

  for (let k = 0; k < images.length; k += 1) {
    const weights = rawWeights[k];
    const weightPyramid = buildGaussianPyramid({ width, height, data: weights }, depth);
    // Hidden RGB must not reach the coarse bands, where the weight pyramid is non-zero.
    const visible = visibilityMask(images[k]);

    for (let channel = 0; channel < 3; channel += 1) {
      const laplacian = buildLaplacianPyramid(channelPlane(images[k], channel, visible), depth);

      for (let level = 0; level < depth; level += 1) {
        const target = accumulators[channel][level].data;
        const weight = weightPyramid[level].data;
        const band = laplacian[level].data;

        for (let i = 0; i < target.length; i += 1) {
          target[i] += weight[i] * band[i];
        }
      }
    }

    const source = images[k].data;

    for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
      alpha[p] += weights[p] * (source[i] / 255);
    }
  }

  const out = new Uint8ClampedArray(pixelCount * 4);

  for (let channel = 0; channel < 3; channel += 1) {
    const collapsed = collapsePyramid(accumulators[channel]).data;

    for (let p = 0, i = channel; p < pixelCount; p += 1, i += 4) {
      out[i] = Math.round(collapsed[p] * 255);
    }
  }

  for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
    if (covered[p] === 0) {
      out[i - 3] = 0;
      out[i - 2] = 0;
      out[i - 1] = 0;
      out[i] = 0;
    } else {
      out[i] = Math.round(alpha[p] * 255);
    }
  }

  return { width, height, data: out };
}
