/**
 * Removes SAM 3.1's isolated specks and pinholes from a mask before the worker hands it on, so the editor's selection
 * route and task regions both receive the same cleaned mask (ADR 0098, `.codex/gia-rough-edges.md` item 4).
 *
 * Foreground is alpha >= 128. Foreground parts are 8-connected and background holes 4-connected, so a hole and the part
 * around it never share a diagonal. A part or an enclosed hole smaller than `max(24, ceil(0.002 x largest part))` flips;
 * a hole touching the image border is background, not a hole. Thin structure attached to the subject is part of the
 * subject's component and is never touched. When the flips would change more than 5% of the foreground, the mask is
 * not speckled but uncertain, and the original comes back unchanged. Scores are never touched.
 *
 * Fail direction: anything derived from a mask (digest, bounds, coverage) must be computed from the returned bytes, so
 * clean before deriving, never after.
 */
import type { Sam31Response } from '@/lib/segmentation/sam31Protocol';

export const SAM_MASK_MIN_SPECK_PX = 24;
export const SAM_MASK_SPECK_FRACTION = 0.002;
export const SAM_MASK_MAX_CHANGED_FRACTION = 0.05;
/** Minimum dilation radius (px) for deterministic text/overlay masks at 1000 px image scale. */
export const TEXT_OVERLAY_MIN_DILATE_AT_1000 = 8;
/** Maximum outward search distance (px) when detecting strong drop-shadow or halo cores around text/overlays. */
export const TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX = 16;
/** Maximum outward distance (px) when tracing the soft Gaussian tail of a detected drop shadow or halo. */
export const TEXT_OVERLAY_SHADOW_TAIL_MAX_PX = 24;

export interface SamMaskCleanup {
  /** The cleaned 0/255 mask, or the input array itself when nothing changed or the 5% guard refused. */
  readonly alpha: Uint8Array;
  readonly removedPixels: number;
  readonly filledPixels: number;
  readonly guarded: boolean;
}

/** Labels connected runs of `inside` pixels with an explicit stack; returns per-label areas (index 0 unused). */
function label(inside: Uint8Array, width: number, height: number, eight: boolean, labels: Int32Array, stack: Int32Array): number[] {
  const areas = [0];
  for (let start = 0; start < inside.length; start += 1) {
    if (!inside[start] || labels[start] !== 0) continue;
    const id = areas.length; let area = 0; let top = 0;
    labels[start] = id; stack[top++] = start;
    while (top > 0) {
      const index = stack[--top]!; area += 1;
      const x = index % width; const y = (index - x) / width;
      for (let dy = -1; dy <= 1; dy += 1) {
        const ny = y + dy; if (ny < 0 || ny >= height) continue;
        for (let dx = -1; dx <= 1; dx += 1) {
          if ((dx === 0 && dy === 0) || (!eight && dx !== 0 && dy !== 0)) continue;
          const nx = x + dx; if (nx < 0 || nx >= width) continue;
          const next = ny * width + nx;
          if (inside[next] && labels[next] === 0) { labels[next] = id; stack[top++] = next; }
        }
      }
    }
    areas.push(area);
  }
  return areas;
}

export function cleanSamMask(alpha: Uint8Array, width: number, height: number): SamMaskCleanup {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== count) throw new RangeError('mask size does not match its dimensions');
  const unchanged = (removedPixels: number, filledPixels: number, guarded: boolean): SamMaskCleanup => ({ alpha, removedPixels, filledPixels, guarded });
  const foreground = new Uint8Array(count); const background = new Uint8Array(count);
  let foregroundArea = 0;
  for (let index = 0; index < count; index += 1) {
    if (alpha[index]! >= 128) { foreground[index] = 1; foregroundArea += 1; } else background[index] = 1;
  }
  if (foregroundArea === 0 || foregroundArea === count) return unchanged(0, 0, false);
  const stack = new Int32Array(count);
  const parts = new Int32Array(count);
  const partAreas = label(foreground, width, height, true, parts, stack);
  let largest = 0; for (const area of partAreas) largest = Math.max(largest, area);
  const threshold = Math.max(SAM_MASK_MIN_SPECK_PX, Math.ceil(SAM_MASK_SPECK_FRACTION * largest));
  const gaps = new Int32Array(count);
  const gapAreas = label(background, width, height, false, gaps, stack);
  const border = new Uint8Array(gapAreas.length);
  for (let x = 0; x < width; x += 1) { border[gaps[x]!] = 1; border[gaps[(height - 1) * width + x]!] = 1; }
  for (let y = 0; y < height; y += 1) { border[gaps[y * width]!] = 1; border[gaps[y * width + width - 1]!] = 1; }
  let removedPixels = 0; let filledPixels = 0;
  for (let id = 1; id < partAreas.length; id += 1) if (partAreas[id]! < threshold) removedPixels += partAreas[id]!;
  for (let id = 1; id < gapAreas.length; id += 1) if (!border[id] && gapAreas[id]! < threshold) filledPixels += gapAreas[id]!;
  if (removedPixels + filledPixels === 0) return unchanged(0, 0, false);
  if (removedPixels + filledPixels > SAM_MASK_MAX_CHANGED_FRACTION * foregroundArea) return unchanged(removedPixels, filledPixels, true);
  const cleaned = new Uint8Array(count);
  for (let index = 0; index < count; index += 1) {
    const keep = foreground[index]
      ? partAreas[parts[index]!]! >= threshold
      : !border[gaps[index]!] && gapAreas[gaps[index]!]! < threshold;
    cleaned[index] = keep ? 255 : 0;
  }
  return { alpha: cleaned, removedPixels, filledPixels, guarded: false };
}

/** Dilates a binary alpha8 mask (foreground >= 128) by `radius` pixels using an integral image in O(W*H). */
export function dilateBinaryMask(alpha: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== count || !Number.isSafeInteger(radius) || radius < 0) {
    throw new RangeError('dilation inputs do not match their declared dimensions');
  }
  if (radius === 0) {
    const copy = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) copy[i] = alpha[i]! >= 128 ? 255 : 0;
    return copy;
  }
  const stride = width + 1;
  const integral = new Uint32Array((height + 1) * stride);
  for (let y = 1; y <= height; y += 1) {
    let rowSum = 0;
    const srcRow = (y - 1) * width;
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 1; x <= width; x += 1) {
      rowSum += alpha[srcRow + x - 1]! >= 128 ? 1 : 0;
      integral[dstRow + x] = integral[prevRow + x]! + rowSum;
    }
  }
  const output = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height - 1, y + radius);
    const outRow = y * width;
    const topRow = top * stride;
    const bottomRow = (bottom + 1) * stride;
    for (let x = 0; x < width; x += 1) {
      const left = Math.max(0, x - radius);
      const right = Math.min(width - 1, x + radius);
      const sum = integral[bottomRow + right + 1]! - integral[topRow + right + 1]! - integral[bottomRow + left]! + integral[topRow + left]!;
      output[outRow + x] = sum > 0 ? 255 : 0;
    }
  }
  return output;
}

/**
 * Erodes a binary alpha8 mask (foreground >= 128) inward by `radius` pixels using an integral image in O(W*H).
 * Pixels touching the canvas edge only test in-bounds neighbours so edge-clipped panes stay flush with the canvas border
 * while interior boundaries pull cleanly back from surrounding frames and hardware.
 */
export function erodeBinaryMask(alpha: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== count || !Number.isSafeInteger(radius) || radius < 0) {
    throw new RangeError('erosion inputs do not match their declared dimensions');
  }
  if (radius === 0) {
    const copy = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) copy[i] = alpha[i]! >= 128 ? 255 : 0;
    return copy;
  }
  const stride = width + 1;
  const integral = new Uint32Array((height + 1) * stride);
  for (let y = 1; y <= height; y += 1) {
    let rowSum = 0;
    const srcRow = (y - 1) * width;
    const dstRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 1; x <= width; x += 1) {
      rowSum += alpha[srcRow + x - 1]! >= 128 ? 1 : 0;
      integral[dstRow + x] = integral[prevRow + x]! + rowSum;
    }
  }
  const output = new Uint8Array(count);
  for (let y = 0; y < height; y += 1) {
    const top = Math.max(0, y - radius);
    const bottom = Math.min(height - 1, y + radius);
    const outRow = y * width;
    const topRow = top * stride;
    const bottomRow = (bottom + 1) * stride;
    const windowH = bottom - top + 1;
    for (let x = 0; x < width; x += 1) {
      if (alpha[outRow + x]! < 128) continue;
      const left = Math.max(0, x - radius);
      const right = Math.min(width - 1, x + radius);
      const windowArea = windowH * (right - left + 1);
      const sum = integral[bottomRow + right + 1]! - integral[topRow + right + 1]! - integral[bottomRow + left]! + integral[topRow + left]!;
      output[outRow + x] = sum === windowArea ? 255 : 0;
    }
  }
  return output;
}

/**
 * Erodes a pane mask inward by up to `maxRadius` px (default 2) based on its bounding box,
 * never emptying small panes. Used to pull SAM pane masks clear of surrounding frames and keypads.
 */
export function erodePaneMaskClearOfFrames(
  alpha: Uint8Array,
  width: number,
  height: number,
  maxRadius = 2,
): Uint8Array {
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x]! < 128) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return alpha;
  const minDim = Math.min(maxX - minX + 1, maxY - minY + 1);
  const targetRadius = Math.min(maxRadius, minDim >= 24 ? 2 : minDim >= 12 ? 1 : 0);
  for (let r = targetRadius; r >= 1; r -= 1) {
    const eroded = erodeBinaryMask(alpha, width, height, r);
    if (eroded.some(v => v > 0)) return eroded;
  }
  return alpha;
}

/**
 * Geometry threshold for classifying an engine-derived region as a person region:
 * at least 80% of the region's own foreground pixels must lie on detected people.
 * No label or request text decides this; derived regions are always recomputed from their own pixels.
 */
export const PERSON_REGION_PIXEL_OVERLAP_THRESHOLD = 0.8;

/** Fraction (0..1) of `regionAlpha`'s own foreground pixels (>= 128) that lie on any detected person mask. */
export function computePersonPixelOverlapFraction(
  regionAlpha: Uint8Array,
  personMasks: readonly Uint8Array[],
): number {
  let regionPixels = 0;
  let overlapPixels = 0;
  for (let i = 0; i < regionAlpha.length; i += 1) {
    if (regionAlpha[i]! < 128) continue;
    regionPixels += 1;
    for (let m = 0; m < personMasks.length; m += 1) {
      if (personMasks[m]![i]! >= 128) {
        overlapPixels += 1;
        break;
      }
    }
  }
  return regionPixels === 0 ? 0 : overlapPixels / regionPixels;
}

/** True ONLY when at least 80% of `regionAlpha`'s own area lies on detected people. */
export function isRegionPersonByGeometry(
  regionAlpha: Uint8Array,
  personMasks: readonly Uint8Array[],
): boolean {
  if (personMasks.length === 0) return false;
  return computePersonPixelOverlapFraction(regionAlpha, personMasks) >= PERSON_REGION_PIXEL_OVERLAP_THRESHOLD;
}

/** Subtracts every exclusion mask (optionally dilated) from `target`, returning a new 0/255 alpha8 mask. */
export function samMaskSubtract(target: Uint8Array, exclusions: readonly Uint8Array[], width: number, height: number, dilateRadius = 0): Uint8Array {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || target.length !== count) {
    throw new RangeError('mask size does not match its dimensions');
  }
  const output = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) output[i] = target[i]! >= 128 ? 255 : 0;
  for (const rawExclusion of exclusions) {
    if (rawExclusion.length !== count) throw new RangeError('exclusion mask size does not match its dimensions');
    const exclusion = dilateRadius > 0 ? dilateBinaryMask(rawExclusion, width, height, dilateRadius) : rawExclusion;
    for (let i = 0; i < count; i += 1) {
      if (exclusion[i]! >= 128) output[i] = 0;
    }
  }
  return output;
}

/** Cleans every candidate independently; masks that did not change keep their exact base64 text. */
export function cleanSam31ResponseMasks<T extends Sam31Response>(response: T): T {
  const masks = response.masks.map(mask => {
    const bytes = new Uint8Array(Buffer.from(mask.alpha8Base64, 'base64'));
    if (bytes.length !== response.width * response.height) return mask;
    const cleaned = cleanSamMask(bytes, response.width, response.height).alpha;
    return cleaned === bytes ? mask : { ...mask, alpha8Base64: Buffer.from(cleaned).toString('base64') };
  });
  let acceptedUnion = response.acceptedUnion;
  if (acceptedUnion) {
    const unionBytes = new Uint8Array(Buffer.from(acceptedUnion.alpha8Base64, 'base64'));
    if (unionBytes.length === response.width * response.height) {
      const cleanedUnion = cleanSamMask(unionBytes, response.width, response.height).alpha;
      if (cleanedUnion !== unionBytes) {
        acceptedUnion = { ...acceptedUnion, alpha8Base64: Buffer.from(cleanedUnion).toString('base64') };
      }
    }
  }
  return { ...response, masks, ...(acceptedUnion ? { acceptedUnion } : {}) };
}

export interface TextOverlayGrowOptions {
  readonly isBadge?: boolean;
}

export interface TextOverlayGrowResult {
  readonly alpha: Uint8Array;
  readonly radiusPx: number;
}

const SHADOW_RAY_DIRECTIONS: readonly (readonly [number, number])[] = [
  [1, 0], [1, 1], [0, 1], [-1, 1],
  [-1, 0], [-1, -1], [0, -1], [1, -1],
];

function pixelLuma(rgba: Uint8Array, pixelIndex: number): number {
  const off = pixelIndex * 4;
  return (0.2126 * rgba[off]! + 0.7152 * rgba[off + 1]! + 0.0722 * rgba[off + 2]!) / 255;
}

function percentileInt(values: readonly number[], fraction: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * fraction)));
  return sorted[idx]!;
}

/**
 * Measures the outward dilation radius (px) needed for a deterministic text or overlay mask to cover anti-aliasing,
 * inward feather margins, and any dark drop shadow or light halo companion (core within 16 px plus its soft tail
 * up to 24 px at >= 500 px image scale).
 * Defaults to at least 8 px at 1000 px image scale, and scales down proportionally on small images/badges.
 */
export function measureTextOverlayDilateRadius(
  alpha: Uint8Array,
  rgba: Uint8Array | null,
  width: number,
  height: number,
  options?: TextOverlayGrowOptions,
): number {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== count) {
    throw new RangeError('mask size does not match its dimensions');
  }
  const maxDim = Math.max(width, height);
  const minDim = Math.min(width, height);
  const defaultFloor = maxDim >= 500
    ? Math.max(TEXT_OVERLAY_MIN_DILATE_AT_1000, Math.min(TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX, Math.round((maxDim / 1000) * TEXT_OVERLAY_MIN_DILATE_AT_1000)))
    : count >= 4096
      ? 5
      : Math.min(5, Math.max(1, Math.floor(minDim / 16)));
  const searchMax = Math.min(TEXT_OVERLAY_SHADOW_SEARCH_MAX_PX, Math.max(4, Math.floor(minDim / 4)));
  const tailSearchMax = maxDim >= 500
    ? Math.min(TEXT_OVERLAY_SHADOW_TAIL_MAX_PX, Math.max(searchMax, Math.floor(minDim / 4)))
    : searchMax;
  if (!rgba || rgba.length !== count * 4 || searchMax <= defaultFloor) return defaultFloor;
  // Small corner badges on 320 px photos sit close to dark product plinths; keep them at the compact scale floor.
  if (options?.isBadge && maxDim < 500) return defaultFloor;

  // Subsample foreground pixels along the mask boundary so measurement stays bounded (< 10 ms at 4 MP).
  const fgIndices: number[] = [];
  for (let i = 0; i < count; i += 1) {
    if (alpha[i]! >= 128) fgIndices.push(i);
  }
  if (fgIndices.length === 0) return defaultFloor;
  const sampleStep = Math.max(1, Math.floor(fgIndices.length / 4000));
  const bgProbeCount = 5;
  const minDeltaLuma = 0.08;
  // Soft Gaussian drop-shadow tails fade below 0.08 luma (~20/255) before merging into a flat panel;
  // tracing down to 0.02 (~5/255) only after a >= 0.08 core is confirmed includes the full tail without false triggers.
  const tailDeltaLuma = 0.02;
  const maxBgSpan = 0.15;
  const minValidRays = 10;
  let bestRadius = defaultFloor;

  for (const [dx, dy] of SHADOW_RAY_DIRECTIONS) {
    let validRays = 0;
    const darkExtents: number[] = [];
    const lightExtents: number[] = [];

    for (let s = 0; s < fgIndices.length; s += sampleStep) {
      const idx = fgIndices[s]!;
      const x = idx % width;
      const y = (idx - x) / width;
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || nx >= width || ny < 0 || ny >= height || alpha[ny * width + nx]! >= 128) continue;

      const bgVals: number[] = [];
      let rayValid = true;
      for (let d = 1; d <= tailSearchMax + bgProbeCount; d += 1) {
        const px = x + dx * d;
        const py = y + dy * d;
        if (px < 0 || px >= width || py < 0 || py >= height) { rayValid = false; break; }
        const pIdx = py * width + px;
        if (alpha[pIdx]! >= 128) { rayValid = false; break; }
        if (d > tailSearchMax) bgVals.push(pixelLuma(rgba, pIdx));
      }
      if (!rayValid || bgVals.length < 3) continue;
      let bgMin = bgVals[0]!;
      let bgMax = bgVals[0]!;
      for (let k = 1; k < bgVals.length; k += 1) {
        if (bgVals[k]! < bgMin) bgMin = bgVals[k]!;
        if (bgVals[k]! > bgMax) bgMax = bgVals[k]!;
      }
      if (bgMax - bgMin > maxBgSpan) continue;
      validRays += 1;
      const bgLuma = percentileInt(bgVals, 0.5);

      // Walk outward from the boundary for a contiguous dark companion (drop shadow) or light companion (halo/outline).
      let darkEnd = 0;
      let darkGap = 0;
      for (let d = 1; d <= searchMax; d += 1) {
        const val = pixelLuma(rgba, (y + dy * d) * width + (x + dx * d));
        if (bgLuma - val >= minDeltaLuma) {
          if (darkEnd > 0 || d <= 3) { darkEnd = d; darkGap = 0; }
          else break;
        } else {
          darkGap += 1;
          if (darkGap >= 2 && darkEnd > 0) break;
          if (d > 3 && darkEnd === 0) break;
        }
      }
      if (darkEnd >= 3) {
        let tailEnd = darkEnd;
        for (let d = darkEnd + 1; d <= tailSearchMax; d += 1) {
          const val = pixelLuma(rgba, (y + dy * d) * width + (x + dx * d));
          if (bgLuma - val >= tailDeltaLuma) tailEnd = d;
          else break;
        }
        darkExtents.push(tailEnd);
      }

      let lightEnd = 0;
      let lightGap = 0;
      for (let d = 1; d <= searchMax; d += 1) {
        const val = pixelLuma(rgba, (y + dy * d) * width + (x + dx * d));
        if (val - bgLuma >= minDeltaLuma) {
          if (lightEnd > 0 || d <= 3) { lightEnd = d; lightGap = 0; }
          else break;
        } else {
          lightGap += 1;
          if (lightGap >= 2 && lightEnd > 0) break;
          if (d > 3 && lightEnd === 0) break;
        }
      }
      if (lightEnd >= 3) {
        let tailEnd = lightEnd;
        for (let d = lightEnd + 1; d <= tailSearchMax; d += 1) {
          const val = pixelLuma(rgba, (y + dy * d) * width + (x + dx * d));
          if (val - bgLuma >= tailDeltaLuma) tailEnd = d;
          else break;
        }
        lightExtents.push(tailEnd);
      }
    }

    if (validRays < minValidRays) continue;
    const minSupport = Math.max(8, Math.floor(validRays * 0.35));
    for (const extents of [darkExtents, lightExtents]) {
      if (extents.length >= minSupport) {
        const measured = Math.ceil(percentileInt(extents, 0.75)) + 2;
        bestRadius = Math.max(bestRadius, Math.min(tailSearchMax, measured));
      }
    }
  }
  return bestRadius;
}

/** Grows a deterministic text/overlay mask to cover anti-aliasing and any measured shadow or halo companion. */
export function growTextOverlayMask(
  alpha: Uint8Array,
  rgba: Uint8Array | null,
  width: number,
  height: number,
  options?: TextOverlayGrowOptions,
): TextOverlayGrowResult {
  const radiusPx = measureTextOverlayDilateRadius(alpha, rgba, width, height, options);
  return { alpha: dilateBinaryMask(alpha, width, height, radiusPx), radiusPx };
}

/** Lightness floor (CIE L*) and chroma ceiling (CIE C*) for studio-white backdrop/hole pixels. */
export const RECOLOR_MASK_WHITE_HOLE_MIN_L = 90;
export const RECOLOR_MASK_WHITE_HOLE_MAX_C = 8;
/** Default guarded outward dilation radius (px) for recolour product masks. */
export const RECOLOR_MASK_DEFAULT_DILATE_PX = 4;

const RECOLOR_WHITE_SURFACE_MAX_L = 88;
const RECOLOR_MIN_SURFACE_CHROMA = 0.05;
const RECOLOR_GROW_SATURATION = 0.6;
const RECOLOR_GROW_HUE = 0.04;
const RECOLOR_MIN_PIXELS = 16;

const SRGB_LINEAR_LUT = (() => {
  const lut = new Float64Array(256);
  for (let i = 0; i < 256; i += 1) {
    const v = i / 255;
    lut[i] = v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  }
  return lut;
})();

function labF(t: number): number {
  return t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116;
}

function pixelLabLAndC(r: number, g: number, b: number): readonly [number, number, number, number, number] {
  const lr = SRGB_LINEAR_LUT[r]!;
  const lg = SRGB_LINEAR_LUT[g]!;
  const lb = SRGB_LINEAR_LUT[b]!;
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.0721750 * lb;
  const z = (0.0193339 * lr + 0.1191920 * lg + 0.9503041 * lb) / 1.08883;
  const fx = labF(x);
  const fy = labF(y);
  const fz = labF(z);
  const L = 116 * fy - 16;
  const a = 500 * (fx - fy);
  const bVal = 200 * (fy - fz);
  const C = Math.hypot(a, bVal);
  const sum = Math.max(lr + lg + lb, 1e-6);
  return [L, C, lr / sum, lg / sum, lb / sum];
}

function quantileFloat(values: number[], q: number): number {
  if (values.length === 0) return 0;
  values.sort((a, b) => a - b);
  const idx = Math.min(values.length - 1, Math.max(0, Math.floor((values.length - 1) * q)));
  return values[idx]!;
}

export interface RecolorProductMaskOptions {
  /** Guarded geodesic outward dilation radius (default 4, clamped to 0..6). */
  readonly dilateRadiusPx?: number;
}

export interface RecolorProductMaskResult {
  readonly alpha: Uint8Array;
  readonly excludedWhiteHolePixels: number;
  readonly dilatedPixels: number;
  readonly studioWhiteBackground: boolean;
}

/**
 * Refines a SAM product mask for a recolour task: excludes studio-white holes (L* > 90, C* < 8)
 * inside perforated masks on studio-white backdrops (unless the product itself is white), then
 * geodesically dilates the mask outward by 3-4 px strictly into pixels matching the product surface
 * so it never paints studio-white or off-surface background pixels.
 */
export function refineRecolorProductMask(
  alpha: Uint8Array,
  rgba: Uint8Array | null,
  width: number,
  height: number,
  options?: RecolorProductMaskOptions,
): RecolorProductMaskResult {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || alpha.length !== count) {
    throw new RangeError('mask size does not match its dimensions');
  }
  const unchanged = (): RecolorProductMaskResult => ({
    alpha,
    excludedWhiteHolePixels: 0,
    dilatedPixels: 0,
    studioWhiteBackground: false,
  });
  if (!rgba || rgba.length !== count * 4) return unchanged();
  const radius = Math.max(0, Math.min(6, Math.trunc(options?.dilateRadiusPx ?? RECOLOR_MASK_DEFAULT_DILATE_PX)));

  // Stride-sample exterior and interior pixels to detect studio-white backdrop and surface colour stats.
  const stride = Math.max(1, Math.floor(count / 50_000));
  let outVisible = 0;
  let outWhite = 0;
  const inL: number[] = [];
  const inC: number[] = [];
  for (let i = 0; i < count; i += stride) {
    const off = i * 4;
    if (rgba[off + 3]! === 0) continue;
    const [L, C] = pixelLabLAndC(rgba[off]!, rgba[off + 1]!, rgba[off + 2]!);
    if (alpha[i]! >= 128) {
      inL.push(L);
      inC.push(C);
    } else {
      outVisible += 1;
      if (L > RECOLOR_MASK_WHITE_HOLE_MIN_L && C < RECOLOR_MASK_WHITE_HOLE_MAX_C) outWhite += 1;
    }
  }
  if (inL.length < 4) return unchanged();

  const rawMedL = quantileFloat([...inL], 0.5);
  const rawMedC = quantileFloat([...inC], 0.5);
  const studioWhiteBackground = outVisible >= RECOLOR_MIN_PIXELS
    && outWhite / outVisible >= 0.5
    && !(rawMedL > RECOLOR_WHITE_SURFACE_MAX_L && rawMedC < RECOLOR_MASK_WHITE_HOLE_MAX_C);

  const output = new Uint8Array(count);
  let fgCount = 0;
  let excludedWhiteHolePixels = 0;
  for (let i = 0; i < count; i += 1) {
    if (alpha[i]! < 128) continue;
    fgCount += 1;
    const off = i * 4;
    if (studioWhiteBackground && rgba[off + 3]! > 0) {
      const [L, C] = pixelLabLAndC(rgba[off]!, rgba[off + 1]!, rgba[off + 2]!);
      if (L > RECOLOR_MASK_WHITE_HOLE_MIN_L && C < RECOLOR_MASK_WHITE_HOLE_MAX_C) {
        excludedWhiteHolePixels += 1;
        continue;
      }
    }
    output[i] = 255;
  }
  if (fgCount < RECOLOR_MIN_PIXELS || fgCount - excludedWhiteHolePixels < RECOLOR_MIN_PIXELS || excludedWhiteHolePixels > fgCount * 0.8) {
    return unchanged();
  }

  // Re-sample clean foreground pixels (without excluded white holes) for surface colour & lightness bounds.
  const cleanL: number[] = [];
  const cleanC: number[] = [];
  const cleanCr: number[] = [];
  const cleanCg: number[] = [];
  const cleanCb: number[] = [];
  for (let i = 0; i < count; i += stride) {
    if (output[i]! < 128) continue;
    const off = i * 4;
    if (rgba[off + 3]! === 0) continue;
    const [L, C, cr, cg, cb] = pixelLabLAndC(rgba[off]!, rgba[off + 1]!, rgba[off + 2]!);
    cleanL.push(L);
    cleanC.push(C);
    cleanCr.push(cr);
    cleanCg.push(cg);
    cleanCb.push(cb);
  }
  if (cleanL.length < 4) return { alpha: output, excludedWhiteHolePixels, dilatedPixels: 0, studioWhiteBackground };

  const axisR = quantileFloat(cleanCr, 0.5) - 1 / 3;
  const axisG = quantileFloat(cleanCg, 0.5) - 1 / 3;
  const axisB = quantileFloat(cleanCb, 0.5) - 1 / 3;
  const axisNorm2 = axisR * axisR + axisG * axisG + axisB * axisB;
  const chromatic = Math.sqrt(axisNorm2) >= RECOLOR_MIN_SURFACE_CHROMA;
  const surfLLo = Math.max(0, quantileFloat(cleanL, 0.02) - 8);
  const surfLHi = Math.min(RECOLOR_MASK_WHITE_HOLE_MIN_L - 1, quantileFloat(cleanL, 0.98) + 8);
  const surfCHi = Math.max(RECOLOR_MASK_WHITE_HOLE_MAX_C, quantileFloat(cleanC, 0.95) + 4);

  let dilatedPixels = 0;
  if (radius > 0 && (chromatic || studioWhiteBackground)) {
    // Collect initial 8-connected boundary pixels of `output`.
    let frontier: number[] = [];
    for (let y = 0; y < height; y += 1) {
      const row = y * width;
      for (let x = 0; x < width; x += 1) {
        const idx = row + x;
        if (output[idx]! < 128) continue;
        let isEdge = false;
        for (let dy = -1; dy <= 1 && !isEdge; dy += 1) {
          const ny = y + dy;
          if (ny < 0 || ny >= height) continue;
          const nrow = ny * width;
          for (let dx = -1; dx <= 1; dx += 1) {
            const nx = x + dx;
            if (nx >= 0 && nx < width && output[nrow + nx]! < 128) {
              isEdge = true;
              break;
            }
          }
        }
        if (isEdge) frontier.push(idx);
      }
    }

    const visited = new Uint8Array(count);
    for (let step = 0; step < radius && frontier.length > 0; step += 1) {
      const nextFrontier: number[] = [];
      for (let f = 0; f < frontier.length; f += 1) {
        const cur = frontier[f]!;
        const cx = cur % width;
        const cy = (cur - cx) / width;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;
          const nrow = ny * width;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;
            const nIdx = nrow + nx;
            if (output[nIdx]! >= 128 || visited[nIdx]) continue;
            visited[nIdx] = 1;
            const off = nIdx * 4;
            if (rgba[off + 3]! === 0) continue;
            const [L, C, cr, cg, cb] = pixelLabLAndC(rgba[off]!, rgba[off + 1]!, rgba[off + 2]!);
            if (studioWhiteBackground && L > RECOLOR_MASK_WHITE_HOLE_MIN_L && C < RECOLOR_MASK_WHITE_HOLE_MAX_C) {
              continue;
            }
            const dr = cr - 1 / 3;
            const dg = cg - 1 / 3;
            const db = cb - 1 / 3;
            let matches = false;
            if (chromatic) {
              const sat = (dr * axisR + dg * axisG + db * axisB) / axisNorm2;
              const offR = dr - sat * axisR;
              const offG = dg - sat * axisG;
              const offB = db - sat * axisB;
              matches = sat >= RECOLOR_GROW_SATURATION && Math.hypot(offR, offG, offB) <= RECOLOR_GROW_HUE;
            } else {
              matches = L >= surfLLo
                && L <= surfLHi
                && C <= surfCHi
                && Math.hypot(dr - axisR, dg - axisG, db - axisB) <= RECOLOR_GROW_HUE;
            }
            if (matches) {
              output[nIdx] = 255;
              nextFrontier.push(nIdx);
              dilatedPixels += 1;
            }
          }
        }
      }
      frontier = nextFrontier;
    }
  }

  return { alpha: output, excludedWhiteHolePixels, dilatedPixels, studioWhiteBackground };
}
