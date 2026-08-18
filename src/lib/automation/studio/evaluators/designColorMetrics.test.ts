import { describe, expect, it } from 'vitest';
import {
  DESIGN_COLOR_VISION_DEFICIENCIES_V1, designApcaLightnessContrastV1, designRelativeLuminanceV1,
  designWcagContrastRatioV1, parseDesignHexColorV1, simulateDesignColorVisionV1,
} from './designColorMetrics';

const WHITE = { r: 255, g: 255, b: 255 };
const BLACK = { r: 0, g: 0, b: 0 };
/** The canonical 4.5:1 grey: #767676 on white is the textbook WCAG AA boundary. */
const GREY_4_5 = { r: 0x76, g: 0x76, b: 0x76 };

describe('parseDesignHexColorV1', () => {
  it('parses a six-digit hex in either case', () => {
    expect(parseDesignHexColorV1('#123abc')).toEqual({ r: 0x12, g: 0x3a, b: 0xbc });
    expect(parseDesignHexColorV1('#123ABC')).toEqual({ r: 0x12, g: 0x3a, b: 0xbc });
  });

  it.each([
    ['a three-digit shorthand', '#abc'],
    ['a missing hash', '123abc'],
    ['a non-hex digit', '#12zzcc'],
    ['an eight-digit value with alpha', '#123abcff'],
    ['an empty string', ''],
    ['a named colour', 'rebeccapurple'],
  ])('refuses %s rather than substituting a colour', (_label, value) => {
    expect(() => parseDesignHexColorV1(value)).toThrow(TypeError);
  });
});

describe('designRelativeLuminanceV1', () => {
  it('anchors at the WCAG endpoints', () => {
    expect(designRelativeLuminanceV1(WHITE)).toBeCloseTo(1, 10);
    expect(designRelativeLuminanceV1(BLACK)).toBeCloseTo(0, 10);
  });

  it('matches the hand-computed luminance of the 4.5:1 grey', () => {
    // ((0x76/255 + 0.055) / 1.055) ^ 2.4 = 0.181164
    expect(designRelativeLuminanceV1(GREY_4_5)).toBeCloseTo(0.181164, 6);
  });
});

describe('designWcagContrastRatioV1', () => {
  it('reports 21:1 for the black/white extreme', () => {
    expect(designWcagContrastRatioV1(BLACK, WHITE)).toBeCloseTo(21, 6);
  });

  it('is symmetric in its arguments', () => {
    expect(designWcagContrastRatioV1(GREY_4_5, WHITE)).toBe(designWcagContrastRatioV1(WHITE, GREY_4_5));
  });

  it('reports the hand-computed 4.54:1 for #767676 on white', () => {
    // 1.05 / (0.181164 + 0.05) = 4.542237
    expect(Math.round(designWcagContrastRatioV1(GREY_4_5, WHITE) * 100)).toBe(454);
  });
});

describe('designApcaLightnessContrastV1', () => {
  it('reports the hand-computed Lc 71.57 for #767676 text on white', () => {
    // Ytxt = (0x76/255)^2.4 = 0.157334; Ybg = 1
    // SAPC = (1^0.56 - 0.157334^0.57) * 1.14 = 0.742728
    // Lc = (0.742728 - 0.027) * 100 = 71.5728
    expect(Math.round(designApcaLightnessContrastV1(GREY_4_5, WHITE) * 100)).toBe(7157);
  });

  it('signs reverse polarity negative, and it is not a mirror of normal polarity', () => {
    const normal = designApcaLightnessContrastV1(BLACK, WHITE);
    const reverse = designApcaLightnessContrastV1(WHITE, BLACK);
    expect(normal).toBeGreaterThan(0);
    expect(reverse).toBeLessThan(0);
    // Polarity asymmetry is the whole reason APCA exists: white-on-black is not
    // as readable as black-on-white at the same luminance pair.
    expect(Math.abs(normal)).not.toBeCloseTo(Math.abs(reverse), 2);
  });

  it('returns exactly zero inside the algorithm dead zones', () => {
    // deltaYmin: two colours a hair apart carry no usable contrast.
    expect(designApcaLightnessContrastV1({ r: 128, g: 128, b: 128 }, { r: 128, g: 128, b: 128 })).toBe(0);
    // loClip: a pair below the clip is reported as zero, not as a small number.
    expect(designApcaLightnessContrastV1({ r: 128, g: 128, b: 128 }, { r: 133, g: 133, b: 133 })).toBe(0);
  });

  it('soft-clamps near black instead of exploding the near-black range', () => {
    const trueBlack = Math.abs(designApcaLightnessContrastV1(BLACK, WHITE));
    const nearBlack = Math.abs(designApcaLightnessContrastV1({ r: 8, g: 8, b: 8 }, WHITE));
    expect(trueBlack - nearBlack).toBeLessThan(1);
  });
});

describe('simulateDesignColorVisionV1', () => {
  it('leaves an achromatic colour essentially unchanged for every deficiency', () => {
    for (const deficiency of DESIGN_COLOR_VISION_DEFICIENCIES_V1) {
      const simulated = simulateDesignColorVisionV1({ r: 128, g: 128, b: 128 }, deficiency);
      expect(Math.abs(simulated.r - 128)).toBeLessThanOrEqual(3);
      expect(Math.abs(simulated.g - 128)).toBeLessThanOrEqual(3);
      expect(Math.abs(simulated.b - 128)).toBeLessThanOrEqual(3);
    }
  });

  it('collapses red toward the surviving cones for protan and deutan vision', () => {
    const red = { r: 220, g: 40, b: 40 };
    const protan = simulateDesignColorVisionV1(red, 'protanope');
    const deutan = simulateDesignColorVisionV1(red, 'deuteranope');
    // A protanope loses the long-wavelength cone outright, so a saturated red
    // darkens dramatically; a deuteranope keeps luminance but loses the hue.
    expect(protan.r).toBeLessThan(red.r);
    expect(Math.abs(deutan.r - deutan.g)).toBeLessThan(Math.abs(red.r - red.g));
  });

  it('is deterministic and stays inside the byte range', () => {
    for (const deficiency of DESIGN_COLOR_VISION_DEFICIENCIES_V1) {
      for (const color of [WHITE, BLACK, { r: 0, g: 200, b: 255 }, { r: 255, g: 0, b: 128 }]) {
        const first = simulateDesignColorVisionV1(color, deficiency);
        expect(simulateDesignColorVisionV1(color, deficiency)).toEqual(first);
        for (const channel of [first.r, first.g, first.b]) {
          expect(Number.isInteger(channel)).toBe(true);
          expect(channel).toBeGreaterThanOrEqual(0);
          expect(channel).toBeLessThanOrEqual(255);
        }
      }
    }
  });
});
