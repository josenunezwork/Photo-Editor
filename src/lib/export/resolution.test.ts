import { describe, expect, it } from 'vitest';

import {
  DEFAULT_EXPORT_DPI,
  dpiFromPixelsPerCentimeter,
  dpiFromPixelsPerMeter,
  imageDpiRational,
  MAX_IMAGE_DPI,
  MIN_IMAGE_DPI,
  normalizeImageDpi,
  pixelsPerMeterFromDpi,
} from './resolution';

describe('normalizeImageDpi', () => {
  it('accepts usable densities and rejects everything else', () => {
    expect(normalizeImageDpi(300)).toBe(300);
    expect(normalizeImageDpi(96.25)).toBe(96.25);
    expect(normalizeImageDpi(MIN_IMAGE_DPI)).toBe(MIN_IMAGE_DPI);
    expect(normalizeImageDpi(MAX_IMAGE_DPI)).toBe(MAX_IMAGE_DPI);

    expect(normalizeImageDpi(undefined)).toBeNull();
    expect(normalizeImageDpi(null)).toBeNull();
    expect(normalizeImageDpi(0)).toBeNull();
    expect(normalizeImageDpi(-300)).toBeNull();
    expect(normalizeImageDpi(MIN_IMAGE_DPI - 0.5)).toBeNull();
    expect(normalizeImageDpi(MAX_IMAGE_DPI + 1)).toBeNull();
    expect(normalizeImageDpi(Number.NaN)).toBeNull();
    expect(normalizeImageDpi(Number.POSITIVE_INFINITY)).toBeNull();
    expect(normalizeImageDpi('300')).toBeNull();
  });
});

describe('pixels per metre', () => {
  it('matches the values BMP and PNG headers are expected to carry', () => {
    // One inch is exactly 0.0254 m, so 72 dpi is 2834.65 px/m.
    expect(pixelsPerMeterFromDpi(DEFAULT_EXPORT_DPI)).toBe(2_835);
    expect(pixelsPerMeterFromDpi(96)).toBe(3_780);
    expect(pixelsPerMeterFromDpi(300)).toBe(11_811);
    expect(pixelsPerMeterFromDpi(600)).toBe(23_622);
  });

  it('round-trips every whole density back to itself despite integer quantization', () => {
    for (const dpi of [1, 72, 96, 120, 150, 200, 240, 300, 360, 600, 1_200, 2_400]) {
      expect(dpiFromPixelsPerMeter(pixelsPerMeterFromDpi(dpi))).toBe(dpi);
    }
  });

  it('reports a genuinely fractional density instead of snapping it', () => {
    // 2 834 px/m is not what any whole dpi encodes to, so it stays fractional.
    expect(dpiFromPixelsPerMeter(2_834)).toBeCloseTo(71.9836, 4);
    expect(dpiFromPixelsPerMeter(0)).toBeNull();
    expect(dpiFromPixelsPerMeter(-11_811)).toBeNull();
    expect(dpiFromPixelsPerMeter(Number.NaN)).toBeNull();
    // Beyond the supported authoring range there is nothing usable to report.
    expect(dpiFromPixelsPerMeter(2_000_000_000)).toBeNull();
  });
});

describe('dpiFromPixelsPerCentimeter', () => {
  it('converts JFIF and TIFF centimetre units', () => {
    expect(dpiFromPixelsPerCentimeter(1)).toBe(2.54);
    expect(dpiFromPixelsPerCentimeter(118)).toBeCloseTo(299.72, 2);
    expect(dpiFromPixelsPerCentimeter(0)).toBeNull();
  });
});

describe('imageDpiRational', () => {
  it('keeps whole densities as n/1 and fractional ones exact', () => {
    expect(imageDpiRational(72)).toEqual({ denominator: 1, numerator: 72 });
    expect(imageDpiRational(300)).toEqual({ denominator: 1, numerator: 300 });
    expect(imageDpiRational(96.25)).toEqual({ denominator: 10_000, numerator: 962_500 });
    expect(imageDpiRational(72.5)).toEqual({ denominator: 10_000, numerator: 725_000 });
  });

  it('stays inside a TIFF RATIONAL numerator at the highest supported density', () => {
    const { numerator } = imageDpiRational(MAX_IMAGE_DPI - 0.5);
    expect(numerator).toBeLessThanOrEqual(0xffff_ffff);
  });
});
