import { describe, expect, it } from 'vitest';

import { evaluatePassportChecks } from './passportChecks';
import {
  computePassportFraming,
  computePassportSheetLayout,
  PASSPORT_PPI,
  PASSPORT_RULES,
  passportExportFileName,
  passportOutputPixels,
  resolvePassportRule,
} from './passportRules';

const OFFICIAL = ['us', 'uk', 'ca', 'fr', 'de-schengen'] as const;

describe('passport photo sizes', () => {
  it('prints each document at its exact size', () => {
    expect(OFFICIAL.map((id) => passportOutputPixels(PASSPORT_RULES[id], PASSPORT_PPI))).toEqual([
      { width: 600, height: 600 },
      { width: 413, height: 531 },
      { width: 591, height: 827 },
      { width: 413, height: 531 },
      { width: 413, height: 531 },
    ]);
    const own = resolvePassportRule('custom', { widthMm: 40, heightMm: 50, headHeightMm: 32 });
    expect(passportOutputPixels(own, PASSPORT_PPI)).toEqual({ width: 472, height: 591 });
  });

  it('frames the head at the height the document asks for, inside the photo', () => {
    for (const id of OFFICIAL) {
      const rule = PASSPORT_RULES[id];
      const { crop, headMm } = computePassportFraming({
        photoWidth: 2496, photoHeight: 1664, rule, landmarks: { topY: 0.20, chinY: 0.56, centerX: 0.62 },
      });
      expect(headMm).toBeCloseTo(rule.headTargetMm, 1);
      expect(crop.width / crop.height).toBeCloseTo(rule.widthMm / rule.heightMm, 4);
      expect(Math.min(crop.x, crop.y)).toBeGreaterThanOrEqual(0);
      expect(crop.x + crop.width).toBeLessThanOrEqual(2496.01);
      expect(crop.y + crop.height).toBeLessThanOrEqual(1664.01);
    }
  });

  it('asks for another photo only when the zoom has no room left', () => {
    const rule = PASSPORT_RULES.us;
    const advice = (chinY: number, zoom: number) => {
      const framing = computePassportFraming({ photoWidth: 2000, photoHeight: 2000, rule, landmarks: { topY: 0.1, chinY, centerX: 0.5 }, zoom });
      return evaluatePassportChecks({ rule, framing, headKnown: true, fullPhotoWidth: 2000, fullPhotoHeight: 2000, straightenDeg: 0, sample: null })
        .find(({ id }) => id === 'head-size')?.text;
    };
    expect(advice(0.9, 1)).toMatch(/further back/);
    expect(advice(0.9, 1.5)).toMatch(/Zoom out/);
    expect(advice(0.6, 1.8)).toMatch(/Zoom out/);
  });

  it('never shrinks a photo to fit more of them on the paper', () => {
    const letterSheet = computePassportSheetLayout(PASSPORT_RULES.us, 'photo-4-6', true);
    expect(letterSheet.count).toBe(6);
    expect(letterSheet.sheetPixels).toEqual({ width: 1200, height: 1800 });

    const metricSheet = computePassportSheetLayout(PASSPORT_RULES.us, 'photo-10-15', true);
    expect(metricSheet.count).toBe(2);
    expect(metricSheet.photoWidthMm).toBe(50.8);

    const tooLarge = resolvePassportRule('custom', { widthMm: 150, heightMm: 180, headHeightMm: 120 });
    expect(computePassportSheetLayout(tooLarge, 'photo-10-15', true).count).toBe(0);
  });

  it('frames a job-application photo at 45 × 60 mm without passport background or lighting rules', () => {
    const rule = PASSPORT_RULES.application;
    expect(rule.headMinMm).toBe(24);
    expect(rule.headMaxMm).toBe(36);
    expect(passportOutputPixels(rule, PASSPORT_PPI)).toEqual({ width: 531, height: 709 });
    expect(computePassportSheetLayout(rule, 'a4', true).count).toBe(18);
    expect(computePassportSheetLayout(rule, 'photo-10-15', true).count).toBe(4);

    const framing = computePassportFraming({
      photoWidth: 2496, photoHeight: 1664, rule, landmarks: { topY: 0.20, chinY: 0.56, centerX: 0.5 },
    });
    expect(framing.headMm).toBeCloseTo(30, 1);

    // Job-application photos skip official background, shadow, and lighting checks even on an uneven studio wall.
    const rgba = new Uint8Array(64 * 64 * 4);
    for (let y = 0; y < 64; y += 1) {
      for (let x = 0; x < 64; x += 1) {
        const i = (y * 64 + x) * 4;
        rgba[i] = 100 + Math.round((x / 63) * 110); rgba[i + 1] = 110; rgba[i + 2] = 90; rgba[i + 3] = 255;
      }
    }
    const checks = evaluatePassportChecks({
      rule, framing, headKnown: true, fullPhotoWidth: 2496, fullPhotoHeight: 1664, straightenDeg: 0,
      sample: { width: 64, height: 64, rgba, subjectAlpha: null },
    });
    expect(checks.find(({ id }) => id === 'head-size')?.status).toBe('pass');
    expect(checks.some(({ id }) => id === 'background' || id === 'shadow' || id === 'lighting')).toBe(false);

    expect(passportExportFileName('portrait', rule, 'single', 'a4', 'jpg')).toBe('portrait-application.jpg');
    expect(passportExportFileName('portrait', rule, 'sheet', 'a4', 'jpg')).toBe('portrait-application-a4.jpg');
    expect(passportExportFileName('portrait', PASSPORT_RULES.us, 'single', 'a4', 'jpg')).toBe('portrait-passport-us.jpg');
    expect(passportExportFileName('portrait', PASSPORT_RULES.us, 'sheet', 'photo-4-6', 'jpg')).toBe('portrait-passport-us-photo-4-6.jpg');
    const custom = resolvePassportRule('custom', { widthMm: 35, heightMm: 45, headHeightMm: 32 });
    expect(passportExportFileName('portrait', custom, 'single', 'a4', 'jpg')).toBe('portrait-passport-35-45mm.jpg');
    expect(passportExportFileName('portrait', custom, 'sheet', 'a4', 'png')).toBe('portrait-passport-35-45mm-a4.png');
  });
});
