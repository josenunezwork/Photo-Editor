import { describe, expect, it } from 'vitest';

import {
  buildSampleThumbnailRgba8,
  CAPABILITY_MASK_DEFAULT_THRESHOLDS,
  CAPABILITY_MASK_MAX_CLEAR_LEAK,
  CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION,
  CAPABILITY_MASK_MAX_EXTRA_OUTSIDE_COVER_RATIO,
  CAPABILITY_MASK_MIN_CLEAR_REQUIRED,
  CAPABILITY_MASK_MIN_COVER_REQUIRED,
  CAPABILITY_MASK_MIN_IOU,
  CAPABILITY_MASK_NEAR_COVER_MARGIN_PX,
  CAPABILITY_MIN_HELD_OUT_PHOTOS,
  CAPABILITY_NEAR_DUPLICATE_CORRELATION,
  clusterPhotosIntoFamilies,
  computeGrayscaleCorrelation96,
  computePhotoGrayscaleThumbnail96,
  isNearDuplicatePhoto96,
  resampleRgba8Deterministic,
  resolveMaskThresholdPolicy,
  scoreMaskAgainstExpected,
  scoreMaskClearRequired,
  scoreMaskCoverRequired,
  scoreMaskIoU,
  scoreMeasurementAgainstExpected,
  scoreVerdictAgainstExpected,
  splitItemsByFamily,
  summarizeExpectedAnswer,
  validateExpectedAnswer,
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

function makePatternRgba(width: number, height: number, seed: number): Uint8Array {
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      let v = 240;
      if (seed === 0 && x < width / 2) v = 40;
      else if (seed === 1 && y < height / 2) v = 40;
      else if (seed === 2 && ((x + y) % 8) < 4) v = 40;
      else if (seed === 3 && x > width / 3 && y > height / 3) v = 50;
      rgba[p] = v;
      rgba[p + 1] = v;
      rgba[p + 2] = v;
      rgba[p + 3] = 255;
    }
  }
  return rgba;
}

describe('capabilityScoring', () => {
  it('exports fixed named threshold constants consistently', () => {
    expect(CAPABILITY_MASK_MIN_COVER_REQUIRED).toBe(0.85);
    expect(CAPABILITY_MASK_MIN_CLEAR_REQUIRED).toBe(0.98);
    expect(CAPABILITY_MASK_MAX_CLEAR_LEAK).toBeCloseTo(1 - CAPABILITY_MASK_MIN_CLEAR_REQUIRED, 10);
    expect(CAPABILITY_MASK_MIN_IOU).toBe(0.70);
    expect(CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION).toBe(0.001);
    expect(CAPABILITY_MASK_MAX_EXTRA_OUTSIDE_COVER_RATIO).toBe(1.0);
    expect(CAPABILITY_MIN_HELD_OUT_PHOTOS).toBe(3);
    expect(CAPABILITY_NEAR_DUPLICATE_CORRELATION).toBe(0.90);
    expect(CAPABILITY_MASK_DEFAULT_THRESHOLDS).toEqual({
      minCoverRequired: CAPABILITY_MASK_MIN_COVER_REQUIRED,
      minClearRequired: CAPABILITY_MASK_MIN_CLEAR_REQUIRED,
      minIoU: CAPABILITY_MASK_MIN_IOU,
      maxEmptyFalsePositiveFraction: CAPABILITY_MASK_MAX_EMPTY_FALSE_POSITIVE_FRACTION,
      maxExtraOutsideCoverRatio: CAPABILITY_MASK_MAX_EXTRA_OUTSIDE_COVER_RATIO,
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

  it('judges clear-required and cover-required per box (never pooled across boxes)', () => {
    // 100x100 frame: one large clean clear box (90x90 = 8100 px) and one small clear box (10x10 = 100 px).
    // Masking the small clear box completely (100 px) is only 1.2% of the pooled 8200 clear pixels,
    // but 100% of that box — it MUST fail per-box clear scoring.
    const mask = makeBoxMask(100, 100, 80, 80, 100, 100); // 400 px cover box
    // Mask the entire 10x10 clear box at (0, 90)
    for (let y = 90; y < 100; y += 1) {
      for (let x = 0; x < 10; x += 1) {
        mask[y * 100 + x] = 255;
      }
    }
    const perBoxClearFail = scoreMaskAgainstExpected(mask, 100, 100, {
      kind: 'mask',
      mustCoverBoxes: [{ x: 80, y: 80, width: 20, height: 20 }],
      mustStayClearBoxes: [
        { x: 0, y: 0, width: 90, height: 80 }, // 7200 px, 100% clear
        { x: 0, y: 90, width: 10, height: 10 }, // 100 px, 0% clear (100% masked!)
      ],
    });
    expect(perBoxClearFail.passed).toBe(false);
    expect(perBoxClearFail.clearRequired).toBe(0);
    expect(perBoxClearFail.failureReason).toContain('clear-box-below-bar');

    // A 3% leak (3/100 px) in one clear box fails even when a giant clear box is 100% clean.
    const smallLeakMask = makeBoxMask(100, 100, 80, 80, 100, 100);
    smallLeakMask[90 * 100 + 0] = 255;
    smallLeakMask[90 * 100 + 1] = 255;
    smallLeakMask[90 * 100 + 2] = 255;
    const perBox3PctFail = scoreMaskAgainstExpected(smallLeakMask, 100, 100, {
      kind: 'mask',
      mustCoverBoxes: [{ x: 80, y: 80, width: 20, height: 20 }],
      mustStayClearBoxes: [
        { x: 0, y: 0, width: 90, height: 80 },
        { x: 0, y: 90, width: 10, height: 10 },
      ],
    });
    expect(perBox3PctFail.passed).toBe(false);
    expect(perBox3PctFail.clearRequired).toBe(0.97);
    expect(perBox3PctFail.failureReason).toContain('clear-box-below-bar');

    // An exact 2% leak (2/100 px) in the small box passes default 2% cap.
    const exact2PctMask = makeBoxMask(100, 100, 80, 80, 100, 100);
    exact2PctMask[90 * 100 + 0] = 255;
    exact2PctMask[90 * 100 + 1] = 255;
    const perBox2PctPass = scoreMaskAgainstExpected(exact2PctMask, 100, 100, {
      kind: 'mask',
      mustCoverBoxes: [{ x: 80, y: 80, width: 20, height: 20 }],
      mustStayClearBoxes: [
        { x: 0, y: 0, width: 90, height: 80 },
        { x: 0, y: 90, width: 10, height: 10 },
      ],
    });
    expect(perBox2PctPass.passed).toBe(true);
    expect(perBox2PctPass.clearRequired).toBe(0.98);

    // Same for cover boxes: one large 100% covered box cannot rescue a small 50% covered box.
    const partialSecondCover = makeBoxMask(100, 100, 60, 80, 100, 100); // 800 px
    for (let y = 80; y < 85; y += 1) {
      for (let x = 40; x < 50; x += 1) {
        partialSecondCover[y * 100 + x] = 255; // only 50/100 = 50% of second cover box
      }
    }
    const perBoxCoverFail = scoreMaskAgainstExpected(partialSecondCover, 100, 100, {
      kind: 'mask',
      mustCoverBoxes: [
        { x: 60, y: 80, width: 40, height: 20 },
        { x: 40, y: 80, width: 10, height: 10 },
      ],
      mustStayClearBoxes: [{ x: 0, y: 0, width: 30, height: 30 }],
    });
    expect(perBoxCoverFail.passed).toBe(false);
    expect(perBoxCoverFail.coverRequired).toBe(0.5);
    expect(perBoxCoverFail.failureReason).toContain('cover-box-below-bar');
  });

  it('fails mask scoring when maskMustStayNearCover is true and any pixel lies outside cover boxes grown by the named margin', () => {
    expect(CAPABILITY_MASK_NEAR_COVER_MARGIN_PX).toBeGreaterThan(0);
    const width = 120;
    const height = 120;
    const coverBox = { x: 80, y: 80, width: 20, height: 20 };
    const expected = {
      kind: 'mask' as const,
      mustCoverBoxes: [coverBox],
      mustStayClearBoxes: [{ x: 0, y: 0, width: 20, height: 20 }],
    };

    // Mask covering the cover box plus pixels within the grown margin passes.
    const nearMask = makeBoxMask(width, height, 80, 80, 100, 100);
    nearMask[(80 - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX) * width + 80] = 255;
    const nearPass = scoreMaskAgainstExpected(nearMask, width, height, expected, undefined, true, true);
    expect(nearPass.passed).toBe(true);

    // Masking even 1 pixel beyond the grown margin (outside every clear box and well under extra-area cap) FAILS.
    const farMask = makeBoxMask(width, height, 80, 80, 100, 100);
    farMask[(80 - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX - 1) * width + 80] = 255;
    const farAllowedWithoutFlag = scoreMaskAgainstExpected(farMask, width, height, expected, undefined, true, false);
    expect(farAllowedWithoutFlag.passed).toBe(true);
    const farFailWithFlag = scoreMaskAgainstExpected(farMask, width, height, expected, undefined, true, true);
    expect(farFailWithFlag.passed).toBe(false);
    expect(farFailWithFlag.failureReason).toContain('mask-outside-near-cover');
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
      mustStayClearBoxes: [{ x: 0, y: 0, width: 5, height: 5 }],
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

  it('refuses looser-than-default mask thresholds without a named policy, refuses positives without required coverage/clear regions, and caps extra mask area outside cover boxes', () => {
    const zero = new Uint8Array(20 * 20);

    // Looser threshold without named policy is refused.
    const loosePolicy = resolveMaskThresholdPolicy({ maskThresholds: { minCoverRequired: 0 } });
    expect(loosePolicy.ok).toBe(false);
    const looseRes = scoreMaskAgainstExpected(
      zero,
      20,
      20,
      {
        kind: 'mask',
        mustCoverBoxes: [{ x: 10, y: 10, width: 4, height: 4 }],
        mustStayClearBoxes: [{ x: 0, y: 0, width: 6, height: 6 }],
      },
      { minCoverRequired: 0 },
    );
    expect(looseRes.passed).toBe(false);
    expect(looseRes.failureReason).toBe('invalid-thresholds');

    // Explicit named policy is accepted and carries its policyName.
    const namedPolicy = resolveMaskThresholdPolicy({
      thresholdPolicy: { name: 'smoke-loose-v1', overrides: { minCoverRequired: 0.5 } },
    });
    expect(namedPolicy.ok).toBe(true);
    if (namedPolicy.ok) {
      expect(namedPolicy.policy.policyName).toBe('smoke-loose-v1');
      expect(namedPolicy.policy.thresholds.minCoverRequired).toBe(0.5);
    }

    // Tighter thresholds without a named policy are allowed.
    const tighterPolicy = resolveMaskThresholdPolicy({ maskThresholds: { minCoverRequired: 0.95 } });
    expect(tighterPolicy.ok).toBe(true);

    // Positive with no required coverage (only clear box, not expectEmpty) is refused as invalid.
    expect(
      validateExpectedAnswer(
        { kind: 'mask', mustCoverBoxes: [], mustStayClearBoxes: [{ x: 0, y: 0, width: 6, height: 6 }] },
        20,
        20,
      ),
    ).toBe('positive-mask-missing-required-coverage');

    // Positive with cover box but no clear box and no reference mask is refused as invalid.
    expect(
      validateExpectedAnswer(
        { kind: 'mask', mustCoverBoxes: [{ x: 10, y: 10, width: 4, height: 4 }] },
        20,
        20,
      ),
    ).toBe('positive-mask-missing-clear-boxes');

    // Sloppy mask covering the 4x4 cover box (16 px) plus 104 extra pixels outside it fails extra-area cap.
    const sloppy = makeBoxMask(20, 20, 8, 8, 20, 18); // 120 px total, 16 inside cover, 104 extra > 16
    const sloppyRes = scoreMaskAgainstExpected(sloppy, 20, 20, {
      kind: 'mask',
      mustCoverBoxes: [{ x: 10, y: 10, width: 4, height: 4 }],
      mustStayClearBoxes: [{ x: 0, y: 0, width: 6, height: 6 }],
    });
    expect(sloppyRes.passed).toBe(false);
    expect(sloppyRes.failureReason).toContain('extra-mask-area-outside-cover');

    // Tight mask with <= cover area extra pixels passes.
    const tight = makeBoxMask(20, 20, 10, 10, 14, 15); // 20 px total, 16 inside cover, 4 extra <= 16
    const tightRes = scoreMaskAgainstExpected(tight, 20, 20, {
      kind: 'mask',
      mustCoverBoxes: [{ x: 10, y: 10, width: 4, height: 4 }],
      mustStayClearBoxes: [{ x: 0, y: 0, width: 6, height: 6 }],
    });
    expect(tightRes.passed).toBe(true);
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

  it('projects expected answer boxes onto declared primitive fields only, stripping attached properties, getters, and typed arrays', () => {
    const secretPixels = new Uint8Array([9, 8, 7, 6]);
    let getterCalled = false;
    const hostileBox = { x: 1, y: 2, width: 3, height: 4, rgba: secretPixels };
    Object.defineProperty(hostileBox, 'hidden', { enumerable: false, value: secretPixels });
    Object.defineProperty(hostileBox, 'trap', {
      enumerable: true,
      get() {
        getterCalled = true;
        return secretPixels;
      },
    });

    const summary = summarizeExpectedAnswer(
      {
        kind: 'mask',
        mustCoverBoxes: [hostileBox],
        mustStayClearBoxes: [hostileBox],
      },
      20,
      20,
    );
    expect(getterCalled).toBe(false);
    expect(summary.kind).toBe('mask');
    if (summary.kind === 'mask') {
      const box = summary.mustCoverBoxes[0] as unknown as Record<string, unknown>;
      expect(Object.getOwnPropertyNames(box).sort()).toEqual(['height', 'width', 'x', 'y']);
      expect('rgba' in box).toBe(false);
      expect('hidden' in box).toBe(false);
      expect('trap' in box).toBe(false);
    }
  });

  it('clusters near-duplicate photos into whole families and never splits a family across samples and held-out', () => {
    const a1 = makePatternRgba(32, 32, 0);
    const a2 = a1.slice();
    a2[0] = 45; // near-identical copy of a1
    const b = makePatternRgba(32, 32, 1);
    const c = makePatternRgba(32, 32, 2);
    const d = makePatternRgba(32, 32, 3);

    const tA1 = computePhotoGrayscaleThumbnail96({ width: 32, height: 32, rgba: a1 });
    const tA2 = computePhotoGrayscaleThumbnail96({ width: 32, height: 32, rgba: a2 });
    const tB = computePhotoGrayscaleThumbnail96({ width: 32, height: 32, rgba: b });
    expect(computeGrayscaleCorrelation96(tA1, tA2)).toBeGreaterThanOrEqual(CAPABILITY_NEAR_DUPLICATE_CORRELATION);
    expect(computeGrayscaleCorrelation96(tA1, tB)).toBeLessThan(CAPABILITY_NEAR_DUPLICATE_CORRELATION);

    const items = [
      { photo: { id: '01-a1', width: 32, height: 32, rgba: a1 } },
      { photo: { id: '02-b', width: 32, height: 32, rgba: b } },
      { photo: { id: '03-c', width: 32, height: 32, rgba: c } },
      { photo: { id: '04-d', width: 32, height: 32, rgba: d } },
      { photo: { id: '05-a2', width: 32, height: 32, rgba: a2 } },
    ];
    const families = clusterPhotosIntoFamilies(items);
    expect(families).toHaveLength(4);
    expect(families[0]!.map((x) => x.photo.id)).toEqual(['01-a1', '05-a2']);

    const split = splitItemsByFamily(items, { minHeldOut: 3 });
    const sampleIds = new Set(split.samples.map((x) => x.photo.id));
    const heldIds = new Set(split.heldOut.map((x) => x.photo.id));
    // Whole family {01-a1, 05-a2} stays on the same side.
    expect(sampleIds.has('01-a1')).toBe(sampleIds.has('05-a2'));
    expect(heldIds.has('01-a1')).toBe(heldIds.has('05-a2'));
    expect(split.heldOut.length).toBeGreaterThanOrEqual(3);
  });

  it('matches ±20 px shifted copies on a 1000x1000 canvas via bounded ±3 thumbnail-pixel translation search', () => {
    const width = 1000;
    const height = 1000;
    const orig = new Uint8Array(width * height * 4).fill(255);
    // Draw sharp high-contrast vertical stripes (narrow enough that a 20 px shift drops unshifted correlation < 0.90).
    for (let y = 120; y < 880; y += 1) {
      const row = y * width;
      for (let x = 200; x < 800; x += 1) {
        const stripe = ((x - 200) % 40) < 20;
        const v = stripe ? 45 : 220;
        const p = (row + x) * 4;
        orig[p] = v;
        orig[p + 1] = v;
        orig[p + 2] = v;
      }
    }
    const shiftHoriz = (src: Uint8Array, dx: number): Uint8Array => {
      const out = new Uint8Array(width * height * 4).fill(255);
      for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
          const sx = x - dx;
          if (sx >= 0 && sx < width) {
            const d = (y * width + x) * 4;
            const s = (y * width + sx) * 4;
            out[d] = src[s]!;
            out[d + 1] = src[s + 1]!;
            out[d + 2] = src[s + 2]!;
            out[d + 3] = src[s + 3]!;
          }
        }
      }
      return out;
    };

    const left20 = shiftHoriz(orig, -20);
    const right20 = shiftHoriz(orig, 20);
    const tOrig = computePhotoGrayscaleThumbnail96({ width, height, rgba: orig });
    const tLeft = computePhotoGrayscaleThumbnail96({ width, height, rgba: left20 });
    const tRight = computePhotoGrayscaleThumbnail96({ width, height, rgba: right20 });

    // Unshifted correlation drops well below 0.90, proving translation search is required.
    expect(computeGrayscaleCorrelation96(tOrig, tLeft)).toBeLessThan(CAPABILITY_NEAR_DUPLICATE_CORRELATION);
    expect(computeGrayscaleCorrelation96(tOrig, tRight)).toBeLessThan(CAPABILITY_NEAR_DUPLICATE_CORRELATION);

    // Bounded ±3 thumbnail-pixel search matches both ±20 px shifted copies.
    expect(isNearDuplicatePhoto96(tOrig, tLeft)).toBe(true);
    expect(isNearDuplicatePhoto96(tOrig, tRight)).toBe(true);

    // Whole-family clustering collapses {orig, left20, right20} into 1 family.
    const families = clusterPhotosIntoFamilies([
      { photo: { id: 'p-orig', width, height, rgba: orig } },
      { photo: { id: 'p-left20', width, height, rgba: left20 } },
      { photo: { id: 'p-right20', width, height, rgba: right20 } },
    ]);
    expect(families).toHaveLength(1);
    expect(families[0]!.map((f) => f.photo.id)).toEqual(['p-left20', 'p-orig', 'p-right20']);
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

  it('enforces zero-tolerance protectedMask/protectedBoxes, zero-FP negativesMustBeEmpty, and near-cover on reference-mask-only positives', () => {
    const width = 100;
    const height = 100;
    const coverBox = { x: 70, y: 70, width: 20, height: 20 };
    const clearBox = { x: 0, y: 0, width: 20, height: 20 };

    // 1. protectedMask: even 1 masked pixel inside protectedMask fails (independent of cover/clear boxes).
    const protectedMask = makeBoxMask(width, height, 30, 30, 50, 50);
    const cleanMask = makeBoxMask(width, height, 70, 70, 90, 90);
    const cleanProtectedScore = scoreMaskAgainstExpected(cleanMask, width, height, {
      kind: 'mask',
      mustCoverBoxes: [coverBox],
      mustStayClearBoxes: [clearBox],
      protectedMask,
    });
    expect(cleanProtectedScore.passed).toBe(true);

    const onePixelProtectedHit = cleanMask.slice();
    onePixelProtectedHit[35 * width + 35] = 255; // 1 pixel inside protectedMask, outside clearBox, well under extra-area cap
    const protMaskFail = scoreMaskAgainstExpected(onePixelProtectedHit, width, height, {
      kind: 'mask',
      mustCoverBoxes: [coverBox],
      mustStayClearBoxes: [clearBox],
      protectedMask,
    });
    expect(protMaskFail.passed).toBe(false);
    expect(protMaskFail.failureReason).toContain('protected-mask-overlap');

    // 2. protectedBoxes: even 1 masked pixel inside a protectedBox fails.
    const protBoxFail = scoreMaskAgainstExpected(onePixelProtectedHit, width, height, {
      kind: 'mask',
      mustCoverBoxes: [coverBox],
      mustStayClearBoxes: [clearBox],
      protectedBoxes: [{ x: 30, y: 30, width: 20, height: 20 }],
    });
    expect(protBoxFail.passed).toBe(false);
    expect(protBoxFail.failureReason).toContain('protected-box-overlap');

    // 3. negativesMustBeEmpty: true enforces a zero false-positive pixel budget on both expectEmpty and all-zero referenceMask.
    const tenPixelNoise = new Uint8Array(width * height);
    for (let x = 0; x < 10; x += 1) tenPixelNoise[x] = 255; // 10 / 10,000 = 0.001 <= default allowance
    const defaultNegAllowed = scoreMaskAgainstExpected(
      tenPixelNoise,
      width,
      height,
      { kind: 'mask', expectEmpty: true },
      undefined,
      true,
      false,
      false,
    );
    expect(defaultNegAllowed.passed).toBe(true);

    const strictNegFail = scoreMaskAgainstExpected(
      tenPixelNoise,
      width,
      height,
      { kind: 'mask', expectEmpty: true },
      undefined,
      true,
      false,
      true,
    );
    expect(strictNegFail.passed).toBe(false);
    expect(strictNegFail.failureReason).toContain('expected-empty-mask');

    const onePixelNoise = new Uint8Array(width * height);
    onePixelNoise[42] = 255;
    const strictNegZeroRefFail = scoreMaskAgainstExpected(
      onePixelNoise,
      width,
      height,
      { kind: 'mask', referenceMask: new Uint8Array(width * height) },
      undefined,
      true,
      false,
      true,
    );
    expect(strictNegZeroRefFail.passed).toBe(false);
    expect(strictNegZeroRefFail.failureReason).toContain('empty-reference-false-positives');

    // 4. maskMustStayNearCover applies to positives with ONLY a referenceMask (deriving allowed region by growing reference by margin).
    const refOnly = makeBoxMask(width, height, 60, 60, 80, 80); // 400 px
    const withinMargin = refOnly.slice();
    withinMargin[(60 - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX) * width + 60] = 255;
    const refNearPass = scoreMaskAgainstExpected(
      withinMargin,
      width,
      height,
      { kind: 'mask', referenceMask: refOnly },
      undefined,
      true,
      true,
    );
    expect(refNearPass.passed).toBe(true);

    const beyondMargin = refOnly.slice();
    beyondMargin[(60 - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX - 1) * width + 60] = 255; // 1 px outside grown reference; IoU = 400/401 > 0.99!
    const refNearWithoutFlag = scoreMaskAgainstExpected(
      beyondMargin,
      width,
      height,
      { kind: 'mask', referenceMask: refOnly },
      undefined,
      true,
      false,
    );
    expect(refNearWithoutFlag.passed).toBe(true);
    const refNearFail = scoreMaskAgainstExpected(
      beyondMargin,
      width,
      height,
      { kind: 'mask', referenceMask: refOnly },
      undefined,
      true,
      true,
    );
    expect(refNearFail.passed).toBe(false);
    expect(refNearFail.failureReason).toContain('mask-outside-near-cover');
  });

  it('scores rough boxes in non-background-ink mode while preserving protectedMask and maskMustStayNearCover guards', () => {
    const width = 120;
    const height = 120;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    // Draw grey product block at (10..50, 10..50) and protect it.
    const protectedMask = new Uint8Array(width * height);
    for (let y = 10; y < 50; y += 1) {
      for (let x = 10; x < 50; x += 1) {
        const idx = y * width + x;
        const p = idx * 4;
        rgba[p] = 120;
        rgba[p + 1] = 120;
        rgba[p + 2] = 120;
        protectedMask[idx] = 255;
      }
    }

    // Draw sparse caption glyphs (~19% ink density) inside a rough user box (60..110, 80..110 => 50x30 = 1500 px).
    const coverBox = { x: 60, y: 80, width: 50, height: 30 };
    const glyphMask = new Uint8Array(width * height);
    let inkCount = 0;
    for (let y = 84; y < 106; y += 3) {
      for (let x = 64; x < 104; x += 1) {
        if ((x % 5) === 4) continue;
        const idx = y * width + x;
        const p = idx * 4;
        rgba[p] = 80;
        rgba[p + 1] = 80;
        rgba[p + 2] = 80;
        glyphMask[idx] = 255;
        inkCount += 1;
      }
    }
    expect(inkCount / (coverBox.width * coverBox.height)).toBeLessThan(0.22);
    expect(inkCount / (coverBox.width * coverBox.height)).toBeGreaterThan(0.15);

    const expected = {
      kind: 'mask' as const,
      mustCoverBoxes: [coverBox],
      mustStayClearBoxes: [{ x: 10, y: 10, width: 40, height: 40 }],
      protectedMask,
    };

    // Full-box mode rejects the exact glyph mask because ~81% of the rough box is white space.
    const fullBoxRes = scoreMaskAgainstExpected(glyphMask, width, height, expected, undefined, true, true, true, 'full-box', rgba);
    expect(fullBoxRes.passed).toBe(false);
    expect(fullBoxRes.failureReason).toContain('cover-box-below-bar');

    // Non-background-ink mode passes the exact glyph mask (and passes with a 1 px antialias halo).
    const inkModePass = scoreMaskAgainstExpected(glyphMask, width, height, expected, undefined, true, true, true, 'non-background-ink', rgba);
    expect(inkModePass.passed).toBe(true);
    expect(inkModePass.coverRequired).toBe(1);

    // Mask touching even 1 protected pixel MUST still fail in non-background-ink mode!
    const touchesProtected = glyphMask.slice();
    touchesProtected[20 * width + 20] = 255;
    const protFail = scoreMaskAgainstExpected(touchesProtected, width, height, expected, undefined, true, true, true, 'non-background-ink', rgba);
    expect(protFail.passed).toBe(false);
    expect(protFail.failureReason).toContain('protected-mask-overlap');

    // Near-cover rule MUST still reject a pixel outside the 24 px margin in non-background-ink mode!
    const farPixel = glyphMask.slice();
    farPixel[(coverBox.y - CAPABILITY_MASK_NEAR_COVER_MARGIN_PX - 1) * width + coverBox.x] = 255;
    const nearFail = scoreMaskAgainstExpected(farPixel, width, height, expected, undefined, true, true, true, 'non-background-ink', rgba);
    expect(nearFail.passed).toBe(false);
    expect(nearFail.failureReason).toContain('mask-outside-near-cover');

    // Missing photoRgba or blank cover box (< 8 ink px) fails closed in non-background-ink mode.
    const missingRgbaFail = scoreMaskAgainstExpected(glyphMask, width, height, expected, undefined, true, true, true, 'non-background-ink');
    expect(missingRgbaFail.passed).toBe(false);
    expect(missingRgbaFail.failureReason).toBe('missing-photo-rgba-for-non-background-ink-mode');

    const blankBoxRes = scoreMaskAgainstExpected(
      glyphMask,
      width,
      height,
      {
        kind: 'mask',
        mustCoverBoxes: [{ x: 60, y: 10, width: 20, height: 20 }], // pure white, 0 ink px
        mustStayClearBoxes: [{ x: 10, y: 10, width: 40, height: 40 }],
        protectedMask,
      },
      undefined,
      true,
      false,
      false,
      'non-background-ink',
      rgba,
    );
    expect(blankBoxRes.passed).toBe(false);
    expect(blankBoxRes.failureReason).toContain('cover-box-insufficient-ink');
  });

  it('requires protectedMask or referenceMask on every positive row in non-background-ink mode and limits slack strictly to the 2 px ink halo', () => {
    const width = 80;
    const height = 80;
    const rgba = new Uint8Array(width * height * 4).fill(255);
    // 8 ink pixels at (10..17, 10) inside rough box (6..22, 6..22).
    const coverBox = { x: 6, y: 6, width: 16, height: 16 };
    const inkMask = new Uint8Array(width * height);
    for (let x = 10; x < 18; x += 1) {
      const idx = 10 * width + x;
      const p = idx * 4;
      rgba[p] = 20;
      rgba[p + 1] = 20;
      rgba[p + 2] = 20;
      inkMask[idx] = 255;
    }
    // Unprotected product block adjacent to the text box at (24..31, 10..17) = 64 px (still within 24 px near-cover).
    for (let y = 10; y < 18; y += 1) {
      for (let x = 24; x < 32; x += 1) {
        const p = (y * width + x) * 4;
        rgba[p] = 110;
        rgba[p + 1] = 110;
        rgba[p + 2] = 110;
      }
    }
    // Separate protected pixel block at bottom-right so protectedMask is non-empty when supplied.
    const protectedMask = new Uint8Array(width * height);
    for (let y = 60; y < 70; y += 1) {
      for (let x = 60; x < 70; x += 1) {
        protectedMask[y * width + x] = 255;
      }
    }
    const clearBoxes = [{ x: 60, y: 60, width: 10, height: 10 }];

    // 1) Positive row WITHOUT protectedMask or referenceMask MUST fail even for exact ink mask.
    const noProtectionFail = scoreMaskAgainstExpected(
      inkMask,
      width,
      height,
      { kind: 'mask', mustCoverBoxes: [coverBox], mustStayClearBoxes: clearBoxes },
      undefined,
      true,
      true,
      true,
      'non-background-ink',
      rgba,
    );
    expect(noProtectionFail.passed).toBe(false);
    expect(noProtectionFail.failureReason).toContain('non-background-ink-requires-protected-or-reference-mask');

    // All-zero protectedMask also fails closed.
    const emptyProtectionFail = scoreMaskAgainstExpected(
      inkMask,
      width,
      height,
      { kind: 'mask', mustCoverBoxes: [coverBox], mustStayClearBoxes: clearBoxes, protectedMask: new Uint8Array(width * height) },
      undefined,
      true,
      true,
      true,
      'non-background-ink',
      rgba,
    );
    expect(emptyProtectionFail.passed).toBe(false);
    expect(emptyProtectionFail.failureReason).toContain('non-background-ink-requires-protected-or-reference-mask');

    // 2) Exact ink + 2 px halo passes when protectedMask is supplied.
    const haloMask = inkMask.slice();
    haloMask[12 * width + 10] = 255; // dy = +2 from ink at y=10 (within 2 px halo)
    const haloPass = scoreMaskAgainstExpected(
      haloMask,
      width,
      height,
      { kind: 'mask', mustCoverBoxes: [coverBox], mustStayClearBoxes: clearBoxes, protectedMask },
      undefined,
      true,
      true,
      true,
      'non-background-ink',
      rgba,
    );
    expect(haloPass.passed).toBe(true);

    // 3) 8 ink pixels + 64 adjacent product pixels (or even 1 px beyond the 2 px halo) MUST fail: no flat 64-px allowance!
    const inkPlus64 = inkMask.slice();
    for (let y = 10; y < 18; y += 1) {
      for (let x = 24; x < 32; x += 1) {
        inkPlus64[y * width + x] = 255;
      }
    }
    const sixtyFourFail = scoreMaskAgainstExpected(
      inkPlus64,
      width,
      height,
      { kind: 'mask', mustCoverBoxes: [coverBox], mustStayClearBoxes: clearBoxes, protectedMask },
      undefined,
      true,
      true,
      true,
      'non-background-ink',
      rgba,
    );
    expect(sixtyFourFail.passed).toBe(false);
    expect(sixtyFourFail.failureReason).toContain('extra-mask-area-outside-ink-halo');

    const onePxBeyondHalo = inkMask.slice();
    onePxBeyondHalo[13 * width + 10] = 255; // dy = +3 from ink at y=10 (1 px outside 2 px halo)
    const onePxFail = scoreMaskAgainstExpected(
      onePxBeyondHalo,
      width,
      height,
      { kind: 'mask', mustCoverBoxes: [coverBox], mustStayClearBoxes: clearBoxes, protectedMask },
      undefined,
      true,
      true,
      true,
      'non-background-ink',
      rgba,
    );
    expect(onePxFail.passed).toBe(false);
    expect(onePxFail.failureReason).toContain('extra-mask-area-outside-ink-halo');

    // 4) Non-empty referenceMask also satisfies the protection requirement on positive rows.
    const refMaskPass = scoreMaskAgainstExpected(
      inkMask,
      width,
      height,
      { kind: 'mask', mustCoverBoxes: [coverBox], referenceMask: inkMask },
      undefined,
      true,
      true,
      true,
      'non-background-ink',
      rgba,
    );
    expect(refMaskPass.passed).toBe(true);
  });
});
