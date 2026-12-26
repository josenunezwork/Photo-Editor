/**
 * Feathering for area masks: pure pixel math with no UI or agent imports, so the subject-cutout worker (Ask Point
 * picks) and the page share one copy. `areaEdit.ts` re-exports it for its callers.
 */

/** Weights within this of 0 or 1 snap to it. */
export const MASK_EPSILON = 1 / 512;

/** Default soft feather radius in full-document pixels when a sharp binary selection is marked. */
export function defaultAreaFeatherRadiusPx(width: number, height: number): number {
  const shortEdge = Math.max(1, Math.min(width, height));
  return Math.max(3, Math.min(18, Math.round(shortEdge * 0.004)));
}

/** One horizontal box blur of a row (edge-clamped), `src` to `dst`, both `width` long. */
function boxBlurRow(src: Float32Array, dst: Float32Array, width: number, radius: number, invSpan: number): void {
  let sum = 0;
  for (let k = -radius; k <= radius; k += 1) {
    sum += src[k < 0 ? 0 : k >= width ? width - 1 : k]!;
  }
  for (let x = 0; x < width; x += 1) {
    dst[x] = sum * invSpan;
    const removeX = x - radius < 0 ? 0 : x - radius;
    const addX = x + radius + 1 >= width ? width - 1 : x + radius + 1;
    sum += src[addX]! - src[removeX]!;
  }
}

/**
 * One vertical box blur in place, row-major: column sums in a Float64Array, and a ring of `radius + 1` saved input
 * rows stands in for the rows already overwritten. `snap` folds the MASK_EPSILON snap into the output write.
 */
function boxBlurColumnsInPlace(plane: Float32Array, width: number, height: number, radius: number, snap: boolean): void {
  const span = 2 * radius + 1;
  const invSpan = 1 / span;
  const ringSize = radius + 1;
  const ring = new Float32Array(ringSize * width);
  const sums = new Float64Array(width);
  for (let k = -radius; k <= radius; k += 1) {
    const row = (k < 0 ? 0 : k >= height ? height - 1 : k) * width;
    for (let x = 0; x < width; x += 1) sums[x]! += plane[row + x]!;
  }
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * width;
    const slot = (y % ringSize) * width;
    ring.set(plane.subarray(rowStart, rowStart + width), slot);
    for (let x = 0; x < width; x += 1) {
      const v = sums[x]! * invSpan;
      plane[rowStart + x] = snap ? (v <= MASK_EPSILON ? 0 : v >= 1 - MASK_EPSILON ? 1 : v) : v;
    }
    const removeY = y - radius < 0 ? 0 : y - radius;
    const addY = y + radius + 1 >= height ? height - 1 : y + radius + 1;
    const removeBase = (removeY % ringSize) * width;
    const addInRing = addY <= y;
    const addBase = addInRing ? (addY % ringSize) * width : addY * width;
    const addSrc = addInRing ? ring : plane;
    for (let x = 0; x < width; x += 1) {
      sums[x]! += addSrc[addBase + x]! - ring[removeBase + x]!;
    }
  }
}

/**
 * Two box passes (each separable) over a snapped plane, in place: both horizontal passes per row through L1 scratch
 * rows (uniform 0 and 1 rows are skipped), then both vertical passes row-major with the snap fused into the last.
 */
function boxBlurMaskTwiceInPlace(plane: Float32Array, width: number, height: number, radius: number): void {
  const invSpan = 1 / (2 * radius + 1);
  const scratchA = new Float32Array(width);
  for (let y = 0; y < height; y += 1) {
    const row = plane.subarray(y * width, (y + 1) * width);
    const first = row[0]!;
    if (first === 0 || first === 1) {
      let uniform = true;
      for (let x = 1; x < width; x += 1) {
        if (row[x] !== first) { uniform = false; break; }
      }
      if (uniform) continue;
    }
    boxBlurRow(row, scratchA, width, radius, invSpan);
    boxBlurRow(scratchA, row, width, radius, invSpan);
  }
  boxBlurColumnsInPlace(plane, width, height, radius, false);
  boxBlurColumnsInPlace(plane, width, height, radius, true);
}

/**
 * Normalizes an area mask to finite `[0, 1]` weights with a compact-support feathered edge.
 * Two box-blur passes produce a smooth quadratic B-spline ramp while keeping every pixel beyond `2 * halfRadius` strictly `0`.
 */
export function ensureFeatheredAreaMask(
  rawMask: Float32Array,
  width: number,
  height: number,
  options: { readonly alreadyFeathered?: boolean; readonly featherRadiusPx?: number } = {},
): Float32Array {
  const expected = width * height;
  if (rawMask.length !== expected || expected <= 0) return new Float32Array(0);
  const clamped = new Float32Array(expected);
  let fractionalCount = 0;
  for (let i = 0; i < expected; i += 1) {
    const value = rawMask[i]!;
    const v = Number.isFinite(value) ? (value <= MASK_EPSILON ? 0 : value >= 1 - MASK_EPSILON ? 1 : value) : 0;
    clamped[i] = v;
    if (v > 0 && v < 1) fractionalCount += 1;
  }
  if (options.alreadyFeathered || (options.featherRadiusPx === undefined && fractionalCount > Math.max(16, Math.round(Math.sqrt(expected) * 0.5)))) {
    return clamped;
  }
  const radius = options.featherRadiusPx ?? defaultAreaFeatherRadiusPx(width, height);
  if (radius <= 0) return clamped;
  const passRadius = Math.max(1, Math.round(radius / 2));
  boxBlurMaskTwiceInPlace(clamped, width, height, passRadius);
  return clamped;
}

/** Bilinear enlargement with half-pixel centres (the same sampling the quick pick uses). */
export function enlargeMask(src: Float32Array, srcW: number, srcH: number, dstW: number, dstH: number): Float32Array {
  if (srcW === dstW && srcH === dstH) return src;
  const out = new Float32Array(dstW * dstH);
  const scaleX = srcW / dstW, scaleY = srcH / dstH;
  for (let y = 0; y < dstH; y += 1) {
    const gy = Math.max(0, Math.min(srcH - 1, (y + 0.5) * scaleY - 0.5));
    const y0 = Math.floor(gy), y1 = Math.min(srcH - 1, y0 + 1), fy = gy - y0;
    const row0 = y0 * srcW, row1 = y1 * srcW, dstRow = y * dstW;
    for (let x = 0; x < dstW; x += 1) {
      const gx = Math.max(0, Math.min(srcW - 1, (x + 0.5) * scaleX - 0.5));
      const x0 = Math.floor(gx), x1 = Math.min(srcW - 1, x0 + 1);
      const v00 = src[row0 + x0]!, v01 = src[row0 + x1]!, v10 = src[row1 + x0]!, v11 = src[row1 + x1]!;
      if (v00 === 0 && v01 === 0 && v10 === 0 && v11 === 0) continue;
      const fx = gx - x0;
      const top = v00 + (v01 - v00) * fx, bottom = v10 + (v11 - v10) * fx;
      out[dstRow + x] = top + (bottom - top) * fy;
    }
  }
  return out;
}

/**
 * Distance, in mask pixels, from every pixel to the area's half-weight edge (0 on the pixels touching it), by a
 * two-pass chamfer transform. Pixels with no edge in the picture read as a large number. Ask's canvas outline paints
 * from it; it lives here so the area-mask worker and the page share one copy.
 */
export function markEdgeDistance(weights: Float32Array, width: number, height: number): Float32Array {
  const dist = markEdgeSeeds(weights, width, height);
  const D = 1;
  const DD = 1.4142;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      let d = dist[i]!;
      if (x > 0) d = Math.min(d, dist[i - 1]! + D);
      if (y > 0) {
        d = Math.min(d, dist[i - width]! + D);
        if (x > 0) d = Math.min(d, dist[i - width - 1]! + DD);
        if (x < width - 1) d = Math.min(d, dist[i - width + 1]! + DD);
      }
      dist[i] = d;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    for (let x = width - 1; x >= 0; x -= 1) {
      const i = y * width + x;
      let d = dist[i]!;
      if (x < width - 1) d = Math.min(d, dist[i + 1]! + D);
      if (y < height - 1) {
        d = Math.min(d, dist[i + width]! + D);
        if (x < width - 1) d = Math.min(d, dist[i + width + 1]! + DD);
        if (x > 0) d = Math.min(d, dist[i + width - 1]! + DD);
      }
      dist[i] = d;
    }
  }
  return dist;
}

/** The chamfer's seeds alone: 0 on pixels touching the half-weight edge, a large number elsewhere (a 1 px edge). */
export function markEdgeSeeds(weights: Float32Array, width: number, height: number): Float32Array {
  const far = 1e6;
  const dist = new Float32Array(width * height).fill(far);
  const inside = new Uint8Array(width * height);
  for (let i = 0; i < inside.length; i += 1) inside[i] = weights[i]! > 0.5 ? 1 : 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const i = row + x;
      const here = inside[i]!;
      if ((x > 0 && inside[i - 1] !== here) || (x < width - 1 && inside[i + 1] !== here)
        || (y > 0 && inside[i - width] !== here) || (y < height - 1 && inside[i + width] !== here)) {
        dist[i] = 0;
      }
    }
  }
  return dist;
}

/** Nearest-neighbour resample of a mask to `outW` x `outH`, sampling each output pixel's centre. */
export function resampleAreaMaskNearest(
  mask: ArrayLike<number>,
  width: number,
  height: number,
  outW: number,
  outH: number,
): Float32Array {
  const out = new Float32Array(outW * outH);
  for (let y = 0; y < outH; y += 1) {
    const srcRow = Math.min(height - 1, Math.floor(((y + 0.5) * height) / outH)) * width;
    const dstRow = y * outW;
    for (let x = 0; x < outW; x += 1) {
      out[dstRow + x] = mask[srcRow + Math.min(width - 1, Math.floor(((x + 0.5) * width) / outW))]!;
    }
  }
  return out;
}

/** What Ask's canvas paints a selection from: the feathered display-size wash, and its outline geometry. */
export interface AreaMaskSelectionGeometry {
  /** The display-size wash feathered by `ensureFeatheredAreaMask`. */
  readonly feathered: Float32Array;
  /** `feathered` resampled to the outline canvas (`geomW` x `geomH`). */
  readonly weights: Float32Array;
  /** `markEdgeDistance(weights)`. */
  readonly dist: Float32Array;
}

export interface AreaMaskSelectionGeometryJob {
  /** The selection resampled (nearest) to `washW` x `washH`, not yet feathered. */
  readonly small: Float32Array;
  readonly washW: number;
  readonly washH: number;
  readonly alreadyFeathered: boolean;
  readonly geomW: number;
  readonly geomH: number;
}

/** Feathers a selection's display-size wash and measures its outline: the work the area-mask worker runs. */
export function areaMaskSelectionGeometry(job: AreaMaskSelectionGeometryJob): AreaMaskSelectionGeometry {
  const feathered = ensureFeatheredAreaMask(job.small, job.washW, job.washH, { alreadyFeathered: job.alreadyFeathered });
  const weights = resampleAreaMaskNearest(feathered, job.washW, job.washH, job.geomW, job.geomH);
  return { feathered, weights, dist: markEdgeDistance(weights, job.geomW, job.geomH) };
}
