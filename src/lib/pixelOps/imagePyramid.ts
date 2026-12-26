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
import {
  expandPlaneWasmInto,
  gaussianBlurPlaneWasm,
  laplacian3x3Wasm,
  pyramidAccumBandWasm,
  reducePlaneWasmInto,
} from './filters2Wasm';

/** Exact `byte / 255` lookup stored as f32 (matches Float32Array writes bit-for-bit). */
const BYTE_TO_UNIT_F32 = Float32Array.from({ length: 256 }, (_, v) => v / 255);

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
function reducePlaneInto(plane: FloatPlane, out: Float32Array): FloatPlane {
  const { width, height, data } = plane;
  const outWidth = Math.max(1, Math.ceil(width / 2));
  const outHeight = Math.max(1, Math.ceil(height / 2));
  if (reducePlaneWasmInto(data, width, height, out)) {
    return { width: outWidth, height: outHeight, data: out };
  }

  const maxX = width - 1;
  const maxY = height - 1;
  const horizontal = new Float32Array(outWidth * height);
  const invSum = 1 / PYRAMID_KERNEL_SUM;

  if (width >= 5) {
    // Interior columns where `2*x - 2 >= 0` and `2*x + 2 <= width - 1` need no clamping.
    const interiorEnd = (width - 3) >> 1;

    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      const outRow = y * outWidth;

      // x = 0: left two taps replicate index 0
      horizontal[outRow] = (
        data[row]
        + 4 * data[row]
        + 6 * data[row]
        + 4 * data[row + 1]
        + data[row + 2]
      ) * invSum;

      for (let x = 1; x <= interiorEnd; x += 1) {
        const c = row + x * 2;
        horizontal[outRow + x] = (
          data[c - 2]
          + 4 * data[c - 1]
          + 6 * data[c]
          + 4 * data[c + 1]
          + data[c + 2]
        ) * invSum;
      }

      for (let x = interiorEnd + 1; x < outWidth; x += 1) {
        const centre = x * 2;
        horizontal[outRow + x] = (
          data[row + clampIndex(centre - 2, maxX)]
          + 4 * data[row + clampIndex(centre - 1, maxX)]
          + 6 * data[row + clampIndex(centre, maxX)]
          + 4 * data[row + clampIndex(centre + 1, maxX)]
          + data[row + clampIndex(centre + 2, maxX)]
        ) * invSum;
      }
    }
  } else {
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
        ) * invSum;
      }
    }
  }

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
      ) * invSum;
    }
  }

  return { width: outWidth, height: outHeight, data: out };
}

/**
 * Blur with the 5-tap kernel and drop every other sample, fused into one pass per axis
 * (the discarded columns are never blurred). Edges replicate.
 */
export function reducePlane(plane: FloatPlane): FloatPlane {
  const outWidth = Math.max(1, Math.ceil(plane.width / 2));
  const outHeight = Math.max(1, Math.ceil(plane.height / 2));
  return reducePlaneInto(plane, new Float32Array(outWidth * outHeight));
}

function expandPlaneInto(plane: FloatPlane, width: number, height: number, out: Float32Array): FloatPlane {
  const { width: srcWidth, height: srcHeight, data } = plane;
  if (expandPlaneWasmInto(data, srcWidth, srcHeight, width, height, out)) {
    return { width, height, data: out };
  }

  const maxX = srcWidth - 1;
  const maxY = srcHeight - 1;
  const scaleX = srcWidth / width;
  const scaleY = srcHeight / height;

  const x0Table = new Int32Array(width);
  const x1Table = new Int32Array(width);
  const fxTable = new Float64Array(width);

  for (let x = 0; x < width; x += 1) {
    let sx = (x + 0.5) * scaleX - 0.5;
    if (sx < 0) sx = 0;
    else if (sx > maxX) sx = maxX;
    const x0 = Math.floor(sx);
    x0Table[x] = x0;
    x1Table[x] = x0 < maxX ? x0 + 1 : maxX;
    fxTable[x] = sx - x0;
  }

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
      const x0 = x0Table[x];
      const x1 = x1Table[x];
      const fx = fxTable[x];
      const a0 = data[rowA + x0];
      const top = a0 + (data[rowA + x1] - a0) * fx;
      const b0 = data[rowB + x0];
      const bottom = b0 + (data[rowB + x1] - b0) * fx;
      out[outRow + x] = top + (bottom - top) * fy;
    }
  }

  return { width, height, data: out };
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
  return expandPlaneInto(plane, width, height, new Float32Array(width * height));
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
    const data = expanded.data;
    const targetData = target.data;

    // `expanded.data` is freshly allocated per level; fold `target` into it in-place to save a plane allocation.
    for (let i = 0; i < data.length; i += 1) {
      data[i] = targetData[i] + data[i];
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
  const kLen = radius * 2 + 1;
  const kernel = new Float32Array(kLen);
  const denominator = 2 * sigma * sigma;
  let total = 0;

  for (let i = -radius; i <= radius; i += 1) {
    const weight = Math.exp(-(i * i) / denominator);
    kernel[i + radius] = weight;
    total += weight;
  }

  for (let i = 0; i < kLen; i += 1) {
    kernel[i] /= total;
  }

  const { width, height, data } = plane;
  const wasm = gaussianBlurPlaneWasm(data, width, height, kernel);
  if (wasm !== null) {
    return { width, height, data: wasm };
  }

  const maxX = width - 1;
  const maxY = height - 1;
  const horizontal = new Float32Array(width * height);
  const leftEnd = Math.min(radius, width);
  const interiorEnd = Math.max(leftEnd, width - radius);

  for (let y = 0; y < height; y += 1) {
    const row = y * width;

    for (let x = 0; x < leftEnd; x += 1) {
      let sum = 0;
      for (let i = -radius; i <= radius; i += 1) {
        sum += kernel[i + radius] * data[row + clampIndex(x + i, maxX)];
      }
      horizontal[row + x] = sum;
    }

    for (let x = leftEnd; x < interiorEnd; x += 1) {
      let sum = 0;
      const base = row + x - radius;
      for (let k = 0; k < kLen; k += 1) {
        sum += kernel[k] * data[base + k];
      }
      horizontal[row + x] = sum;
    }

    for (let x = interiorEnd; x < width; x += 1) {
      let sum = 0;
      for (let i = -radius; i <= radius; i += 1) {
        sum += kernel[i + radius] * data[row + clampIndex(x + i, maxX)];
      }
      horizontal[row + x] = sum;
    }
  }

  // Row-major vertical pass: accumulates each output row sequentially in L1 across the 2r+1 input rows.
  const out = new Float32Array(width * height);
  const rowAcc = new Float64Array(width);

  for (let y = 0; y < height; y += 1) {
    const firstRow = clampIndex(y - radius, maxY) * width;
    const firstWeight = kernel[0];
    for (let x = 0; x < width; x += 1) {
      rowAcc[x] = firstWeight * horizontal[firstRow + x];
    }

    for (let i = -radius + 1; i <= radius; i += 1) {
      const weight = kernel[i + radius];
      const srcRow = clampIndex(y + i, maxY) * width;
      for (let x = 0; x < width; x += 1) {
        rowAcc[x] += weight * horizontal[srcRow + x];
      }
    }

    const outRow = y * width;
    for (let x = 0; x < width; x += 1) {
      out[outRow + x] = rowAcc[x];
    }
  }

  return { width, height, data: out };
}

/** The 4-neighbour discrete Laplacian `[[0,1,0],[1,-4,1],[0,1,0]]`, replicate-edge. */
export function laplacian3x3(plane: FloatPlane): FloatPlane {
  const { width, height, data } = plane;
  const wasm = laplacian3x3Wasm(data, width, height);
  if (wasm !== null) {
    return { width, height, data: wasm };
  }

  const out = new Float32Array(width * height);
  const maxY = height - 1;

  if (width === 1) {
    for (let y = 0; y < height; y += 1) {
      const up = clampIndex(y - 1, maxY);
      const down = clampIndex(y + 1, maxY);
      out[y] = data[up] + data[down] + data[y] + data[y] - 4 * data[y];
    }
    return { width, height, data: out };
  }

  const lastX = width - 1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    const up = clampIndex(y - 1, maxY) * width;
    const down = clampIndex(y + 1, maxY) * width;

    out[row] = data[up] + data[down] + data[row] + data[row + 1] - 4 * data[row];

    for (let x = 1; x < lastX; x += 1) {
      out[row + x] = data[up + x]
        + data[down + x]
        + data[row + x - 1]
        + data[row + x + 1]
        - 4 * data[row + x];
    }

    out[row + lastX] = data[up + lastX]
      + data[down + lastX]
      + data[row + lastX - 1]
      + data[row + lastX]
      - 4 * data[row + lastX];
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
  const { width, height, data } = image;
  const pixelCount = width * height;
  const out = new Float32Array(pixelCount);
  let visible = null as Uint8Array | null;

  for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
    out[p] = (0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]) / 255;
    if (data[i + 3] === 0) {
      if (visible === null) {
        visible = new Uint8Array(pixelCount).fill(1);
      }
      visible[p] = 0;
    }
  }

  const luma = { width, height, data: out };
  return visible === null ? luma : fillHiddenPlane(luma, visible);
}

function channelPlaneInto(
  image: RgbaImage,
  channel: number,
  visible: Uint8Array | null,
  out: Float32Array,
): FloatPlane {
  const { width, height, data } = image;

  for (let p = 0, i = channel; p < out.length; p += 1, i += 4) {
    out[p] = BYTE_TO_UNIT_F32[data[i]];
  }

  const plane = { width, height, data: out };
  return visible === null ? plane : fillHiddenPlane(plane, visible);
}

/**
 * Fused band accumulate: `target[i] += weight[i] * (current[i] - expanded[i])`, or
 * `target[i] += weight[i] * current[i]` for the coarsest residual (`expanded === null`).
 */
function accumulatePyramidBand(
  target: Float32Array,
  weight: Float32Array,
  current: Float32Array,
  expanded: Float32Array | null,
): void {
  if (pyramidAccumBandWasm(target, weight, current, expanded)) {
    return;
  }

  const len = target.length;
  if (expanded === null) {
    for (let i = 0; i < len; i += 1) {
      target[i] += weight[i] * current[i];
    }
  } else {
    for (let i = 0; i < len; i += 1) {
      target[i] += weight[i] * (current[i] - expanded[i]);
    }
  }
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
  // Pre-allocated scratch planes reused across all 3 * N channel passes (and weight levels) to avoid
  // ~2 GiB of repeated large Float32Array allocations and kernel page faults on 24 MP merges.
  const channelBuf = new Float32Array(pixelCount);
  const scratchReduce: Float32Array[] = dims.map((dim, level) => (
    level === 0 ? new Float32Array(0) : new Float32Array(dim.width * dim.height)
  ));
  // One full-size expand buffer reused across every level via `.subarray` saves a full pyramid tail (~32 MB at 24 MP).
  const scratchExpand = new Float32Array(pixelCount);
  const weightScratch: Float32Array[] = dims.map((dim, level) => (
    level === 0 ? new Float32Array(0) : new Float32Array(dim.width * dim.height)
  ));

  for (let k = 0; k < images.length; k += 1) {
    const weights = rawWeights[k];
    const weightPyramid: FloatPlane[] = [{ width, height, data: weights }];
    for (let level = 1; level < depth; level += 1) {
      weightPyramid.push(reducePlaneInto(weightPyramid[level - 1], weightScratch[level]));
    }
    // Hidden RGB must not reach the coarse bands, where the weight pyramid is non-zero.
    const visible = visibilityMask(images[k]);

    for (let channel = 0; channel < 3; channel += 1) {
      // Stream levels instead of materializing an extra Laplacian pyramid: keeps peak memory to
      // two active channel planes (`current` + `next`/`expanded`) and fuses band subtraction into accumulate.
      let current = channelPlaneInto(images[k], channel, visible, channelBuf);
      const channelAcc = accumulators[channel];

      for (let level = 0; level < depth - 1; level += 1) {
        const next = reducePlaneInto(current, scratchReduce[level + 1]);
        const expanded = expandPlaneInto(
          next,
          current.width,
          current.height,
          scratchExpand.subarray(0, current.width * current.height),
        );
        accumulatePyramidBand(
          channelAcc[level].data,
          weightPyramid[level].data,
          current.data,
          expanded.data,
        );
        current = next;
      }

      accumulatePyramidBand(
        channelAcc[depth - 1].data,
        weightPyramid[depth - 1].data,
        current.data,
        null,
      );
    }

    const source = images[k].data;

    for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
      alpha[p] += weights[p] * BYTE_TO_UNIT_F32[source[i]];
    }
  }

  const collapsedR = collapsePyramid(accumulators[0]).data;
  const collapsedG = collapsePyramid(accumulators[1]).data;
  const collapsedB = collapsePyramid(accumulators[2]).data;
  const out = new Uint8ClampedArray(pixelCount * 4);

  for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
    if (covered[p] === 0) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
    } else {
      out[i] = Math.round(collapsedR[p] * 255);
      out[i + 1] = Math.round(collapsedG[p] * 255);
      out[i + 2] = Math.round(collapsedB[p] * 255);
      out[i + 3] = Math.round(alpha[p] * 255);
    }
  }

  return { width, height, data: out };
}

/**
 * Streaming two-pass variant of `blendImagesByWeightMaps` that holds at most two weight planes at
 * once (`weightTotal` + the active frame's normalized weights = 8 bytes/px instead of `4N`), so
 * 5 x 24 MP HDR and Focus Stack stay well inside the 1.5 GB working-set budget.
 */
export function blendImagesByWeightProvider(
  images: readonly RgbaImage[],
  computeWeights: (index: number) => Float32Array,
): RgbaImage {
  assertMergeInputs(images);

  const { width, height } = images[0];
  const pixelCount = width * height;

  // Pass 1: accumulate per-pixel total weight across all frames without retaining N weight maps.
  const weightTotal = new Float32Array(pixelCount);
  for (let k = 0; k < images.length; k += 1) {
    const raw = computeWeights(k);
    if (raw.length !== pixelCount) {
      throw new MergeInputError('A multi-image merge weight map does not match the image size.');
    }
    for (let p = 0; p < pixelCount; p += 1) {
      weightTotal[p] += raw[p];
    }
  }

  const depth = pyramidDepth(width, height);
  const dims = pyramidLevelDims(width, height, depth);
  const accumulators: FloatPlane[][] = [0, 1, 2].map(() => dims.map((dim) => ({
    width: dim.width,
    height: dim.height,
    data: new Float32Array(dim.width * dim.height),
  })));
  const alpha = new Float32Array(pixelCount);
  const channelBuf = new Float32Array(pixelCount);
  const scratchReduce: Float32Array[] = dims.map((dim, level) => (
    level === 0 ? new Float32Array(0) : new Float32Array(dim.width * dim.height)
  ));
  const scratchExpand = new Float32Array(pixelCount);
  const weightScratch: Float32Array[] = dims.map((dim, level) => (
    level === 0 ? new Float32Array(0) : new Float32Array(dim.width * dim.height)
  ));

  // Pass 2: stream one normalized weight map + channel pyramid at a time.
  for (let k = 0; k < images.length; k += 1) {
    const weights = computeWeights(k);
    for (let p = 0; p < pixelCount; p += 1) {
      const total = weightTotal[p];
      weights[p] = total > 0 ? weights[p] * (1 / total) : 0;
    }

    const weightPyramid: FloatPlane[] = [{ width, height, data: weights }];
    for (let level = 1; level < depth; level += 1) {
      weightPyramid.push(reducePlaneInto(weightPyramid[level - 1], weightScratch[level]));
    }
    const visible = visibilityMask(images[k]);

    for (let channel = 0; channel < 3; channel += 1) {
      let current = channelPlaneInto(images[k], channel, visible, channelBuf);
      const channelAcc = accumulators[channel];

      for (let level = 0; level < depth - 1; level += 1) {
        const next = reducePlaneInto(current, scratchReduce[level + 1]);
        const expanded = expandPlaneInto(
          next,
          current.width,
          current.height,
          scratchExpand.subarray(0, current.width * current.height),
        );
        accumulatePyramidBand(
          channelAcc[level].data,
          weightPyramid[level].data,
          current.data,
          expanded.data,
        );
        current = next;
      }

      accumulatePyramidBand(
        channelAcc[depth - 1].data,
        weightPyramid[depth - 1].data,
        current.data,
        null,
      );
    }

    const source = images[k].data;
    for (let p = 0, i = 3; p < pixelCount; p += 1, i += 4) {
      alpha[p] += weights[p] * BYTE_TO_UNIT_F32[source[i]];
    }
  }

  const collapsedR = collapsePyramid(accumulators[0]).data;
  const collapsedG = collapsePyramid(accumulators[1]).data;
  const collapsedB = collapsePyramid(accumulators[2]).data;
  const out = new Uint8ClampedArray(pixelCount * 4);

  for (let p = 0, i = 0; p < pixelCount; p += 1, i += 4) {
    if (weightTotal[p] <= 0) {
      out[i] = 0;
      out[i + 1] = 0;
      out[i + 2] = 0;
      out[i + 3] = 0;
    } else {
      out[i] = Math.round(collapsedR[p] * 255);
      out[i + 1] = Math.round(collapsedG[p] * 255);
      out[i + 2] = Math.round(collapsedB[p] * 255);
      out[i + 3] = Math.round(alpha[p] * 255);
    }
  }

  return { width, height, data: out };
}
