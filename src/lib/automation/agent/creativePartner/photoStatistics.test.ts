import { describe, expect, it } from 'vitest';
import {
  analysePhotoStatistics, 
  safeTintPermille,
} from './photoStatistics';
import { safeNegativeExposureMilliEv, solveSafeContrast, analysePhotoRegionStatistics, autoCorrection, estimateWhiteBalance } from './photoCorrection';
import { autoCorrectionKind } from './autoCorrectionRequest';

const image = (pixel: (index: number) => readonly number[], count = 1000) => {
  const data = new Uint8Array(count * 4);
  for (let i = 0; i < count; i++) data.set(pixel(i), i * 4);
  return data;
};
const ramp = (low: number, high: number) => image(i => {
  const value = Math.round(low + (high - low) * (i % 100) / 99);
  return [value, value, value, 255];
});
const correction = (data: Uint8Array) => autoCorrection(analysePhotoStatistics(data)!);

describe('local photo estimates and conservative correction', () => {
  it('distinguishes conflicting patches and missing evidence from measured neutral colour', () => {
    const size = { width: 40, height: 24 };
    const estimate = (pixel: (x: number) => readonly number[]) => estimateWhiteBalance(
      analysePhotoStatistics(image(i => pixel(i % size.width), size.width * size.height), undefined, size)!,
      'colour',
    );
    expect(estimate(x => x < 20 ? [132, 140, 150, 255] : [150, 140, 132, 255]).status).toBe('uncertain');
    expect(estimate(() => [200, 50, 30, 255]).status).toBe('uncertain');
    expect(estimate(() => [140, 140, 140, 255]).status).toBe('balanced');
    expect(estimate(() => [132, 140, 150, 255])).toMatchObject({
      status: 'correction', operation: { kind: 'temperature', temperaturePermille: expect.any(Number) },
    });
  });
  it('drafts a mild measurable warmth change inside a deliberately marked lighting area', () => {
    const stats = analysePhotoStatistics(image(() => [188, 197, 200, 255]))!;
    expect(estimateWhiteBalance(stats, 'colour')).toEqual({ status: 'balanced' });
    expect(estimateWhiteBalance(stats, 'colour', true)).toMatchObject({
      status: 'correction', operation: { kind: 'temperature', temperaturePermille: 52, tintPermille: 0 },
    });
  });
  it('brightens dark midtones within one stop but never brightens a balanced ramp', () => {
    expect(correction(ramp(15, 100))).toContainEqual({ kind: 'exposure', exposureMilliEv: 1000 });
    expect(correction(ramp(15, 235))).toEqual([]);
    expect(correction(ramp(15, 100)).some(op => op.kind === 'brightness-contrast')).toBe(false);
  });
  it('lifts crushed shadows with healthy midtones without global exposure or contrast', () => {
    const data = image(i => i < 50 ? [5, 5, 5, 255] : [125, 125, 125, 255]);
    expect(correction(data)).toEqual([{ kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: 0 }]);
    for (const data of [ramp(15, 100), ramp(15, 235), image(() => [125, 125, 125, 255])]) {
      expect(correction(data).some(op => op.kind === 'shadows-highlights')).toBe(false);
    }
  });
  it('recovers clipped-looking highlights with dark midtones while retaining the shadow cap', () => {
    const data = image(i => i < 50 ? [255, 255, 255, 255] : [45, 45, 45, 255]);
    expect(correction(data)).toEqual([{ kind: 'shadows-highlights', shadowsPermille: 250, highlightsPermille: -350 }]);
    expect(autoCorrection(analysePhotoStatistics(data)!, 'colour')).toEqual([]);
    for (const data of [ramp(180, 255), ramp(15, 235), image(() => [0, 0, 0, 255])]) {
      expect(correction(data).some(op => op.kind === 'shadows-highlights')).toBe(false);
    }
  });
  it('holds both tone rules at their conservative statistical boundaries', () => {
    const stats = analysePhotoStatistics(image(() => [125, 125, 125, 255]))!;
    const shadow = { ...stats, lowLuminance: 0.003, medianLuminance: 0.12 };
    expect(autoCorrection(shadow, 'light')).toEqual([{ kind: 'shadows-highlights', shadowsPermille: 350, highlightsPermille: 0 }]);
    for (const changed of [{ lowLuminance: 0.0031 }, { medianLuminance: 0.119 }, { medianLuminance: 0.321 }]) {
      expect(autoCorrection({ ...shadow, ...changed }, 'light').some(op => op.kind === 'shadows-highlights')).toBe(false);
    }
    const highlight = { ...stats, highLuminance: 0.9, medianLuminance: 0.119, lowLuminance: 0.04 };
    expect(autoCorrection(highlight, 'light')).toEqual([{ kind: 'shadows-highlights', shadowsPermille: 0, highlightsPermille: -350 }]);
    for (const changed of [{ highLuminance: 0.899 }, { medianLuminance: 0.12 }, { medianLuminance: 0 }]) {
      expect(autoCorrection({ ...highlight, ...changed }, 'light').some(op => op.kind === 'shadows-highlights')).toBe(false);
    }
  });
  it('darkens overexposure within one stop instead of clipping more highlights', () => {
    const changes = correction(ramp(180, 255));
    expect(changes).toContainEqual({ kind: 'exposure', exposureMilliEv: -1000 });
    expect(changes.some(op => op.kind === 'exposure' && op.exposureMilliEv > 0)).toBe(false);
  });
  it('caps positive exposure at the brightest-channel 99.5th percentile', () => {
    const data = image(i => i < 6 ? [240, 80, 80, 255] : [50, 50, 50, 255]);
    const changes = correction(data);
    const ev = changes.find(op => op.kind === 'exposure');
    expect(ev?.kind === 'exposure' && ev.exposureMilliEv).toBeGreaterThan(0);
    const gain = 2 ** ((ev?.kind === 'exposure' ? ev.exposureMilliEv : 0) / 1000);
    const linear240 = ((240 / 255 + 0.055) / 1.055) ** 2.4;
    expect(linear240 * gain).toBeLessThanOrEqual(1);
    expect(correction(image(i => i < 6 ? [255, 80, 80, 255] : [50, 50, 50, 255])).some(op => op.kind === 'exposure')).toBe(false);
  });
  it('increases flat contrast but never reduces wide-range contrast', () => {
    expect(correction(ramp(95, 145))).toContainEqual({ kind: 'brightness-contrast', brightnessPermille: 0, contrastPermille: 180 });
    expect(correction(ramp(15, 235)).some(op => op.kind === 'brightness-contrast')).toBe(false);
    expect(correction(ramp(110, 110)).some(op => op.kind === 'brightness-contrast')).toBe(false);
  });
  it('warms a blue cast, cools a yellow cast, and skips strong sunset colour', () => {
    const blue = correction(image(() => [100, 115, 145, 255]));
    const orange = correction(image(() => [145, 115, 100, 255]));
    expect(blue.find(op => op.kind === 'temperature')).toMatchObject({ temperaturePermille: 300 });
    expect(orange.find(op => op.kind === 'temperature')).toMatchObject({ temperaturePermille: -300 });
    expect(correction(image(() => [220, 105, 30, 255])).some(op => op.kind === 'temperature')).toBe(false);
    expect(correction(image(() => [0, 0, 0, 255])).some(op => op.kind === 'temperature')).toBe(false);
  });
  it('corrects green and magenta in opposite directions and leaves neutral alone', () => {
    const green = correction(image(() => [120, 140, 120, 255])).find(op => op.kind === 'temperature');
    const magenta = correction(image(() => [140, 120, 140, 255])).find(op => op.kind === 'temperature');
    expect(green?.kind === 'temperature' && green.tintPermille).toBeGreaterThan(0);
    expect(magenta?.kind === 'temperature' && magenta.tintPermille).toBeLessThan(0);
    expect(correction(ramp(15, 235)).some(op => op.kind === 'temperature')).toBe(false);
  });
  it('lifts dull colour slightly but leaves grey and rich colour alone', () => {
    expect(correction(image(() => [120, 125, 130, 255]))).toContainEqual({ kind: 'vibrance', vibrancePermille: 80, saturationPermille: 0 });
    for (const data of [ramp(15, 235), image(() => [200, 80, 40, 255])]) {
      expect(correction(data).some(op => op.kind === 'vibrance')).toBe(false);
    }
  });
  it('ignores transparent and uncovered samples, rejecting empty and oversized inputs', () => {
    const visible = ramp(15, 235), mixed = new Uint8Array(visible.length * 2);
    mixed.set(visible); mixed.fill(255, visible.length);
    for (let i = visible.length + 3; i < mixed.length; i += 4) mixed[i] = 0;
    expect(analysePhotoStatistics(mixed)).toEqual(analysePhotoStatistics(visible));
    const coverage = new Uint8Array(mixed.length / 4); coverage.fill(255, 0, visible.length / 4);
    mixed.fill(255, visible.length);
    expect(analysePhotoStatistics(mixed, coverage)).toEqual(analysePhotoStatistics(visible));
    for (const data of [new Uint8Array(0), new Uint8Array(8), new Uint8Array(3), new Uint8Array(256 * 257 * 4).fill(255)]) expect(analysePhotoStatistics(data)).toBeNull();
    expect(analysePhotoStatistics(visible, new Uint8Array(1))).toBeNull();
  });
  it('restricts lighting and colour requests to their own operations', () => {
    const stats = analysePhotoStatistics(image(() => [70, 80, 100, 255]))!;
    expect(autoCorrection(stats, 'light').every(op => op.kind === 'exposure' || op.kind === 'brightness-contrast')).toBe(true);
    expect(autoCorrection(stats, 'colour').every(op => op.kind === 'temperature')).toBe(true);
    expect(autoCorrection(stats, 'light').length).toBeGreaterThan(0);
    expect(autoCorrection(stats, 'colour').length).toBeGreaterThan(0);
  });
  it('matches whole requests and never swallows additional instructions', () => {
    for (const words of [
      'enhance', 'auto', 'auto enhance', 'auto fix',
      'fix it', 'fix this', 'fix that', 'fix the photo', 'fix this photo', 'fix my photo',
      'make it better', 'make this better', 'make that better', 'make the photo better',
      'improve it', 'improve this', 'improve that', 'improve this photo', 'improve the photo',
      'make it look good', 'make this look good', 'make it look professional', 'make this look professional',
    ]) expect(autoCorrectionKind(words), words).toBe('all');
    for (const words of ['fix the lighting', 'fix lighting', 'fix the exposure', 'fix exposure']) expect(autoCorrectionKind(words)).toBe('light');
    for (const words of ['fix the colors', 'fix the colours', 'fix the white balance', 'fix white balance', 'correct the white balance', 'remove the color cast', 'remove the colour cast', 'remove colour cast', 'balance the colors']) expect(autoCorrectionKind(words)).toBe('colour');
    for (const words of ['auto crop', 'enhance the sky', 'enhance and remove a person', 'do not enhance', 'enhance 30%', 'looks good']) expect(autoCorrectionKind(words)).toBeNull();
  });
  it('cools a warm tungsten interior on explicit white-balance requests while keeping general Enhance conservative', () => {
    const tungstenInterior = analysePhotoStatistics(image(i => i < 330 ? [185, 118, 62, 255] : [152, 132, 114, 255], 1000))!;
    expect(tungstenInterior.colourfulFraction).toBeGreaterThan(0.25);
    expect(tungstenInterior.colourfulFraction).toBeLessThan(0.55);
    expect(autoCorrection(tungstenInterior, 'all').some(op => op.kind === 'temperature')).toBe(false);
    const explicitColour = autoCorrection(tungstenInterior, autoCorrectionKind('remove the colour cast')!);
    expect(explicitColour).toHaveLength(1);
    expect(explicitColour[0]?.kind === 'temperature' && explicitColour[0].temperaturePermille).toBeLessThan(-100);
  });
});


it('requires enough neutral evidence and finite statistics for a colour correction', () => {
  const sparse = analysePhotoStatistics(image(i => i < 100 ? [100, 115, 145, 255] : [0, 0, 0, 255]))!;
  expect(autoCorrection(sparse, 'colour')).toEqual([]);
  expect(autoCorrection({ ...sparse, medianLuminance: Number.NaN })).toEqual([]);
  expect(autoCorrection({ ...sparse, sampleCount: 0 })).toEqual([]);
});


it('keeps optional colour-range metadata independent from automatic correction', () => {
  const stats = analysePhotoStatistics(ramp(15, 100))!;
  const expected = autoCorrection(stats);
  expect(expected.length).toBeGreaterThan(0);
  expect(autoCorrection({ ...stats, colorRangeFractions: undefined })).toEqual(expected);
  expect(autoCorrection({ ...stats, colorRangeFractions: [NaN] })).toEqual(expected);
  expect(autoCorrection({ ...stats, medianLuminance: NaN })).toEqual([]);
});

describe('known backdrop coverage', () => {
  it('uses pixel centers and holds subpixel regions with no evidence', () => {
    const sample = { width: 256, height: 16, data: image(() => [180, 160, 140, 255], 256 * 16) };
    expect(analysePhotoRegionStatistics(sample, { x: 0, y: 0, width: .001, height: 1 })).toBeNull();
    expect(analysePhotoRegionStatistics(sample, { x: 0, y: 0, width: 1 / 256, height: 1 })?.sampleCount).toBe(16);
    expect(analysePhotoRegionStatistics(sample, { x: .9, y: 0, width: .2, height: 1 })).toBeNull();
  });
});

describe('studio product backgrounds and neutral white-balance references', () => {
  function studioProduct(backdrop: readonly [number, number, number], subject: readonly [number, number, number], width = 40, height = 40) {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const inside = x >= 12 && x < 28 && y >= 12 && y < 28;
        const [r, g, b] = inside ? subject : backdrop;
        data.set([r, g, b, 255], (y * width + x) * 4);
      }
    }
    return analysePhotoStatistics(data, undefined, { width, height })!;
  }

  it('keeps pure and near-white studio backgrounds white and untinted on Enhance while lifting the subject', () => {
    const stats = studioProduct([255, 255, 255], [95, 68, 48]);
    const ops = autoCorrection(stats, 'all');
    expect(ops.some(op => op.kind === 'exposure' && op.exposureMilliEv < 0)).toBe(false);
    expect(ops.some(op => op.kind === 'temperature')).toBe(false);
    expect(ops.some(op => op.kind === 'clarity' || op.kind === 'vibrance' || op.kind === 'shadows-highlights')).toBe(true);

    const offWhite = studioProduct([246, 246, 246], [120, 88, 62]);
    const offWhiteOps = autoCorrection(offWhite, 'all');
    expect(offWhiteOps.some(op => op.kind === 'exposure' && op.exposureMilliEv < 0)).toBe(false);
    expect(offWhiteOps.some(op => op.kind === 'temperature')).toBe(false);

    // Near-monochrome ceramic or small hardware on a studio sweep already looks balanced rather than
    // drafting a sub-pixel clarity or vibrance adjustment.
    const ceramicPlate = studioProduct([252, 252, 250], [186, 183, 178]);
    expect(autoCorrection(ceramicPlate, 'all')).toEqual([]);
    const smallHardware = analysePhotoStatistics(image(i => {
      const x = i % 40, y = Math.floor(i / 40);
      return x >= 17 && x < 23 && y >= 17 && y < 23 ? [68, 62, 54, 255] : [250, 250, 249, 255];
    }, 1600), undefined, { width: 40, height: 40 })!;
    expect(autoCorrection(smallHardware, 'all')).toEqual([]);
  });

  it('reports already-balanced colours instead of estimating a cyan cast from a warm product or skin tone', () => {
    // Warm brown leather shoe on pure white: previously pure white was ignored (max >= 250) and grey-world cooled the shoe cyan.
    const shoeOnWhite = studioProduct([255, 255, 255], [135, 92, 64]);
    expect(autoCorrection(shoeOnWhite, 'colour')).toEqual([]);

    // Dark warm skin framed by a neutral daylight window (no border majority needed when clean neutral area exists).
    const portraitWithWindow = image(i => i < 200 ? [242, 241, 239, 255] : [92, 62, 46, 255], 1000);
    expect(autoCorrection(analysePhotoStatistics(portraitWithWindow)!, 'colour')).toEqual([]);

    // Genuine blue-cast studio backdrop still corrects warmly without clipping highlights.
    const coolBackdrop = studioProduct([215, 224, 244], [90, 75, 65]);
    const wb = autoCorrection(coolBackdrop, 'colour');
    expect(wb).toHaveLength(1);
    expect(wb[0]?.kind === 'temperature' && wb[0].temperaturePermille).toBeGreaterThan(0);

    // Off-white studio sweep with a slight warm-magenta paper tone ([245, 244, 241] + warm gold accent)
    // stays below the 2D cast threshold instead of dropping warmth and applying a false green tint alone.
    const goldRingOnWarmWhite = studioProduct([245, 244, 241], [208, 178, 124]);
    expect(autoCorrection(goldRingOnWarmWhite, 'colour')).toEqual([]);
    expect(autoCorrection(goldRingOnWarmWhite, 'all').some(op => op.kind === 'temperature')).toBe(false);

    // Near-white backdrop with slight green cast caps positive tint before pushing R/B = 254 to 255.
    const greenNearWhite = studioProduct([252, 254, 252], [85, 110, 88]);
    expect(safeTintPermille(greenNearWhite, 120)).toBeLessThanOrEqual(150);
    const nearCeiling = studioProduct([254, 254, 254], [70, 95, 72]);
    expect(safeTintPermille(nearCeiling, 120)).toBeLessThan(25);
    expect(safeTintPermille(nearCeiling, -120)).toBeGreaterThan(-15);

    // Studio midtone plate on near-white paper achieves real midtone contrast without clipping 253 to 255.
    const studioPlate = studioProduct([253, 253, 252], [155, 148, 140]);
    const contrastSol = solveSafeContrast(studioPlate, 150);
    expect(contrastSol.contrastPermille).toBeGreaterThanOrEqual(100);
    expect(contrastSol.gain).toBeGreaterThanOrEqual(1.1);
    const b = (contrastSol.brightnessPermille / 1000) * 0.5;
    const slant = Math.tan(((contrastSol.contrastPermille / 1000) + 1) * Math.PI / 4);
    const gHi = (253 / 255) * (1 + b);
    expect(Math.round(((gHi - 0.5) * slant + 0.5) * 255)).toBeLessThan(255);

    // Saturated crimson shadows ([140, 1, 0]) record the lowest positive channel (1) rather than skipping min === 0.
    const crimsonBox = analysePhotoStatistics(image(() => [140, 1, 0, 255], 400), undefined, { width: 20, height: 20 })!;
    expect(crimsonBox.safeShadowByte).toBe(1);

    // Custom contrast bounds reserve cooling headroom below 255 and prevent positive brightness lifts in darkening moods.
    const creamStudio = studioProduct([246, 245, 242], [115, 52, 40]);
    const cooledSol = solveSafeContrast(creamStudio, 150, { ceilByte: 253.6 / 1.021 });
    expect(cooledSol.brightnessPermille).toBeLessThan(0);
    expect(cooledSol.contrastPermille).toBeGreaterThanOrEqual(80);
    const darkInterior = analysePhotoStatistics(image(i => i < 200 ? [6, 5, 5, 255] : [130, 118, 104, 255], 1000))!;
    const moodySol = solveSafeContrast(darkInterior, 150, { floorByte: 1.8, maxBrightnessPermille: 0 });
    expect(moodySol.brightnessPermille).toBeLessThanOrEqual(0);
    expect(safeNegativeExposureMilliEv(2, -250)).toBe(-250);
    expect(safeNegativeExposureMilliEv(2, -250, 1.8)).toBeGreaterThan(-250);
  });

  it('records subjectMedianLuminance over non-backdrop pixels on white studio canvases', () => {
    // 100×100 #ffffff canvas with a 25×25 #3a3a3a product (same 250×250 in 1000×1000 area ratio).
    const darkProduct = analysePhotoStatistics(image(i => {
      const x = i % 100, y = Math.floor(i / 100);
      return x >= 37 && x < 62 && y >= 37 && y < 62 ? [0x3a, 0x3a, 0x3a, 255] : [255, 255, 255, 255];
    }, 100 * 100), undefined, { width: 100, height: 100 })!;
    expect(darkProduct.medianLuminance).toBe(1);
    expect(darkProduct.subjectMedianLuminance).toBeDefined();
    expect(darkProduct.subjectMedianLuminance!).toBeLessThan(0.1);

    // Medium-grey product on pure white also stays well below the high-key ceiling.
    const greyProduct = analysePhotoStatistics(image(i => {
      const x = i % 100, y = Math.floor(i / 100);
      return x >= 37 && x < 62 && y >= 37 && y < 62 ? [150, 150, 150, 255] : [255, 255, 255, 255];
    }, 100 * 100), undefined, { width: 100, height: 100 })!;
    expect(greyProduct.subjectMedianLuminance).toBeDefined();
    expect(greyProduct.subjectMedianLuminance!).toBeLessThan(0.5);

    // High-key white product on pure white retains a high subject median luminance.
    const whiteProduct = studioProduct([255, 255, 255], [238, 238, 238]);
    expect(whiteProduct.subjectMedianLuminance).toBeDefined();
    expect(whiteProduct.subjectMedianLuminance!).toBeGreaterThanOrEqual(0.82);
  });
});
