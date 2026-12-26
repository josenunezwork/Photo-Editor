import { describe, expect, it } from 'vitest';

import { evaluatePassportChecks } from './passportChecks';
import {
  detectPassportHeadFromSubject,
  landmarksForHeadMeasure,
  rotateFaceGridQuarterTurns,
} from './passportDetect';
import { rotateBufferQuarterTurns } from './passportRender';
import {
  clampCropOriginInsideRotatedPhoto,
  computePassportFraming,
  computePassportSheetLayout,
  PASSPORT_PPI,
  PASSPORT_RULES,
  passportOutputPixels,
  resolvePassportRule,
  rotatePointAroundCenter,
  unrotatedCenterXFromCrop,
  uprightNormalizedYFromCropFrac,
} from './passportRules';

function makePortraitSample(options: {
  width?: number;
  height?: number;
  bgRgb: readonly [number, number, number];
  faceLeftRgb?: readonly [number, number, number];
  faceRightRgb?: readonly [number, number, number];
  shadowBehindHead?: boolean;
  noisyBackground?: boolean;
}) {
  const width = options.width ?? 160;
  const height = options.height ?? 200;
  const rgba = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  const faceL = options.faceLeftRgb ?? [165, 130, 110];
  const faceR = options.faceRightRgb ?? faceL;

  const cx = width * 0.5;
  const headTop = height * 0.14;
  const chinY = height * 0.64;
  const headCy = (headTop + chinY) / 2;
  const headRy = (chinY - headTop) / 2;
  const headRx = headRy * 0.68;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const off = idx * 4;
      const inHead = ((x - cx) / headRx) ** 2 + ((y - headCy) / headRy) ** 2 <= 1;
      const inNeck = y >= chinY - 4 && y < chinY + 14 && Math.abs(x - cx) <= headRx * 0.44;
      const inShoulders = y >= chinY + 14 && Math.abs(x - cx) <= headRx * 1.45;
      const isSubject = inHead || inNeck || inShoulders;
      alpha[idx] = isSubject ? 255 : 0;

      if (isSubject) {
        const rgb = x < cx ? faceL : faceR;
        rgba[off] = rgb[0];
        rgba[off + 1] = rgb[1];
        rgba[off + 2] = rgb[2];
        rgba[off + 3] = 255;
      } else {
        let [r, g, b] = options.bgRgb;
        if (options.noisyBackground) {
          const band = ((Math.floor(x / 12) + Math.floor(y / 12)) % 2 === 0) ? -42 : 28;
          r = Math.max(0, Math.min(255, r + band));
          g = Math.max(0, Math.min(255, g + band));
          b = Math.max(0, Math.min(255, b + band));
        }
        if (options.shadowBehindHead && y >= headTop && y <= chinY && x > cx + headRx && x < cx + headRx + width * 0.11) {
          r = Math.max(0, r - 48);
          g = Math.max(0, g - 48);
          b = Math.max(0, b - 48);
        }
        rgba[off] = r;
        rgba[off + 1] = g;
        rgba[off + 2] = b;
        rgba[off + 3] = 255;
      }
    }
  }
  return { width, height, rgba, subjectAlpha: alpha };
}

describe('passportRules', () => {
  it('computes exact 300 ppi dimensions for all official rules and custom sizes', () => {
    expect(passportOutputPixels(PASSPORT_RULES.us, PASSPORT_PPI)).toEqual({ width: 600, height: 600 });
    expect(passportOutputPixels(PASSPORT_RULES.uk, PASSPORT_PPI)).toEqual({ width: 413, height: 531 });
    expect(passportOutputPixels(PASSPORT_RULES.ca, PASSPORT_PPI)).toEqual({ width: 591, height: 827 });
    expect(passportOutputPixels(PASSPORT_RULES.fr, PASSPORT_PPI)).toEqual({ width: 413, height: 531 });
    expect(passportOutputPixels(PASSPORT_RULES['de-schengen'], PASSPORT_PPI)).toEqual({ width: 413, height: 531 });

    const custom = resolvePassportRule('custom', { widthMm: 40, heightMm: 50, headHeightMm: 32 });
    expect(passportOutputPixels(custom, PASSPORT_PPI)).toEqual({ width: 472, height: 591 });
    expect(custom.headMinMm).toBeLessThan(32);
    expect(custom.headMaxMm).toBeGreaterThan(32);
  });

  it('frames a portrait to the exact country target head height and round-trips dragged guide lines', () => {
    const landmarks = { topY: 0.20, chinY: 0.56, centerX: 0.62 };
    for (const id of ['us', 'uk', 'ca', 'fr', 'de-schengen'] as const) {
      const rule = PASSPORT_RULES[id];
      const framing = computePassportFraming({
        photoWidth: 2496,
        photoHeight: 1664,
        rule,
        landmarks,
      });
      expect(framing.headMm).toBeCloseTo(rule.headTargetMm, 1);
      expect(framing.crop.width / framing.crop.height).toBeCloseTo(rule.widthMm / rule.heightMm, 4);
      expect(framing.crop.x).toBeGreaterThanOrEqual(0);
      expect(framing.crop.y).toBeGreaterThanOrEqual(0);
      expect(framing.crop.x + framing.crop.width).toBeLessThanOrEqual(2496.01);
      expect(framing.crop.y + framing.crop.height).toBeLessThanOrEqual(1664.01);

      const roundTripTop = uprightNormalizedYFromCropFrac(framing.topLineFrac, framing.crop, landmarks.centerX, 2496, 1664, 0);
      const roundTripChin = uprightNormalizedYFromCropFrac(framing.chinLineFrac, framing.crop, landmarks.centerX, 2496, 1664, 0);
      expect(roundTripTop).toBeCloseTo(landmarks.topY, 4);
      expect(roundTripChin).toBeCloseTo(landmarks.chinY, 4);
    }
  });

  it('has zero horizontal or vertical drift on repeated guide commits at straightenDeg = 8 and preserves manual horizontal pan', () => {
    let landmarks = { topY: 0.15, chinY: 0.65, centerX: 0.5 };
    for (let step = 0; step < 4; step += 1) {
      const framing = computePassportFraming({
        photoWidth: 2000,
        photoHeight: 2000,
        rule: PASSPORT_RULES.us,
        landmarks,
        straightenDeg: 8,
      });
      const nextTopY = uprightNormalizedYFromCropFrac(
        framing.topLineFrac,
        framing.crop,
        landmarks.centerX,
        2000,
        2000,
        8,
      );
      const nextChinY = uprightNormalizedYFromCropFrac(
        framing.chinLineFrac,
        framing.crop,
        landmarks.centerX,
        2000,
        2000,
        8,
      );
      landmarks = { topY: nextTopY, chinY: nextChinY, centerX: landmarks.centerX };
    }
    expect(landmarks.centerX).toBeCloseTo(0.5, 6);
    expect(landmarks.topY).toBeCloseTo(0.15, 6);
    expect(landmarks.chinY).toBeCloseTo(0.65, 6);

    // Panning horizontally and then committing a vertical line preserves the visible horizontal center.
    const panned = computePassportFraming({
      photoWidth: 2000,
      photoHeight: 2000,
      rule: PASSPORT_RULES.uk,
      landmarks: { topY: 0.18, chinY: 0.60, centerX: 0.42 },
      panX: 110,
      straightenDeg: 8,
    });
    expect(panned.panLimits.minX).toBeLessThanOrEqual(0);
    expect(panned.panLimits.maxX).toBeGreaterThanOrEqual(0);
    const preservedCenterX = unrotatedCenterXFromCrop(
      panned.crop,
      (0.18 + 0.60) / 2,
      2000,
      2000,
      8,
    );
    const refitted = computePassportFraming({
      photoWidth: 2000,
      photoHeight: 2000,
      rule: PASSPORT_RULES.uk,
      landmarks: { topY: 0.18, chinY: 0.60, centerX: preservedCenterX },
      straightenDeg: 8,
    });
    expect(refitted.crop.x + refitted.crop.width / 2).toBeCloseTo(panned.crop.x + panned.crop.width / 2, 1);
  });

  it('keeps tall portraits intact under Straighten and exposes a dead-zone-free zoom floor on close crops', () => {
    // Tall 700x2400 photo straightened +8° must size to the passport aspect (5:7), not shrink to the photo's 7:24 ratio.
    const tall = computePassportFraming({
      photoWidth: 700,
      photoHeight: 2400,
      rule: PASSPORT_RULES.ca,
      landmarks: { topY: 0.17, chinY: 0.37, centerX: 0.56 },
      straightenDeg: 8,
    });
    expect(tall.crop.width).toBeGreaterThan(550);
    expect(tall.headMm).toBeLessThan(44);
    // Every corner of the tilted crop maps strictly inside [0, 700] x [0, 2400].
    for (const [cx, cy] of [
      [tall.crop.x, tall.crop.y],
      [tall.crop.x + tall.crop.width, tall.crop.y],
      [tall.crop.x, tall.crop.y + tall.crop.height],
      [tall.crop.x + tall.crop.width, tall.crop.y + tall.crop.height],
    ] as const) {
      const src = rotatePointAroundCenter(cx, cy, 350, 1200, -8);
      expect(src.x).toBeGreaterThanOrEqual(-0.01);
      expect(src.x).toBeLessThanOrEqual(700.01);
      expect(src.y).toBeGreaterThanOrEqual(-0.01);
      expect(src.y).toBeLessThanOrEqual(2400.01);
    }

    // Panning a tilted crop past the boundary clamps cleanly inside the rotated frame.
    const clampedPan = clampCropOriginInsideRotatedPhoto(
      tall.baseCropOrigin.x + 900,
      tall.baseCropOrigin.y - 900,
      tall.crop.width,
      tall.crop.height,
      700,
      2400,
      8,
    );
    const tl = rotatePointAroundCenter(clampedPan.x, clampedPan.y, 350, 1200, -8);
    expect(tl.x).toBeGreaterThanOrEqual(-0.01);
    expect(tl.y).toBeGreaterThanOrEqual(-0.01);

    // Close portrait hitting full square width starts at minZoom = 1 so zooming in responds immediately with no dead zone.
    const closeAt1 = computePassportFraming({
      photoWidth: 1752,
      photoHeight: 2336,
      rule: PASSPORT_RULES.us,
      landmarks: { topY: 0.08, chinY: 0.67, centerX: 0.5 },
      zoom: 1,
    });
    expect(closeAt1.minZoom).toBe(1);
    const closeAt105 = computePassportFraming({
      photoWidth: 1752,
      photoHeight: 2336,
      rule: PASSPORT_RULES.us,
      landmarks: { topY: 0.08, chinY: 0.67, centerX: 0.5 },
      zoom: 1.05,
    });
    expect(closeAt105.crop.width).toBeLessThan(closeAt1.crop.width - 50);
  });

  it('tiles maximum exact-millimetre photos with cutting lines across 10x15 cm, 4x6 in, A4 and Letter', () => {
    // US 2x2 in on 4x6 in fits 6 exact photos (2x3) with shared cutting lines.
    const us4x6 = computePassportSheetLayout(PASSPORT_RULES.us, 'photo-4-6', true);
    expect(us4x6.count).toBe(6);
    expect(us4x6.sheetPixels).toEqual({ width: 1200, height: 1800 });
    expect(us4x6.cutMarks.length).toBeGreaterThanOrEqual(3);

    // US 2x2 in (50.8 mm) on 10x15 cm (100x150 mm) never shrinks to squeeze 2 columns: fits 2 exact photos.
    const us10x15 = computePassportSheetLayout(PASSPORT_RULES.us, 'photo-10-15', true);
    expect(us10x15.count).toBe(2);
    expect(us10x15.photoWidthMm).toBe(50.8);

    // 35x45 mm on 10x15 cm landscape fits 8 photos (4x2) with corner cut marks.
    const eu10x15 = computePassportSheetLayout(PASSPORT_RULES.fr, 'photo-10-15', true);
    expect(eu10x15.count).toBe(8);
    expect(eu10x15.orientation).toBe('landscape');
    expect(eu10x15.cutMarks.length).toBeGreaterThan(0);

    // Canada 50x70 mm on 4x6 in fits 4 photos (2x2), and A4/Letter hold printable margins.
    const ca4x6 = computePassportSheetLayout(PASSPORT_RULES.ca, 'photo-4-6', true);
    expect(ca4x6.count).toBe(4);
    const euA4 = computePassportSheetLayout(PASSPORT_RULES['de-schengen'], 'a4', true);
    expect(euA4.count).toBeGreaterThanOrEqual(24);
    const usA4 = computePassportSheetLayout(PASSPORT_RULES.us, 'a4', true);
    expect(usA4.count).toBe(15);
    const usLetter = computePassportSheetLayout(PASSPORT_RULES.us, 'letter', false);
    expect(usLetter.count).toBe(20);
    expect(usLetter.cutMarks).toHaveLength(0);

    // Oversized custom photo returns 0 cells on 10x15 cm and 4x6 in, and fits on A4 / Letter.
    const giant = resolvePassportRule('custom', { widthMm: 150, heightMm: 180, headHeightMm: 120 });
    expect(computePassportSheetLayout(giant, 'photo-10-15', true).count).toBe(0);
    expect(computePassportSheetLayout(giant, 'photo-4-6', true).count).toBe(0);
    expect(computePassportSheetLayout(giant, 'a4', true).count).toBeGreaterThanOrEqual(1);
    expect(computePassportSheetLayout(giant, 'letter', true).count).toBeGreaterThanOrEqual(1);
  });

  it('detects crown, hairline and chin from subject outline and face region', () => {
    const sample = makePortraitSample({ bgRgb: [240, 240, 240] });
    const silhouetteOnly = detectPassportHeadFromSubject(sample.subjectAlpha, sample.width, sample.height, null);
    expect(silhouetteOnly.foundSubject).toBe(true);
    expect(silhouetteOnly.usedFaceRegion).toBe(false);
    expect(silhouetteOnly.crownWithHairY).toBeCloseTo(0.14, 1);
    expect(silhouetteOnly.chinY).toBeGreaterThan(0.5);
    expect(silhouetteOnly.centerX).toBeCloseTo(0.5, 1);

    // Build a synthetic 256x256 face-skin confidence grid covering forehead hairline (y=56) to chin (y=164).
    const grid = new Float32Array(256 * 256);
    for (let y = 56; y <= 164; y += 1) {
      for (let x = 92; x <= 164; x += 1) grid[y * 256 + x] = 1;
    }
    const withFace = detectPassportHeadFromSubject(sample.subjectAlpha, sample.width, sample.height, {
      grid,
      preprocess: { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
    });
    expect(withFace.usedFaceRegion).toBe(true);
    expect(withFace.hairlineY).toBeCloseTo(56 / 256, 2);
    expect(withFace.chinY).toBeCloseTo(165 / 256, 2);
    // Hairline sits lower than crown-without-hair, which sits at or below crown-with-hair.
    expect(landmarksForHeadMeasure(withFace, 'hairline').topY).toBeGreaterThanOrEqual(landmarksForHeadMeasure(withFace, 'no-hair').topY);
    expect(landmarksForHeadMeasure(withFace, 'no-hair').topY).toBeGreaterThanOrEqual(landmarksForHeadMeasure(withFace, 'full-head').topY);

    // Bangs pushing face-skin top far down (~24% below crown) stay anchored so Germany/France never slice off the head.
    const bangsGrid = new Float32Array(256 * 256);
    for (let y = 68; y <= 164; y += 1) {
      for (let x = 92; x <= 164; x += 1) bangsGrid[y * 256 + x] = 1;
    }
    const bangsDetected = detectPassportHeadFromSubject(sample.subjectAlpha, sample.width, sample.height, {
      grid: bangsGrid,
      preprocess: { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
    });
    for (const id of ['de-schengen', 'fr'] as const) {
      const rule = PASSPORT_RULES[id];
      const framing = computePassportFraming({
        photoWidth: 1600,
        photoHeight: 2000,
        rule,
        landmarks: landmarksForHeadMeasure(bangsDetected, rule.headMeasure),
        subjectTopY: bangsDetected.crownWithHairY,
      });
      expect(framing.subjectTopLineFrac).toBeGreaterThan(0.02);
      expect(framing.headMm).toBeGreaterThanOrEqual(rule.headMinMm - 0.1);
      expect(framing.headMm).toBeLessThanOrEqual(rule.headMaxMm + 0.1);
    }

    // Re-running head detection on 90°/180°/270° rotated masks + face grids preserves subject detection without collapsing lines.
    const faceObj = {
      grid,
      preprocess: { padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 },
    };
    for (const turns of [1, 2, 3] as const) {
      const rotMask = rotateBufferQuarterTurns(sample.subjectAlpha, sample.width, sample.height, 1, turns);
      const rotFace = rotateFaceGridQuarterTurns(faceObj, turns);
      const detected = detectPassportHeadFromSubject(rotMask.data, rotMask.width, rotMask.height, rotFace);
      expect(detected.foundSubject).toBe(true);
      expect(detected.usedFaceRegion).toBe(true);
      expect(detected.crownWithHairY).toBeLessThanOrEqual(detected.crownNoHairY);
      expect(detected.crownNoHairY).toBeLessThanOrEqual(detected.hairlineY);
      expect(detected.hairlineY).toBeLessThan(detected.chinY);
    }
  });

  it('reports plain checks for small photos, uneven backgrounds, France white refusal, shadows and side lighting', () => {
    const clean = makePortraitSample({ bgRgb: [246, 246, 246] });
    const usFraming = computePassportFraming({
      photoWidth: 480,
      photoHeight: 600,
      rule: PASSPORT_RULES.us,
      landmarks: { topY: 0.14, chinY: 0.64, centerX: 0.5 },
    });
    const smallChecks = evaluatePassportChecks({
      rule: PASSPORT_RULES.us,
      framing: usFraming,
      fullPhotoWidth: 480,
      fullPhotoHeight: 600,
      straightenDeg: 0,
      sample: clean,
    });
    expect(smallChecks.find((c) => c.id === 'resolution')?.status).toBe('warn');
    expect(smallChecks.find((c) => c.id === 'resolution')?.text).toContain('480 of 600');
    expect(smallChecks.find((c) => c.id === 'background')?.status).toBe('pass');

    // France refuses pure white background.
    const frFraming = computePassportFraming({
      photoWidth: 1200,
      photoHeight: 1500,
      rule: PASSPORT_RULES.fr,
      landmarks: { topY: 0.14, chinY: 0.64, centerX: 0.5 },
    });
    const frWhiteChecks = evaluatePassportChecks({
      rule: PASSPORT_RULES.fr,
      framing: frFraming,
      fullPhotoWidth: 1200,
      fullPhotoHeight: 1500,
      straightenDeg: 0,
      sample: makePortraitSample({ bgRgb: [252, 252, 252] }),
    });
    expect(frWhiteChecks.find((c) => c.id === 'background')?.status).toBe('warn');
    expect(frWhiteChecks.find((c) => c.id === 'background')?.text).toMatch(/France does not allow a white background/i);

    // Shadow behind head + uneven left lighting + uneven background are flagged honestly.
    const problemSample = makePortraitSample({
      bgRgb: [215, 215, 215],
      faceLeftRgb: [80, 62, 52],
      faceRightRgb: [165, 130, 110],
      shadowBehindHead: true,
    });
    const problemChecks = evaluatePassportChecks({
      rule: PASSPORT_RULES['de-schengen'],
      framing: frFraming,
      fullPhotoWidth: 1200,
      fullPhotoHeight: 1500,
      straightenDeg: 0,
      sample: problemSample,
    });
    expect(problemChecks.find((c) => c.id === 'shadow')?.status).toBe('warn');
    expect(problemChecks.find((c) => c.id === 'lighting')?.text).toBe('Too dark on the left side');

    const unevenChecks = evaluatePassportChecks({
      rule: PASSPORT_RULES.uk,
      framing: frFraming,
      fullPhotoWidth: 1200,
      fullPhotoHeight: 1500,
      straightenDeg: 0,
      sample: makePortraitSample({ bgRgb: [210, 210, 210], noisyBackground: true }),
    });
    expect(unevenChecks.find((c) => c.id === 'background')?.text).toBe('The background is not even');
    // Patterned/uneven backgrounds do not also pile on a bogus "shadow behind the head" warning.
    expect(unevenChecks.find((c) => c.id === 'shadow')).toBeUndefined();

    // A gentle left-to-right light gradient across a plain wall is not flagged as a cast shadow behind the head.
    const gradientSample = makePortraitSample({ bgRgb: [220, 220, 220] });
    for (let y = 0; y < gradientSample.height; y += 1) {
      for (let x = 0; x < gradientSample.width; x += 1) {
        const idx = y * gradientSample.width + x;
        if (gradientSample.subjectAlpha[idx] === 0) {
          const val = Math.round(234 - (x / gradientSample.width) * 28);
          gradientSample.rgba[idx * 4] = val;
          gradientSample.rgba[idx * 4 + 1] = val;
          gradientSample.rgba[idx * 4 + 2] = val;
        }
      }
    }
    const gradientChecks = evaluatePassportChecks({
      rule: PASSPORT_RULES.uk,
      framing: frFraming,
      fullPhotoWidth: 1200,
      fullPhotoHeight: 1500,
      straightenDeg: 0,
      sample: gradientSample,
    });
    expect(gradientChecks.find((c) => c.id === 'shadow')?.status).toBe('pass');

    // Clipping the top of the detected subject warns instead of claiming "Head size fits".
    const clippedFraming = computePassportFraming({
      photoWidth: 1200,
      photoHeight: 1500,
      rule: PASSPORT_RULES['de-schengen'],
      landmarks: { topY: 0.22, chinY: 0.64, centerX: 0.5 },
      panY: 160,
    });
    const clippedChecks = evaluatePassportChecks({
      rule: PASSPORT_RULES['de-schengen'],
      framing: clippedFraming,
      fullPhotoWidth: 1200,
      fullPhotoHeight: 1500,
      straightenDeg: 0,
      sample: clean,
    });
    expect(clippedChecks.find((c) => c.id === 'head-size')?.status).toBe('warn');
    expect(clippedChecks.find((c) => c.id === 'head-size')?.text).toMatch(/Top of the head is cut off/i);

    // Transparent portraits flatten over white in checks (US passes; France warns against white).
    const transparentSample = makePortraitSample({ bgRgb: [0, 0, 0] });
    for (let i = 0; i < transparentSample.subjectAlpha.length; i += 1) {
      if (transparentSample.subjectAlpha[i] === 0) {
        transparentSample.rgba[i * 4 + 3] = 0;
      }
    }
    const usTransparent = evaluatePassportChecks({
      rule: PASSPORT_RULES.us,
      framing: computePassportFraming({
        photoWidth: 1200,
        photoHeight: 1500,
        rule: PASSPORT_RULES.us,
        landmarks: { topY: 0.14, chinY: 0.64, centerX: 0.5 },
      }),
      fullPhotoWidth: 1200,
      fullPhotoHeight: 1500,
      straightenDeg: 0,
      sample: transparentSample,
    });
    expect(usTransparent.find((c) => c.id === 'background')?.status).toBe('pass');

    const frTransparent = evaluatePassportChecks({
      rule: PASSPORT_RULES.fr,
      framing: frFraming,
      fullPhotoWidth: 1200,
      fullPhotoHeight: 1500,
      straightenDeg: 0,
      sample: transparentSample,
    });
    expect(frTransparent.find((c) => c.id === 'background')?.status).toBe('warn');
    expect(frTransparent.find((c) => c.id === 'background')?.text).toMatch(/France does not allow a white background/i);
  });
});
