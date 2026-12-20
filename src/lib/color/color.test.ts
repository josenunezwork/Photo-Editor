import { describe, expect, it } from 'vitest';
import {
  byteRgbaToHex,
  clamp01,
  hexToRgba,
  hsvToRgb,
  isPartialCssColorDraft,
  linearToSrgbChannel,
  lumaSrgb,
  normalizeHexColor,
  parseCssColorInput,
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

describe('normalizeHexColor', () => {
  it('normalizes 6-digit hex with or without a leading #', () => {
    expect(normalizeHexColor('#3B82F6')).toBe('#3b82f6');
    expect(normalizeHexColor('f97316')).toBe('#f97316');
  });

  it('expands 3-digit shorthand hex', () => {
    expect(normalizeHexColor('#0af')).toBe('#00aaff');
    expect(normalizeHexColor('ABC')).toBe('#aabbcc');
  });

  it('trims whitespace before normalizing', () => {
    expect(normalizeHexColor('  #22c55e  ')).toBe('#22c55e');
  });

  it('rejects incomplete or invalid color strings', () => {
    expect(normalizeHexColor('')).toBeNull();
    expect(normalizeHexColor('#12')).toBeNull();
    expect(normalizeHexColor('#1234')).toBeNull();
    expect(normalizeHexColor('#gggggg')).toBeNull();
  });
});

describe('parseCssColorInput', () => {
  it('accepts hex, bare hex, shorthand, CSS rgb/rgba, and single-token CSS declarations', () => {
    expect(parseCssColorInput('#fff')).toBe('#ffffff');
    expect(parseCssColorInput('F4F3EF')).toBe('#f4f3ef');
    expect(parseCssColorInput('  #F4F1EA  ')).toBe('#f4f1ea');
    expect(parseCssColorInput('rgb(244, 241, 234)')).toBe('#f4f1ea');
    expect(parseCssColorInput('rgb(244 241 234)')).toBe('#f4f1ea');
    expect(parseCssColorInput('rgba(244, 241, 234, 1)')).toBe('#f4f1ea');
    expect(parseCssColorInput('rgba(244, 241, 234, 100%)')).toBe('#f4f1ea');
    expect(parseCssColorInput('--bg: #f4f1ea;')).toBe('#f4f1ea');
    expect(parseCssColorInput('--brand-bg: rgb(244, 241, 234);')).toBe('#f4f1ea');
    expect(parseCssColorInput('background-color: #abc;')).toBe('#aabbcc');
  });

  it('handles alpha forms only when alpha is enabled', () => {
    expect(parseCssColorInput('#12ab3480')).toBeNull();
    expect(parseCssColorInput('#f80c')).toBeNull();
    expect(parseCssColorInput('rgba(244, 241, 234, 0.5)')).toBeNull();
    expect(parseCssColorInput('rgb(244 241 234 / 50%)')).toBeNull();

    expect(parseCssColorInput('#12ab3480', { alpha: true })).toBe('#12ab3480');
    expect(parseCssColorInput('f80c', { alpha: true })).toBe('#ff8800cc');
    expect(parseCssColorInput('#f4f1ea', { alpha: true })).toBe('#f4f1eaff');
    expect(parseCssColorInput('rgba(244, 241, 234, 0.5)', { alpha: true })).toBe('#f4f1ea80');
    expect(parseCssColorInput('rgb(244 241 234 / 50%)', { alpha: true })).toBe('#f4f1ea80');
  });

  it('rejects out-of-range channels, multi-token strings, and malformed values', () => {
    expect(parseCssColorInput('')).toBeNull();
    expect(parseCssColorInput('not-a-color')).toBeNull();
    expect(parseCssColorInput('rgb(256, 0, 0)')).toBeNull();
    expect(parseCssColorInput('rgb(-1, 0, 0)')).toBeNull();
    expect(parseCssColorInput('rgb(244, 241)')).toBeNull();
    expect(parseCssColorInput('rgb(244.5, 0, 0)')).toBeNull();
    expect(parseCssColorInput('rgba(244, 241, 234, 1.5)', { alpha: true })).toBeNull();
    expect(parseCssColorInput('1px solid #f4f1ea')).toBeNull();
    expect(parseCssColorInput('#f4f1ea #ffffff')).toBeNull();
    expect(parseCssColorInput('--bg: #f4f1ea; --fg: #000;')).toBeNull();
  });
});

describe('isPartialCssColorDraft', () => {
  it('allows unfinished hex and rgb() prefixes while flagging impossible characters immediately', () => {
    expect(isPartialCssColorDraft('#')).toBe(true);
    expect(isPartialCssColorDraft('#f4f1e')).toBe(true);
    expect(isPartialCssColorDraft('F4F3')).toBe(true);
    expect(isPartialCssColorDraft('rgb(244, 241')).toBe(true);
    expect(isPartialCssColorDraft('#12zz')).toBe(false);
    expect(isPartialCssColorDraft('not-a-color')).toBe(false);
    expect(isPartialCssColorDraft('red')).toBe(false);
    expect(isPartialCssColorDraft('#1234567')).toBe(false);
    expect(isPartialCssColorDraft('#1234567', true)).toBe(true);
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

describe('hsvToRgb', () => {
  it('maps primary hues to rgb colors', () => {
    expect(rgbaToHex(hsvToRgb(0, 1, 1))).toBe('#ff0000');
    expect(rgbaToHex(hsvToRgb(120, 1, 1))).toBe('#00ff00');
    expect(rgbaToHex(hsvToRgb(240, 1, 1))).toBe('#0000ff');
  });

  it('wraps hue and clamps saturation/value', () => {
    expect(rgbaToHex(hsvToRgb(360, 1, 1))).toBe('#ff0000');
    expect(rgbaToHex(hsvToRgb(-120, 1, 1))).toBe('#0000ff');
    expect(rgbaToHex(hsvToRgb(30, 2, 2))).toBe('#ff8000');
    expect(rgbaToHex(hsvToRgb(30, -1, 0.5))).toBe('#808080');
  });

  it('round-trips representative rgb colors through hsv', () => {
    for (const hex of ['#3b82f6', '#f97316', '#22c55e', '#a855f7', '#808080']) {
      const rgb = hexToRgba(hex);
      const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
      expect(rgbaToHex(hsvToRgb(hsv.h, hsv.s, hsv.v))).toBe(hex);
    }
  });
});

describe('lumaSrgb', () => {
  it('uses Rec.709 weights and clamps', () => {
    expect(lumaSrgb({ r: 1, g: 1, b: 1, a: 1 })).toBeCloseTo(1, 6);
    expect(lumaSrgb({ r: 0, g: 0, b: 0, a: 1 })).toBe(0);
    expect(lumaSrgb({ r: 0, g: 1, b: 0, a: 1 })).toBeCloseTo(0.7152, 4);
  });
});
