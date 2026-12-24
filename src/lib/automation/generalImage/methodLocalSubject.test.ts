import { describe, expect, it } from 'vitest';
import {
  applyCapabilityExclusionMask,
  assessCapabilitySubjectMatte,
  CAPABILITY_SUBJECT_ROUTE,
  consolidateSubjectMatte,
  countSubjectMattePieces,
  deriveClassicalSubject,
  deriveLocalSubjectEvidence,
  estimateStudioSweepField,
  localMethodWorkingSource,
  setAsideCornerMarkPieces,
  setsAsideCornerMarks,
  type ValidatedLocalMethodMark,
} from './methodLocalSubject';
import { outlineHoldsBackdrop } from './methodLocalLeakedBackdrop';

function makeSolidPhoto(width: number, height: number, bg: readonly [number, number, number] = [255, 255, 255]) {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    rgba[i * 4] = bg[0];
    rgba[i * 4 + 1] = bg[1];
    rgba[i * 4 + 2] = bg[2];
    rgba[i * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

function paintRect(
  photo: { width: number; height: number; rgba: Uint8Array },
  x0: number,
  y0: number,
  w: number,
  h: number,
  rgb: readonly [number, number, number],
  alpha = 255,
) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const p = (y * photo.width + x) * 4;
      photo.rgba[p] = rgb[0];
      photo.rgba[p + 1] = rgb[1];
      photo.rgba[p + 2] = rgb[2];
      photo.rgba[p + 3] = alpha;
    }
  }
}

function maskRect(width: number, height: number, x0: number, y0: number, w: number, h: number, mask?: Uint8Array) {
  const out = mask ?? new Uint8Array(width * height);
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      out[y * width + x] = 255;
    }
  }
  return out;
}

it('counts only significant subjects independently of holes or which pieces are retained', () => {
  const size = 80;
  const mask = maskRect(size, size, 4, 4, 38, 38);
  expect(countSubjectMattePieces(new Uint8Array(mask.length), size, size)).toBe(0);
  mask.fill(0, size * 10 + 10, size * 10 + 12);
  mask[size * 55 + 22] = 255;
  expect(countSubjectMattePieces(mask, size, size)).toBe(1);
  maskRect(size, size, 50, 50, 12, 12, mask);
  expect(countSubjectMattePieces(mask, size, size)).toBe(2);
  for (const pair of [false, true]) {
    expect(consolidateSubjectMatte(mask, size, size, pair).pieces).toBe(countSubjectMattePieces(mask, size, size));
  }
});

it('drops tiny backdrop specks near a cleared logo while retaining its nearby product details', () => {
  const photo = makeSolidPhoto(320, 320);
  paintRect(photo, 75, 28, 137, 262, [55, 75, 95]);
  paintRect(photo, 310, 293, 2, 1, [239, 239, 239]);
  paintRect(photo, 310, 302, 2, 1, [80, 80, 80]);
  paintRect(photo, 310, 311, 4, 4, [239, 239, 239]);
  const mark: ValidatedLocalMethodMark = {
    template: 'verified-logo', corner: 'bottom-right', box: { x: 236, y: 290, width: 81, height: 28 },
    ink: new Uint8Array(81 * 28), onPlainBackground: true, hasUnexplainedInk: false, fillRgb: [255, 255, 255],
    cleanedRgba: photo.rgba,
  };
  const base = deriveClassicalSubject(photo).workingAlpha!;
  const cleared = deriveClassicalSubject(photo, false, mark).workingAlpha!;
  const speck = 293 * photo.width + 310;
  const darkDetail = 302 * photo.width + 310;
  const paleDetail = 312 * photo.width + 311;
  expect(base[speck]).toBeGreaterThanOrEqual(31);
  expect(cleared[speck]).toBe(0);
  expect(base[darkDetail]).toBeGreaterThanOrEqual(31);
  expect(base[paleDetail]).toBeGreaterThanOrEqual(31);
  expect(cleared[darkDetail]).toBe(base[darkDetail]);
  expect(cleared[paleDetail]).toBe(base[paleDetail]);
});

describe('applyCapabilityExclusionMask host guards', () => {
  it('Claim 1a: refuses a mask shaving a light product 6-px rim (including very pale [238,238,238])', () => {
    for (const rgb of [[228, 228, 228] as const, [238, 238, 238] as const]) {
      const photo = makeSolidPhoto(200, 200);
      paintRect(photo, 50, 40, 100, 120, rgb);
      // Shave a 4-px rim along the left side of the light product
      const mask = maskRect(200, 200, 50, 50, 4, 100);
      const outcome = applyCapabilityExclusionMask(photo, mask);
      expect(outcome.ok, `rim rgb=${rgb.join(',')}`).toBe(false);
    }
  });

  it('Claim 1b: refuses a mask erasing a thin product handle or wire bail (light and dark)', () => {
    for (const rgb of [[228, 228, 228] as const, [50, 60, 75] as const]) {
      const photo = makeSolidPhoto(200, 200);
      // Product body + 4-px thin handle sticking out to the left
      paintRect(photo, 60, 40, 100, 120, rgb);
      paintRect(photo, 36, 88, 24, 4, rgb);
      // Mask covers the entire thin handle
      const mask = maskRect(200, 200, 36, 88, 24, 4);
      const outcome = applyCapabilityExclusionMask(photo, mask);
      expect(outcome.ok, `handle rgb=${rgb.join(',')}`).toBe(false);
    }
  });

  it('Claim 2: refuses a connected mask over plain margin with a small spur biting into a dark product', () => {
    const photo = makeSolidPhoto(600, 600);
    // Large dark product [20, 20, 20] at x=[260..540), y=[120..480) (280x360 = 100,800 px)
    paintRect(photo, 260, 120, 280, 360, [20, 20, 20]);
    // Connected comb-like mask in plain white margin well away from the product (~30,000 white ring px)
    // plus a narrow 2-px spur bridging across into the dark product's eroded core (penetrates 10 px inside product)
    const mask = new Uint8Array(600 * 600);
    maskRect(600, 600, 240, 20, 4, 560, mask);
    for (let y = 20; y < 570; y += 16) {
      maskRect(600, 600, 10, y, 232, 2, mask);
    }
    // Spur reaching into the dark product's eroded core (x=[244..270), y=[300..302))
    maskRect(600, 600, 244, 300, 26, 2, mask);
    const outcome = applyCapabilityExclusionMask(photo, mask);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.reason).toBe('capability-mask-touched-product');

    // Local ring check independently refuses even when the spur stops 1 px outside the product
    const nearMask = new Uint8Array(600 * 600);
    maskRect(600, 600, 240, 20, 4, 560, nearMask);
    for (let y = 20; y < 570; y += 16) {
      maskRect(600, 600, 10, y, 232, 2, nearMask);
    }
    maskRect(600, 600, 244, 300, 15, 2, nearMask); // ends at x=258, 2 px before product at x=260
    const nearOutcome = applyCapabilityExclusionMask(photo, nearMask);
    expect(nearOutcome.ok).toBe(false);
    if (!nearOutcome.ok) expect(nearOutcome.reason).toBe('capability-mask-not-on-plain-background');
  });

  it('Claim 3: refuses a mask covering a whole second product on a plain white backdrop (including compact corner objects)', () => {
    const photo = makeSolidPhoto(300, 300);
    // Product 1 (largest)
    paintRect(photo, 160, 40, 100, 200, [60, 80, 110]);
    // Product 2 (smaller second product, ~10.7% of frame)
    paintRect(photo, 30, 100, 80, 120, [140, 85, 65]);
    // Mask covers the entire second product with a 2-px white margin around it
    const mask = maskRect(300, 300, 28, 98, 84, 124);
    const outcome = applyCapabilityExclusionMask(photo, mask);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe('capability-mask-touched-product');
    }

    // Even a compact second object sitting inside a corner is protected
    const cornerObj = makeSolidPhoto(300, 300);
    paintRect(cornerObj, 60, 40, 140, 200, [60, 80, 110]);
    paintRect(cornerObj, 250, 250, 40, 40, [120, 75, 60]);
    const cornerObjMask = maskRect(300, 300, 248, 248, 44, 44);
    const cornerObjOutcome = applyCapabilityExclusionMask(cornerObj, cornerObjMask);
    expect(cornerObjOutcome.ok).toBe(false);
    if (!cornerObjOutcome.ok) {
      expect(cornerObjOutcome.reason).toBe('capability-mask-touched-product');
    }
  });

  it('Claim 4a: one pixel with alpha=254 does not force plainPhoto on a busy scene', () => {
    const photo = makeSolidPhoto(200, 200);
    for (let y = 0; y < 200; y++) {
      for (let x = 0; x < 200; x++) {
        const p = (y * 200 + x) * 4;
        // Textured busy background except a flat patch at [20..50, 20..50] near the border median
        photo.rgba[p] = ((x * 37 + y * 53) % 220) + 15;
        photo.rgba[p + 1] = ((x * 19 + y * 71) % 210) + 20;
        photo.rgba[p + 2] = ((x * 43 + y * 29) % 200) + 25;
        photo.rgba[p + 3] = 255;
      }
    }
    // Flat patch close to median (~125)
    paintRect(photo, 16, 16, 40, 40, [125, 125, 125]);
    // One single semi-transparent pixel
    photo.rgba[3] = 254;
    const mask = maskRect(200, 200, 24, 24, 20, 20);
    const outcome = applyCapabilityExclusionMask(photo, mask);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe('capability-mask-not-on-plain-background');
    }
  });

  it('Claim 4b: one pixel with alpha=254 does not skip the product guard on a studio photo', () => {
    const photo = makeSolidPhoto(200, 200);
    paintRect(photo, 60, 50, 80, 100, [50, 70, 95]);
    // Single pixel with alpha=254
    photo.rgba[3] = 254;
    // Mask covering the entire product (exterior ring is pure white)
    const mask = maskRect(200, 200, 58, 48, 84, 104);
    const outcome = applyCapabilityExclusionMask(photo, mask);
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.reason).toBe('capability-mask-touched-product');
    }
  });

  it('still allows a legitimate small detached corner mark on plain background and on transparent-backdrop cutouts', () => {
    const photo = makeSolidPhoto(200, 200);
    paintRect(photo, 50, 40, 100, 120, [70, 95, 130]);
    // Small detached corner mark (16x10 = 160 px, well below product size)
    paintRect(photo, 10, 10, 16, 10, [90, 90, 90]);
    const mask = maskRect(200, 200, 10, 10, 16, 10);
    expect(applyCapabilityExclusionMask(photo, mask).ok).toBe(true);

    // Genuine transparent-backdrop cutout PNG with a detached corner mark vs touching the cutout edge
    const transparent = { width: 200, height: 200, rgba: new Uint8Array(200 * 200 * 4) };
    paintRect(transparent, 50, 40, 100, 120, [70, 95, 130], 255);
    paintRect(transparent, 10, 10, 16, 10, [90, 90, 90], 255);
    expect(applyCapabilityExclusionMask(transparent, maskRect(200, 200, 10, 10, 16, 10)).ok).toBe(true);
    expect(applyCapabilityExclusionMask(transparent, maskRect(200, 200, 48, 50, 6, 40)).ok).toBe(false);
  });
});

describe('assessCapabilitySubjectMatte and deriveLocalSubjectEvidence person/animal exclusions', () => {
  it('Claim 6: deriveLocalSubjectEvidence forwards excludedMasks for person/animal refusal and anchor-flush eligibility', () => {
    const photo = makeSolidPhoto(200, 200);
    // Clipped product touching the left frame edge
    paintRect(photo, 0, 50, 100, 100, [70, 90, 120]);
    const mask = maskRect(200, 200, 0, 50, 100, 100);
    const working = localMethodWorkingSource(photo);
    expect(assessCapabilitySubjectMatte(working, mask, { pieces: 1, anchorClipped: true, excluded: [] }).reason).toBeNull();

    // Without excludedMasks, anchorClipped stays fail-closed (cropped-at-source-frame)
    const noExclusions = deriveLocalSubjectEvidence(
      photo,
      { alpha: mask, confidence: 0.99, reason: null, route: CAPABILITY_SUBJECT_ROUTE, borderContact: 0.5 },
      true,
    );
    expect(noExclusions.reason).toBe('capability-subject-mask:cropped-at-source-frame');

    // With excludedMasks: [] (SAM confirmed zero people/animals), anchorClipped admits it
    const confirmedNoPeople = deriveLocalSubjectEvidence(
      photo,
      { alpha: mask, confidence: 0.99, reason: null, route: CAPABILITY_SUBJECT_ROUTE, borderContact: 0.5, excludedMasks: [] },
      true,
    );
    expect(confirmedNoPeople.reason).toBeNull();
    expect(confirmedNoPeople.alpha).not.toBeNull();

    // With an overlapping SAM person exclusion mask on an unclipped subject, refuses with person-or-animal
    const centered = makeSolidPhoto(200, 200);
    paintRect(centered, 50, 50, 100, 100, [70, 90, 120]);
    const centeredMask = maskRect(200, 200, 50, 50, 100, 100);
    const personRefused = deriveLocalSubjectEvidence(
      centered,
      {
        alpha: centeredMask,
        confidence: 0.99,
        reason: null,
        route: CAPABILITY_SUBJECT_ROUTE,
        borderContact: 0,
        excludedMasks: [{ width: 200, height: 200, alpha: centeredMask }],
      },
      false,
    );
    expect(personRefused.reason).toBe('capability-subject-mask:person-or-animal');
    expect(personRefused.alpha).toBeNull();

    // Clipped photo with overlapping SAM person mask cannot anchor and is refused
    const clippedPersonRefused = deriveLocalSubjectEvidence(
      photo,
      {
        alpha: mask,
        confidence: 0.99,
        reason: null,
        route: CAPABILITY_SUBJECT_ROUTE,
        borderContact: 0.5,
        excludedMasks: [{ width: 200, height: 200, alpha: mask }],
      },
      true,
    );
    expect(clippedPersonRefused.alpha).toBeNull();
    expect(clippedPersonRefused.reason).not.toBeNull();

    // Malformed excludedMasks fail closed
    const badExcluded = deriveLocalSubjectEvidence(
      photo,
      {
        alpha: mask,
        confidence: 0.99,
        reason: null,
        route: CAPABILITY_SUBJECT_ROUTE,
        borderContact: 0.5,
        excludedMasks: [{ width: 10, height: 10, alpha: new Uint8Array(5) }],
      },
      true,
    );
    expect(badExcluded.reason).toBe('capability-subject-mask:invalid-excluded-masks');
  });
});

describe('corner marks are set aside before the product count', () => {
  // A 400x300 studio photo: one product in the middle, the badge 11% of the short edge, inset 3%, as supplier badges are.
  const studio = (badge?: { x: number; y: number }) => {
    const photo = makeSolidPhoto(400, 300);
    paintRect(photo, 140, 60, 120, 190, [40, 70, 110]);
    if (badge) paintRect(photo, badge.x, badge.y, 33, 33, [200, 30, 40]);
    return photo;
  };
  const opaqueAt = (alpha: Uint8Array, width: number, x: number, y: number) => alpha[y * width + x]!;
  // A Look that removes or replaces logos (or the catalogue's keep-logo retry of one) sets corner marks aside.
  const aside = (photo: ReturnType<typeof studio>) => deriveClassicalSubject(photo, false, null, undefined, undefined, true);

  it('releases the product with the corner badge left out of the matte', () => {
    const photo = studio({ x: 358, y: 9 });
    const plain = aside(photo);
    expect(plain.evidence.reason).toBeNull();
    expect(plain.evidence.cornerMarksSetAside).toBe(1);
    expect(opaqueAt(plain.evidence.alpha!, 400, 374, 25)).toBe(0);
    expect(opaqueAt(plain.evidence.alpha!, 400, 200, 150)).toBe(255);
  });

  it('still holds two products side by side and a small piece away from the corners', () => {
    const pair = makeSolidPhoto(400, 300);
    paintRect(pair, 60, 60, 110, 180, [40, 70, 110]);
    paintRect(pair, 230, 60, 110, 180, [110, 70, 40]);
    expect(aside(pair).evidence.reason).toBe('more-than-one-product');
    const midEdge = studio({ x: 358, y: 134 });
    expect(aside(midEdge).evidence.reason).toBe('more-than-one-product');
  });

  it('holds a corner piece too large to be a mark or too close to the product', () => {
    const large = makeSolidPhoto(400, 300);
    paintRect(large, 140, 60, 120, 190, [40, 70, 110]);
    paintRect(large, 330, 9, 60, 60, [200, 30, 40]);
    expect(aside(large).evidence.reason).toBe('more-than-one-product');
    // At the matte level: the same badge 3 px from the product's pixels is kept counted, 8 px away it is set aside.
    for (const [gap, expected] of [[1, false], [8, true]] as const) {
      const mask = maskRect(400, 300, 160, 40, 200, 210);
      maskRect(400, 300, 360 + gap, 40 - gap - 30, 30, 30, mask);
      expect(setAsideCornerMarkPieces(mask, 400, 300) !== null).toBe(expected);
    }
  });

  it('cuts a one-pixel trail joining the badge to the product, and nothing else', () => {
    const photo = studio({ x: 12, y: 9 });
    paintRect(photo, 45, 20, 175, 1, [120, 120, 120]);
    paintRect(photo, 200, 21, 20, 39, [40, 70, 110]);
    const plain = aside(photo);
    expect(plain.evidence.reason).toBeNull();
    expect(plain.evidence.cornerMarksSetAside).toBe(1);
    expect(opaqueAt(plain.evidence.alpha!, 400, 28, 25)).toBe(0);
    expect(opaqueAt(plain.evidence.alpha!, 400, 120, 20)).toBe(0);
    expect(opaqueAt(plain.evidence.alpha!, 400, 210, 40)).toBe(255);
  });

  it('leaves a badge pressed against the product inside the matte (no opening separates it)', () => {
    const photo = studio({ x: 258, y: 120 });
    const plain = aside(photo);
    expect(plain.evidence.cornerMarksSetAside).toBeUndefined();
  });

  it('clears the badge from a transparent source at full size', () => {
    const photo = studio({ x: 358, y: 9 });
    for (let i = 0; i < 400 * 300; i++) {
      const p = i * 4;
      if (photo.rgba[p] === 255 && photo.rgba[p + 1] === 255) photo.rgba[p + 3] = 0;
    }
    const evidence = aside(photo).evidence;
    expect(evidence.route).toBe('source-alpha');
    expect(evidence.cornerMarksSetAside).toBe(1);
    expect(opaqueAt(evidence.alpha!, 400, 374, 25)).toBe(0);
    expect(opaqueAt(evidence.alpha!, 400, 200, 150)).toBe(255);
  });

  it('admitted mattes get the same treatment', () => {
    const mask = maskRect(400, 300, 140, 60, 120, 190);
    maskRect(400, 300, 358, 9, 33, 33, mask);
    const evidence = deriveLocalSubjectEvidence(studio({ x: 358, y: 9 }), { alpha: mask, confidence: 0.99, reason: null, route: 'local-object-model', borderContact: 0 }, false, null, true);
    expect(evidence.reason).toBeNull();
    expect(evidence.cornerMarksSetAside).toBe(1);
    expect(opaqueAt(evidence.alpha!, 400, 374, 25)).toBe(0);
  });

  it('a Look that keeps logos counts every piece, exactly as before', () => {
    expect([setsAsideCornerMarks('keep'), setsAsideCornerMarks(undefined), setsAsideCornerMarks('keep', true),
      setsAsideCornerMarks('remove'), setsAsideCornerMarks('replace')]).toEqual([false, false, true, true, true]);
    const badge = deriveClassicalSubject(studio({ x: 358, y: 9 })).evidence;
    expect(badge.reason).toBe('more-than-one-product');
    expect(badge.cornerMarksSetAside).toBeUndefined();
    const trail = studio({ x: 12, y: 9 });
    paintRect(trail, 45, 20, 175, 1, [120, 120, 120]);
    paintRect(trail, 200, 21, 20, 39, [40, 70, 110]);
    const bridged = deriveClassicalSubject(trail).evidence;
    expect(bridged.cornerMarksSetAside).toBeUndefined();
    expect(bridged.reason).toBeNull();
    expect(opaqueAt(bridged.alpha!, 400, 28, 25)).toBe(255);
    const mask = maskRect(400, 300, 140, 60, 120, 190);
    maskRect(400, 300, 358, 9, 33, 33, mask);
    const admitted = deriveLocalSubjectEvidence(studio({ x: 358, y: 9 }), { alpha: mask, confidence: 0.99, reason: null, route: 'local-object-model', borderContact: 0 });
    expect(admitted.reason).toBe('more-than-one-product');
  });
});

describe('an outline that took in a piece of the backdrop', () => {
  const size = 320;
  /** A dark box on a pale sweep, with light of another colour lying on the floor beside it, and a matte of both. */
  const scene = (light: readonly [number, number, number] | null, body: readonly [number, number, number] = [96, 44, 30]) => {
    const photo = makeSolidPhoto(size, size, [240, 238, 234]);
    if (light) {
      for (let y = 110; y < 240; y++) for (let x = 40; x < 120; x++) {
        // The light fades out toward the frame, so the outline that cuts it follows no edge of the photo.
        const part = Math.min(1, (x - 40) / 60, (y - 110) / 40, (240 - y) / 40);
        const at = (c: number) => Math.round([240, 238, 234][c]! * (1 - part) + light[c]! * part);
        paintRect(photo, x, y, 1, 1, [at(0), at(1), at(2)]);
      }
    }
    paintRect(photo, 120, 90, 130, 150, body);
    const matte = maskRect(size, size, 120, 90, 130, 150);
    if (light) maskRect(size, size, 70, 130, 50, 90, matte);
    const working = localMethodWorkingSource(photo);
    return outlineHoldsBackdrop(matte, working, estimateStudioSweepField(working));
  };

  it('is found when coloured light on the backdrop was kept as product', () => {
    expect(scene([236, 200, 140])).toBe(true);
  });

  it('is not claimed of a clean outline, of neutral shade, or of a product as pale as its backdrop', () => {
    expect(scene(null)).toBe(false);
    expect(scene([196, 194, 190])).toBe(false);
    expect(scene(null, [234, 233, 230])).toBe(false);
  });
});
