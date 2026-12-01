/**
 * Device-enforced pixel lock for masked generative edits.
 *
 * Composites model outputs strictly inside the editable region with a 2 px inward-only Euclidean
 * feather (weight 0 everywhere outside the mask), rejects candidates whose inside edit depends on
 * continuous spill across the region boundary (leaving a newly introduced visible cut when locked),
 * and enforces bit-exact identity (`outsideFeatherMaxDelta === 0`) before any result is offered.
 */
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { generalImageBase64Alphabet } from './base64Shape';
import { measureOutsideFeatherMaxDelta, type AreaEditRect } from './areaEdit';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { PIXEL_LOCK_COPY } from './pixelLockCopy';
import type { GeneralImageEditScope } from './editScope';
import type { GeneralImagePixels } from './types';

/**
 * Immutable canonical approved region at the document's source resolution.
 * Stored once with its SHA-256 digest; working-size masks for provider sends are derived from it
 * and never replace it.
 */
export interface CanonicalApprovedRegion {
  readonly width: number;
  readonly height: number;
  /** Binary permission alpha at full document resolution (`0` = protected, `255` = editable). */
  readonly alpha8: Uint8Array;
  /** Hex SHA-256 digest of `alpha8` (domain-separated by dimensions). */
  readonly sha256: string;
  readonly editablePixels: number;
}

export interface CanonicalRegionDocumentVerdict {
  readonly ok: boolean;
  readonly canonicalRegionSha256: string;
  readonly documentWidth: number;
  readonly documentHeight: number;
  readonly editableAreaPixels: number;
  readonly insideChangedPixels: number;
  readonly outsideChangedPixels: number;
  readonly outsideMaxDelta: number;
  /** Present ONLY when `ok === true && outsideChangedPixels === 0 && outsideMaxDelta === 0 && editableAreaPixels > 0`. */
  readonly summarySentence: string | null;
  readonly reason?: string;
}

export interface VerifyDocumentPixelsAgainstCanonicalRegionInput {
  readonly beforeDocumentRgba: Uint8Array;
  readonly afterDocumentRgba: Uint8Array;
  readonly canonicalRegion: CanonicalApprovedRegion;
  /** Optional sub-rect when the commit only touches `rect` (pixels outside `rect` are identical). */
  readonly rect?: AreaEditRect;
  /** Optional overlay layer bytes for `rect`: also asserts zero non-zero overlay alpha outside `canonicalRegion`. */
  readonly committedOverlayRgba?: Uint8Array | null;
}

const CANONICAL_REGION_DIGEST_DOMAIN = (width: number, height: number): string =>
  `gimpshop-canonical-approved-region-v1:${width}:${height}`;

function toCanonicalAlpha8(mask: Uint8Array | Float32Array, width: number, height: number): { alpha8: Uint8Array; editablePixels: number } {
  const count = width * height;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Canonical region dimensions must be positive safe integers.');
  }
  const alpha8 = new Uint8Array(count);
  let editablePixels = 0;
  if (mask instanceof Float32Array) {
    if (mask.length !== count) {
      throw new RangeError('Canonical region Float32 mask length does not match dimensions.');
    }
    for (let i = 0; i < count; i += 1) {
      if (mask[i]! > 0) {
        alpha8[i] = 255;
        editablePixels += 1;
      }
    }
    return { alpha8, editablePixels };
  }
  const isRgba = mask.length === count * 4;
  if (!isRgba && mask.length !== count) {
    throw new RangeError('Canonical region mask length does not match dimensions.');
  }
  for (let i = 0; i < count; i += 1) {
    const a = isRgba ? mask[i * 4 + 3]! : mask[i]!;
    if (a > 0) {
      alpha8[i] = 255;
      editablePixels += 1;
    }
  }
  return { alpha8, editablePixels };
}

/** Creates an immutable canonical approved region at document source resolution with its SHA-256 digest. */
export async function createCanonicalApprovedRegion(
  mask: Uint8Array | Float32Array,
  width: number,
  height: number,
): Promise<CanonicalApprovedRegion> {
  const { alpha8, editablePixels } = toCanonicalAlpha8(mask, width, height);
  const sha256 = await sha256Bytes(alpha8, { domain: CANONICAL_REGION_DIGEST_DOMAIN(width, height) });
  return Object.freeze({ width, height, alpha8, sha256, editablePixels });
}

/** Verifies that a canonical region matches its declared dimensions, editable pixel count, and SHA-256 digest. */
export async function verifyCanonicalApprovedRegion(region: CanonicalApprovedRegion | null | undefined): Promise<boolean> {
  if (!region) return false;
  const count = region.width * region.height;
  if (
    !Number.isSafeInteger(region.width)
    || !Number.isSafeInteger(region.height)
    || region.width < 1
    || region.height < 1
    || !(region.alpha8 instanceof Uint8Array)
    || region.alpha8.length !== count
    || !/^[a-f0-9]{64}$/.test(region.sha256)
  ) {
    return false;
  }
  let editable = 0;
  for (let i = 0; i < count; i += 1) {
    const v = region.alpha8[i]!;
    if (v !== 0 && v !== 255) return false;
    if (v === 255) editable += 1;
  }
  if (editable !== region.editablePixels) return false;
  const digest = await sha256Bytes(region.alpha8, { domain: CANONICAL_REGION_DIGEST_DOMAIN(region.width, region.height) });
  return digest === region.sha256;
}

/** Strictly intersects a canonical region with a same-dimension document-resolution sub-mask; never widens. */
export async function intersectCanonicalApprovedRegion(
  base: CanonicalApprovedRegion,
  subMask: Uint8Array | Float32Array,
): Promise<CanonicalApprovedRegion> {
  const { alpha8: subAlpha8 } = toCanonicalAlpha8(subMask, base.width, base.height);
  const count = base.width * base.height;
  const intersected = new Uint8Array(count);
  let editablePixels = 0;
  for (let i = 0; i < count; i += 1) {
    if (base.alpha8[i]! > 0 && subAlpha8[i]! > 0) {
      intersected[i] = 255;
      editablePixels += 1;
    }
  }
  const sha256 = await sha256Bytes(intersected, { domain: CANONICAL_REGION_DIGEST_DOMAIN(base.width, base.height) });
  return Object.freeze({ width: base.width, height: base.height, alpha8: intersected, sha256, editablePixels });
}

/**
 * Derives a working-size RGBA mask from the canonical region for provider sends only.
 * Never replaces the canonical region at source resolution.
 */
export function deriveWorkingMaskFromCanonicalRegion(
  region: CanonicalApprovedRegion,
  targetWidth: number,
  targetHeight: number,
  cropRect?: AreaEditRect,
): Uint8Array {
  const srcRect: AreaEditRect = cropRect ?? { x: 0, y: 0, width: region.width, height: region.height };
  if (
    !Number.isSafeInteger(targetWidth)
    || !Number.isSafeInteger(targetHeight)
    || targetWidth < 1
    || targetHeight < 1
    || srcRect.x < 0
    || srcRect.y < 0
    || srcRect.width < 1
    || srcRect.height < 1
    || srcRect.x + srcRect.width > region.width
    || srcRect.y + srcRect.height > region.height
  ) {
    throw new RangeError('Working mask derivation inputs do not match canonical region bounds.');
  }
  const out = new Uint8Array(targetWidth * targetHeight * 4);
  if (srcRect.width === targetWidth && srcRect.height === targetHeight) {
    for (let row = 0; row < targetHeight; row += 1) {
      const srcRow = (srcRect.y + row) * region.width + srcRect.x;
      const dstRow = row * targetWidth;
      for (let col = 0; col < targetWidth; col += 1) {
        if (region.alpha8[srcRow + col]! > 0) {
          const off = (dstRow + col) * 4;
          out[off] = 255;
          out[off + 1] = 255;
          out[off + 2] = 255;
          out[off + 3] = 255;
        }
      }
    }
    return out;
  }
  const scaleX = srcRect.width / targetWidth;
  const scaleY = srcRect.height / targetHeight;
  for (let ty = 0; ty < targetHeight; ty += 1) {
    const sy0 = Math.max(0, Math.floor(ty * scaleY));
    const sy1 = Math.min(srcRect.height - 1, Math.ceil((ty + 1) * scaleY) - 1);
    for (let tx = 0; tx < targetWidth; tx += 1) {
      const sx0 = Math.max(0, Math.floor(tx * scaleX));
      const sx1 = Math.min(srcRect.width - 1, Math.ceil((tx + 1) * scaleX) - 1);
      let anyEditable = false;
      for (let sy = sy0; sy <= sy1 && !anyEditable; sy += 1) {
        const docRow = (srcRect.y + sy) * region.width + srcRect.x;
        for (let sx = sx0; sx <= sx1; sx += 1) {
          if (region.alpha8[docRow + sx]! > 0) {
            anyEditable = true;
            break;
          }
        }
      }
      if (anyEditable) {
        const off = (ty * targetWidth + tx) * 4;
        out[off] = 255;
        out[off + 1] = 255;
        out[off + 2] = 255;
        out[off + 3] = 255;
      }
    }
  }
  return out;
}

/** Computes the exact post-commit document pixels for an overlay layer composited over `beforeRgba`. */
export function compositeOverlayOntoBeforeRgba(beforeRgba: Uint8Array, overlayRgba: Uint8Array): Uint8Array {
  if (beforeRgba.byteLength !== overlayRgba.byteLength || (beforeRgba.byteLength & 3) !== 0) {
    throw new RangeError('Overlay composite inputs do not match in length.');
  }
  const after = beforeRgba.slice();
  for (let off = 0; off < after.length; off += 4) {
    const ovA = overlayRgba[off + 3]!;
    if (ovA === 0) continue;
    if (ovA === 255) {
      after[off] = overlayRgba[off]!;
      after[off + 1] = overlayRgba[off + 1]!;
      after[off + 2] = overlayRgba[off + 2]!;
      after[off + 3] = 255;
    } else {
      const a = ovA / 255;
      const invA = 1 - a;
      after[off] = Math.round(overlayRgba[off]! * a + after[off]! * invA);
      after[off + 1] = Math.round(overlayRgba[off + 1]! * a + after[off + 1]! * invA);
      after[off + 2] = Math.round(overlayRgba[off + 2]! * a + after[off + 2]! * invA);
      after[off + 3] = Math.min(255, Math.round(ovA + after[off + 3]! * invA));
    }
  }
  return after;
}

/**
 * ONE shared pixel-lock verifier for every commit path.
 * Compares the document's exact pixels BEFORE and AFTER against the immutable canonical region at
 * document resolution. The locked result sentence comes only from this function's verdict.
 */
export function verifyDocumentPixelsAgainstCanonicalRegion(
  input: VerifyDocumentPixelsAgainstCanonicalRegionInput,
): CanonicalRegionDocumentVerdict {
  const { beforeDocumentRgba, afterDocumentRgba, canonicalRegion, committedOverlayRgba } = input;
  const docWidth = canonicalRegion.width;
  const docHeight = canonicalRegion.height;
  const rect: AreaEditRect = input.rect ?? { x: 0, y: 0, width: docWidth, height: docHeight };
  const expectedBytes = rect.width * rect.height * 4;
  if (
    canonicalRegion.alpha8.length !== docWidth * docHeight
    || rect.x < 0
    || rect.y < 0
    || rect.width < 1
    || rect.height < 1
    || rect.x + rect.width > docWidth
    || rect.y + rect.height > docHeight
    || beforeDocumentRgba.byteLength !== expectedBytes
    || afterDocumentRgba.byteLength !== expectedBytes
    || (committedOverlayRgba !== undefined && committedOverlayRgba !== null && committedOverlayRgba.byteLength !== expectedBytes)
  ) {
    return Object.freeze({
      ok: false,
      canonicalRegionSha256: canonicalRegion.sha256,
      documentWidth: docWidth,
      documentHeight: docHeight,
      editableAreaPixels: canonicalRegion.editablePixels,
      insideChangedPixels: 0,
      outsideChangedPixels: 1,
      outsideMaxDelta: 255,
      summarySentence: null,
      reason: PIXEL_LOCK_COPY.keepOutsideViolation,
    });
  }

  let insideChangedPixels = 0;
  let outsideChangedPixels = 0;
  let outsideMaxDelta = 0;

  for (let row = 0; row < rect.height; row += 1) {
    const docRow = (rect.y + row) * docWidth + rect.x;
    const localRowBase = row * rect.width * 4;
    for (let col = 0; col < rect.width; col += 1) {
      const editable = canonicalRegion.alpha8[docRow + col]! > 0;
      const off = localRowBase + col * 4;
      const dr = Math.abs(afterDocumentRgba[off]! - beforeDocumentRgba[off]!);
      const dg = Math.abs(afterDocumentRgba[off + 1]! - beforeDocumentRgba[off + 1]!);
      const db = Math.abs(afterDocumentRgba[off + 2]! - beforeDocumentRgba[off + 2]!);
      const da = Math.abs(afterDocumentRgba[off + 3]! - beforeDocumentRgba[off + 3]!);
      let d = dr >= dg ? (dr >= db ? dr : db) : (dg >= db ? dg : db);
      if (da > d) d = da;
      if (!editable) {
        // An overlay layer must also leave alpha === 0 outside the canonical region so opaque pixels never leak.
        if (committedOverlayRgba) {
          const ovA = committedOverlayRgba[off + 3]!;
          if (ovA > d) d = ovA;
        }
        if (d > 0) {
          outsideChangedPixels += 1;
          if (d > outsideMaxDelta) outsideMaxDelta = d;
        }
      } else if (d > 0) {
        insideChangedPixels += 1;
      }
    }
  }

  const ok = canonicalRegion.editablePixels > 0 && outsideChangedPixels === 0 && outsideMaxDelta === 0;
  return Object.freeze({
    ok,
    canonicalRegionSha256: canonicalRegion.sha256,
    documentWidth: docWidth,
    documentHeight: docHeight,
    editableAreaPixels: canonicalRegion.editablePixels,
    insideChangedPixels,
    outsideChangedPixels,
    outsideMaxDelta,
    summarySentence: ok ? PIXEL_LOCK_COPY.zeroOutsideSentence : null,
    ...(ok ? {} : { reason: PIXEL_LOCK_COPY.keepOutsideViolation }),
  });
}

/**
 * Streaming strip wrapper over `verifyDocumentPixelsAgainstCanonicalRegion` so 12 MP+ and 48 MP
 * documents are verified against the exact before/after document pixels without full-frame copies.
 */
export async function verifyDocumentStripsAgainstCanonicalRegion(input: Readonly<{
  canonicalRegion: CanonicalApprovedRegion;
  rect: AreaEditRect;
  committedLayerRgba: Uint8Array;
  form: 'overlay' | 'replacement';
  readBeforeStrip: (stripRect: AreaEditRect) => Promise<Uint8Array>;
  verifyStrip?: typeof verifyDocumentPixelsAgainstCanonicalRegion;
  stripRows?: number;
  signal?: AbortSignal;
}>): Promise<CanonicalRegionDocumentVerdict | null> {
  const { canonicalRegion, rect, committedLayerRgba, form, readBeforeStrip, signal } = input;
  const verifyStrip = input.verifyStrip ?? verifyDocumentPixelsAgainstCanonicalRegion;
  const stripRows = Math.max(16, Math.min(512, input.stripRows ?? 256));
  if (committedLayerRgba.byteLength !== rect.width * rect.height * 4) {
    return Object.freeze({
      ok: false,
      canonicalRegionSha256: canonicalRegion.sha256,
      documentWidth: canonicalRegion.width,
      documentHeight: canonicalRegion.height,
      editableAreaPixels: canonicalRegion.editablePixels,
      insideChangedPixels: 0,
      outsideChangedPixels: 1,
      outsideMaxDelta: 255,
      summarySentence: null,
      reason: PIXEL_LOCK_COPY.keepOutsideViolation,
    });
  }
  let insideChangedPixels = 0;
  let outsideChangedPixels = 0;
  let outsideMaxDelta = 0;
  for (let localY = 0; localY < rect.height; localY += stripRows) {
    if (signal?.aborted) return null;
    const stripHeight = Math.min(stripRows, rect.height - localY);
    const stripRect: AreaEditRect = { x: rect.x, y: rect.y + localY, width: rect.width, height: stripHeight };
    const beforeStrip = await readBeforeStrip(stripRect);
    if (signal?.aborted) return null;
    const byteStart = localY * rect.width * 4;
    const byteEnd = byteStart + rect.width * stripHeight * 4;
    const committedStrip = committedLayerRgba.subarray(byteStart, byteEnd);
    const afterStrip = form === 'overlay'
      ? compositeOverlayOntoBeforeRgba(beforeStrip, committedStrip)
      : committedStrip;
    const stripVerdict = verifyStrip({
      beforeDocumentRgba: beforeStrip,
      afterDocumentRgba: afterStrip,
      canonicalRegion,
      rect: stripRect,
      committedOverlayRgba: form === 'overlay' ? committedStrip : null,
    });
    insideChangedPixels += stripVerdict.insideChangedPixels;
    outsideChangedPixels += stripVerdict.outsideChangedPixels;
    if (stripVerdict.outsideMaxDelta > outsideMaxDelta) outsideMaxDelta = stripVerdict.outsideMaxDelta;
    if (!stripVerdict.ok) {
      return Object.freeze({
        ok: false,
        canonicalRegionSha256: canonicalRegion.sha256,
        documentWidth: canonicalRegion.width,
        documentHeight: canonicalRegion.height,
        editableAreaPixels: canonicalRegion.editablePixels,
        insideChangedPixels,
        outsideChangedPixels,
        outsideMaxDelta,
        summarySentence: null,
        reason: stripVerdict.reason ?? PIXEL_LOCK_COPY.keepOutsideViolation,
      });
    }
  }
  const ok = canonicalRegion.editablePixels > 0 && outsideChangedPixels === 0 && outsideMaxDelta === 0;
  return Object.freeze({
    ok,
    canonicalRegionSha256: canonicalRegion.sha256,
    documentWidth: canonicalRegion.width,
    documentHeight: canonicalRegion.height,
    editableAreaPixels: canonicalRegion.editablePixels,
    insideChangedPixels,
    outsideChangedPixels,
    outsideMaxDelta,
    summarySentence: ok ? PIXEL_LOCK_COPY.zeroOutsideSentence : null,
    ...(ok ? {} : { reason: PIXEL_LOCK_COPY.keepOutsideViolation }),
  });
}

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

export const REGISTRATION_MAX_SHIFT_PX = 1;
export const REGISTRATION_BAND_OUTER_PX = 14;
export const REGISTRATION_BAND_CLEAN_INNER_PX = 3;
export const REGISTRATION_BAND_EXTENDED_OUTER_PX = 64;
export const REGISTRATION_MIN_TEXTURE_GRADIENT = 12;
export const REGISTRATION_FEATURE_GRADIENT = 24;
export const REGISTRATION_MIN_TEXTURED_PIXELS = 16;
export const REGISTRATION_MAX_MEAN_RESIDUAL = 14;
export const REGISTRATION_MAX_TEXTURED_RESIDUAL = 18;
export const REGISTRATION_PIXEL_ERROR_THRESHOLD = 28;
export const REGISTRATION_MAX_TEXTURED_HIGH_ERROR_FRACTION = 0.25;

export interface MaskRegistrationAlignment {
  readonly ok: boolean;
  readonly pixels: Uint8Array;
  readonly shiftX: number;
  readonly shiftY: number;
  readonly reRegistered: boolean;
  readonly flatBand: boolean;
  readonly bandMeanResidual: number;
  readonly texturedMeanResidual: number;
  readonly reason: 'misaligned' | null;
  readonly message: string | null;
}

/**
 * Checks whether a candidate lines up with `sourceRgba` in a band just outside the canonical mask,
 * where the model was told to change nothing.
 *
 * Rules:
 * - Evaluates at most an integer shift of ±1 px in x and y (never warps).
 * - A flat exterior band (insufficient outside-to-outside texture to judge alignment) permits NO shift
 *   (identity `(0, 0)` only).
 * - If the post-shift band residual still exceeds the stated tolerance (larger shift, rotation, scale),
 *   rejects the candidate with `"The result did not line up with your photo."`.
 */
export function alignCandidateToSourceOutsideMask(
  sourceRgba: Uint8Array,
  rawCandidateRgba: Uint8Array,
  mask: Uint8Array,
  width: number,
  height: number,
  maxShiftPx = REGISTRATION_MAX_SHIFT_PX,
): MaskRegistrationAlignment {
  const count = width * height;
  const isRgba = mask.length === count * 4;
  const effectiveMaxShift = Math.min(REGISTRATION_MAX_SHIFT_PX, Math.max(0, Math.trunc(maxShiftPx)));
  const identityOk = (flatBand: boolean, bandMeanResidual = 0, texturedMeanResidual = 0): MaskRegistrationAlignment =>
    Object.freeze({
      ok: true,
      pixels: rawCandidateRgba,
      shiftX: 0,
      shiftY: 0,
      reRegistered: false,
      flatBand,
      bandMeanResidual,
      texturedMeanResidual,
      reason: null,
      message: null,
    });
  const rejectMisaligned = (flatBand: boolean, bandMeanResidual: number, texturedMeanResidual: number): MaskRegistrationAlignment =>
    Object.freeze({
      ok: false,
      pixels: rawCandidateRgba,
      shiftX: 0,
      shiftY: 0,
      reRegistered: false,
      flatBand,
      bandMeanResidual,
      texturedMeanResidual,
      reason: 'misaligned' as const,
      message: PIXEL_LOCK_COPY.misalignedCandidate,
    });

  if (
    !Number.isSafeInteger(width)
    || !Number.isSafeInteger(height)
    || width <= 2
    || height <= 2
    || sourceRgba.length !== count * 4
    || rawCandidateRgba.length !== count * 4
    || (!isRgba && mask.length !== count)
  ) {
    return identityOk(true);
  }

  // Two-pass Chebyshev distance outside the mask, capped at REGISTRATION_BAND_EXTENDED_OUTER_PX + 1.
  const inf = REGISTRATION_BAND_EXTENDED_OUTER_PX + 1;
  const dist = new Uint8Array(count);
  for (let i = 0; i < count; i += 1) {
    dist[i] = maskAlphaAt(mask, i, isRgba) > 0 ? 0 : inf;
  }
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      let d = dist[row + x]!;
      if (d === 0) continue;
      if (x > 0 && dist[row + x - 1]! + 1 < d) d = dist[row + x - 1]! + 1;
      if (y > 0) {
        const up = row - width + x;
        if (dist[up]! + 1 < d) d = dist[up]! + 1;
        if (x > 0 && dist[up - 1]! + 1 < d) d = dist[up - 1]! + 1;
        if (x + 1 < width && dist[up + 1]! + 1 < d) d = dist[up + 1]! + 1;
      }
      dist[row + x] = d;
    }
  }
  for (let y = height - 1; y >= 0; y -= 1) {
    const row = y * width;
    for (let x = width - 1; x >= 0; x -= 1) {
      let d = dist[row + x]!;
      if (d === 0) continue;
      if (x + 1 < width && dist[row + x + 1]! + 1 < d) d = dist[row + x + 1]! + 1;
      if (y + 1 < height) {
        const dn = row + width + x;
        if (dist[dn]! + 1 < d) d = dist[dn]! + 1;
        if (x > 0 && dist[dn - 1]! + 1 < d) d = dist[dn - 1]! + 1;
        if (x + 1 < width && dist[dn + 1]! + 1 < d) d = dist[dn + 1]! + 1;
      }
      dist[row + x] = d;
    }
  }

  // Prefer exterior structure outside the 2-px boundary bleed collar (d in [3, 14], expanding to
  // d in [3, 64] or all d >= 3 when a flat studio backdrop has landmarks further away) so 1-2 px
  // recolor/resampling bleed at the mask silhouette never triggers a false misalignment. Fall back
  // to d in [1, 14] when no clean exterior texture exists so isolated near-boundary markers on flat
  // exteriors still enforce alignment.
  const cleanNearBand: number[] = [];
  const cleanNearTextured: number[] = [];
  let cleanNearMaxGrad = 0;
  const cleanMidBand: number[] = [];
  const cleanMidTextured: number[] = [];
  let cleanMidMaxGrad = 0;
  const cleanOuter6Band: number[] = [];
  const cleanOuter6Textured: number[] = [];
  const cleanFarBand: number[] = [];
  const cleanFarTextured: number[] = [];
  let cleanFarMaxGrad = 0;
  const nearBand: number[] = [];
  const nearTextured: number[] = [];
  let nearMaxGrad = 0;

  for (let y = 1; y < height - 1; y += 1) {
    const row = y * width;
    for (let x = 1; x < width - 1; x += 1) {
      const idx = row + x;
      const d = dist[idx]!;
      if (d < 1) continue;
      const off = idx * 4;
      if (sourceRgba[off + 3]! === 0) continue;
      const n0 = idx - 1;
      const n1 = idx + 1;
      const n2 = idx - width;
      const n3 = idx + width;

      if (d <= REGISTRATION_BAND_OUTER_PX) {
        nearBand.push(idx);
        let maxGrad = 0;
        if (dist[n0]! > 0 && sourceRgba[n0 * 4 + 3]! > 0) maxGrad = Math.max(maxGrad, maxRgbDelta(sourceRgba, off, sourceRgba, n0 * 4));
        if (dist[n1]! > 0 && sourceRgba[n1 * 4 + 3]! > 0) maxGrad = Math.max(maxGrad, maxRgbDelta(sourceRgba, off, sourceRgba, n1 * 4));
        if (dist[n2]! > 0 && sourceRgba[n2 * 4 + 3]! > 0) maxGrad = Math.max(maxGrad, maxRgbDelta(sourceRgba, off, sourceRgba, n2 * 4));
        if (dist[n3]! > 0 && sourceRgba[n3 * 4 + 3]! > 0) maxGrad = Math.max(maxGrad, maxRgbDelta(sourceRgba, off, sourceRgba, n3 * 4));
        if (maxGrad > nearMaxGrad) nearMaxGrad = maxGrad;
        if (maxGrad >= REGISTRATION_MIN_TEXTURE_GRADIENT) {
          nearTextured.push(idx);
        }
      }

      if (d >= REGISTRATION_BAND_CLEAN_INNER_PX) {
        // Measure gradients strictly between clean exterior pixels (d >= 3) so collar bleed never creates fake texture.
        let cleanGrad = 0;
        if (dist[n0]! >= REGISTRATION_BAND_CLEAN_INNER_PX && sourceRgba[n0 * 4 + 3]! > 0) cleanGrad = Math.max(cleanGrad, maxRgbDelta(sourceRgba, off, sourceRgba, n0 * 4));
        if (dist[n1]! >= REGISTRATION_BAND_CLEAN_INNER_PX && sourceRgba[n1 * 4 + 3]! > 0) cleanGrad = Math.max(cleanGrad, maxRgbDelta(sourceRgba, off, sourceRgba, n1 * 4));
        if (dist[n2]! >= REGISTRATION_BAND_CLEAN_INNER_PX && sourceRgba[n2 * 4 + 3]! > 0) cleanGrad = Math.max(cleanGrad, maxRgbDelta(sourceRgba, off, sourceRgba, n2 * 4));
        if (dist[n3]! >= REGISTRATION_BAND_CLEAN_INNER_PX && sourceRgba[n3 * 4 + 3]! > 0) cleanGrad = Math.max(cleanGrad, maxRgbDelta(sourceRgba, off, sourceRgba, n3 * 4));
        if (d <= REGISTRATION_BAND_OUTER_PX) {
          cleanNearBand.push(idx);
          if (cleanGrad > cleanNearMaxGrad) cleanNearMaxGrad = cleanGrad;
          if (cleanGrad >= REGISTRATION_MIN_TEXTURE_GRADIENT) cleanNearTextured.push(idx);
        } else if (d <= REGISTRATION_BAND_EXTENDED_OUTER_PX) {
          cleanMidBand.push(idx);
          if (cleanGrad > cleanMidMaxGrad) cleanMidMaxGrad = cleanGrad;
          if (cleanGrad >= REGISTRATION_MIN_TEXTURE_GRADIENT) cleanMidTextured.push(idx);
        } else {
          cleanFarBand.push(idx);
          if (cleanGrad > cleanFarMaxGrad) cleanFarMaxGrad = cleanGrad;
          if (cleanGrad >= REGISTRATION_MIN_TEXTURE_GRADIENT) cleanFarTextured.push(idx);
        }
        if (d >= 6 && d <= REGISTRATION_BAND_EXTENDED_OUTER_PX) {
          cleanOuter6Band.push(idx);
          if (cleanGrad >= REGISTRATION_MIN_TEXTURE_GRADIENT) cleanOuter6Textured.push(idx);
        }
      }
    }
  }

  let bandIndices: number[];
  let texturedIndices: number[];
  let bandMaxGrad: number;
  let usedCleanNear = false;
  if (cleanNearBand.length >= 8 && cleanNearTextured.length >= REGISTRATION_MIN_TEXTURED_PIXELS) {
    bandIndices = cleanNearBand;
    texturedIndices = cleanNearTextured;
    bandMaxGrad = cleanNearMaxGrad;
    usedCleanNear = true;
  } else if (
    cleanNearBand.length + cleanMidBand.length >= 8
    && cleanNearTextured.length + cleanMidTextured.length >= REGISTRATION_MIN_TEXTURED_PIXELS
  ) {
    bandIndices = cleanNearBand.concat(cleanMidBand);
    texturedIndices = cleanNearTextured.concat(cleanMidTextured);
    bandMaxGrad = Math.max(cleanNearMaxGrad, cleanMidMaxGrad);
  } else if (
    cleanNearBand.length + cleanMidBand.length + cleanFarBand.length >= 8
    && cleanNearTextured.length + cleanMidTextured.length + cleanFarTextured.length >= REGISTRATION_MIN_TEXTURED_PIXELS
  ) {
    bandIndices = cleanNearBand.concat(cleanMidBand, cleanFarBand);
    texturedIndices = cleanNearTextured.concat(cleanMidTextured, cleanFarTextured);
    bandMaxGrad = Math.max(cleanNearMaxGrad, cleanMidMaxGrad, cleanFarMaxGrad);
  } else {
    bandIndices = nearBand;
    texturedIndices = nearTextured;
    bandMaxGrad = nearMaxGrad;
  }

  if (bandIndices.length < 8) {
    return identityOk(true);
  }

  const measureShift = (dx: number, dy: number) => {
    const shiftOffset = dy * width + dx;
    let bandL1Sum = 0;
    for (let i = 0; i < bandIndices.length; i += 1) {
      const sOff = bandIndices[i]! * 4;
      const cOff = (bandIndices[i]! + shiftOffset) * 4;
      bandL1Sum += Math.abs(rawCandidateRgba[cOff]! - sourceRgba[sOff]!)
        + Math.abs(rawCandidateRgba[cOff + 1]! - sourceRgba[sOff + 1]!)
        + Math.abs(rawCandidateRgba[cOff + 2]! - sourceRgba[sOff + 2]!);
    }
    const bandMean = bandL1Sum / (bandIndices.length * 3);

    if (texturedIndices.length === 0) {
      return { bandMean, texturedMean: 0, texturedHighFrac: 0 };
    }
    let texL1Sum = 0;
    let texHighCount = 0;
    for (let i = 0; i < texturedIndices.length; i += 1) {
      const sOff = texturedIndices[i]! * 4;
      const cOff = (texturedIndices[i]! + shiftOffset) * 4;
      const dr = Math.abs(rawCandidateRgba[cOff]! - sourceRgba[sOff]!);
      const dg = Math.abs(rawCandidateRgba[cOff + 1]! - sourceRgba[sOff + 1]!);
      const db = Math.abs(rawCandidateRgba[cOff + 2]! - sourceRgba[sOff + 2]!);
      texL1Sum += dr + dg + db;
      if (Math.max(dr, dg, db) >= REGISTRATION_PIXEL_ERROR_THRESHOLD) {
        texHighCount += 1;
      }
    }
    return {
      bandMean,
      texturedMean: texL1Sum / (texturedIndices.length * 3),
      texturedHighFrac: texHighCount / texturedIndices.length,
    };
  };

  const zero = measureShift(0, 0);

  // Flat exterior band: no texture and no isolated feature above noise to judge geometric alignment -> identity only, NO shift permitted.
  const hasFeatureAboveNoise = texturedIndices.length > 0 && bandMaxGrad >= REGISTRATION_FEATURE_GRADIENT;
  if (texturedIndices.length < REGISTRATION_MIN_TEXTURED_PIXELS && !hasFeatureAboveNoise) {
    return identityOk(true, zero.bandMean, 0);
  }

  let bestDx = 0;
  let bestDy = 0;
  let best = zero;
  let bestScore = zero.bandMean + zero.texturedMean;

  if (effectiveMaxShift >= 1) {
    for (let dy = -effectiveMaxShift; dy <= effectiveMaxShift; dy += 1) {
      for (let dx = -effectiveMaxShift; dx <= effectiveMaxShift; dx += 1) {
        if (dx === 0 && dy === 0) continue;
        const m = measureShift(dx, dy);
        const score = m.bandMean + m.texturedMean;
        if (score < bestScore) {
          bestScore = score;
          bestDx = dx;
          bestDy = dy;
          best = m;
        }
      }
    }
  }

  // Only adopt a non-zero ±1 px shift when it meaningfully improves a genuinely misaligned textured band.
  const zeroScore = zero.bandMean + zero.texturedMean;
  const adoptsShift = (bestDx !== 0 || bestDy !== 0)
    && zero.texturedMean > 2
    && bestScore < zeroScore * 0.75;
  const chosenDx = adoptsShift ? bestDx : 0;
  const chosenDy = adoptsShift ? bestDy : 0;
  const chosen = adoptsShift ? best : zero;

  if (
    chosen.bandMean > REGISTRATION_MAX_MEAN_RESIDUAL
    || chosen.texturedMean > REGISTRATION_MAX_TEXTURED_RESIDUAL
    || chosen.texturedHighFrac > REGISTRATION_MAX_TEXTURED_HIGH_ERROR_FRACTION
  ) {
    // A localized spill right next to the mask (d in [3, 5], e.g. an adjacent erased tagline) can
    // fail the narrow d in [3, 14] ribbon even when the surrounding exterior is geometrically locked.
    // Any global shift, rotation or scale error degrades d in [6, 64] at least as strongly, so accept
    // identity only when d in [6, 64] has substantial texture and tight zero-shift residual.
    if (usedCleanNear && cleanOuter6Band.length >= 64 && cleanOuter6Textured.length >= 64) {
      let oBandSum = 0;
      for (let i = 0; i < cleanOuter6Band.length; i += 1) {
        const off = cleanOuter6Band[i]! * 4;
        oBandSum += Math.abs(rawCandidateRgba[off]! - sourceRgba[off]!)
          + Math.abs(rawCandidateRgba[off + 1]! - sourceRgba[off + 1]!)
          + Math.abs(rawCandidateRgba[off + 2]! - sourceRgba[off + 2]!);
      }
      const oBandMean = oBandSum / (cleanOuter6Band.length * 3);
      let oTexSum = 0;
      let oTexHigh = 0;
      for (let i = 0; i < cleanOuter6Textured.length; i += 1) {
        const off = cleanOuter6Textured[i]! * 4;
        const dr = Math.abs(rawCandidateRgba[off]! - sourceRgba[off]!);
        const dg = Math.abs(rawCandidateRgba[off + 1]! - sourceRgba[off + 1]!);
        const db = Math.abs(rawCandidateRgba[off + 2]! - sourceRgba[off + 2]!);
        oTexSum += dr + dg + db;
        if (Math.max(dr, dg, db) >= REGISTRATION_PIXEL_ERROR_THRESHOLD) oTexHigh += 1;
      }
      const oTexMean = oTexSum / (cleanOuter6Textured.length * 3);
      const oTexHighFrac = oTexHigh / cleanOuter6Textured.length;
      if (oBandMean <= 8 && oTexMean <= 10 && oTexHighFrac <= 0.1) {
        return identityOk(false, oBandMean, oTexMean);
      }
    }
    return rejectMisaligned(false, chosen.bandMean, chosen.texturedMean);
  }

  if (chosenDx === 0 && chosenDy === 0) {
    return identityOk(false, chosen.bandMean, chosen.texturedMean);
  }

  const shifted = new Uint8Array(rawCandidateRgba.length);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.max(0, Math.min(height - 1, y + chosenDy));
    const dstRow = y * width;
    const srcRow = sy * width;
    for (let x = 0; x < width; x += 1) {
      const sx = Math.max(0, Math.min(width - 1, x + chosenDx));
      const dOff = (dstRow + x) * 4;
      const sOff = (srcRow + sx) * 4;
      shifted[dOff] = rawCandidateRgba[sOff]!;
      shifted[dOff + 1] = rawCandidateRgba[sOff + 1]!;
      shifted[dOff + 2] = rawCandidateRgba[sOff + 2]!;
      shifted[dOff + 3] = rawCandidateRgba[sOff + 3]!;
    }
  }
  return Object.freeze({
    ok: true,
    pixels: shifted,
    shiftX: chosenDx,
    shiftY: chosenDy,
    reRegistered: true,
    flatBand: false,
    bandMeanResidual: chosen.bandMean,
    texturedMeanResidual: chosen.texturedMean,
    reason: null,
    message: null,
  });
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
  featherRadius = 0,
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

        // A linear-light blend can hide a large darkening in its first step. Measure through the blend.
        let innerOff = inOff;
        for (let step = 1; step <= featherRadius; step++) {
          const ix = x - dx * step, iy = y - dy * step;
          if (ix < 0 || iy < 0 || ix >= width || iy >= height) break;
          const index = iy * width + ix;
          if (!maskAlphaAt(mask, index, isRgba) || !sourceRgba[index * 4 + 3]) break;
          innerOff = index * 4;
        }
        const rawSeam = maxRgbDelta(rawCandidateRgba, innerOff, rawCandidateRgba, outOff);
        const srcSeam = maxRgbDelta(sourceRgba, innerOff, sourceRgba, outOff);
        const compSeam = maxRgbDelta(composited, innerOff, composited, outOff);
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

const PIXEL_LOCK_LINEAR_BUCKETS = 4096;
let cachedSrgb8ToLinear: Float64Array | null = null;
let cachedLinearToSrgb8: Uint8Array | null = null;

function getPixelLockSrgb8ToLinear(): Float64Array {
  if (!cachedSrgb8ToLinear) {
    cachedSrgb8ToLinear = Float64Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
  }
  return cachedSrgb8ToLinear;
}

function pixelLockLinearToSrgb8(linear: number): number {
  if (!cachedLinearToSrgb8) {
    cachedLinearToSrgb8 = Uint8Array.from({ length: PIXEL_LOCK_LINEAR_BUCKETS + 1 }, (_, index) =>
      Math.round(Math.min(1, Math.max(0, linearToSrgbChannel(index / PIXEL_LOCK_LINEAR_BUCKETS))) * 255),
    );
  }
  const clamped = Math.min(1, Math.max(0, linear));
  return cachedLinearToSrgb8[Math.round(clamped * PIXEL_LOCK_LINEAR_BUCKETS)]!;
}

/**
 * Composites `rawCandidateRgba` onto `sourceRgba` strictly inside `mask` with a linear-light
 * raised-cosine inward-only feather, restoring every outside-mask pixel bit-identically to
 * `sourceRgba` and asserting `outsideFeatherMaxDelta === 0`.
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
  const srgb8ToLinear = getPixelLockSrgb8ToLinear();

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
    // Raised-cosine curve smooths the inward seam in linear light while preserving weight 0 outside the mask.
    const blend = w >= 1 ? 1 : 0.5 - 0.5 * Math.cos(Math.PI * w);
    let changed = false;
    for (let c = 0; c < 3; c += 1) {
      const src = sourceRgba[off + c]!;
      const cand = rawCandidateRgba[off + c]!;
      let next: number;
      if (src === cand) {
        next = src;
      } else if (blend >= 1) {
        next = cand;
      } else {
        const linSrc = srgb8ToLinear[src]!;
        const linCand = srgb8ToLinear[cand]!;
        next = pixelLockLinearToSrgb8(linSrc + blend * (linCand - linSrc));
      }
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
  | Readonly<{ ok: false; reason: 'boundary-spill-rejected' | 'misaligned-candidate' | 'outside-violation' | 'invalid-pixels'; message: string }>;

/**
 * Enforces outside-band registration, boundary-spill rejection, 2 px inward feathered compositing,
 * and bit-exact outside-mask verification on an image-service candidate before it can be offered.
 * When `mutate` is false (e.g. a digest-bound worker output), verifies `outsideFeatherMaxDelta === 0` without re-encoding.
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
    ? { ok: true as const, pixels: candidateBytes, shiftX: 0, shiftY: 0, reRegistered: false, flatBand: false, bandMeanResidual: 0, texturedMeanResidual: 0, reason: null, message: null }
    : alignCandidateToSourceOutsideMask(sourceBytes, candidateBytes, maskBytes, source.width, source.height);
  if (!aligned.ok) {
    return { ok: false, reason: 'misaligned-candidate', message: aligned.message ?? PIXEL_LOCK_COPY.misalignedCandidate };
  }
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

  const { alpha8, editablePixels } = toCanonicalAlpha8(mask, width, height);
  const verdict = verifyDocumentPixelsAgainstCanonicalRegion({
    beforeDocumentRgba: sourceRgba,
    afterDocumentRgba: candidateRgba,
    canonicalRegion: {
      width,
      height,
      alpha8,
      sha256: '0'.repeat(64),
      editablePixels,
    },
  });
  if (!verdict.ok || verdict.summarySentence === null) {
    return null;
  }

  return Object.freeze({
    changedAreaMaskAlpha8Base64: encodeAlpha8Base64(alpha8),
    width,
    height,
    inwardFeatherPx,
    outsideAreaMaxDelta: 0,
    outsideAreaChangedPixels: 0,
    insideAreaChangedPixels: verdict.insideChangedPixels,
    editableAreaPixels: verdict.editableAreaPixels,
    summarySentence: verdict.summarySentence,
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
 * - After Keep (`options.kept === true`): locked sentence comes ONLY from the shared Keep verifier's verdict
 *   (`keepVerdict.ok && keepVerdict.outsideChangedPixels === 0 && keepVerdict.outsideMaxDelta === 0 && keepVerdict.summarySentence !== null`).
 * - Before Keep: locked sentence may be shown ONLY when computed against the canonical region at full
 *   document resolution (dimensions match both `documentDimensions` and `canonicalRegion`, when present).
 *   Working-resolution checks say nothing about outside pixels before Keep.
 * - User-clicked whole-photo authorization (`editScope.kind === 'whole-photo' && grantedBy === 'user-click'`)
 *   -> "The whole photo was open to change — your choice"
 * - Otherwise null (never emits either sentence when unverified).
 */
export function generalImageResultScopeSentence(
  candidate: Readonly<{ pixelLock?: GeneralImagePixelLockSummary; editScope?: GeneralImageEditScope }> | null | undefined,
  options?: Readonly<{
    kept?: boolean;
    keepVerdict?: CanonicalRegionDocumentVerdict | null;
    documentDimensions?: Readonly<{ width: number; height: number }> | null;
    canonicalRegion?: Pick<CanonicalApprovedRegion, 'width' | 'height'> | null;
  }>,
): GeneralImageResultScopeSentence | null {
  if (!candidate) return null;
  const verdict = options?.keepVerdict ?? null;
  if (verdict) {
    if (
      verdict.ok
      && verdict.outsideChangedPixels === 0
      && verdict.outsideMaxDelta === 0
      && verdict.editableAreaPixels > 0
      && verdict.summarySentence !== null
    ) {
      return Object.freeze({ kind: 'locked', text: verdict.summarySentence });
    }
    // A failed Keep verdict never falls back to a pre-Keep summary.
    return null;
  }
  if (!options?.kept) {
    const lock = candidate.pixelLock;
    const matchesDoc = !options?.documentDimensions
      || (lock?.width === options.documentDimensions.width && lock?.height === options.documentDimensions.height);
    const matchesCanonical = !options?.canonicalRegion
      || (lock?.width === options.canonicalRegion.width && lock?.height === options.canonicalRegion.height);
    if (
      lock
      && matchesDoc
      && matchesCanonical
      && lock.outsideAreaChangedPixels === 0
      && lock.outsideAreaMaxDelta === 0
      && lock.editableAreaPixels > 0
    ) {
      return Object.freeze({ kind: 'locked', text: lock.summarySentence });
    }
  }
  if (candidate.editScope?.kind === 'whole-photo' && candidate.editScope.grantedBy === 'user-click') {
    return Object.freeze({ kind: 'whole-photo', text: PIXEL_LOCK_COPY.wholePhotoChoiceSentence });
  }
  return null;
}
