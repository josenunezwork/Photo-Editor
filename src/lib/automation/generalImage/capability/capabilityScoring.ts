/**
 * Pure, deterministic scoring and raster-downsampling helpers for `project-capability-v1` authoring
 * and proof verification.
 *
 * Supports all three capability task kinds (`mask`, `measure`, `verdict`) with fixed named
 * threshold constants for mask evaluation (`coverRequired`, `clearRequired`, `iou`). Also provides
 * deterministic integer box-area downsampling for `256 x 256` set-reduction rasters and optional
 * opt-in sample thumbnails.
 *
 * Fail direction: wrong-size masks, non-binary exclusion masks, out-of-bounds or degenerate boxes,
 * non-finite measurements, or missing expectations always score as `{ passed: false }` with an
 * explicit failure reason, never as a pass.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityAuthoring.ts` and
 * `capabilityProof.ts` call these scorers during sample tuning, held-out verification, and proof
 * re-verification.
 */
import {
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_VERDICT_REASONS,
  type CapabilityValidatedResult,
} from './capabilityProtocol';

/** Minimum fraction of required-cover pixels that a candidate mask must cover (`>= 85%`). */
export const CAPABILITY_MASK_MIN_COVER_REQUIRED = 0.85;

/** Minimum fraction of required-clear pixels that a candidate mask must leave unmasked (`>= 98%`). */
export const CAPABILITY_MASK_MIN_CLEAR_REQUIRED = 0.98;

/** Maximum allowed leak fraction inside required-clear regions (`1 - CAPABILITY_MASK_MIN_CLEAR_REQUIRED`). */
export const CAPABILITY_MASK_MAX_CLEAR_LEAK = 0.02;

/** Minimum Intersection-over-Union required when scoring against a non-empty pixel reference mask. */
export const CAPABILITY_MASK_MIN_IOU = 0.70;

/** Maximum allowed false-positive pixel fraction when a negative-control photo expects an empty mask. */
export const CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION = 0.001;

export interface CapabilityMaskThresholds {
  readonly minCoverRequired: number;
  readonly minClearRequired: number;
  readonly minIoU: number;
  readonly maxEmptyFalsePositiveFraction: number;
}

export const CAPABILITY_MASK_DEFAULT_THRESHOLDS: CapabilityMaskThresholds = Object.freeze({
  minCoverRequired: CAPABILITY_MASK_MIN_COVER_REQUIRED,
  minClearRequired: CAPABILITY_MASK_MIN_CLEAR_REQUIRED,
  minIoU: CAPABILITY_MASK_MIN_IOU,
  maxEmptyFalsePositiveFraction: CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION,
});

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

export function isValidMaskBox(box: CapabilityMaskBox, width: number, height: number): boolean {
  return Number.isSafeInteger(box.x)
    && Number.isSafeInteger(box.y)
    && Number.isSafeInteger(box.width)
    && Number.isSafeInteger(box.height)
    && box.x >= 0
    && box.y >= 0
    && box.width >= 1
    && box.height >= 1
    && box.x + box.width <= width
    && box.y + box.height <= height;
}

function rasterizeBoxes(
  boxes: readonly CapabilityMaskBox[],
  width: number,
  height: number,
): Uint8Array | null {
  const out = new Uint8Array(width * height);
  for (let i = 0; i < boxes.length; i += 1) {
    const box = boxes[i]!;
    if (!isValidMaskBox(box, width, height)) return null;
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
    const box = target[b]!;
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
 * or rectangular clear boxes. Returns `null` fail-closed on invalid dimensions or box coordinates.
 */
export function scoreMaskClearRequired(
  mask: Uint8Array,
  width: number,
  height: number,
  target: Uint8Array | readonly CapabilityMaskBox[],
): MaskClearScore | null {
  if (validateMaskArray(mask, width, height, false) !== null) return null;
  const total = width * height;

  const clearRegion = target instanceof Uint8Array
    ? (target.length === total ? target : null)
    : rasterizeBoxes(target, width, height);
  if (!clearRegion) return null;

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
  });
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

export function resolveMaskThresholds(
  overrides?: Partial<CapabilityMaskThresholds>,
): CapabilityMaskThresholds | null {
  const minCoverRequired = overrides?.minCoverRequired ?? CAPABILITY_MASK_MIN_COVER_REQUIRED;
  const minClearRequired = overrides?.minClearRequired ?? CAPABILITY_MASK_MIN_CLEAR_REQUIRED;
  const minIoU = overrides?.minIoU ?? CAPABILITY_MASK_MIN_IOU;
  const maxEmptyFalsePositiveFraction =
    overrides?.maxEmptyFalsePositiveFraction ?? CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION;
  if (
    !Number.isFinite(minCoverRequired) || minCoverRequired < 0 || minCoverRequired > 1
    || !Number.isFinite(minClearRequired) || minClearRequired < 0 || minClearRequired > 1
    || !Number.isFinite(minIoU) || minIoU < 0 || minIoU > 1
    || !Number.isFinite(maxEmptyFalsePositiveFraction)
    || maxEmptyFalsePositiveFraction < 0
    || maxEmptyFalsePositiveFraction > 1
  ) {
    return null;
  }
  return Object.freeze({
    minCoverRequired,
    minClearRequired,
    minIoU,
    maxEmptyFalsePositiveFraction,
  });
}

export function validateExpectedAnswer(
  expected: CapabilityExpectedAnswer,
  width: number,
  height: number,
): string | null {
  if (!validDimensions(width, height)) return 'invalid-dimensions';
  if (expected.kind === 'mask') {
    const hasRef = expected.referenceMask !== undefined;
    const hasCover = (expected.mustCoverBoxes?.length ?? 0) > 0;
    const hasClear = (expected.mustStayClearBoxes?.length ?? 0) > 0;
    const hasEmpty = expected.expectEmpty === true;
    if (!hasRef && !hasCover && !hasClear && !hasEmpty) {
      return 'missing-mask-expectation';
    }
    if (hasRef) {
      if (!(expected.referenceMask instanceof Uint8Array) || expected.referenceMask.length !== width * height) {
        return 'wrong-reference-mask-size';
      }
    }
    if (expected.mustCoverBoxes) {
      for (const box of expected.mustCoverBoxes) {
        if (!isValidMaskBox(box, width, height)) return 'invalid-cover-box';
      }
    }
    if (expected.mustStayClearBoxes) {
      for (const box of expected.mustStayClearBoxes) {
        if (!isValidMaskBox(box, width, height)) return 'invalid-clear-box';
      }
    }
    return null;
  }

  if (expected.kind === 'measure') {
    if (
      expected.min.length === 0
      || expected.min.length > CAPABILITY_HARD_CEILINGS.maxMeasurementCount
      || expected.min.length !== expected.max.length
    ) {
      return 'invalid-measurement-expectation';
    }
    for (let i = 0; i < expected.min.length; i += 1) {
      const lo = expected.min[i]!;
      const hi = expected.max[i]!;
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo > hi) {
        return 'invalid-measurement-bounds';
      }
    }
    return null;
  }

  if (typeof expected.pass !== 'boolean') return 'invalid-verdict-expectation';
  if (expected.allowedReasonCodes) {
    for (const code of expected.allowedReasonCodes) {
      if (!Number.isSafeInteger(code) || code < 0 || code >= CAPABILITY_VERDICT_REASONS.length) {
        return 'invalid-verdict-reason-code';
      }
    }
  }
  return null;
}

/**
 * Evaluates a candidate mask against a reference mask, cover/clear boxes, or an empty-mask target.
 * Fails closed on any shape, value, or expectation error.
 */
export function scoreMaskAgainstExpected(
  mask: Uint8Array,
  width: number,
  height: number,
  expected: CapabilityMaskExpectedAnswer,
  thresholdsInput?: Partial<CapabilityMaskThresholds>,
  binaryOnly = true,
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

  const thresholds = resolveMaskThresholds(thresholdsInput);
  if (!thresholds) return fail('invalid-thresholds');

  let maskedPixels = 0;
  for (let i = 0; i < totalPixels; i += 1) {
    if (mask[i]! > 0) maskedPixels += 1;
  }

  const reasons: string[] = [];
  let coverRequired = 1;
  let clearRequired = 1;
  let iou: number | null = null;

  if (expected.expectEmpty === true) {
    const fpFraction = totalPixels > 0 ? maskedPixels / totalPixels : 0;
    clearRequired = roundScore(1 - fpFraction);
    iou = maskedPixels === 0 ? 1 : 0;
    if (fpFraction > thresholds.maxEmptyFalsePositiveFraction) {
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
      if (fpFraction > thresholds.maxEmptyFalsePositiveFraction) {
        reasons.push(
          `empty-reference-false-positives: maskedFraction=${roundScore(fpFraction)} > ${thresholds.maxEmptyFalsePositiveFraction}`,
        );
      }
    } else {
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
    const coverRes = scoreMaskCoverRequired(mask, width, height, expected.mustCoverBoxes);
    if (!coverRes) return fail('invalid-cover-box', maskedPixels);
    const effectiveCover = Math.min(coverRes.fraction, coverRes.worstBoxFraction);
    coverRequired = Math.min(coverRequired, effectiveCover);
    if (effectiveCover < thresholds.minCoverRequired) {
      reasons.push(`cover-box-below-bar: ${effectiveCover} < ${thresholds.minCoverRequired}`);
    }
  }

  if (expected.mustStayClearBoxes && expected.mustStayClearBoxes.length > 0) {
    const clearRes = scoreMaskClearRequired(mask, width, height, expected.mustStayClearBoxes);
    if (!clearRes) return fail('invalid-clear-box', maskedPixels);
    clearRequired = Math.min(clearRequired, clearRes.fraction);
    if (clearRes.fraction < thresholds.minClearRequired) {
      reasons.push(`clear-box-below-bar: ${clearRes.fraction} < ${thresholds.minClearRequired}`);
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

export function scoreValidatedResult(
  result: CapabilityValidatedResult,
  width: number,
  height: number,
  expected: CapabilityExpectedAnswer,
  maskThresholds?: Partial<CapabilityMaskThresholds>,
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

/** Summarizes an expected answer without leaking pixel arrays (safe for author requests). */
export function summarizeExpectedAnswer(
  expected: CapabilityExpectedAnswer,
  width: number,
  height: number,
): CapabilityExpectedSummary {
  if (expected.kind === 'mask') {
    let referencePositivePixels = 0;
    if (expected.referenceMask) {
      const limit = Math.min(expected.referenceMask.length, width * height);
      for (let i = 0; i < limit; i += 1) {
        if (expected.referenceMask[i]! > 0) referencePositivePixels += 1;
      }
    }
    const mode = expected.referenceMask !== undefined
      ? 'reference-mask'
      : expected.expectEmpty === true && (expected.mustCoverBoxes?.length ?? 0) === 0
        ? 'empty'
        : 'boxes';
    return Object.freeze({
      kind: 'mask',
      mode,
      referencePositivePixels,
      mustCoverBoxes: Object.freeze((expected.mustCoverBoxes ?? []).map((b) => Object.freeze({ ...b }))),
      mustStayClearBoxes: Object.freeze((expected.mustStayClearBoxes ?? []).map((b) => Object.freeze({ ...b }))),
      expectEmpty: expected.expectEmpty === true,
    });
  }

  if (expected.kind === 'measure') {
    return Object.freeze({
      kind: 'measure',
      count: expected.min.length,
      min: Object.freeze([...expected.min]),
      max: Object.freeze([...expected.max]),
    });
  }

  return Object.freeze({
    kind: 'verdict',
    pass: expected.pass,
    allowedReasonCodes: Object.freeze([...(expected.allowedReasonCodes ?? [])]),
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
  if (srcWidth === dstWidth && srcHeight === dstHeight) {
    return rgba.slice();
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
          r += rgba[idx]!;
          g += rgba[idx + 1]!;
          b += rgba[idx + 2]!;
          a += rgba[idx + 3]!;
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
    return Object.freeze({ width, height, rgba: rgba.slice() });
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
