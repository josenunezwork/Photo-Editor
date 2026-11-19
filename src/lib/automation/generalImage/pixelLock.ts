/**
 * Device-enforced pixel lock for masked generative edits.
 *
 * Composites model outputs strictly inside the editable region with a 2 px inward-only Euclidean
 * feather (weight 0 everywhere outside the mask), rejects candidates whose inside edit depends on
 * continuous spill across the region boundary (leaving a newly introduced visible cut when locked),
 * and enforces bit-exact identity (`outsideFeatherMaxDelta === 0`) before any result is offered.
 */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { generalImageBase64Alphabet } from './base64Shape';
import { measureOutsideFeatherMaxDelta } from './areaEdit';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { PIXEL_LOCK_COPY } from './pixelLockCopy';
import type { GeneralImageEditScope } from './editScope';
import type { GeneralImagePixels } from './types';

export interface GeneralImagePixelLockSummary {
  readonly changedAreaMaskAlpha8Base64: string;
  readonly width: number;
  readonly height: number;
  readonly inwardFeatherPx: number;
  readonly outsideAreaMaxDelta: number;
  readonly outsideAreaChangedPixels: number;
  readonly insideAreaChangedPixels: number;
  readonly editableAreaPixels: number;
  readonly summarySentence: string;
}

export const PIXEL_LOCK_INWARD_FEATHER_PX = 2;
export const BOUNDARY_SPILL_OUTSIDE_DELTA_THRESHOLD = 28;
export const BOUNDARY_DISCONTINUITY_DELTA_THRESHOLD = 44;
export const BOUNDARY_SPILL_MIN_RUN_PX = 12;
export const BOUNDARY_SPILL_MIN_PERIMETER_FRACTION = 0.15;

export class GeneralImagePixelLockViolationError extends Error {
  constructor(
    readonly outsideMaxDelta: number,
    message: string = PIXEL_LOCK_COPY.outsideViolation,
  ) {
    super(message);
    this.name = 'GeneralImagePixelLockViolationError';
  }
}

export interface BoundarySpillReport {
  readonly rejected: boolean;
  readonly reason: 'boundary-spill-rejected' | null;
  readonly message: string | null;
  readonly boundaryPixels: number;
  readonly bridgedBoundaryPixels: number;
  readonly maxConnectedRunPx: number;
}

export interface PixelLockCompositeResult {
  readonly pixels: Uint8Array;
  readonly featherWeights: Float32Array;
  readonly inwardFeatherPx: number;
  readonly rawOutsideChangedPixels: number;
  readonly rawOutsideMaxDelta: number;
  readonly outsideFeatherMaxDelta: number;
  readonly outsideAreaChangedPixels: number;
  readonly insideAreaChangedPixels: number;
  readonly editableAreaPixels: number;
}

function maskAlphaAt(mask: Uint8Array, pixelIndex: number, isRgba: boolean): number {
  return isRgba ? mask[pixelIndex * 4 + 3]! : mask[pixelIndex]!;
}

/**
 * Inward-only Euclidean distance feather weights: strictly 0 wherever mask alpha is 0,
 * ramping linearly as min(1, d / (featherPx + 1)) inside the region so no weight ever leaks outside.
 */
export function inwardFeatherWeights(
  mask: Uint8Array,
  width: number,
  height: number,
  featherPx: number = PIXEL_LOCK_INWARD_FEATHER_PX,
): Float32Array {
  const count = width * height;
  const isRgba = mask.length === count * 4;
  if (
    !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || width <= 0
    || height <= 0
    || (!isRgba && mask.length !== count)
    || !Number.isSafeInteger(featherPx)
    || featherPx < 0
  ) {
    throw new RangeError('Pixel-lock feather inputs do not match their declared dimensions.');
  }
  const weights = new Float32Array(count);
  for (let i = 0; i < count; i += 1) {
    if (maskAlphaAt(mask, i, isRgba) > 0) weights[i] = 1;
  }
  if (featherPx === 0) return weights;
  const reach = featherPx + 1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (weights[row + x]! > 0) continue;
      let touchesInside = false;
      for (let dy = -1; dy <= 1 && !touchesInside; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const nRow = ny * width;
        for (let dx = -1; dx <= 1; dx += 1) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && maskAlphaAt(mask, nRow + nx, isRgba) > 0) {
            touchesInside = true;
            break;
          }
        }
      }
      if (!touchesInside) continue;
      for (let dy = -featherPx; dy <= featherPx; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        const nRow = ny * width;
        for (let dx = -featherPx; dx <= featherPx; dx += 1) {
          const nx = x + dx;
          if (nx < 0 || nx >= width) continue;
          const dist = Math.hypot(dx, dy);
          if (dist >= reach) continue;
          const weight = dist / reach;
          const idx = nRow + nx;
          if (weights[idx]! > weight) weights[idx] = weight;
        }
      }
    }
  }
  return weights;
}

/**
 * Evaluates the exact inward-only Euclidean distance feather weight for a single pixel `(x, y)`
 * on an alpha8 permission mask without allocating a full-document float buffer.
 * Strictly 0 wherever `maskAlpha8[y * width + x] === 0`; matches `inwardFeatherWeights` bit-for-bit.
 */
export function inwardFeatherWeightAt(
  maskAlpha8: Uint8Array,
  width: number,
  height: number,
  x: number,
  y: number,
  featherPx: number = PIXEL_LOCK_INWARD_FEATHER_PX,
): number {
  if (maskAlpha8[y * width + x]! === 0) return 0;
  if (featherPx <= 0) return 1;
  const reach = featherPx + 1;
  let minSq = reach * reach;
  const y0 = Math.max(0, y - featherPx);
  const y1 = Math.min(height - 1, y + featherPx);
  const x0 = Math.max(0, x - featherPx);
  const x1 = Math.min(width - 1, x + featherPx);
  for (let ny = y0; ny <= y1; ny += 1) {
    const dy = ny - y;
    const dySq = dy * dy;
    if (dySq >= minSq) continue;
    const nRow = ny * width;
    for (let nx = x0; nx <= x1; nx += 1) {
      if (maskAlpha8[nRow + nx]! !== 0) continue;
      const dx = nx - x;
      const distSq = dx * dx + dySq;
      if (distSq < minSq) minSq = distSq;
    }
  }
  return minSq >= reach * reach ? 1 : Math.sqrt(minSq) / reach;
}

export interface MaskRegistrationAlignment {
  readonly pixels: Uint8Array;
  readonly shiftX: number;
  readonly shiftY: number;
  readonly reRegistered: boolean;
}

/**
 * Detects a small global integer misregistration (up to `maxShiftPx`, default 2 px) on the raw
 * model output by comparing pixels strictly outside the permission mask against `sourceRgba`.
 * When a shift cuts total outside-mask RGB L1 error by more than 55%, re-registers the candidate
 * back onto source coordinates so exterior content cannot cross inward over the mask boundary.
 */
export function alignCandidateToSourceOutsideMask(
  sourceRgba: Uint8Array,
  rawCandidateRgba: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  maxShiftPx = 2,
): MaskRegistrationAlignment {
  const count = width * height;
  const isRgba = mask.length === count * 4;
  if (
    !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || width <= maxShiftPx * 2
    || height <= maxShiftPx * 2
    || sourceRgba.length !== count * 4
    || rawCandidateRgba.length !== count * 4
    || (!isRgba && mask.length !== count)
    || !Number.isSafeInteger(maxShiftPx)
    || maxShiftPx < 1
  ) {
    return { pixels: rawCandidateRgba, shiftX: 0, shiftY: 0, reRegistered: false };
  }

  let zeroSum = 0;
  let zeroChangedPixels = 0;
  let evaluatedOutside = 0;
  for (let y = maxShiftPx; y < height - maxShiftPx; y += 1) {
    const row = y * width;
    for (let x = maxShiftPx; x < width - maxShiftPx; x += 1) {
      const idx = row + x;
      if (maskAlphaAt(mask, idx, isRgba) !== 0) continue;
      const off = idx * 4;
      if (sourceRgba[off + 3]! === 0) continue;
      evaluatedOutside += 1;
      const dr = Math.abs(rawCandidateRgba[off]! - sourceRgba[off]!);
      const dg = Math.abs(rawCandidateRgba[off + 1]! - sourceRgba[off + 1]!);
      const db = Math.abs(rawCandidateRgba[off + 2]! - sourceRgba[off + 2]!);
      zeroSum += dr + dg + db;
      if (Math.max(dr, dg, db) >= 8) zeroChangedPixels += 1;
    }
  }

  if (evaluatedOutside < 16 || zeroChangedPixels < 8 || zeroSum === 0) {
    return { pixels: rawCandidateRgba, shiftX: 0, shiftY: 0, reRegistered: false };
  }

  let bestDx = 0;
  let bestDy = 0;
  let bestSum = zeroSum;
  for (let dy = -maxShiftPx; dy <= maxShiftPx; dy += 1) {
    for (let dx = -maxShiftPx; dx <= maxShiftPx; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      let sum = 0;
      for (let y = maxShiftPx; y < height - maxShiftPx; y += 1) {
        const srcRow = y * width;
        const candRow = (y + dy) * width;
        for (let x = maxShiftPx; x < width - maxShiftPx; x += 1) {
          const idx = srcRow + x;
          if (maskAlphaAt(mask, idx, isRgba) !== 0) continue;
          const sOff = idx * 4;
          if (sourceRgba[sOff + 3]! === 0) continue;
          const cOff = (candRow + x + dx) * 4;
          sum += Math.abs(rawCandidateRgba[cOff]! - sourceRgba[sOff]!)
            + Math.abs(rawCandidateRgba[cOff + 1]! - sourceRgba[sOff + 1]!)
            + Math.abs(rawCandidateRgba[cOff + 2]! - sourceRgba[sOff + 2]!);
          if (sum >= bestSum) break;
        }
        if (sum >= bestSum) break;
      }
      if (sum < bestSum) {
        bestSum = sum;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  if ((bestDx === 0 && bestDy === 0) || bestSum >= zeroSum * 0.45) {
    return { pixels: rawCandidateRgba, shiftX: 0, shiftY: 0, reRegistered: false };
  }

  const shifted = new Uint8Array(rawCandidateRgba.length);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.max(0, Math.min(height - 1, y + bestDy));
    const dstRow = y * width;
    const srcRow = sy * width;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.max(0, Math.min(width - 1, x + bestDx));
      const dOff = (dstRow + x) * 4;
      const sOff = (srcRow + sx) * 4;
      shifted[dOff] = rawCandidateRgba[sOff]!;
      shifted[dOff + 1] = rawCandidateRgba[sOff + 1]!;
      shifted[dOff + 2] = rawCandidateRgba[sOff + 2]!;
      shifted[dOff + 3] = rawCandidateRgba[sOff + 3]!;
    }
  }
  return { pixels: shifted, shiftX: bestDx, shiftY: bestDy, reRegistered: true };
}

/**
 * Hard pre-offer guard: verifies every pixel where `featherWeights[i] <= 0` is bit-identical to `sourceRgba`.
 * Throws `GeneralImagePixelLockViolationError` on any non-zero byte difference outside the locked area.
 */
export function verifyCandidatePixelLock(
  sourceRgba: Uint8Array,
  candidateRgba: Uint8Array,
  featherWeights: Float32Array,
): number {
  const maxDelta = measureOutsideFeatherMaxDelta(sourceRgba, candidateRgba, featherWeights);
  if (maxDelta > 0) {
    throw new GeneralImagePixelLockViolationError(maxDelta);
  }
  return 0;
}

function maxRgbDelta(a: Uint8Array, aOff: number, b: Uint8Array, bOff: number): number {
  const dr = Math.abs(a[aOff]! - b[bOff]!);
  const dg = Math.abs(a[aOff + 1]! - b[bOff + 1]!);
  const db = Math.abs(a[aOff + 2]! - b[bOff + 2]!);
  return dr >= dg ? (dr >= db ? dr : db) : (dg >= db ? dg : db);
}

/**
 * Detects whether locking a candidate to `mask` introduces a visible artificial discontinuity at the
 * region edge on the COMPOSITED result compared to the source's own edge contrast there.
 *
 * Requires genuine spill extending beyond 1-px resampling bleed (at least 2 px outside when in bounds)
 * AND a newly introduced edge jump on the composited image exceeding `BOUNDARY_DISCONTINUITY_DELTA_THRESHOLD`
 * above both the source's natural edge contrast and the raw model output's edge contrast.
 */
export function detectBoundarySpillDiscontinuity(
  sourceRgba: Uint8Array,
  rawCandidateRgba: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  compositedRgba?: Uint8Array,
): BoundarySpillReport {
  const count = width * height;
  const isRgba = mask.length === count * 4;
  if (
    sourceRgba.length !== count * 4
    || rawCandidateRgba.length !== count * 4
    || (compositedRgba !== undefined && compositedRgba.length !== count * 4)
    || (!isRgba && mask.length !== count)
  ) {
    throw new RangeError('Boundary-spill inputs do not match their declared dimensions.');
  }

  const composited = compositedRgba
    ?? compositeWithInwardMaskLock(sourceRgba, rawCandidateRgba, mask, width, height, PIXEL_LOCK_INWARD_FEATHER_PX).pixels;

  const bridged = new Uint8Array(count);
  let boundaryPixels = 0;
  let bridgedBoundaryPixels = 0;

  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const idx = row + x;
      if (maskAlphaAt(mask, idx, isRgba) === 0) continue;
      const inOff = idx * 4;
      if (sourceRgba[inOff + 3] === 0) continue;

      let isBoundary = false;
      let isBridged = false;
      const directions: readonly (readonly [number, number])[] = [
        [-1, 0], [1, 0], [0, -1], [0, 1],
      ];
      for (const [dx, dy] of directions) {
        const nx = x + dx;
        const ny = y + dy;
        if (nx < 0 || nx >= width || ny < 0 || ny >= height) continue;
        const nIdx = ny * width + nx;
        if (maskAlphaAt(mask, nIdx, isRgba) !== 0) continue;
        isBoundary = true;
        const outOff = nIdx * 4;
        if (sourceRgba[outOff + 3] === 0) continue;

        const rawOutDelta = maxRgbDelta(rawCandidateRgba, outOff, sourceRgba, outOff);
        if (rawOutDelta < BOUNDARY_SPILL_OUTSIDE_DELTA_THRESHOLD) continue;
        // Distinguish real continuous spill from 1-px bilinear/JPEG resampling ringing of a strictly in-mask edit.
        const nx2 = x + dx * 2;
        const ny2 = y + dy * 2;
        if (nx2 >= 0 && nx2 < width && ny2 >= 0 && ny2 < height) {
          const n2Idx = ny2 * width + nx2;
          if (maskAlphaAt(mask, n2Idx, isRgba) === 0 && sourceRgba[n2Idx * 4 + 3]! > 0) {
            const rawOut2Delta = maxRgbDelta(rawCandidateRgba, n2Idx * 4, sourceRgba, n2Idx * 4);
            if (rawOut2Delta < BOUNDARY_SPILL_OUTSIDE_DELTA_THRESHOLD) continue;
          }
        }
        const rawInDelta = maxRgbDelta(rawCandidateRgba, inOff, sourceRgba, inOff);
        if (rawInDelta < BOUNDARY_SPILL_OUTSIDE_DELTA_THRESHOLD) continue;

        // Measure the visible discontinuity on the COMPOSITED image against source's own edge contrast there.
        const rawSeam = maxRgbDelta(rawCandidateRgba, inOff, rawCandidateRgba, outOff);
        const srcSeam = maxRgbDelta(sourceRgba, inOff, sourceRgba, outOff);
        const compSeam = maxRgbDelta(composited, inOff, composited, outOff);
        if (compSeam - Math.max(rawSeam, srcSeam) >= BOUNDARY_DISCONTINUITY_DELTA_THRESHOLD) {
          isBridged = true;
          break;
        }
      }
      if (isBoundary) {
        boundaryPixels += 1;
        if (isBridged) {
          bridged[idx] = 1;
          bridgedBoundaryPixels += 1;
        }
      }
    }
  }

  // Measure the longest 8-connected bridged boundary run so scattered noise never causes a false reject.
  let maxConnectedRunPx = 0;
  if (bridgedBoundaryPixels >= BOUNDARY_SPILL_MIN_RUN_PX) {
    const visited = new Uint8Array(count);
    const stack = new Int32Array(bridgedBoundaryPixels);
    for (let i = 0; i < count; i += 1) {
      if (!bridged[i] || visited[i]) continue;
      let top = 0;
      let run = 0;
      visited[i] = 1;
      stack[top++] = i;
      while (top > 0) {
        const cur = stack[--top]!;
        run += 1;
        const cx = cur % width;
        const cy = (cur - cx) / width;
        for (let dy = -1; dy <= 1; dy += 1) {
          const ny = cy + dy;
          if (ny < 0 || ny >= height) continue;
          const nRow = ny * width;
          for (let dx = -1; dx <= 1; dx += 1) {
            if (dx === 0 && dy === 0) continue;
            const nx = cx + dx;
            if (nx < 0 || nx >= width) continue;
            const next = nRow + nx;
            if (bridged[next] && !visited[next]) {
              visited[next] = 1;
              stack[top++] = next;
            }
          }
        }
      }
      if (run > maxConnectedRunPx) maxConnectedRunPx = run;
    }
  }

  const requiredBridged = Math.max(
    BOUNDARY_SPILL_MIN_RUN_PX,
    Math.ceil(boundaryPixels * BOUNDARY_SPILL_MIN_PERIMETER_FRACTION),
  );
  const rejected = boundaryPixels > 0
    && maxConnectedRunPx >= BOUNDARY_SPILL_MIN_RUN_PX
    && bridgedBoundaryPixels >= requiredBridged;

  return Object.freeze({
    rejected,
    reason: rejected ? 'boundary-spill-rejected' : null,
    message: rejected ? PIXEL_LOCK_COPY.boundarySpillRejected : null,
    boundaryPixels,
    bridgedBoundaryPixels,
    maxConnectedRunPx,
  });
}

/**
 * Composites `rawCandidateRgba` onto `sourceRgba` strictly inside `mask` with an inward-only feather,
 * restoring every outside-mask pixel bit-identically to `sourceRgba` and asserting `outsideFeatherMaxDelta === 0`.
 */
export function compositeWithInwardMaskLock(
  sourceRgba: Uint8Array,
  rawCandidateRgba: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  inwardFeatherPx: number = PIXEL_LOCK_INWARD_FEATHER_PX,
): PixelLockCompositeResult {
  const count = width * height;
  const isRgba = mask.length === count * 4;
  if (
    sourceRgba.length !== count * 4
    || rawCandidateRgba.length !== count * 4
    || (!isRgba && mask.length !== count)
  ) {
    throw new RangeError('Pixel-lock composite inputs do not match their declared dimensions.');
  }

  const featherWeights = inwardFeatherWeights(mask, width, height, inwardFeatherPx);
  const pixels = new Uint8Array(sourceRgba);

  let rawOutsideChangedPixels = 0;
  let rawOutsideMaxDelta = 0;
  let editableAreaPixels = 0;
  let insideAreaChangedPixels = 0;

  for (let i = 0, off = 0; i < count; i += 1, off += 4) {
    const w = featherWeights[i]!;
    if (w <= 0) {
      const dr = Math.abs(rawCandidateRgba[off]! - sourceRgba[off]!);
      const dg = Math.abs(rawCandidateRgba[off + 1]! - sourceRgba[off + 1]!);
      const db = Math.abs(rawCandidateRgba[off + 2]! - sourceRgba[off + 2]!);
      const da = Math.abs(rawCandidateRgba[off + 3]! - sourceRgba[off + 3]!);
      const d = Math.max(dr, dg, db, da);
      if (d > 0) {
        rawOutsideChangedPixels += 1;
        if (d > rawOutsideMaxDelta) rawOutsideMaxDelta = d;
      }
      continue;
    }
    editableAreaPixels += 1;
    if (sourceRgba[off + 3] === 0) continue;
    let changed = false;
    for (let c = 0; c < 3; c += 1) {
      const src = sourceRgba[off + c]!;
      const cand = rawCandidateRgba[off + c]!;
      const next = w >= 1 ? cand : Math.round(src + w * (cand - src));
      pixels[off + c] = next;
      if (next !== src) changed = true;
    }
    if (changed) insideAreaChangedPixels += 1;
  }

  const outsideFeatherMaxDelta = verifyCandidatePixelLock(sourceRgba, pixels, featherWeights);
  return {
    pixels,
    featherWeights,
    inwardFeatherPx,
    rawOutsideChangedPixels,
    rawOutsideMaxDelta,
    outsideFeatherMaxDelta,
    outsideAreaChangedPixels: 0,
    insideAreaChangedPixels,
    editableAreaPixels,
  };
}

export type ServiceCandidatePixelLockOutcome =
  | Readonly<{ ok: true; pixels: GeneralImagePixels; composite: PixelLockCompositeResult }>
  | Readonly<{ ok: false; reason: 'boundary-spill-rejected' | 'outside-violation' | 'invalid-pixels'; message: string }>;

/**
 * Enforces boundary-spill rejection, 2 px inward feathered compositing, and bit-exact outside-mask
 * verification on an image-service candidate before it can be offered. When `mutate` is false (e.g.
 * a digest-bound worker output), verifies `outsideFeatherMaxDelta === 0` without re-encoding.
 */
export function enforceServiceCandidatePixelLock(
  source: GeneralImagePixels,
  candidate: GeneralImagePixels,
  mask: GeneralImagePixels,
  options: Readonly<{ mutate?: boolean; inwardFeatherPx?: number }> = {},
): ServiceCandidatePixelLockOutcome {
  if (
    source.width !== candidate.width
    || source.height !== candidate.height
    || mask.width !== source.width
    || mask.height !== source.height
  ) {
    return { ok: false, reason: 'invalid-pixels', message: PIXEL_LOCK_COPY.outsideViolation };
  }
  const sourceBytes = decodeGeneralImagePixels(source);
  const candidateBytes = decodeGeneralImagePixels(candidate);
  const maskBytes = decodeGeneralImagePixels(mask);
  if (!sourceBytes || !candidateBytes || !maskBytes) {
    return { ok: false, reason: 'invalid-pixels', message: PIXEL_LOCK_COPY.outsideViolation };
  }
  const featherPx = options.inwardFeatherPx ?? (source.width < 6 || source.height < 6 ? 0 : PIXEL_LOCK_INWARD_FEATHER_PX);
  const aligned = options.mutate === false
    ? { pixels: candidateBytes, shiftX: 0, shiftY: 0, reRegistered: false }
    : alignCandidateToSourceOutsideMask(sourceBytes, candidateBytes, maskBytes, source.width, source.height);
  if (options.mutate === false) {
    const weights = inwardFeatherWeights(maskBytes, source.width, source.height, featherPx);
    try {
      verifyCandidatePixelLock(sourceBytes, candidateBytes, weights);
    } catch {
      return { ok: false, reason: 'outside-violation', message: PIXEL_LOCK_COPY.outsideViolation };
    }
    const spill = detectBoundarySpillDiscontinuity(sourceBytes, candidateBytes, maskBytes, source.width, source.height, candidateBytes);
    if (spill.rejected) {
      return { ok: false, reason: 'boundary-spill-rejected', message: spill.message ?? PIXEL_LOCK_COPY.boundarySpillRejected };
    }
    let editableAreaPixels = 0;
    let insideAreaChangedPixels = 0;
    for (let i = 0, off = 0; i < weights.length; i += 1, off += 4) {
      if (weights[i]! <= 0) continue;
      editableAreaPixels += 1;
      if (
        candidateBytes[off] !== sourceBytes[off]
        || candidateBytes[off + 1] !== sourceBytes[off + 1]
        || candidateBytes[off + 2] !== sourceBytes[off + 2]
        || candidateBytes[off + 3] !== sourceBytes[off + 3]
      ) {
        insideAreaChangedPixels += 1;
      }
    }
    return {
      ok: true,
      pixels: candidate,
      composite: {
        pixels: candidateBytes,
        featherWeights: weights,
        inwardFeatherPx: featherPx,
        rawOutsideChangedPixels: 0,
        rawOutsideMaxDelta: 0,
        outsideFeatherMaxDelta: 0,
        outsideAreaChangedPixels: 0,
        insideAreaChangedPixels,
        editableAreaPixels,
      },
    };
  }
  const composite = compositeWithInwardMaskLock(sourceBytes, aligned.pixels, maskBytes, source.width, source.height, featherPx);
  const spill = detectBoundarySpillDiscontinuity(sourceBytes, aligned.pixels, maskBytes, source.width, source.height, composite.pixels);
  if (spill.rejected) {
    return { ok: false, reason: 'boundary-spill-rejected', message: spill.message ?? PIXEL_LOCK_COPY.boundarySpillRejected };
  }
  const encoded = encodeGeneralImagePixels(source.width, source.height, composite.pixels);
  if (!encoded) {
    return { ok: false, reason: 'invalid-pixels', message: PIXEL_LOCK_COPY.outsideViolation };
  }
  return { ok: true, pixels: encoded, composite };
}

function encodeAlpha8Base64(alpha8: Uint8Array): string {
  const chunk = 0x8000;
  let binary = '';
  for (let offset = 0; offset < alpha8.length; offset += chunk) {
    binary += String.fromCharCode(...alpha8.subarray(offset, offset + chunk));
  }
  return btoa(binary);
}

function base64ByteLength(value: string): number | null {
  if (!generalImageBase64Alphabet(value) || value.length % 4 !== 0) return null;
  const padding = value.endsWith('==') ? 2 : value.endsWith('=') ? 1 : 0;
  return (value.length / 4) * 3 - padding;
}

/**
 * Builds the task-result pixel-lock summary carrying the changed-area mask and verified
 * "0 px changed outside the area." sentence. Returns null if any outside pixel differs.
 */
export function buildGeneralImagePixelLockSummary(
  sourceRgba: Uint8Array,
  candidateRgba: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  inwardFeatherPx: number = PIXEL_LOCK_INWARD_FEATHER_PX,
): GeneralImagePixelLockSummary | null {
  const count = width * height;
  const isRgba = mask.length === count * 4;
  if (
    !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || width <= 0
    || height <= 0
    || sourceRgba.length !== count * 4
    || candidateRgba.length !== count * 4
    || (!isRgba && mask.length !== count)
  ) {
    return null;
  }

  const alpha8 = new Uint8Array(count);
  let editableAreaPixels = 0;
  let insideAreaChangedPixels = 0;
  let outsideAreaChangedPixels = 0;
  let outsideAreaMaxDelta = 0;

  for (let i = 0, off = 0; i < count; i += 1, off += 4) {
    const editable = maskAlphaAt(mask, i, isRgba) > 0;
    const dr = Math.abs(candidateRgba[off]! - sourceRgba[off]!);
    const dg = Math.abs(candidateRgba[off + 1]! - sourceRgba[off + 1]!);
    const db = Math.abs(candidateRgba[off + 2]! - sourceRgba[off + 2]!);
    const da = Math.abs(candidateRgba[off + 3]! - sourceRgba[off + 3]!);
    const d = Math.max(dr, dg, db, da);
    if (editable) {
      alpha8[i] = 255;
      editableAreaPixels += 1;
      if (d > 0) insideAreaChangedPixels += 1;
    } else if (d > 0) {
      outsideAreaChangedPixels += 1;
      if (d > outsideAreaMaxDelta) outsideAreaMaxDelta = d;
    }
  }

  if (editableAreaPixels === 0 || outsideAreaMaxDelta > 0 || outsideAreaChangedPixels > 0) {
    return null;
  }

  return Object.freeze({
    changedAreaMaskAlpha8Base64: encodeAlpha8Base64(alpha8),
    width,
    height,
    inwardFeatherPx,
    outsideAreaMaxDelta: 0,
    outsideAreaChangedPixels: 0,
    insideAreaChangedPixels,
    editableAreaPixels,
    summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence,
  });
}

export function parseGeneralImagePixelLockSummary(value: unknown): GeneralImagePixelLockSummary | null {
  const v = readExactDataRecord(value, {
    required: [
      'changedAreaMaskAlpha8Base64',
      'width',
      'height',
      'inwardFeatherPx',
      'outsideAreaMaxDelta',
      'outsideAreaChangedPixels',
      'insideAreaChangedPixels',
      'editableAreaPixels',
      'summarySentence',
    ],
  });
  if (!v) return null;
  if (
    typeof v.changedAreaMaskAlpha8Base64 !== 'string'
    || typeof v.width !== 'number' || !Number.isSafeInteger(v.width) || v.width < 1 || v.width > 8192
    || typeof v.height !== 'number' || !Number.isSafeInteger(v.height) || v.height < 1 || v.height > 8192
    || v.width * v.height > 4_194_304
    || typeof v.inwardFeatherPx !== 'number' || !Number.isSafeInteger(v.inwardFeatherPx) || v.inwardFeatherPx < 0 || v.inwardFeatherPx > 16
    || v.outsideAreaMaxDelta !== 0
    || v.outsideAreaChangedPixels !== 0
    || typeof v.insideAreaChangedPixels !== 'number' || !Number.isSafeInteger(v.insideAreaChangedPixels) || v.insideAreaChangedPixels < 0 || v.insideAreaChangedPixels > v.width * v.height
    || typeof v.editableAreaPixels !== 'number' || !Number.isSafeInteger(v.editableAreaPixels) || v.editableAreaPixels < 1 || v.editableAreaPixels > v.width * v.height
    || typeof v.summarySentence !== 'string' || v.summarySentence.trim().length === 0 || v.summarySentence.length > 200
  ) {
    return null;
  }
  if (base64ByteLength(v.changedAreaMaskAlpha8Base64) !== v.width * v.height) return null;
  return Object.freeze({
    changedAreaMaskAlpha8Base64: v.changedAreaMaskAlpha8Base64,
    width: v.width,
    height: v.height,
    inwardFeatherPx: v.inwardFeatherPx,
    outsideAreaMaxDelta: 0,
    outsideAreaChangedPixels: 0,
    insideAreaChangedPixels: v.insideAreaChangedPixels,
    editableAreaPixels: v.editableAreaPixels,
    summarySentence: v.summarySentence,
  });
}

export type GeneralImageResultScopeSentence = Readonly<{
  kind: 'locked' | 'whole-photo';
  text: string;
}>;

/**
 * Returns the plain-language scope sentence for a delivered/kept candidate only when true:
 * - Verified pixel lock (`outsideAreaChangedPixels === 0 && outsideAreaMaxDelta === 0 && editableAreaPixels > 0`)
 *   -> "Only the marked area was changed. 0 pixels changed outside it."
 * - User-clicked whole-photo authorization (`editScope.kind === 'whole-photo' && grantedBy === 'user-click'`)
 *   -> "The whole photo was open to change — your choice"
 * - Otherwise null (never emits either sentence when unverified).
 */
export function generalImageResultScopeSentence(
  candidate: Readonly<{ pixelLock?: GeneralImagePixelLockSummary; editScope?: GeneralImageEditScope }> | null | undefined,
): GeneralImageResultScopeSentence | null {
  if (!candidate) return null;
  const lock = candidate.pixelLock;
  if (
    lock
    && lock.outsideAreaChangedPixels === 0
    && lock.outsideAreaMaxDelta === 0
    && lock.editableAreaPixels > 0
  ) {
    return Object.freeze({ kind: 'locked', text: PIXEL_LOCK_COPY.zeroOutsideSentence });
  }
  if (candidate.editScope?.kind === 'whole-photo' && candidate.editScope.grantedBy === 'user-click') {
    return Object.freeze({ kind: 'whole-photo', text: PIXEL_LOCK_COPY.wholePhotoChoiceSentence });
  }
  return null;
}
