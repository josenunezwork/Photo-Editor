import { describe, expect, it } from 'vitest';
import {
  byteRgbaToHex,
  clamp01,
  hexToRgba,
  linearToSrgbChannel,
  lumaSrgb,
  rgbToHsv,
  rgbaToHex,
  rgbaToLinearTuple,
  srgbToLinearChannel,
} from './color';

describe('clamp01', () => {
  it('clamps to [0,1]', () => {
    expect(clamp01(-0.5)).toBe(0);
    expect(clamp01(1.5)).toBe(1);
    expect(clamp01(0.42)).toBe(0.42);
  });
});

describe('sRGB <-> linear', () => {
  it('maps endpoints exactly', () => {
    expect(srgbToLinearChannel(0)).toBe(0);
    expect(srgbToLinearChannel(1)).toBeCloseTo(1, 6);
    expect(linearToSrgbChannel(0)).toBe(0);
    expect(linearToSrgbChannel(1)).toBeCloseTo(1, 6);
  });

  it('uses the linear segment below the threshold', () => {
    // 0.04 is in the linear toe: srgb/12.92
    expect(srgbToLinearChannel(0.04)).toBeCloseTo(0.04 / 12.92, 9);
  });

  it('round-trips within tolerance across the range', () => {
    for (const v of [0.05, 0.18, 0.5, 0.73, 0.95]) {
      expect(linearToSrgbChannel(srgbToLinearChannel(v))).toBeCloseTo(v, 5);
    }
  });

  it('linear is always <= srgb (gamma expands midtones downward)', () => {
    for (const v of [0.1, 0.3, 0.6, 0.9]) {
      expect(srgbToLinearChannel(v)).toBeLessThan(v);
    }
  });
});

describe('hexToRgba', () => {
  it('parses 6-digit hex', () => {
    expect(hexToRgba('#ff0000')).toEqual({ r: 1, g: 0, b: 0, a: 1 });
    expect(hexToRgba('00ff00')).toEqual({ r: 0, g: 1, b: 0, a: 1 });
  });

  it('parses 8-digit hex with alpha', () => {
    const c = hexToRgba('#0000ff80');
    expect(c.r).toBe(0);
    expect(c.b).toBe(1);
    expect(c.a).toBeCloseTo(128 / 255, 6);
  });

  it('falls back to white for malformed input', () => {
    expect(hexToRgba('nope')).toEqual({ r: 1, g: 1, b: 1, a: 1 });
    expect(hexToRgba('#12')).toEqual({ r: 1, g: 1, b: 1, a: 1 });
  });
});

describe('rgbaToHex', () => {
  it('serializes and clamps', () => {
    expect(rgbaToHex({ r: 1, g: 0, b: 0, a: 1 })).toBe('#ff0000');
    expect(rgbaToHex({ r: 2, g: -1, b: 0.5, a: 1 })).toBe('#ff0080');
  });

  it('round-trips hex -> rgba -> hex', () => {
    for (const hex of ['#000000', '#ffffff', '#3b82f6', '#a06a2c']) {
      expect(rgbaToHex(hexToRgba(hex))).toBe(hex);
    }
  });
});

describe('rgbaToLinearTuple', () => {
  it('converts rgb to linear and passes alpha through clamped', () => {
    const [r, g, b, a] = rgbaToLinearTuple({ r: 1, g: 0, b: 0.5, a: 0.5 });
    expect(r).toBeCloseTo(1, 6);
    expect(g).toBe(0);
    expect(b).toBeCloseTo(srgbToLinearChannel(0.5), 9);
    expect(a).toBe(0.5);
  });
});

describe('byteRgbaToHex', () => {
  it('reads an RGBA byte quad at an offset', () => {
    const data = new Uint8Array([0, 0, 0, 255, 255, 128, 0, 255]);
    expect(byteRgbaToHex(data, 4)).toBe('#ff8000');
  });
});

describe('rgbToHsv', () => {
  it('maps primaries to the right hue', () => {
    expect(rgbToHsv(1, 0, 0).h).toBeCloseTo(0, 3);
    expect(rgbToHsv(0, 1, 0).h).toBeCloseTo(120, 3);
    expect(rgbToHsv(0, 0, 1).h).toBeCloseTo(240, 3);
  });

  it('reports value and saturation', () => {
    const red = rgbToHsv(1, 0, 0);
    expect(red.s).toBeCloseTo(1, 6);
    expect(red.v).toBeCloseTo(1, 6);
    const gray = rgbToHsv(0.5, 0.5, 0.5);
    expect(gray.s).toBe(0);
    expect(gray.v).toBeCloseTo(0.5, 6);
  });

  it('returns hue 0 for black/achromatic input', () => {
    expect(rgbToHsv(0, 0, 0)).toEqual({ h: 0, s: 0, v: 0 });
  });
});

describe('lumaSrgb', () => {
  it('uses Rec.709 weights and clamps', () => {
    expect(lumaSrgb({ r: 1, g: 1, b: 1, a: 1 })).toBeCloseTo(1, 6);
    expect(lumaSrgb({ r: 0, g: 0, b: 0, a: 1 })).toBe(0);
    expect(lumaSrgb({ r: 0, g: 1, b: 0, a: 1 })).toBeCloseTo(0.7152, 4);
  });
});
