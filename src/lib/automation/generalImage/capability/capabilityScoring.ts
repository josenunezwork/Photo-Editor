/**
 * Pure, deterministic scoring, field projection, near-duplicate screening, family splitting, and
 * raster-downsampling helpers for `project-capability-v1` authoring and proof verification.
 *
 * Supports all three capability task kinds (`mask`, `measure`, `verdict`) with fixed named
 * threshold constants for mask evaluation (`coverRequired`, `clearRequired`, `iou`,
 * `maxEmptyFalsePositiveFraction`, `maxExtraOutsideCoverRatio`). Thresholds looser than the
 * exported defaults are refused unless an explicit named policy is supplied. Positive mask examples
 * must carry either a non-empty reference mask (IoU floor applies) or both cover-required and
 * clear-required boxes (with extra mask area outside cover boxes capped).
 *
 * Fail direction: wrong-size masks, non-binary exclusion masks, out-of-bounds or degenerate boxes,
 * positives without required coverage/clear regions, looser-than-default thresholds without a named
 * policy, non-finite measurements, or missing expectations always score as `{ passed: false }` or
 * return `null` fail-closed.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityAuthoring.ts` and
 * `capabilityProof.ts` call these helpers during authoring, held-out verification, and proof
 * re-verification.
 */
import { hasPortableCredentialOrToken } from '@/lib/automation/core/planningGoalSafety';

import {
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_VERDICT_REASONS,
  maxChangedFractionForOutputKind,
  type CapabilityMeasurementSpec,
  type CapabilityRegionBound,
  type CapabilityValidatedResult,
} from './capabilityProtocol';

/** Minimum fraction of required-cover pixels that a candidate mask must cover (`>= 85%`). */
// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Thresholds and answer shapes — Named pass bars, the threshold policy and expected-answer and score types.
//   2. Projection of untrusted task fields — Copies declared fields only from caller objects.
//   3. Threshold policy — Decides whether thresholds are at least as strict as the defaults.
//   4. Mask scoring — Cover, clear, protected, near-cover and overlap scoring for masks.
//   5. Result scoring entry — Scores a validated mask, measurement or verdict against its expected answer.
//   6. Thumbnails and look-alike families — Sample thumbnails, shifted correlation and family clustering.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Thresholds and answer shapes ────────────────────────────────────────

export const CAPABILITY_MASK_MIN_COVER_REQUIRED = 0.85;

/** Minimum fraction of required-clear pixels that a candidate mask must leave unmasked (`>= 98%`). */
export const CAPABILITY_MASK_MIN_CLEAR_REQUIRED = 0.98;

/** Maximum allowed leak fraction inside required-clear regions (`1 - CAPABILITY_MASK_MIN_CLEAR_REQUIRED`). */
export const CAPABILITY_MASK_MAX_CLEAR_LEAK = 0.02;

/** Minimum Intersection-over-Union required when scoring against a non-empty pixel reference mask. */
export const CAPABILITY_MASK_MIN_IOU = 0.70;

/** Maximum allowed false-positive pixel fraction when a negative-control photo expects an empty mask. */
export const CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION = 0.001;

/**
 * Maximum ratio of masked pixels outside `mustCoverBoxes` relative to the total cover-box area
 * (`1.0` means extra masked pixels outside cover boxes must be `<=` the cover area).
 */
export const CAPABILITY_MASK_MAX_EXTRA_OUTSIDE_COVER_RATIO = 1.0;

/**
 * Spatial margin (px) added on all four sides of `mustCoverBoxes` when a mask task declares
 * `maskMustStayNearCover: true`. Any masked pixel outside the grown union fails the photo.
 */
export const CAPABILITY_MASK_NEAR_COVER_MARGIN_PX = 24;

/** Maximum RGB channel difference from local border background defining non-background ink in a rough cover box. */
export const CAPABILITY_BOX_INK_BG_DIFF_THRESHOLD = 16;

/** Minimum non-background ink pixels required inside a cover box in `'non-background-ink'` mode. */
export const CAPABILITY_BOX_INK_MIN_PIXELS = 8;

/** Morphological dilation slack (px) granted around cover-box ink in `'non-background-ink'` mode. */
export const CAPABILITY_BOX_INK_SLACK_DILATE_PX = 2;

export type CapabilityMaskBoxTargetMode = 'full-box' | 'non-background-ink';

/** Minimum number of held-out photos (and minimum distinct non-look-alike held-out photos) required for a proof. */
export const CAPABILITY_MIN_HELD_OUT_PHOTOS = 3;

/** Edge size (px) of the deterministic grayscale thumbnail used for near-duplicate screening and family clustering. */
export const CAPABILITY_NEAR_DUPLICATE_THUMB_EDGE = 96;

/** Grayscale Pearson correlation cutoff (`>= 0.90` on 96 x 96 thumbnails) marking a held-out photo as a look-alike. */
export const CAPABILITY_NEAR_DUPLICATE_CORRELATION = 0.90;

/** Bounded translation search radius (thumbnail px) applied before the near-duplicate cutoff (`±3` on 96 x 96). */
export const CAPABILITY_NEAR_DUPLICATE_SHIFT_PX = 3;

export interface CapabilityMaskThresholds {
  readonly minCoverRequired: number;
  readonly minClearRequired: number;
  readonly minIoU: number;
  readonly maxEmptyFalsePositiveFraction: number;
  readonly maxExtraOutsideCoverRatio: number;
}

export const CAPABILITY_MASK_DEFAULT_THRESHOLDS: CapabilityMaskThresholds = Object.freeze({
  minCoverRequired: CAPABILITY_MASK_MIN_COVER_REQUIRED,
  minClearRequired: CAPABILITY_MASK_MIN_CLEAR_REQUIRED,
  minIoU: CAPABILITY_MASK_MIN_IOU,
  maxEmptyFalsePositiveFraction: CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION,
  maxExtraOutsideCoverRatio: CAPABILITY_MASK_MAX_EXTRA_OUTSIDE_COVER_RATIO,
});

/** Explicit named threshold policy required whenever any mask threshold is looser than the exported default. */
export interface CapabilityThresholdPolicy {
  readonly name: string;
  readonly overrides: Partial<CapabilityMaskThresholds>;
}

export interface ResolvedMaskThresholdPolicy {
  readonly policyName: string | null;
  readonly thresholds: CapabilityMaskThresholds;
}

export interface CapabilityMaskBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface CapabilityMaskExpectedAnswer {
  readonly kind: 'mask';
  /** Optional pixel-level reference mask (`width * height`, non-zero = must cover, zero = must stay clear). */
  readonly referenceMask?: Uint8Array;
  /** Optional rectangular boxes whose pixels must be covered by the mask. */
  readonly mustCoverBoxes?: readonly CapabilityMaskBox[];
  /** Optional rectangular boxes whose pixels must remain unmasked (`0`). */
  readonly mustStayClearBoxes?: readonly CapabilityMaskBox[];
  /**
   * Optional pixel-level protected mask (`width * height`, non-zero = strictly protected pixel).
   * Independent of cover/clear boxes: any masked pixel overlapping `protectedMask` fails the photo.
   */
  readonly protectedMask?: Uint8Array;
  /**
   * Optional rectangular boxes of strictly protected pixels.
   * Independent of cover/clear boxes: any masked pixel overlapping `protectedBoxes` fails the photo.
   */
  readonly protectedBoxes?: readonly CapabilityMaskBox[];
  /** Explicit negative-control shorthand requiring the entire frame to remain unmasked. */
  readonly expectEmpty?: boolean;
}

export interface CapabilityMeasureExpectedAnswer {
  readonly kind: 'measure';
  /** Inclusive lower bound for each output slot. */
  readonly min: readonly number[];
  /** Inclusive upper bound for each output slot. */
  readonly max: readonly number[];
}

export interface CapabilityVerdictExpectedAnswer {
  readonly kind: 'verdict';
  readonly pass: boolean;
  /** Optional set of accepted reason codes when `pass` is false (ignored when omitted). */
  readonly allowedReasonCodes?: readonly number[];
}

export type CapabilityExpectedAnswer =
  | CapabilityMaskExpectedAnswer
  | CapabilityMeasureExpectedAnswer
  | CapabilityVerdictExpectedAnswer;

export type CapabilityExpectedPolarity = 'positive' | 'negative' | 'neutral';

export interface MaskCoverScore {
  readonly coveredPixels: number;
  readonly requiredPixels: number;
  readonly fraction: number;
  readonly worstBoxFraction: number;
}

export interface MaskClearScore {
  readonly clearPixels: number;
  readonly requiredPixels: number;
  readonly leakedPixels: number;
  readonly fraction: number;
  readonly worstBoxFraction: number;
  readonly worstBoxLeakFraction: number;
}

export interface MaskIoUScore {
  readonly intersection: number;
  readonly union: number;
  readonly actualPixels: number;
  readonly referencePixels: number;
  readonly iou: number;
}

export interface CapabilityMaskScore {
  readonly kind: 'mask';
  readonly passed: boolean;
  readonly coverRequired: number;
  readonly clearRequired: number;
  readonly iou: number | null;
  readonly maskedPixels: number;
  readonly totalPixels: number;
  readonly failureReason: string | null;
}

export interface CapabilityMeasureScore {
  readonly kind: 'measure';
  readonly passed: boolean;
  readonly values: readonly number[];
  readonly maxError: number;
  readonly outOfRangeCount: number;
  readonly failureReason: string | null;
}

export interface CapabilityVerdictScore {
  readonly kind: 'verdict';
  readonly passed: boolean;
  readonly actualPass: boolean;
  readonly expectedPass: boolean;
  readonly reasonCode: number;
  readonly failureReason: string | null;
}

export type CapabilityPhotoScore =
  | CapabilityMaskScore
  | CapabilityMeasureScore
  | CapabilityVerdictScore;

export type CapabilityExpectedSummary =
  | {
      readonly kind: 'mask';
      readonly mode: 'reference-mask' | 'boxes' | 'empty';
      readonly referencePositivePixels: number;
      readonly mustCoverBoxes: readonly CapabilityMaskBox[];
      readonly mustStayClearBoxes: readonly CapabilityMaskBox[];
      readonly protectedPixels?: number;
      readonly protectedBoxes?: readonly CapabilityMaskBox[];
      readonly expectEmpty: boolean;
    }
  | {
      readonly kind: 'measure';
      readonly count: number;
      readonly min: readonly number[];
      readonly max: readonly number[];
    }
  | {
      readonly kind: 'verdict';
      readonly pass: boolean;
      readonly allowedReasonCodes: readonly number[];
    };

const OWN = Object.prototype.hasOwnProperty;

function normalizeNumber(value: number): number {
  return Object.is(value, -0) ? 0 : value;
}

/**
 * Copies any caller-supplied byte view (`Uint8Array`, Node `Buffer`, `Uint8Array` subarray,
 * `Uint8ClampedArray`, or `DataView`) into a brand-new plain `Uint8Array` backed by a private
 * `ArrayBuffer`. Avoids `.slice()`, which on Node `Buffer` returns an aliased view over the
 * caller's backing store.
 */
export function copyByteInput(input: unknown): Uint8Array | null {
  if (!ArrayBuffer.isView(input)) return null;
  if (input instanceof Uint8Array) {
    try {
      return new Uint8Array(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    } catch {
      return null;
    }
  }
  if (input instanceof Uint8ClampedArray) {
    try {
      return new Uint8Array(new Uint8ClampedArray(input.buffer, input.byteOffset, input.byteLength));
    } catch {
      return null;
    }
  }
  if (input instanceof DataView) {
    try {
      return new Uint8Array(new Uint8Array(input.buffer, input.byteOffset, input.byteLength));
    } catch {
      return null;
    }
  }
  return null;
}

// ── 2. Projection of untrusted task fields ────────────────────────────────────────

/** Reads an own data property without ever invoking getters or walking prototypes. */
function readOwnData(obj: unknown, key: string): { readonly present: boolean; readonly value: unknown } {
  if (typeof obj !== 'object' || obj === null) {
    return { present: false, value: undefined };
  }
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return { present: false, value: undefined };
  if (!OWN.call(desc, 'value')) return { present: false, value: undefined };
  return { present: true, value: desc.value };
}

function readOwnNumber(obj: unknown, key: string): number | null {
  const prop = readOwnData(obj, key);
  if (!prop.present || typeof prop.value !== 'number' || !Number.isFinite(prop.value)) return null;
  return normalizeNumber(prop.value);
}

function readOwnOptionalNumber(obj: unknown, key: string): { readonly ok: boolean; readonly value: number | undefined } {
  if (typeof obj !== 'object' || obj === null) return { ok: false, value: undefined };
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc) return { ok: true, value: undefined };
  if (!OWN.call(desc, 'value')) return { ok: false, value: undefined };
  if (desc.value === undefined) return { ok: true, value: undefined };
  if (typeof desc.value !== 'number' || !Number.isFinite(desc.value)) return { ok: false, value: undefined };
  return { ok: true, value: normalizeNumber(desc.value) };
}

function readOwnString(obj: unknown, key: string): string | null {
  const prop = readOwnData(obj, key);
  if (!prop.present || typeof prop.value !== 'string') return null;
  return String(prop.value);
}

function readOwnNumberArray(arr: unknown, maxLen: number): readonly number[] | null {
  if (!Array.isArray(arr) || arr.length > maxLen) return null;
  const out: number[] = [];
  for (let i = 0; i < arr.length; i += 1) {
    const desc = Object.getOwnPropertyDescriptor(arr, String(i));
    if (!desc || !OWN.call(desc, 'value') || typeof desc.value !== 'number' || !Number.isFinite(desc.value)) {
      return null;
    }
    out.push(normalizeNumber(desc.value));
  }
  return Object.freeze(out);
}

function roundScore(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 1_000_000) / 1_000_000;
}

function validDimensions(width: number, height: number): boolean {
  return Number.isSafeInteger(width)
    && Number.isSafeInteger(height)
    && width >= 1
    && height >= 1
    && width <= CAPABILITY_HARD_CEILINGS.maxInputDimension
    && height <= CAPABILITY_HARD_CEILINGS.maxInputDimension
    && width * height <= CAPABILITY_HARD_CEILINGS.maxInputPixels;
}

/** Projects a box onto its four declared numeric fields, dropping extra properties and avoiding getters. */
export function projectMaskBox(box: unknown): CapabilityMaskBox | null {
  const x = readOwnNumber(box, 'x');
  const y = readOwnNumber(box, 'y');
  const width = readOwnNumber(box, 'width');
  const height = readOwnNumber(box, 'height');
  if (x === null || y === null || width === null || height === null) return null;
  return Object.freeze({ x, y, width, height });
}

/** Projects a region bound onto its declared primitive fields only. */
export function projectRegionBound(
  bound: unknown,
  outputKind: 'exclusion-mask' | 'subject-mask' = 'exclusion-mask',
): CapabilityRegionBound | null {
  const scope = readOwnString(bound, 'scope');
  const maxChangedFraction = readOwnNumber(bound, 'maxChangedFraction');
  const ceiling = maxChangedFractionForOutputKind(outputKind);
  if (
    (scope !== 'corners' && scope !== 'border-band' && scope !== 'exterior-only' && scope !== 'full-frame')
    || maxChangedFraction === null
    || maxChangedFraction < CAPABILITY_HARD_CEILINGS.minChangedFraction
    || maxChangedFraction > ceiling
  ) {
    return null;
  }
  return Object.freeze({ scope, maxChangedFraction });
}

/** Projects a measurement spec onto its three declared numeric fields only. */
export function projectMeasurementSpec(spec: unknown): CapabilityMeasurementSpec | null {
  const count = readOwnNumber(spec, 'count');
  const min = readOwnNumber(spec, 'min');
  const max = readOwnNumber(spec, 'max');
  if (
    count === null
    || !Number.isSafeInteger(count)
    || count < 1
    || count > CAPABILITY_HARD_CEILINGS.maxMeasurementCount
    || min === null
    || max === null
    || min < -CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude
    || max > CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude
    || min > max
  ) {
    return null;
  }
  return Object.freeze({ count, min, max });
}

export function isValidMaskBox(box: CapabilityMaskBox, width: number, height: number): boolean {
  const projected = projectMaskBox(box);
  if (!projected) return false;
  return Number.isSafeInteger(projected.x)
    && Number.isSafeInteger(projected.y)
    && Number.isSafeInteger(projected.width)
    && Number.isSafeInteger(projected.height)
    && projected.x >= 0
    && projected.y >= 0
    && projected.width >= 1
    && projected.height >= 1
    && projected.x + projected.width <= width
    && projected.y + projected.height <= height;
}

export function isValidThresholdPolicyName(value: unknown): value is string {
  return typeof value === 'string'
    && /^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/.test(value)
    && !hasPortableCredentialOrToken(value);
}

// ── 3. Threshold policy ────────────────────────────────────────

export function isMaskThresholdsAtLeastAsStrictAsDefault(thresholds: CapabilityMaskThresholds): boolean {
  return thresholds.minCoverRequired >= CAPABILITY_MASK_MIN_COVER_REQUIRED
    && thresholds.minClearRequired >= CAPABILITY_MASK_MIN_CLEAR_REQUIRED
    && thresholds.minIoU >= CAPABILITY_MASK_MIN_IOU
    && thresholds.maxEmptyFalsePositiveFraction <= CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION
    && thresholds.maxExtraOutsideCoverRatio <= CAPABILITY_MASK_MAX_EXTRA_OUTSIDE_COVER_RATIO;
}

export function projectMaskThresholds(input: unknown): CapabilityMaskThresholds | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const minCoverRequired = readOwnNumber(input, 'minCoverRequired');
  const minClearRequired = readOwnNumber(input, 'minClearRequired');
  const minIoU = readOwnNumber(input, 'minIoU');
  const maxEmptyFalsePositiveFraction = readOwnNumber(input, 'maxEmptyFalsePositiveFraction');
  const maxExtraOutsideCoverRatio = readOwnNumber(input, 'maxExtraOutsideCoverRatio');
  if (
    minCoverRequired === null || minCoverRequired < 0 || minCoverRequired > 1
    || minClearRequired === null || minClearRequired < 0 || minClearRequired > 1
    || minIoU === null || minIoU < 0 || minIoU > 1
    || maxEmptyFalsePositiveFraction === null
    || maxEmptyFalsePositiveFraction < 0
    || maxEmptyFalsePositiveFraction > 1
    || maxExtraOutsideCoverRatio === null
    || maxExtraOutsideCoverRatio < 0
    || maxExtraOutsideCoverRatio > 100
  ) {
    return null;
  }
  return Object.freeze({
    minCoverRequired,
    minClearRequired,
    minIoU,
    maxEmptyFalsePositiveFraction,
    maxExtraOutsideCoverRatio,
  });
}

function projectPartialMaskThresholds(overrides: unknown): CapabilityMaskThresholds | null {
  if (overrides === undefined) return CAPABILITY_MASK_DEFAULT_THRESHOLDS;
  if (typeof overrides !== 'object' || overrides === null || Array.isArray(overrides)) return null;
  const cov = readOwnOptionalNumber(overrides, 'minCoverRequired');
  const clr = readOwnOptionalNumber(overrides, 'minClearRequired');
  const iou = readOwnOptionalNumber(overrides, 'minIoU');
  const emp = readOwnOptionalNumber(overrides, 'maxEmptyFalsePositiveFraction');
  const ext = readOwnOptionalNumber(overrides, 'maxExtraOutsideCoverRatio');
  if (!cov.ok || !clr.ok || !iou.ok || !emp.ok || !ext.ok) return null;

  return projectMaskThresholds({
    minCoverRequired: cov.value ?? CAPABILITY_MASK_MIN_COVER_REQUIRED,
    minClearRequired: clr.value ?? CAPABILITY_MASK_MIN_CLEAR_REQUIRED,
    minIoU: iou.value ?? CAPABILITY_MASK_MIN_IOU,
    maxEmptyFalsePositiveFraction: emp.value ?? CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION,
    maxExtraOutsideCoverRatio: ext.value ?? CAPABILITY_MASK_MAX_EXTRA_OUTSIDE_COVER_RATIO,
  });
}

/**
 * Resolves effective mask thresholds and enforces that thresholds looser than the exported
 * defaults are refused unless the caller supplies an explicit named `thresholdPolicy`.
 */
export function resolveMaskThresholdPolicy(input?: {
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
  readonly thresholdPolicy?: CapabilityThresholdPolicy;
}): { readonly ok: true; readonly policy: ResolvedMaskThresholdPolicy } | { readonly ok: false; readonly reason: string } {
  const hasThresholds = input?.maskThresholds !== undefined;
  const hasPolicy = input?.thresholdPolicy !== undefined;

  if (hasThresholds && hasPolicy) {
    return { ok: false, reason: 'conflicting-threshold-policy-and-overrides' };
  }

  if (hasPolicy) {
    const rawPolicy = input!.thresholdPolicy;
    const name = readOwnString(rawPolicy, 'name');
    if (!isValidThresholdPolicyName(name)) {
      return { ok: false, reason: 'invalid-threshold-policy-name' };
    }
    const rawOverrides = readOwnData(rawPolicy, 'overrides');
    if (!rawOverrides.present || typeof rawOverrides.value !== 'object' || rawOverrides.value === null) {
      return { ok: false, reason: 'invalid-threshold-policy-overrides' };
    }
    const thresholds = projectPartialMaskThresholds(rawOverrides.value);
    if (!thresholds) {
      return { ok: false, reason: 'invalid-mask-thresholds' };
    }
    return {
      ok: true,
      policy: Object.freeze({ policyName: name, thresholds }),
    };
  }

  const thresholds = projectPartialMaskThresholds(input?.maskThresholds);
  if (!thresholds) {
    return { ok: false, reason: 'invalid-mask-thresholds' };
  }
  if (!isMaskThresholdsAtLeastAsStrictAsDefault(thresholds)) {
    return { ok: false, reason: 'mask-thresholds-looser-than-default' };
  }
  return {
    ok: true,
    policy: Object.freeze({ policyName: null, thresholds }),
  };
}

export function resolveMaskThresholds(
  overrides?: Partial<CapabilityMaskThresholds>,
  allowLooser = false,
): CapabilityMaskThresholds | null {
  const thresholds = projectPartialMaskThresholds(overrides);
  if (!thresholds) return null;
  if (!allowLooser && !isMaskThresholdsAtLeastAsStrictAsDefault(thresholds)) return null;
  return thresholds;
}

function rasterizeBoxes(
  boxes: readonly CapabilityMaskBox[],
  width: number,
  height: number,
): Uint8Array | null {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < boxes.length; i += 1) {
    const box = projectMaskBox(boxes[i]);
    if (!box || !isValidMaskBox(box, width, height)) return null;
    const xEnd = box.x + box.width;
    const yEnd = box.y + box.height;
    for (let y = box.y; y < yEnd; y += 1) {
      const row = y * width;
      for (let x = box.x; x < xEnd; x += 1) {
        out[row + x] = 255;
      }
    }
  }
  return out;
}

// ── 4. Mask scoring ────────────────────────────────────────

function validateMaskArray(
  mask: unknown,
  width: number,
  height: number,
  binaryOnly: boolean,
): string | null {
  if (!validDimensions(width, height)) return 'invalid-dimensions';
  if (!(mask instanceof Uint8Array)) return 'invalid-mask-type';
  const total = width * height;
  if (mask.length !== total) return 'wrong-mask-size';
  if (binaryOnly) {
    for (let i = 0; i < total; i += 1) {
      const v = mask[i]!;
      if (v !== 0 && v !== 255) return 'non-binary-mask-value';
    }
  }
  return null;
}

function countNonZeroBytes(buf: Uint8Array): number {
  let count = 0;
  for (let i = 0; i < buf.length; i += 1) {
    if (buf[i]! > 0) count += 1;
  }
  return count;
}

/** Classifies an expected answer as positive, negative, or neutral (for measure tasks). */
export function classifyExpectedPolarity(expected: CapabilityExpectedAnswer): CapabilityExpectedPolarity {
  if (expected.kind === 'mask') {
    if (expected.expectEmpty === true) return 'negative';
    if (expected.referenceMask !== undefined) {
      return countNonZeroBytes(expected.referenceMask) === 0 ? 'negative' : 'positive';
    }
    return 'positive';
  }
  if (expected.kind === 'verdict') {
    return expected.pass ? 'positive' : 'negative';
  }
  return 'neutral';
}

/**
 * Computes cover-required recall against either a pixel reference mask or rectangular boxes.
 * Returns `null` fail-closed when dimensions, mask size, or box coordinates are invalid.
 */
export function scoreMaskCoverRequired(
  mask: Uint8Array,
  width: number,
  height: number,
  target: Uint8Array | readonly CapabilityMaskBox[],
): MaskCoverScore | null {
  if (validateMaskArray(mask, width, height, false) !== null) return null;
  const total = width * height;

  if (target instanceof Uint8Array) {
    if (target.length !== total) return null;
    let requiredPixels = 0;
    let coveredPixels = 0;
    for (let i = 0; i < total; i += 1) {
      if (target[i]! > 0) {
        requiredPixels += 1;
        if (mask[i]! > 0) coveredPixels += 1;
      }
    }
    const fraction = requiredPixels > 0 ? coveredPixels / requiredPixels : 1;
    return Object.freeze({
      coveredPixels,
      requiredPixels,
      fraction: roundScore(fraction),
      worstBoxFraction: roundScore(fraction),
    });
  }

  if (target.length === 0) {
    return Object.freeze({
      coveredPixels: 0,
      requiredPixels: 0,
      fraction: 1,
      worstBoxFraction: 1,
    });
  }

  const unionMask = rasterizeBoxes(target, width, height);
  if (!unionMask) return null;

  let worstBoxFraction = 1;
  for (let b = 0; b < target.length; b += 1) {
    const box = projectMaskBox(target[b]);
    if (!box) return null;
    const area = box.width * box.height;
    let covered = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) {
      const row = y * width;
      for (let x = box.x; x < box.x + box.width; x += 1) {
        if (mask[row + x]! > 0) covered += 1;
      }
    }
    const frac = area > 0 ? covered / area : 1;
    if (frac < worstBoxFraction) worstBoxFraction = frac;
  }

  let requiredPixels = 0;
  let coveredPixels = 0;
  for (let i = 0; i < total; i += 1) {
    if (unionMask[i]! > 0) {
      requiredPixels += 1;
      if (mask[i]! > 0) coveredPixels += 1;
    }
  }
  const fraction = requiredPixels > 0 ? coveredPixels / requiredPixels : 1;
  return Object.freeze({
    coveredPixels,
    requiredPixels,
    fraction: roundScore(fraction),
    worstBoxFraction: roundScore(worstBoxFraction),
  });
}

/**
 * Computes clear-required specificity against either a pixel mask (`target[i] > 0` = must stay clear)
 * or rectangular clear boxes, tracking the worst individual clear box (`worstBoxFraction`,
 * `worstBoxLeakFraction`) so clean areas elsewhere can never pool away a localized mask leak.
 * Returns `null` fail-closed on invalid dimensions or box coordinates.
 */
export function scoreMaskClearRequired(
  mask: Uint8Array,
  width: number,
  height: number,
  target: Uint8Array | readonly CapabilityMaskBox[],
): MaskClearScore | null {
  if (validateMaskArray(mask, width, height, false) !== null) return null;
  const total = width * height;

  if (target instanceof Uint8Array) {
    if (target.length !== total) return null;
    let requiredPixels = 0;
    let clearPixels = 0;
    for (let i = 0; i < total; i += 1) {
      if (target[i]! > 0) {
        requiredPixels += 1;
        if (mask[i] === 0) clearPixels += 1;
      }
    }
    const leakedPixels = requiredPixels - clearPixels;
    const fraction = requiredPixels > 0 ? clearPixels / requiredPixels : 1;
    const leakFraction = requiredPixels > 0 ? leakedPixels / requiredPixels : 0;
    return Object.freeze({
      clearPixels,
      requiredPixels,
      leakedPixels,
      fraction: roundScore(fraction),
      worstBoxFraction: roundScore(fraction),
      worstBoxLeakFraction: roundScore(leakFraction),
    });
  }

  if (target.length === 0) {
    return Object.freeze({
      clearPixels: 0,
      requiredPixels: 0,
      leakedPixels: 0,
      fraction: 1,
      worstBoxFraction: 1,
      worstBoxLeakFraction: 0,
    });
  }

  const clearRegion = rasterizeBoxes(target, width, height);
  if (!clearRegion) return null;

  let worstBoxFraction = 1;
  let worstBoxLeakFraction = 0;
  for (let b = 0; b < target.length; b += 1) {
    const box = projectMaskBox(target[b]);
    if (!box) return null;
    const area = box.width * box.height;
    let leaked = 0;
    for (let y = box.y; y < box.y + box.height; y += 1) {
      const row = y * width;
      for (let x = box.x; x < box.x + box.width; x += 1) {
        if (mask[row + x]! > 0) leaked += 1;
      }
    }
    const clearFrac = area > 0 ? (area - leaked) / area : 1;
    const leakFrac = area > 0 ? leaked / area : 0;
    if (clearFrac < worstBoxFraction) worstBoxFraction = clearFrac;
    if (leakFrac > worstBoxLeakFraction) worstBoxLeakFraction = leakFrac;
  }

  let requiredPixels = 0;
  let clearPixels = 0;
  for (let i = 0; i < total; i += 1) {
    if (clearRegion[i]! > 0) {
      requiredPixels += 1;
      if (mask[i] === 0) clearPixels += 1;
    }
  }
  const leakedPixels = requiredPixels - clearPixels;
  const fraction = requiredPixels > 0 ? clearPixels / requiredPixels : 1;
  return Object.freeze({
    clearPixels,
    requiredPixels,
    leakedPixels,
    fraction: roundScore(fraction),
    worstBoxFraction: roundScore(worstBoxFraction),
    worstBoxLeakFraction: roundScore(worstBoxLeakFraction),
  });
}

/**
 * Dilates a binary pixel mask by `marginPx` pixels on all four sides (Chebyshev / square kernel)
 * in O(width * height) using separable 1D sliding-window passes.
 */
export function dilateBinaryMaskSquare(
  src: Uint8Array,
  width: number,
  height: number,
  marginPx: number,
): Uint8Array | null {
  if (validateMaskArray(src, width, height, false) !== null) return null;
  if (!Number.isSafeInteger(marginPx) || marginPx < 0) return null;
  const total = width * height;
  if (marginPx === 0) {
    const out = new Uint8Array(total);
    for (let i = 0; i < total; i += 1) {
      if (src[i]! > 0) out[i] = 1;
    }
    return out;
  }

  const horiz = new Uint8Array(total);
  const initXEnd = Math.min(width - 1, marginPx);
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    let count = 0;
    for (let x = 0; x <= initXEnd; x += 1) {
      if (src[row + x]! > 0) count += 1;
    }
    for (let x = 0; x < width; x += 1) {
      if (count > 0) horiz[row + x] = 1;
      const outX = x - marginPx;
      if (outX >= 0 && src[row + outX]! > 0) count -= 1;
      const inX = x + marginPx + 1;
      if (inX < width && src[row + inX]! > 0) count += 1;
    }
  }

  const grown = new Uint8Array(total);
  const colCount = new Int32Array(width);
  const initYEnd = Math.min(height - 1, marginPx);
  for (let y = 0; y <= initYEnd; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (horiz[row + x]! > 0) colCount[x] = colCount[x]! + 1;
    }
  }
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (colCount[x]! > 0) grown[row + x] = 1;
    }
    const outY = y - marginPx;
    if (outY >= 0) {
      const outRow = outY * width;
      for (let x = 0; x < width; x += 1) {
        if (horiz[outRow + x]! > 0) colCount[x] = colCount[x]! - 1;
      }
    }
    const inY = y + marginPx + 1;
    if (inY < height) {
      const inRow = inY * width;
      for (let x = 0; x < width; x += 1) {
        if (horiz[inRow + x]! > 0) colCount[x] = colCount[x]! + 1;
      }
    }
  }
  return grown;
}

/**
 * Counts masked pixels lying outside the union of `boxes` grown by `marginPx` pixels on all four
 * sides. Returns `null` fail-closed on invalid dimensions, margin, or box coordinates.
 */
export function countMaskPixelsOutsideGrownBoxes(
  mask: Uint8Array,
  width: number,
  height: number,
  boxes: readonly CapabilityMaskBox[],
  marginPx = CAPABILITY_MASK_NEAR_COVER_MARGIN_PX,
): number | null {
  if (validateMaskArray(mask, width, height, false) !== null) return null;
  if (!Number.isSafeInteger(marginPx) || marginPx < 0) return null;
  const total = width * height;
  const grown = new Uint8Array(total);
  for (let i = 0; i < boxes.length; i += 1) {
    const box = projectMaskBox(boxes[i]);
    if (!box || !isValidMaskBox(box, width, height)) return null;
    const x0 = Math.max(0, box.x - marginPx);
    const y0 = Math.max(0, box.y - marginPx);
    const x1 = Math.min(width, box.x + box.width + marginPx);
    const y1 = Math.min(height, box.y + box.height + marginPx);
    for (let y = y0; y < y1; y += 1) {
      grown.fill(1, y * width + x0, y * width + x1);
    }
  }
  let outside = 0;
  for (let i = 0; i < total; i += 1) {
    if (mask[i]! > 0 && grown[i] === 0) outside += 1;
  }
  return outside;
}

/**
 * Counts masked pixels lying outside the allowed near-cover region derived from any combination of
 * `mustCoverBoxes` and/or a non-empty `referenceMask` grown by `marginPx` pixels on all four sides.
 */
export function countMaskPixelsOutsideGrownPositiveRegion(
  mask: Uint8Array,
  width: number,
  height: number,
  target: {
    readonly mustCoverBoxes?: readonly CapabilityMaskBox[];
    readonly referenceMask?: Uint8Array;
  },
  marginPx = CAPABILITY_MASK_NEAR_COVER_MARGIN_PX,
): number | null {
  if (validateMaskArray(mask, width, height, false) !== null) return null;
  if (!Number.isSafeInteger(marginPx) || marginPx < 0) return null;
  const total = width * height;
  let grown: Uint8Array | null = null;

  if (target.referenceMask !== undefined) {
    if (validateMaskArray(target.referenceMask, width, height, false) !== null) return null;
    grown = dilateBinaryMaskSquare(target.referenceMask, width, height, marginPx);
    if (!grown) return null;
  }

  if (target.mustCoverBoxes && target.mustCoverBoxes.length > 0) {
    if (!grown) grown = new Uint8Array(total);
    for (let i = 0; i < target.mustCoverBoxes.length; i += 1) {
      const box = projectMaskBox(target.mustCoverBoxes[i]);
      if (!box || !isValidMaskBox(box, width, height)) return null;
      const x0 = Math.max(0, box.x - marginPx);
      const y0 = Math.max(0, box.y - marginPx);
      const x1 = Math.min(width, box.x + box.width + marginPx);
      const y1 = Math.min(height, box.y + box.height + marginPx);
      for (let y = y0; y < y1; y += 1) {
        grown.fill(1, y * width + x0, y * width + x1);
      }
    }
  }

  if (!grown) return null;
  let outside = 0;
  for (let i = 0; i < total; i += 1) {
    if (mask[i]! > 0 && grown[i] === 0) outside += 1;
  }
  return outside;
}

/**
 * Deep-copies and freezes an expected answer (including a private `copyByteInput` copy of any
 * `referenceMask` and field-by-field box projection without invoking getters) so post-entry caller
 * mutations cannot affect digesting or scoring.
 */
export function cloneExpectedAnswerFrozen(
  rawExpected: unknown,
  width: number,
  height: number,
): { readonly ok: true; readonly expected: CapabilityExpectedAnswer } | { readonly ok: false; readonly reason: string } {
  if (!validDimensions(width, height)) return { ok: false, reason: 'invalid-dimensions' };
  const kind = readOwnString(rawExpected, 'kind');
  if (kind === 'mask') {
    const refProp = readOwnData(rawExpected, 'referenceMask');
    let referenceMask: Uint8Array | undefined;
    if (refProp.present && refProp.value !== undefined) {
      const copied = copyByteInput(refProp.value);
      if (!copied || copied.length !== width * height) {
        return { ok: false, reason: 'wrong-reference-mask-size' };
      }
      referenceMask = copied;
    }

    const coverProp = readOwnData(rawExpected, 'mustCoverBoxes');
    let mustCoverBoxes: readonly CapabilityMaskBox[] | undefined;
    if (coverProp.present && coverProp.value !== undefined) {
      if (!Array.isArray(coverProp.value)) return { ok: false, reason: 'invalid-cover-box' };
      const list: CapabilityMaskBox[] = [];
      for (let i = 0; i < coverProp.value.length; i += 1) {
        const desc = Object.getOwnPropertyDescriptor(coverProp.value, String(i));
        if (!desc || !OWN.call(desc, 'value')) return { ok: false, reason: 'invalid-cover-box' };
        const box = projectMaskBox(desc.value);
        if (!box || !isValidMaskBox(box, width, height)) return { ok: false, reason: 'invalid-cover-box' };
        list.push(box);
      }
      mustCoverBoxes = Object.freeze(list);
    }

    const clearProp = readOwnData(rawExpected, 'mustStayClearBoxes');
    let mustStayClearBoxes: readonly CapabilityMaskBox[] | undefined;
    if (clearProp.present && clearProp.value !== undefined) {
      if (!Array.isArray(clearProp.value)) return { ok: false, reason: 'invalid-clear-box' };
      const list: CapabilityMaskBox[] = [];
      for (let i = 0; i < clearProp.value.length; i += 1) {
        const desc = Object.getOwnPropertyDescriptor(clearProp.value, String(i));
        if (!desc || !OWN.call(desc, 'value')) return { ok: false, reason: 'invalid-clear-box' };
        const box = projectMaskBox(desc.value);
        if (!box || !isValidMaskBox(box, width, height)) return { ok: false, reason: 'invalid-clear-box' };
        list.push(box);
      }
      mustStayClearBoxes = Object.freeze(list);
    }

    const protMaskProp = readOwnData(rawExpected, 'protectedMask');
    let protectedMask: Uint8Array | undefined;
    if (protMaskProp.present && protMaskProp.value !== undefined) {
      const copied = copyByteInput(protMaskProp.value);
      if (!copied || copied.length !== width * height) {
        return { ok: false, reason: 'wrong-protected-mask-size' };
      }
      protectedMask = copied;
    }

    const protBoxesProp = readOwnData(rawExpected, 'protectedBoxes');
    let protectedBoxes: readonly CapabilityMaskBox[] | undefined;
    if (protBoxesProp.present && protBoxesProp.value !== undefined) {
      if (!Array.isArray(protBoxesProp.value)) return { ok: false, reason: 'invalid-protected-box' };
      const list: CapabilityMaskBox[] = [];
      for (let i = 0; i < protBoxesProp.value.length; i += 1) {
        const desc = Object.getOwnPropertyDescriptor(protBoxesProp.value, String(i));
        if (!desc || !OWN.call(desc, 'value')) return { ok: false, reason: 'invalid-protected-box' };
        const box = projectMaskBox(desc.value);
        if (!box || !isValidMaskBox(box, width, height)) return { ok: false, reason: 'invalid-protected-box' };
        list.push(box);
      }
      protectedBoxes = Object.freeze(list);
    }

    const emptyProp = readOwnData(rawExpected, 'expectEmpty');
    let expectEmpty: boolean | undefined;
    if (emptyProp.present && emptyProp.value !== undefined) {
      if (typeof emptyProp.value !== 'boolean') return { ok: false, reason: 'invalid-expectation' };
      expectEmpty = emptyProp.value;
    }

    const frozen: CapabilityMaskExpectedAnswer = Object.freeze({
      kind: 'mask',
      ...(referenceMask !== undefined ? { referenceMask } : {}),
      ...(mustCoverBoxes !== undefined ? { mustCoverBoxes } : {}),
      ...(mustStayClearBoxes !== undefined ? { mustStayClearBoxes } : {}),
      ...(protectedMask !== undefined ? { protectedMask } : {}),
      ...(protectedBoxes !== undefined ? { protectedBoxes } : {}),
      ...(expectEmpty !== undefined ? { expectEmpty } : {}),
    });
    const err = validateExpectedAnswer(frozen, width, height);
    if (err !== null) return { ok: false, reason: err };
    return { ok: true, expected: frozen };
  }

  if (kind === 'measure') {
    const minProp = readOwnData(rawExpected, 'min');
    const maxProp = readOwnData(rawExpected, 'max');
    const min = minProp.present ? readOwnNumberArray(minProp.value, CAPABILITY_HARD_CEILINGS.maxMeasurementCount) : null;
    const max = maxProp.present ? readOwnNumberArray(maxProp.value, CAPABILITY_HARD_CEILINGS.maxMeasurementCount) : null;
    if (!min || !max) return { ok: false, reason: 'invalid-measurement-expectation' };
    const frozen: CapabilityMeasureExpectedAnswer = Object.freeze({
      kind: 'measure',
      min,
      max,
    });
    const err = validateExpectedAnswer(frozen, width, height);
    if (err !== null) return { ok: false, reason: err };
    return { ok: true, expected: frozen };
  }

  if (kind === 'verdict') {
    const passProp = readOwnData(rawExpected, 'pass');
    if (!passProp.present || typeof passProp.value !== 'boolean') {
      return { ok: false, reason: 'invalid-verdict-expectation' };
    }
    const codesProp = readOwnData(rawExpected, 'allowedReasonCodes');
    let allowedReasonCodes: readonly number[] | undefined;
    if (codesProp.present && codesProp.value !== undefined) {
      const codes = readOwnNumberArray(codesProp.value, CAPABILITY_VERDICT_REASONS.length);
      if (!codes) return { ok: false, reason: 'invalid-verdict-reason-code' };
      allowedReasonCodes = codes;
    }
    const frozen: CapabilityVerdictExpectedAnswer = Object.freeze({
      kind: 'verdict',
      pass: passProp.value,
      ...(allowedReasonCodes !== undefined ? { allowedReasonCodes } : {}),
    });
    const err = validateExpectedAnswer(frozen, width, height);
    if (err !== null) return { ok: false, reason: err };
    return { ok: true, expected: frozen };
  }

  return { ok: false, reason: 'invalid-expectation' };
}

/**
 * Computes pixel-level Intersection-over-Union between an actual mask and a reference mask.
 * When both masks are empty, IoU is `1`. When reference is empty and actual is non-empty, IoU is `0`.
 * Returns `null` fail-closed on invalid dimensions or size mismatch.
 */
export function scoreMaskIoU(
  actualMask: Uint8Array,
  referenceMask: Uint8Array,
  width: number,
  height: number,
): MaskIoUScore | null {
  if (validateMaskArray(actualMask, width, height, false) !== null) return null;
  if (!(referenceMask instanceof Uint8Array) || referenceMask.length !== width * height) return null;

  const total = width * height;
  let intersection = 0;
  let union = 0;
  let actualPixels = 0;
  let referencePixels = 0;

  for (let i = 0; i < total; i += 1) {
    const a = actualMask[i]! > 0;
    const r = referenceMask[i]! > 0;
    if (a) actualPixels += 1;
    if (r) referencePixels += 1;
    if (a && r) intersection += 1;
    if (a || r) union += 1;
  }

  const iou = union === 0 ? 1 : intersection / union;
  return Object.freeze({
    intersection,
    union,
    actualPixels,
    referencePixels,
    iou: roundScore(iou),
  });
}

export function validateExpectedAnswer(
  expected: CapabilityExpectedAnswer,
  width: number,
  height: number,
): string | null {
  if (!validDimensions(width, height)) return 'invalid-dimensions';
  if (!expected || typeof expected !== 'object') return 'invalid-expectation';

  if (expected.kind === 'mask') {
    const hasRef = expected.referenceMask !== undefined;
    const hasCover = Array.isArray(expected.mustCoverBoxes) && expected.mustCoverBoxes.length > 0;
    const hasClear = Array.isArray(expected.mustStayClearBoxes) && expected.mustStayClearBoxes.length > 0;
    const hasEmpty = expected.expectEmpty === true;

    if (!hasRef && !hasCover && !hasClear && !hasEmpty) {
      return 'missing-mask-expectation';
    }

    let refPositives = 0;
    if (hasRef) {
      if (!(expected.referenceMask instanceof Uint8Array) || expected.referenceMask.length !== width * height) {
        return 'wrong-reference-mask-size';
      }
      refPositives = countNonZeroBytes(expected.referenceMask);
    }

    if (expected.mustCoverBoxes !== undefined) {
      if (!Array.isArray(expected.mustCoverBoxes)) return 'invalid-cover-box';
      for (let i = 0; i < expected.mustCoverBoxes.length; i += 1) {
        const box = projectMaskBox(expected.mustCoverBoxes[i]);
        if (!box || !isValidMaskBox(box, width, height)) return 'invalid-cover-box';
      }
    }

    if (expected.mustStayClearBoxes !== undefined) {
      if (!Array.isArray(expected.mustStayClearBoxes)) return 'invalid-clear-box';
      for (let i = 0; i < expected.mustStayClearBoxes.length; i += 1) {
        const box = projectMaskBox(expected.mustStayClearBoxes[i]);
        if (!box || !isValidMaskBox(box, width, height)) return 'invalid-clear-box';
      }
    }

    if (expected.protectedMask !== undefined) {
      if (!(expected.protectedMask instanceof Uint8Array) || expected.protectedMask.length !== width * height) {
        return 'wrong-protected-mask-size';
      }
    }

    if (expected.protectedBoxes !== undefined) {
      if (!Array.isArray(expected.protectedBoxes)) return 'invalid-protected-box';
      for (let i = 0; i < expected.protectedBoxes.length; i += 1) {
        const box = projectMaskBox(expected.protectedBoxes[i]);
        if (!box || !isValidMaskBox(box, width, height)) return 'invalid-protected-box';
      }
    }

    if (hasEmpty) {
      if (hasCover || refPositives > 0) {
        return 'conflicting-empty-and-positive-mask-expectation';
      }
      return null;
    }

    // Negative control specified via an all-zero reference mask is valid unless conflicting cover boxes exist.
    if (hasRef && refPositives === 0) {
      if (hasCover) return 'conflicting-empty-and-positive-mask-expectation';
      return null;
    }

    // Positive mask example: must carry either a non-empty reference mask (IoU floor applies)
    // OR both cover-required AND clear-required boxes (with extra-area cap enforced during scoring).
    if (hasRef && refPositives > 0) {
      return null;
    }
    if (!hasCover) {
      return 'positive-mask-missing-required-coverage';
    }
    if (!hasClear) {
      return 'positive-mask-missing-clear-boxes';
    }
    return null;
  }

  if (expected.kind === 'measure') {
    const minArr = readOwnNumberArray(expected.min, CAPABILITY_HARD_CEILINGS.maxMeasurementCount);
    const maxArr = readOwnNumberArray(expected.max, CAPABILITY_HARD_CEILINGS.maxMeasurementCount);
    if (!minArr || !maxArr || minArr.length === 0 || minArr.length !== maxArr.length) {
      return 'invalid-measurement-expectation';
    }
    for (let i = 0; i < minArr.length; i += 1) {
      if (minArr[i]! > maxArr[i]!) {
        return 'invalid-measurement-bounds';
      }
    }
    return null;
  }

  if (expected.kind === 'verdict') {
    if (typeof expected.pass !== 'boolean') return 'invalid-verdict-expectation';
    if (expected.allowedReasonCodes !== undefined) {
      const codes = readOwnNumberArray(expected.allowedReasonCodes, CAPABILITY_VERDICT_REASONS.length);
      if (!codes) return 'invalid-verdict-reason-code';
      for (let i = 0; i < codes.length; i += 1) {
        const code = codes[i]!;
        if (!Number.isSafeInteger(code) || code < 0 || code >= CAPABILITY_VERDICT_REASONS.length) {
          return 'invalid-verdict-reason-code';
        }
      }
    }
    return null;
  }

  return 'invalid-expectation';
}

function isResolvedPolicy(
  value: Partial<CapabilityMaskThresholds> | ResolvedMaskThresholdPolicy | undefined,
): value is ResolvedMaskThresholdPolicy {
  return typeof value === 'object'
    && value !== null
    && OWN.call(value, 'policyName')
    && OWN.call(value, 'thresholds');
}

/**
 * Estimates local background RGB for a cover box from the component-wise median of its 1 px outer
 * border ring (falling back to the box's 1 px inner perimeter when the box touches all edges).
 */
function estimateLocalBorderBackground(
  rgba: Uint8Array,
  width: number,
  height: number,
  box: CapabilityMaskBox,
): readonly [number, number, number] {
  const histR = new Int32Array(256);
  const histG = new Int32Array(256);
  const histB = new Int32Array(256);
  let count = 0;

  const sample = (x: number, y: number): void => {
    const p = (y * width + x) * 4;
    histR[rgba[p]!] = histR[rgba[p]!]! + 1;
    histG[rgba[p + 1]!] = histG[rgba[p + 1]!]! + 1;
    histB[rgba[p + 2]!] = histB[rgba[p + 2]!]! + 1;
    count += 1;
  };

  const x0 = Math.max(0, box.x - 1);
  const x1 = Math.min(width - 1, box.x + box.width);
  const y0 = Math.max(0, box.y - 1);
  const y1 = Math.min(height - 1, box.y + box.height);

  if (box.y > 0) {
    for (let x = x0; x <= x1; x += 1) sample(x, y0);
  }
  if (box.y + box.height < height) {
    for (let x = x0; x <= x1; x += 1) sample(x, y1);
  }
  const innerY0 = box.y;
  const innerY1 = box.y + box.height - 1;
  if (box.x > 0) {
    for (let y = innerY0; y <= innerY1; y += 1) sample(x0, y);
  }
  if (box.x + box.width < width) {
    for (let y = innerY0; y <= innerY1; y += 1) sample(x1, y);
  }

  if (count < 4) {
    const bx1 = box.x + box.width - 1;
    const by1 = box.y + box.height - 1;
    for (let x = box.x; x <= bx1; x += 1) {
      sample(x, box.y);
      if (by1 > box.y) sample(x, by1);
    }
    for (let y = box.y + 1; y < by1; y += 1) {
      sample(box.x, y);
      if (bx1 > box.x) sample(bx1, y);
    }
  }

  const medianOf = (hist: Int32Array): number => {
    const mid = Math.floor(count / 2);
    let acc = 0;
    for (let v = 0; v < 256; v += 1) {
      acc += hist[v]!;
      if (acc > mid) return v;
    }
    return 255;
  };
  return [medianOf(histR), medianOf(histG), medianOf(histB)];
}

/**
 * Evaluates a candidate mask against a reference mask, cover/clear boxes, or an empty-mask target.
 * Fails closed on any shape, value, threshold-policy, extra-area, or expectation error.
 */
export function scoreMaskAgainstExpected(
  mask: Uint8Array,
  width: number,
  height: number,
  expected: CapabilityMaskExpectedAnswer,
  thresholdsInput?: Partial<CapabilityMaskThresholds> | ResolvedMaskThresholdPolicy,
  binaryOnly = true,
  maskMustStayNearCover = false,
  negativesMustBeEmpty = false,
  boxTargetMode: CapabilityMaskBoxTargetMode = 'full-box',
  photoRgba?: Uint8Array,
): CapabilityMaskScore {
  const totalPixels = validDimensions(width, height) ? width * height : 0;
  const fail = (reason: string, maskedPixels = 0): CapabilityMaskScore =>
    Object.freeze({
      kind: 'mask',
      passed: false,
      coverRequired: 0,
      clearRequired: 0,
      iou: null,
      maskedPixels,
      totalPixels,
      failureReason: reason,
    });

  const maskErr = validateMaskArray(mask, width, height, binaryOnly);
  if (maskErr !== null) return fail(maskErr);

  const expectedErr = validateExpectedAnswer(expected, width, height);
  if (expectedErr !== null) return fail(expectedErr);

  let thresholds: CapabilityMaskThresholds | null;
  if (isResolvedPolicy(thresholdsInput)) {
    const allowLooser = thresholdsInput.policyName !== null && isValidThresholdPolicyName(thresholdsInput.policyName);
    thresholds = resolveMaskThresholds(thresholdsInput.thresholds, allowLooser);
  } else {
    thresholds = resolveMaskThresholds(thresholdsInput, false);
  }
  if (!thresholds) return fail('invalid-thresholds');

  let maskedPixels = 0;
  for (let i = 0; i < totalPixels; i += 1) {
    if (mask[i]! > 0) maskedPixels += 1;
  }

  const reasons: string[] = [];
  let coverRequired = 1;
  let clearRequired = 1;
  let iou: number | null = null;
  let isPositiveRow = false;

  if (expected.expectEmpty === true) {
    const fpFraction = totalPixels > 0 ? maskedPixels / totalPixels : 0;
    clearRequired = roundScore(1 - fpFraction);
    iou = maskedPixels === 0 ? 1 : 0;
    if (negativesMustBeEmpty) {
      if (maskedPixels > 0) {
        reasons.push(`expected-empty-mask: maskedPixels=${maskedPixels} > 0 (negativesMustBeEmpty)`);
      }
    } else if (fpFraction > thresholds.maxEmptyFalsePositiveFraction) {
      reasons.push(
        `expected-empty-mask: maskedFraction=${roundScore(fpFraction)} > ${thresholds.maxEmptyFalsePositiveFraction}`,
      );
    }
  }

  if (expected.referenceMask !== undefined) {
    const ref = expected.referenceMask;
    const iouRes = scoreMaskIoU(mask, ref, width, height);
    if (!iouRes) return fail('reference-mask-scoring-error', maskedPixels);
    iou = iouRes.iou;

    if (iouRes.referencePixels === 0) {
      const fpFraction = totalPixels > 0 ? maskedPixels / totalPixels : 0;
      clearRequired = Math.min(clearRequired, roundScore(1 - fpFraction));
      if (negativesMustBeEmpty) {
        if (maskedPixels > 0) {
          reasons.push(`empty-reference-false-positives: maskedPixels=${maskedPixels} > 0 (negativesMustBeEmpty)`);
        }
      } else if (fpFraction > thresholds.maxEmptyFalsePositiveFraction) {
        reasons.push(
          `empty-reference-false-positives: maskedFraction=${roundScore(fpFraction)} > ${thresholds.maxEmptyFalsePositiveFraction}`,
        );
      }
    } else {
      isPositiveRow = true;
      const coverRes = scoreMaskCoverRequired(mask, width, height, ref);
      const refNeg = new Uint8Array(totalPixels);
      for (let i = 0; i < totalPixels; i += 1) {
        if (ref[i] === 0) refNeg[i] = 255;
      }
      const clearRes = scoreMaskClearRequired(mask, width, height, refNeg);
      if (!coverRes || !clearRes) return fail('reference-mask-scoring-error', maskedPixels);
      coverRequired = Math.min(coverRequired, coverRes.fraction);
      clearRequired = Math.min(clearRequired, clearRes.fraction);
      if (coverRes.fraction < thresholds.minCoverRequired) {
        reasons.push(`cover-required-below-bar: ${coverRes.fraction} < ${thresholds.minCoverRequired}`);
      }
      if (clearRes.fraction < thresholds.minClearRequired) {
        reasons.push(`clear-required-below-bar: ${clearRes.fraction} < ${thresholds.minClearRequired}`);
      }
      if (iouRes.iou < thresholds.minIoU) {
        reasons.push(`iou-below-bar: ${iouRes.iou} < ${thresholds.minIoU}`);
      }
    }
  }

  if (expected.mustCoverBoxes && expected.mustCoverBoxes.length > 0) {
    isPositiveRow = true;
    if (boxTargetMode === 'non-background-ink') {
      const hasProtectedMask = expected.protectedMask !== undefined
        && expected.protectedMask.some((v) => v > 0);
      const hasReferenceMask = expected.referenceMask !== undefined
        && expected.referenceMask.some((v) => v > 0);
      if (!hasProtectedMask && !hasReferenceMask) {
        return fail('non-background-ink-requires-protected-or-reference-mask', maskedPixels);
      }
      if (!(photoRgba instanceof Uint8Array) || photoRgba.length !== totalPixels * 4) {
        return fail('missing-photo-rgba-for-non-background-ink-mode', maskedPixels);
      }
      const unionInk = new Uint8Array(totalPixels);
      let worstCoverBoxIdx = -1;
      let worstCoverBoxFracExact = 1;
      for (let b = 0; b < expected.mustCoverBoxes.length; b += 1) {
        const box = projectMaskBox(expected.mustCoverBoxes[b]);
        if (!box || !isValidMaskBox(box, width, height)) return fail('invalid-cover-box', maskedPixels);
        const [bgR, bgG, bgB] = estimateLocalBorderBackground(photoRgba, width, height, box);
        let boxInk = 0;
        let boxCovered = 0;
        for (let y = box.y; y < box.y + box.height; y += 1) {
          const row = y * width;
          for (let x = box.x; x < box.x + box.width; x += 1) {
            const idx = row + x;
            const p = idx * 4;
            const dr = Math.abs(photoRgba[p]! - bgR);
            const dg = Math.abs(photoRgba[p + 1]! - bgG);
            const db = Math.abs(photoRgba[p + 2]! - bgB);
            if (Math.max(dr, dg, db) > CAPABILITY_BOX_INK_BG_DIFF_THRESHOLD) {
              unionInk[idx] = 255;
              boxInk += 1;
              if (mask[idx]! > 0) boxCovered += 1;
            }
          }
        }
        if (boxInk < CAPABILITY_BOX_INK_MIN_PIXELS) {
          worstCoverBoxFracExact = 0;
          worstCoverBoxIdx = b;
          reasons.push(
            `cover-box-insufficient-ink: box[${b}] has ${boxInk} < ${CAPABILITY_BOX_INK_MIN_PIXELS} non-background pixels`,
          );
          continue;
        }
        const frac = boxCovered / boxInk;
        if (frac < worstCoverBoxFracExact) {
          worstCoverBoxFracExact = frac;
          worstCoverBoxIdx = b;
        }
      }

      let unionInkPixels = 0;
      let unionInkCovered = 0;
      for (let i = 0; i < totalPixels; i += 1) {
        if (unionInk[i]! > 0) {
          unionInkPixels += 1;
          if (mask[i]! > 0) unionInkCovered += 1;
        }
      }
      const unionFrac = unionInkPixels > 0 ? unionInkCovered / unionInkPixels : 0;
      const effectiveCover = Math.min(roundScore(unionFrac), roundScore(worstCoverBoxFracExact));
      coverRequired = Math.min(coverRequired, effectiveCover);
      if (worstCoverBoxFracExact < thresholds.minCoverRequired || unionFrac < thresholds.minCoverRequired) {
        if (worstCoverBoxIdx >= 0 && !reasons.some((r) => r.startsWith('cover-box-insufficient-ink'))) {
          reasons.push(
            `cover-box-below-bar: box[${worstCoverBoxIdx}]=${roundScore(worstCoverBoxFracExact)} < ${thresholds.minCoverRequired}`,
          );
        }
      }

      if (expected.referenceMask === undefined) {
        const dilatedInk = dilateBinaryMaskSquare(unionInk, width, height, CAPABILITY_BOX_INK_SLACK_DILATE_PX);
        if (!dilatedInk) return fail('invalid-cover-box', maskedPixels);
        let extraOutsideSlack = 0;
        for (let i = 0; i < totalPixels; i += 1) {
          if (mask[i]! > 0 && dilatedInk[i] === 0) {
            extraOutsideSlack += 1;
          }
        }
        if (extraOutsideSlack > 0) {
          reasons.push(
            `extra-mask-area-outside-ink-halo: ${extraOutsideSlack} px outside ${CAPABILITY_BOX_INK_SLACK_DILATE_PX}px ink halo (coverInk=${unionInkPixels})`,
          );
        }
      }
    } else {
      const coverRes = scoreMaskCoverRequired(mask, width, height, expected.mustCoverBoxes);
      if (!coverRes) return fail('invalid-cover-box', maskedPixels);

      // Every cover box individually must meet the cover floor (never pooled across boxes).
      let worstCoverBoxIdx = -1;
      let worstCoverBoxFracExact = 1;
      for (let b = 0; b < expected.mustCoverBoxes.length; b += 1) {
        const box = projectMaskBox(expected.mustCoverBoxes[b]);
        if (!box) return fail('invalid-cover-box', maskedPixels);
        const area = box.width * box.height;
        let covered = 0;
        for (let y = box.y; y < box.y + box.height; y += 1) {
          const row = y * width;
          for (let x = box.x; x < box.x + box.width; x += 1) {
            if (mask[row + x]! > 0) covered += 1;
          }
        }
        const frac = area > 0 ? covered / area : 1;
        if (frac < worstCoverBoxFracExact) {
          worstCoverBoxFracExact = frac;
          worstCoverBoxIdx = b;
        }
      }
      const effectiveCover = Math.min(coverRes.fraction, roundScore(worstCoverBoxFracExact));
      coverRequired = Math.min(coverRequired, effectiveCover);
      if (worstCoverBoxFracExact < thresholds.minCoverRequired || coverRes.fraction < thresholds.minCoverRequired) {
        reasons.push(
          `cover-box-below-bar: box[${worstCoverBoxIdx}]=${roundScore(worstCoverBoxFracExact)} < ${thresholds.minCoverRequired}`,
        );
      }

      // Cap extra masked area outside cover boxes so a sloppy over-broad mask cannot pass box-based scoring.
      if (expected.referenceMask === undefined) {
        const extraPixels = Math.max(0, maskedPixels - coverRes.coveredPixels);
        const maxAllowedExtra = Math.floor(coverRes.requiredPixels * thresholds.maxExtraOutsideCoverRatio);
        if (extraPixels > maxAllowedExtra) {
          reasons.push(
            `extra-mask-area-outside-cover: ${extraPixels} > ${maxAllowedExtra} (coverArea=${coverRes.requiredPixels})`,
          );
        }
      }
    }
  }

  // When declared on the task, reject any masked pixel outside the grown allowed positive region
  // on EVERY positive row (whether specified by cover boxes, a non-empty reference mask, or both).
  if (maskMustStayNearCover && isPositiveRow) {
    const outsideNearCover = countMaskPixelsOutsideGrownPositiveRegion(
      mask,
      width,
      height,
      {
        mustCoverBoxes: expected.mustCoverBoxes,
        referenceMask: expected.referenceMask,
      },
      CAPABILITY_MASK_NEAR_COVER_MARGIN_PX,
    );
    if (outsideNearCover === null) return fail('invalid-near-cover-region', maskedPixels);
    if (outsideNearCover > 0) {
      reasons.push(
        `mask-outside-near-cover: ${outsideNearCover} px outside allowed region grown by ${CAPABILITY_MASK_NEAR_COVER_MARGIN_PX}px`,
      );
    }
  }

  // Independent zero-tolerance protected regions: ANY masked pixel inside protectedMask or protectedBoxes fails.
  if (expected.protectedMask !== undefined) {
    let protectedHits = 0;
    for (let i = 0; i < totalPixels; i += 1) {
      if (mask[i]! > 0 && expected.protectedMask[i]! > 0) {
        protectedHits += 1;
      }
    }
    if (protectedHits > 0) {
      clearRequired = 0;
      reasons.push(`protected-mask-overlap: ${protectedHits} px masked inside protectedMask`);
    }
  }

  if (expected.protectedBoxes && expected.protectedBoxes.length > 0) {
    const protectedRegion = rasterizeBoxes(expected.protectedBoxes, width, height);
    if (!protectedRegion) return fail('invalid-protected-box', maskedPixels);
    let protectedBoxHits = 0;
    for (let i = 0; i < totalPixels; i += 1) {
      if (mask[i]! > 0 && protectedRegion[i]! > 0) {
        protectedBoxHits += 1;
      }
    }
    if (protectedBoxHits > 0) {
      clearRequired = 0;
      reasons.push(`protected-box-overlap: ${protectedBoxHits} px masked inside protectedBoxes`);
    }
  }

  if (expected.mustStayClearBoxes && expected.mustStayClearBoxes.length > 0) {
    const clearRes = scoreMaskClearRequired(mask, width, height, expected.mustStayClearBoxes);
    if (!clearRes) return fail('invalid-clear-box', maskedPixels);

    // Every clear box individually must stay under the leak cap (never pooled across boxes).
    let worstClearBoxIdx = -1;
    let worstClearBoxFracExact = 1;
    let worstClearBoxLeakExact = 0;
    for (let b = 0; b < expected.mustStayClearBoxes.length; b += 1) {
      const box = projectMaskBox(expected.mustStayClearBoxes[b]);
      if (!box) return fail('invalid-clear-box', maskedPixels);
      const area = box.width * box.height;
      let leaked = 0;
      for (let y = box.y; y < box.y + box.height; y += 1) {
        const row = y * width;
        for (let x = box.x; x < box.x + box.width; x += 1) {
          if (mask[row + x]! > 0) leaked += 1;
        }
      }
      const clearFrac = area > 0 ? (area - leaked) / area : 1;
      const leakFrac = area > 0 ? leaked / area : 0;
      if (clearFrac < worstClearBoxFracExact) {
        worstClearBoxFracExact = clearFrac;
        worstClearBoxLeakExact = leakFrac;
        worstClearBoxIdx = b;
      }
    }
    const effectiveClear = Math.min(clearRes.fraction, roundScore(worstClearBoxFracExact));
    clearRequired = Math.min(clearRequired, effectiveClear);
    if (worstClearBoxFracExact < thresholds.minClearRequired || clearRes.fraction < thresholds.minClearRequired) {
      reasons.push(
        `clear-box-below-bar: box[${worstClearBoxIdx}]=${roundScore(worstClearBoxFracExact)} < ${thresholds.minClearRequired} (leak=${roundScore(worstClearBoxLeakExact)})`,
      );
    }
  }

  return Object.freeze({
    kind: 'mask',
    passed: reasons.length === 0,
    coverRequired: roundScore(coverRequired),
    clearRequired: roundScore(clearRequired),
    iou,
    maskedPixels,
    totalPixels,
    failureReason: reasons.length > 0 ? reasons.join('; ') : null,
  });
}

export function scoreMeasurementAgainstExpected(
  values: Float64Array | readonly number[],
  expected: CapabilityMeasureExpectedAnswer,
): CapabilityMeasureScore {
  const arr = Array.from(values);
  if (arr.length !== expected.min.length || expected.min.length !== expected.max.length || arr.length === 0) {
    return Object.freeze({
      kind: 'measure',
      passed: false,
      values: Object.freeze(arr.map(roundScore)),
      maxError: 0,
      outOfRangeCount: Math.max(1, expected.min.length),
      failureReason: `measurement-length-mismatch: got ${arr.length}, expected ${expected.min.length}`,
    });
  }

  let maxError = 0;
  let outOfRangeCount = 0;
  const failures: string[] = [];

  for (let i = 0; i < arr.length; i += 1) {
    const v = arr[i]!;
    const lo = expected.min[i]!;
    const hi = expected.max[i]!;
    if (!Number.isFinite(v) || !Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
      outOfRangeCount += 1;
      failures.push(`slot[${i}]: non-finite-or-invalid-bound`);
      continue;
    }
    if (v < lo) {
      const err = lo - v;
      if (err > maxError) maxError = err;
      outOfRangeCount += 1;
      failures.push(`slot[${i}]=${roundScore(v)} < ${lo}`);
    } else if (v > hi) {
      const err = v - hi;
      if (err > maxError) maxError = err;
      outOfRangeCount += 1;
      failures.push(`slot[${i}]=${roundScore(v)} > ${hi}`);
    }
  }

  return Object.freeze({
    kind: 'measure',
    passed: outOfRangeCount === 0,
    values: Object.freeze(arr.map(roundScore)),
    maxError: roundScore(maxError),
    outOfRangeCount,
    failureReason: failures.length > 0 ? failures.join('; ') : null,
  });
}

export function scoreVerdictAgainstExpected(
  verdict: { readonly pass: boolean; readonly reasonCode: number },
  expected: CapabilityVerdictExpectedAnswer,
): CapabilityVerdictScore {
  const validCode = Number.isSafeInteger(verdict.reasonCode)
    && verdict.reasonCode >= 0
    && verdict.reasonCode < CAPABILITY_VERDICT_REASONS.length;
  if (!validCode) {
    return Object.freeze({
      kind: 'verdict',
      passed: false,
      actualPass: verdict.pass,
      expectedPass: expected.pass,
      reasonCode: verdict.reasonCode,
      failureReason: 'invalid-verdict-reason-code',
    });
  }

  if (verdict.pass !== expected.pass) {
    return Object.freeze({
      kind: 'verdict',
      passed: false,
      actualPass: verdict.pass,
      expectedPass: expected.pass,
      reasonCode: verdict.reasonCode,
      failureReason: `verdict-mismatch: got pass=${verdict.pass} (reason ${verdict.reasonCode}), expected pass=${expected.pass}`,
    });
  }

  if (
    expected.allowedReasonCodes
    && expected.allowedReasonCodes.length > 0
    && !expected.allowedReasonCodes.includes(verdict.reasonCode)
  ) {
    return Object.freeze({
      kind: 'verdict',
      passed: false,
      actualPass: verdict.pass,
      expectedPass: expected.pass,
      reasonCode: verdict.reasonCode,
      failureReason: `verdict-reason-mismatch: got ${verdict.reasonCode}, expected one of [${expected.allowedReasonCodes.join(', ')}]`,
    });
  }

  return Object.freeze({
    kind: 'verdict',
    passed: true,
    actualPass: verdict.pass,
    expectedPass: expected.pass,
    reasonCode: verdict.reasonCode,
    failureReason: null,
  });
}

// ── 5. Result scoring entry ────────────────────────────────────────

export function scoreValidatedResult(
  result: CapabilityValidatedResult,
  width: number,
  height: number,
  expected: CapabilityExpectedAnswer,
  maskThresholds?: Partial<CapabilityMaskThresholds> | ResolvedMaskThresholdPolicy,
  maskMustStayNearCover = false,
  negativesMustBeEmpty = false,
  boxTargetMode: CapabilityMaskBoxTargetMode = 'full-box',
  photoRgba?: Uint8Array,
): CapabilityPhotoScore {
  if (expected.kind === 'mask') {
    if (result.kind !== 'exclusion-mask' && result.kind !== 'subject-mask') {
      return Object.freeze({
        kind: 'mask',
        passed: false,
        coverRequired: 0,
        clearRequired: 0,
        iou: null,
        maskedPixels: 0,
        totalPixels: validDimensions(width, height) ? width * height : 0,
        failureReason: `output-kind-mismatch: got ${result.kind}, expected mask`,
      });
    }
    return scoreMaskAgainstExpected(
      result.mask,
      width,
      height,
      expected,
      maskThresholds,
      result.kind === 'exclusion-mask',
      maskMustStayNearCover,
      negativesMustBeEmpty,
      boxTargetMode,
      photoRgba,
    );
  }

  if (expected.kind === 'measure') {
    if (result.kind !== 'measurement') {
      return Object.freeze({
        kind: 'measure',
        passed: false,
        values: Object.freeze([]),
        maxError: 0,
        outOfRangeCount: expected.min.length,
        failureReason: `output-kind-mismatch: got ${result.kind}, expected measurement`,
      });
    }
    return scoreMeasurementAgainstExpected(result.values, expected);
  }

  if (result.kind !== 'verdict') {
    return Object.freeze({
      kind: 'verdict',
      passed: false,
      actualPass: false,
      expectedPass: expected.pass,
      reasonCode: 0,
      failureReason: `output-kind-mismatch: got ${result.kind}, expected verdict`,
    });
  }
  return scoreVerdictAgainstExpected(result, expected);
}

/**
 * Summarizes an expected answer by projecting strictly onto declared primitive fields so no
 * caller-attached extra properties, getters, or typed arrays can ever reach an author request.
 */
export function summarizeExpectedAnswer(
  expected: CapabilityExpectedAnswer,
  width: number,
  height: number,
): CapabilityExpectedSummary {
  if (expected.kind === 'mask') {
    let referencePositivePixels = 0;
    if (expected.referenceMask instanceof Uint8Array) {
      const limit = Math.min(expected.referenceMask.length, width * height);
      for (let i = 0; i < limit; i += 1) {
        if (expected.referenceMask[i]! > 0) referencePositivePixels += 1;
      }
    }
    const mustCoverBoxes: CapabilityMaskBox[] = [];
    if (Array.isArray(expected.mustCoverBoxes)) {
      for (let i = 0; i < expected.mustCoverBoxes.length; i += 1) {
        const projected = projectMaskBox(expected.mustCoverBoxes[i]);
        if (projected) mustCoverBoxes.push(projected);
      }
    }
    const mustStayClearBoxes: CapabilityMaskBox[] = [];
    if (Array.isArray(expected.mustStayClearBoxes)) {
      for (let i = 0; i < expected.mustStayClearBoxes.length; i += 1) {
        const projected = projectMaskBox(expected.mustStayClearBoxes[i]);
        if (projected) mustStayClearBoxes.push(projected);
      }
    }
    let protectedPixels = 0;
    if (expected.protectedMask instanceof Uint8Array) {
      const limit = Math.min(expected.protectedMask.length, width * height);
      for (let i = 0; i < limit; i += 1) {
        if (expected.protectedMask[i]! > 0) protectedPixels += 1;
      }
    }
    const protectedBoxes: CapabilityMaskBox[] = [];
    if (Array.isArray(expected.protectedBoxes)) {
      for (let i = 0; i < expected.protectedBoxes.length; i += 1) {
        const projected = projectMaskBox(expected.protectedBoxes[i]);
        if (projected) protectedBoxes.push(projected);
      }
    }
    const mode = expected.referenceMask !== undefined
      ? 'reference-mask'
      : expected.expectEmpty === true && mustCoverBoxes.length === 0
        ? 'empty'
        : 'boxes';
    return Object.freeze({
      kind: 'mask',
      mode,
      referencePositivePixels,
      mustCoverBoxes: Object.freeze(mustCoverBoxes),
      mustStayClearBoxes: Object.freeze(mustStayClearBoxes),
      ...(expected.protectedMask !== undefined ? { protectedPixels } : {}),
      ...(protectedBoxes.length > 0 ? { protectedBoxes: Object.freeze(protectedBoxes) } : {}),
      expectEmpty: expected.expectEmpty === true,
    });
  }

  if (expected.kind === 'measure') {
    const min = readOwnNumberArray(expected.min, CAPABILITY_HARD_CEILINGS.maxMeasurementCount) ?? Object.freeze([]);
    const max = readOwnNumberArray(expected.max, CAPABILITY_HARD_CEILINGS.maxMeasurementCount) ?? Object.freeze([]);
    return Object.freeze({
      kind: 'measure',
      count: min.length,
      min,
      max,
    });
  }

  const allowed = expected.allowedReasonCodes !== undefined
    ? (readOwnNumberArray(expected.allowedReasonCodes, CAPABILITY_VERDICT_REASONS.length) ?? Object.freeze([]))
    : Object.freeze([]);
  return Object.freeze({
    kind: 'verdict',
    pass: Boolean(expected.pass),
    allowedReasonCodes: allowed,
  });
}

/**
 * Deterministic integer box-area downsampler (or nearest upsampler when source is smaller) for
 * RGBA8 rasters. Produces bit-identical bytes across Node and browsers without touching Canvas2D.
 */
export function resampleRgba8Deterministic(
  rgba: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Uint8Array {
  if (!validDimensions(srcWidth, srcHeight) || !validDimensions(dstWidth, dstHeight)) {
    throw new RangeError('Invalid raster dimensions for deterministic resampling.');
  }
  if (rgba.byteLength !== srcWidth * srcHeight * 4) {
    throw new RangeError('RGBA8 buffer length does not match source dimensions.');
  }
  const srcBytes = copyByteInput(rgba);
  if (!srcBytes || srcBytes.byteLength !== srcWidth * srcHeight * 4) {
    throw new RangeError('Invalid RGBA8 byte view for deterministic resampling.');
  }
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    return srcBytes;
  }

  const out = new Uint8Array(dstWidth * dstHeight * 4);
  for (let dy = 0; dy < dstHeight; dy += 1) {
    const sy0 = Math.floor((dy * srcHeight) / dstHeight);
    const sy1 = Math.max(sy0 + 1, Math.floor(((dy + 1) * srcHeight) / dstHeight));
    for (let dx = 0; dx < dstWidth; dx += 1) {
      const sx0 = Math.floor((dx * srcWidth) / dstWidth);
      const sx1 = Math.max(sx0 + 1, Math.floor(((dx + 1) * srcWidth) / dstWidth));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1 && sy < srcHeight; sy += 1) {
        const row = sy * srcWidth;
        for (let sx = sx0; sx < sx1 && sx < srcWidth; sx += 1) {
          const idx = (row + sx) * 4;
          r += srcBytes[idx]!;
          g += srcBytes[idx + 1]!;
          b += srcBytes[idx + 2]!;
          a += srcBytes[idx + 3]!;
          count += 1;
        }
      }
      const dst = (dy * dstWidth + dx) * 4;
      const denom = count > 0 ? count : 1;
      out[dst] = Math.round(r / denom);
      out[dst + 1] = Math.round(g / denom);
      out[dst + 2] = Math.round(b / denom);
      out[dst + 3] = Math.round(a / denom);
    }
  }
  return out;
}

// ── 6. Thumbnails and look-alike families ────────────────────────────────────────

/** Builds a bounded aspect-preserving RGBA8 thumbnail for opt-in sample sharing. */
export function buildSampleThumbnailRgba8(
  rgba: Uint8Array,
  width: number,
  height: number,
  maxEdge: number,
): { readonly width: number; readonly height: number; readonly rgba: Uint8Array } {
  const cappedEdge = Math.max(16, Math.min(512, Math.floor(maxEdge)));
  const longEdge = Math.max(width, height);
  if (longEdge <= cappedEdge) {
    const copied = copyByteInput(rgba);
    if (!copied) throw new RangeError('Invalid RGBA8 byte view for thumbnail creation.');
    return Object.freeze({ width, height, rgba: copied });
  }
  const scale = cappedEdge / longEdge;
  const dstWidth = Math.max(1, Math.round(width * scale));
  const dstHeight = Math.max(1, Math.round(height * scale));
  return Object.freeze({
    width: dstWidth,
    height: dstHeight,
    rgba: resampleRgba8Deterministic(rgba, width, height, dstWidth, dstHeight),
  });
}

/** Computes a deterministic 96 x 96 Rec.601 grayscale thumbnail for near-duplicate screening. */
export function computePhotoGrayscaleThumbnail96(photo: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}): Float64Array {
  const edge = CAPABILITY_NEAR_DUPLICATE_THUMB_EDGE;
  const small = resampleRgba8Deterministic(photo.rgba, photo.width, photo.height, edge, edge);
  const gray = new Float64Array(edge * edge);
  for (let i = 0; i < gray.length; i += 1) {
    const p = i * 4;
    gray[i] = 0.299 * small[p]! + 0.587 * small[p + 1]! + 0.114 * small[p + 2]!;
  }
  return gray;
}

/** Computes Pearson correlation between two 96 x 96 grayscale thumbnails (`[-1, 1]`). */
export function computeGrayscaleCorrelation96(a: Float64Array, b: Float64Array): number {
  const n = a.length;
  if (n === 0 || n !== b.length) return 0;
  let meanA = 0;
  let meanB = 0;
  for (let i = 0; i < n; i += 1) {
    meanA += a[i]!;
    meanB += b[i]!;
  }
  meanA /= n;
  meanB /= n;

  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i += 1) {
    const da = a[i]! - meanA;
    const db = b[i]! - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }

  if (varA <= 1e-12 && varB <= 1e-12) {
    return Math.abs(meanA - meanB) <= 1e-6 ? 1 : 0;
  }
  if (varA <= 1e-12 || varB <= 1e-12) return 0;
  const corr = cov / Math.sqrt(varA * varB);
  return Math.max(-1, Math.min(1, corr));
}

/** Computes Pearson correlation on the overlapping region of two 96 x 96 thumbnails shifted by `(dx, dy)`. */
export function computeShiftedGrayscaleCorrelation96(
  a: Float64Array,
  b: Float64Array,
  dx: number,
  dy: number,
): number {
  const edge = CAPABILITY_NEAR_DUPLICATE_THUMB_EDGE;
  const expectedLen = edge * edge;
  if (a.length !== expectedLen || b.length !== expectedLen) return 0;
  if (dx === 0 && dy === 0) return computeGrayscaleCorrelation96(a, b);
  if (!Number.isSafeInteger(dx) || !Number.isSafeInteger(dy)) return 0;
  if (Math.abs(dx) >= edge || Math.abs(dy) >= edge) return 0;

  const x0 = dx < 0 ? -dx : 0;
  const x1 = dx > 0 ? edge - dx : edge;
  const y0 = dy < 0 ? -dy : 0;
  const y1 = dy > 0 ? edge - dy : edge;
  const n = (x1 - x0) * (y1 - y0);
  if (n <= 0) return 0;

  let sumA = 0;
  let sumB = 0;
  let sumAA = 0;
  let sumBB = 0;
  let sumAB = 0;
  for (let y = y0; y < y1; y += 1) {
    const rowA = y * edge;
    const rowB = (y + dy) * edge + dx;
    for (let x = x0; x < x1; x += 1) {
      const va = a[rowA + x]!;
      const vb = b[rowB + x]!;
      sumA += va;
      sumB += vb;
      sumAA += va * va;
      sumBB += vb * vb;
      sumAB += va * vb;
    }
  }

  const varA = sumAA - (sumA * sumA) / n;
  const varB = sumBB - (sumB * sumB) / n;
  if (varA <= 1e-12 && varB <= 1e-12) {
    return Math.abs(sumA / n - sumB / n) <= 1e-6 ? 1 : 0;
  }
  if (varA <= 1e-12 || varB <= 1e-12) return 0;
  const cov = sumAB - (sumA * sumB) / n;
  const corr = cov / Math.sqrt(varA * varB);
  return Math.max(-1, Math.min(1, corr));
}

/**
 * Shared near-duplicate predicate used identically by CLI family splitting, authoring, and proof
 * verification. Searches a bounded translation (`±maxShift` thumbnail pixels, default `±3` on
 * 96 x 96) before applying the Pearson correlation cutoff (`>= 0.90`).
 */
export function isNearDuplicatePhoto96(
  thumbA: Float64Array,
  thumbB: Float64Array,
  threshold = CAPABILITY_NEAR_DUPLICATE_CORRELATION,
  maxShift = CAPABILITY_NEAR_DUPLICATE_SHIFT_PX,
): boolean {
  if (computeGrayscaleCorrelation96(thumbA, thumbB) >= threshold) return true;
  const radius = Math.max(0, Math.floor(maxShift));
  for (let dy = -radius; dy <= radius; dy += 1) {
    for (let dx = -radius; dx <= radius; dx += 1) {
      if (dx === 0 && dy === 0) continue;
      if (computeShiftedGrayscaleCorrelation96(thumbA, thumbB, dx, dy) >= threshold) {
        return true;
      }
    }
  }
  return false;
}

export interface FamilySplitPhotoItem {
  readonly photo: {
    readonly id: string;
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8Array;
  };
  readonly photoDigest?: string;
}

/**
 * Deterministically clusters photos into similarity families (single-linkage connected components
 * where exact content-digest equality or 96 x 96 grayscale correlation >= `threshold` links two
 * photos into the same family). Members within each family and families overall are sorted by id.
 */
export function clusterPhotosIntoFamilies<T extends FamilySplitPhotoItem>(
  items: readonly T[],
  threshold = CAPABILITY_NEAR_DUPLICATE_CORRELATION,
): readonly (readonly T[])[] {
  const sorted = [...items].sort((a, b) => (a.photo.id < b.photo.id ? -1 : a.photo.id > b.photo.id ? 1 : 0));
  const n = sorted.length;
  if (n === 0) return Object.freeze([]);

  const thumbs = sorted.map((item) => computePhotoGrayscaleThumbnail96(item.photo));
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]!]!;
      cur = parent[cur]!;
    }
    return cur;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra === rb) return;
    if (ra < rb) parent[rb] = ra;
    else parent[ra] = rb;
  };

  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const sameDigest = sorted[i]!.photoDigest !== undefined
        && sorted[j]!.photoDigest !== undefined
        && sorted[i]!.photoDigest === sorted[j]!.photoDigest;
      if (sameDigest || isNearDuplicatePhoto96(thumbs[i]!, thumbs[j]!, threshold)) {
        union(i, j);
      }
    }
  }

  const byRoot = new Map<number, T[]>();
  for (let i = 0; i < n; i += 1) {
    const r = find(i);
    let group = byRoot.get(r);
    if (!group) {
      group = [];
      byRoot.set(r, group);
    }
    group.push(sorted[i]!);
  }

  const families = Array.from(byRoot.values()).map((group) => Object.freeze(group));
  families.sort((a, b) => (a[0]!.photo.id < b[0]!.photo.id ? -1 : a[0]!.photo.id > b[0]!.photo.id ? 1 : 0));
  return Object.freeze(families);
}

/**
 * Deterministically splits items into `samples` and `heldOut` by whole similarity family so no
 * exact duplicate or near-duplicate family is ever split across samples and held-out.
 * When `classifyPolarity` is supplied, positive and negative families are distributed across both
 * sides when enough distinct families exist while honouring `minHeldOut` as closely as possible.
 */
export function splitItemsByFamily<T extends FamilySplitPhotoItem>(
  items: readonly T[],
  options?: {
    readonly targetSampleCount?: number;
    readonly minHeldOut?: number;
    readonly threshold?: number;
    readonly classifyPolarity?: (item: T) => CapabilityExpectedPolarity;
  },
): {
  readonly samples: readonly T[];
  readonly heldOut: readonly T[];
  readonly families: readonly (readonly T[])[];
} {
  const families = clusterPhotosIntoFamilies(items, options?.threshold ?? CAPABILITY_NEAR_DUPLICATE_CORRELATION);
  const total = items.length;
  const minHeldOut = options?.minHeldOut ?? CAPABILITY_MIN_HELD_OUT_PHOTOS;
  const targetSamples = options?.targetSampleCount ?? Math.max(1, Math.min(total - minHeldOut, Math.floor(total / 2)));

  const classify = options?.classifyPolarity;
  const sampleFamilies: Array<readonly T[]> = [];
  const heldOutFamilies: Array<readonly T[]> = [];

  if (!classify) {
    let sampleCount = 0;
    let remainingItems = total;
    for (const fam of families) {
      remainingItems -= fam.length;
      if (sampleCount === 0 || (sampleCount < targetSamples && remainingItems >= minHeldOut)) {
        sampleFamilies.push(fam);
        sampleCount += fam.length;
      } else {
        heldOutFamilies.push(fam);
      }
    }
  } else {
    const posFamilies: Array<readonly T[]> = [];
    const negFamilies: Array<readonly T[]> = [];
    const neutralFamilies: Array<readonly T[]> = [];

    for (const fam of families) {
      let hasPos = false;
      let hasNeg = false;
      for (const item of fam) {
        const p = classify(item);
        if (p === 'positive') hasPos = true;
        else if (p === 'negative') hasNeg = true;
      }
      if (hasPos) posFamilies.push(fam);
      else if (hasNeg) negFamilies.push(fam);
      else neutralFamilies.push(fam);
    }

    const sampleFraction = total > 0 ? Math.max(0.1, Math.min(0.9, targetSamples / total)) : 0.5;
    const assignBucket = (bucket: readonly (readonly T[])[], ensureHeldOutMin: number): void => {
      if (bucket.length === 0) return;
      if (bucket.length === 1) {
        sampleFamilies.push(bucket[0]!);
        return;
      }
      const bucketItems = bucket.reduce((acc, f) => acc + f.length, 0);
      const targetBucketSamples = Math.max(1, Math.round(bucketItems * sampleFraction));
      let bucketSampleItems = 0;
      let remainingFamilies = bucket.length;
      let remainingItems = bucketItems;

      for (const fam of bucket) {
        remainingFamilies -= 1;
        remainingItems -= fam.length;
        const mustLeaveForHeldOut = remainingFamilies < ensureHeldOutMin;
        if (!mustLeaveForHeldOut && (bucketSampleItems === 0 || bucketSampleItems < targetBucketSamples)) {
          sampleFamilies.push(fam);
          bucketSampleItems += fam.length;
        } else {
          heldOutFamilies.push(fam);
        }
      }
      // Guarantee at least one family goes to held-out when bucket has >= 2 families.
      if (ensureHeldOutMin > 0 && remainingItems === 0 && sampleFamilies.length > 1) {
        const moved = sampleFamilies.pop();
        if (moved) heldOutFamilies.push(moved);
      }
    };

    // Split positive families first (reserving at least 1 positive family for held-out when >= 2 exist).
    assignBucket(posFamilies, posFamilies.length >= 2 ? 1 : 0);
    // Split negative-only families (reserving at least 1 negative family for held-out when >= 2 exist).
    assignBucket(negFamilies, negFamilies.length >= 2 ? 1 : 0);
    // Split any neutral families.
    assignBucket(neutralFamilies, neutralFamilies.length >= 2 ? 1 : 0);

    // If heldOut has fewer than minHeldOut items, move whole excess families from samples -> heldOut
    // while keeping at least one sample family (and preserving positive/negative presence where possible).
    let heldOutCount = heldOutFamilies.reduce((acc, f) => acc + f.length, 0);
    while (heldOutCount < minHeldOut && sampleFamilies.length > 1) {
      const moved = sampleFamilies.pop()!;
      heldOutFamilies.push(moved);
      heldOutCount += moved.length;
    }
  }

  const samples = sampleFamilies
    .flat()
    .sort((a, b) => (a.photo.id < b.photo.id ? -1 : a.photo.id > b.photo.id ? 1 : 0));
  const heldOut = heldOutFamilies
    .flat()
    .sort((a, b) => (a.photo.id < b.photo.id ? -1 : a.photo.id > b.photo.id ? 1 : 0));

  return Object.freeze({
    samples: Object.freeze(samples),
    heldOut: Object.freeze(heldOut),
    families,
  });
}
