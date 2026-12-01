import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { linearToSrgbChannel, lumaSrgb, srgbToLinearChannel } from '@/lib/color/color';
import {
  deltaE2000Lab, encodeLinear, labCurve, labToLinearRgb, linearLuma709, linearRgbToLab,
  linearRgbToOklab, linearToSrgb, oklabToLinearRgb, oklabToOklch, oklchToOklab,
  SRGB8_TO_LINEAR, srgb8ToLab, srgbLuma601, srgbLuma709, srgbToLinear,
} from './color';

// Sharma, Wu and Dalal (2005), supplemental test data.
// https://hajim.rochester.edu/ece/sites/gsharma/ciede2000/dataNprograms/ciede2000testdata.txt
const pairs = readFileSync(new URL('../../../scripts/generalImageWorker/ciede2000-sharma-testdata.txt', import.meta.url), 'utf8')
  .trim().split('\n').map(line => line.trim().split(/\s+/).map(Number));

describe('canonical colour math', () => {
  it('matches all 34 published CIEDE2000 values in both argument orders', () => {
    expect(pairs).toHaveLength(34);
    for (const [i, [l1, a1, b1, l2, a2, b2, expected]] of pairs.entries()) {
      const left = { l: l1!, a: a1!, b: b1! }, right = { l: l2!, a: a2!, b: b2! };
      expect(deltaE2000Lab(left, right), `Sharma row ${i + 1}, forward`).toBeCloseTo(expected!, 4);
      expect(deltaE2000Lab(right, left), `Sharma row ${i + 1}, reverse`).toBeCloseTo(expected!, 4);
    }
  });

  it('reproduces all 256 sRGB code values and uses the standard transfer knees', () => {
    for (const [code, linear] of SRGB8_TO_LINEAR.entries()) expect(encodeLinear(linear)).toBe(code);
    expect(srgbToLinear(0.04045)).toBe(0.04045 / 12.92);
    expect(linearToSrgb(0.0031308)).toBe(0.0031308 * 12.92);
    expect(srgbToLinear(0.5)).toBeCloseTo(0.21404114048223255, 14);
    expect(linearToSrgb(0.5)).toBeCloseTo(0.7353569830524495, 14);
  });

  it('preserves the qualified transfer and luma outputs after sharing their implementations', () => {
    const decode = (c: number) => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    const encode = (c: number) => c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
    const channels = Array.from({ length: 256 }, (_, code) => code / 255);
    const samples = [-1, 0.0031308, 0.04045, ...channels, 2];
    const clipped = samples.map(c => Math.min(1, Math.max(0, c)));
    expect(SRGB8_TO_LINEAR).toEqual(Float64Array.from(channels, decode));
    expect(channels.map(encodeLinear)).toEqual(channels.map(c => Math.round(encode(c) * 255)));
    expect(samples.map(srgbToLinearChannel)).toEqual(clipped.map(decode));
    expect(samples.map(linearToSrgbChannel)).toEqual(clipped.map(encode));
    for (const r of samples) {
      const g = 0.37, b = 0.83;
      const expected = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      expect(linearLuma709(r, g, b)).toBe(expected);
      expect(lumaSrgb({ r, g, b, a: 1 })).toBe(Math.min(1, Math.max(0, expected)));
    }
  });

  it('joins the two CIE branches at the exact rational knee and reproduces D65 red', () => {
    const knee = 216 / 24389;
    expect(labCurve(knee)).toBeCloseTo(6 / 29, 15);
    expect(labCurve(0.0088562)).toBeCloseTo((24389 / 27 * 0.0088562 + 16) / 116, 15);
    const red = srgb8ToLab(255, 0, 0);
    expect(red.l).toBeCloseTo(53.240794, 6);
    expect(red.a).toBeCloseTo(80.092460, 6);
    expect(red.b).toBeCloseTo(67.203197, 6);
  });

  it('matches Ottosson’s published blue example and specifies the hue of achromatic Oklab', () => {
    const blue = linearRgbToOklab(0, 0, 1);
    expect(blue.l).toBeCloseTo(0.452, 3);
    expect(blue.a).toBeCloseTo(-0.032, 3);
    expect(blue.b).toBeCloseTo(-0.312, 3);
    expect(oklabToOklch({ l: 0.5, a: 0, b: 0 })).toEqual({ l: 0.5, c: 0, h: 0 });
  });

  it('round-trips D65 Lab and Oklch without clipping negative or over-range RGB', () => {
    for (const rgb of [[0, 0.01, 0.5], [1, 0, 0], [1.1, -0.02, 0.7]] as const) {
      const [r, g, b] = rgb;
      const labRgb = labToLinearRgb(linearRgbToLab(r, g, b));
      const oklab = linearRgbToOklab(r, g, b);
      const oklabRgb = oklabToLinearRgb(oklchToOklab(oklabToOklch(oklab)));
      rgb.forEach((value, channel) => {
        expect(labRgb[channel]).toBeCloseTo(value, 6);
        expect(oklabRgb[channel]).toBeCloseTo(value, 6);
      });
    }
  });

  it('keeps encoded BT.601, encoded BT.709 and linear-light BT.709 distinct', () => {
    expect(srgbLuma601(0.5, 0, 0)).toBe(0.1495);
    expect(srgbLuma709(0.5, 0, 0)).toBe(0.1063);
    expect(linearLuma709(srgbToLinear(0.5), 0, 0)).toBeCloseTo(0.04550514646652264, 14);
  });
});
