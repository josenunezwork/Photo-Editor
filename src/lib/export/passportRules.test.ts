import { describe, expect, it } from 'vitest';

import { evaluatePassportChecks } from './passportChecks';
import {
  computePassportFraming,
  computePassportSheetLayout,
  PASSPORT_PPI,
  PASSPORT_RULES,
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
});
