import { describe, expect, it } from 'vitest';

import {
  buildSampleThumbnailRgba8,
  CAPABILITY_MASK_DEFAULT_THRESHOLDS,
  CAPABILITY_MASK_MAX_CLEAR_LEAK,
  CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION,
  CAPABILITY_MASK_MIN_CLEAR_REQUIRED,
  CAPABILITY_MASK_MIN_COVER_REQUIRED,
  CAPABILITY_MASK_MIN_IOU,
  resampleRgba8Deterministic,
  scoreMaskAgainstExpected,
  scoreMaskClearRequired,
  scoreMaskCoverRequired,
  scoreMaskIoU,
  scoreMeasurementAgainstExpected,
  scoreVerdictAgainstExpected,
  summarizeExpectedAnswer,
} from './capabilityScoring';

function makeBoxMask(
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): Uint8Array {
  const mask = new Uint8Array(width * height);
  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      mask[y * width + x] = 255;
    }
  }
  return mask;
}

describe('capabilityScoring', () => {
  it('exports fixed named threshold constants consistently', () => {
    expect(CAPABILITY_MASK_MIN_COVER_REQUIRED).toBe(0.85);
    expect(CAPABILITY_MASK_MIN_CLEAR_REQUIRED).toBe(0.98);
    expect(CAPABILITY_MASK_MAX_CLEAR_LEAK).toBeCloseTo(1 - CAPABILITY_MASK_MIN_CLEAR_REQUIRED, 10);
    expect(CAPABILITY_MASK_MIN_IOU).toBe(0.70);
    expect(CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION).toBe(0.001);
    expect(CAPABILITY_MASK_DEFAULT_THRESHOLDS).toEqual({
      minCoverRequired: CAPABILITY_MASK_MIN_COVER_REQUIRED,
      minClearRequired: CAPABILITY_MASK_MIN_CLEAR_REQUIRED,
      minIoU: CAPABILITY_MASK_MIN_IOU,
      maxEmptyFalsePositiveFraction: CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION,
    });
  });

  it('scores cover-required, clear-required, and IoU accurately for reference masks and boxes', () => {
    const ref = makeBoxMask(20, 20, 10, 10, 20, 20); // 100 pixels
    const exact = ref.slice();

    expect(scoreMaskCoverRequired(exact, 20, 20, ref)).toEqual({
      coveredPixels: 100,
      requiredPixels: 100,
      fraction: 1,
      worstBoxFraction: 1,
    });
    expect(scoreMaskIoU(exact, ref, 20, 20)).toEqual({
      intersection: 100,
      union: 100,
      actualPixels: 100,
      referencePixels: 100,
      iou: 1,
    });

    const passRef = scoreMaskAgainstExpected(exact, 20, 20, { kind: 'mask', referenceMask: ref });
    expect(passRef.passed).toBe(true);
    expect(passRef.coverRequired).toBe(1);
    expect(passRef.clearRequired).toBe(1);
    expect(passRef.iou).toBe(1);

    // Partial coverage below CAPABILITY_MASK_MIN_COVER_REQUIRED (0.85) fails.
    const partial = makeBoxMask(20, 20, 10, 10, 18, 20); // 80/100 = 0.80
    const failCover = scoreMaskAgainstExpected(partial, 20, 20, { kind: 'mask', referenceMask: ref });
    expect(failCover.passed).toBe(false);
    expect(failCover.coverRequired).toBe(0.8);
    expect(failCover.failureReason).toContain('cover-required-below-bar');

    // Box-based scoring passes when cover box is covered and clear box is untouched.
    const boxPass = scoreMaskAgainstExpected(exact, 20, 20, {
      kind: 'mask',
      mustCoverBoxes: [{ x: 10, y: 10, width: 10, height: 10 }],
      mustStayClearBoxes: [{ x: 0, y: 0, width: 10, height: 10 }],
    });
    expect(boxPass.passed).toBe(true);
    expect(boxPass.coverRequired).toBe(1);
    expect(boxPass.clearRequired).toBe(1);

    // Leaking into a clear box above 2% fails closed.
    const leaky = exact.slice();
    leaky[0] = 255;
    leaky[1] = 255;
    leaky[2] = 255; // 3 / 100 = 3% leak > 2%
    const clearScore = scoreMaskClearRequired(leaky, 20, 20, [{ x: 0, y: 0, width: 10, height: 10 }]);
    expect(clearScore?.leakedPixels).toBe(3);
    expect(clearScore?.fraction).toBe(0.97);
    const boxFail = scoreMaskAgainstExpected(leaky, 20, 20, {
      kind: 'mask',
      mustCoverBoxes: [{ x: 10, y: 10, width: 10, height: 10 }],
      mustStayClearBoxes: [{ x: 0, y: 0, width: 10, height: 10 }],
    });
    expect(boxFail.passed).toBe(false);
    expect(boxFail.failureReason).toContain('clear-box-below-bar');
  });

  it('fails closed on wrong-size masks, non-binary exclusion masks, out-of-bounds boxes, and empty expectations', () => {
    const wrongSize = new Uint8Array(10);
    const resWrong = scoreMaskAgainstExpected(wrongSize, 20, 20, {
      kind: 'mask',
      expectEmpty: true,
    });
    expect(resWrong.passed).toBe(false);
    expect(resWrong.failureReason).toBe('wrong-mask-size');

    const nonBinary = new Uint8Array(20 * 20);
    nonBinary[5] = 128;
    const resNonBin = scoreMaskAgainstExpected(nonBinary, 20, 20, {
      kind: 'mask',
      expectEmpty: true,
    });
    expect(resNonBin.passed).toBe(false);
    expect(resNonBin.failureReason).toBe('non-binary-mask-value');

    const zero = new Uint8Array(20 * 20);
    const resOutOfBounds = scoreMaskAgainstExpected(zero, 20, 20, {
      kind: 'mask',
      mustCoverBoxes: [{ x: 15, y: 15, width: 10, height: 10 }],
    });
    expect(resOutOfBounds.passed).toBe(false);
    expect(resOutOfBounds.failureReason).toBe('invalid-cover-box');

    const resMissing = scoreMaskAgainstExpected(zero, 20, 20, { kind: 'mask' });
    expect(resMissing.passed).toBe(false);
    expect(resMissing.failureReason).toBe('missing-mask-expectation');

    // Negative control rejects false positives above threshold.
    const noisy = new Uint8Array(20 * 20);
    noisy[0] = 255; // 1/400 = 0.0025 > 0.001
    const resEmptyFail = scoreMaskAgainstExpected(noisy, 20, 20, { kind: 'mask', expectEmpty: true });
    expect(resEmptyFail.passed).toBe(false);
    expect(resEmptyFail.failureReason).toContain('expected-empty-mask');
  });

  it('scores measurements and verdicts fail-closed', () => {
    const mPass = scoreMeasurementAgainstExpected(new Float64Array([10.5, 20]), {
      kind: 'measure',
      min: [10, 15],
      max: [12, 25],
    });
    expect(mPass.passed).toBe(true);
    expect(mPass.maxError).toBe(0);

    const mFail = scoreMeasurementAgainstExpected(new Float64Array([9.5, Number.NaN]), {
      kind: 'measure',
      min: [10, 15],
      max: [12, 25],
    });
    expect(mFail.passed).toBe(false);
    expect(mFail.outOfRangeCount).toBe(2);

    const vPass = scoreVerdictAgainstExpected({ pass: false, reasonCode: 14 }, {
      kind: 'verdict',
      pass: false,
      allowedReasonCodes: [14],
    });
    expect(vPass.passed).toBe(true);

    const vFail = scoreVerdictAgainstExpected({ pass: true, reasonCode: 0 }, {
      kind: 'verdict',
      pass: false,
    });
    expect(vFail.passed).toBe(false);
  });

  it('summarizes expected answers without including pixel arrays and resamples deterministically', () => {
    const ref = makeBoxMask(10, 10, 0, 0, 5, 5);
    const summary = summarizeExpectedAnswer({ kind: 'mask', referenceMask: ref }, 10, 10);
    expect(summary).toEqual({
      kind: 'mask',
      mode: 'reference-mask',
      referencePositivePixels: 25,
      mustCoverBoxes: [],
      mustStayClearBoxes: [],
      expectEmpty: false,
    });
    expect('referenceMask' in summary).toBe(false);

    const rgba = new Uint8Array(8 * 8 * 4);
    for (let i = 0; i < 64; i += 1) {
      rgba[i * 4] = i * 3;
      rgba[i * 4 + 1] = 120;
      rgba[i * 4 + 2] = 200;
      rgba[i * 4 + 3] = 255;
    }
    const r1 = resampleRgba8Deterministic(rgba, 8, 8, 4, 4);
    const r2 = resampleRgba8Deterministic(rgba, 8, 8, 4, 4);
    expect(r1).toEqual(r2);
    expect(r1.byteLength).toBe(4 * 4 * 4);

    const thumb = buildSampleThumbnailRgba8(rgba, 8, 8, 16);
    expect(thumb.width).toBe(8);
    expect(thumb.height).toBe(8);
    expect(thumb.rgba).toEqual(rgba);
    expect(thumb.rgba).not.toBe(rgba);
  });
});
