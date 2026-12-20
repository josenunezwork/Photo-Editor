import { clamp01 } from '@/lib/mathUtils';

export { clamp01 };

/** IEC sRGB transfer functions for normalized channels. Callers choose their own clipping and rounding. */
export function srgbToLinear(srgb: number): number {
  return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgb(linear: number): number {
  return linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
}

/** Relative luminance from channels that have already been decoded to linear light. */
export function linearLuma709(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Encoded-space luma using BT.709 weights and the input channels' scale. */
export const srgbLuma709 = linearLuma709;

export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function srgbToLinearChannel(value: number): number {
  return srgbToLinear(clamp01(value));
}

export function linearToSrgbChannel(value: number): number {
  return linearToSrgb(clamp01(value));
}

export function hexToRgba(hex: string): RgbaColor {
  const normalized = hex.trim().replace(/^#/, '');
  const fallback = { r: 1, g: 1, b: 1, a: 1 };

  if (!/^[\da-f]{6}([\da-f]{2})?$/i.test(normalized)) {
    return fallback;
  }

  const r = Number.parseInt(normalized.slice(0, 2), 16) / 255;
  const g = Number.parseInt(normalized.slice(2, 4), 16) / 255;
  const b = Number.parseInt(normalized.slice(4, 6), 16) / 255;
  const a = normalized.length === 8 ? Number.parseInt(normalized.slice(6, 8), 16) / 255 : 1;

  return { r, g, b, a };
}

export function normalizeHexColor(value: string): string | null {
  const normalized = value.trim().replace(/^#/, '');

  if (/^[\da-f]{3}$/i.test(normalized)) {
    return '#' + normalized.split('').map((digit) => digit + digit).join('').toLowerCase();
  }

  if (/^[\da-f]{6}$/i.test(normalized)) {
    return '#' + normalized.toLowerCase();
  }

  return null;
}

const CSS_DECLARATION_RE = /^(?:(?:--[a-z0-9_-]+|[a-z][a-z0-9-]*)\s*:\s*)?(.+?)\s*;?$/i;
const CSS_HEX_RE = /^#?([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const CSS_RGB_COMMA_RE = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*([^,\s)]+))?\s*\)$/i;
const CSS_RGB_SPACE_RE = /^rgba?\(\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s*\/\s*([^/\s)]+))?\s*\)$/i;
const CSS_PARTIAL_RGB_RE = /^r(?:g(?:b(?:a?(?:\([0-9,.\s/%]*\)?)?)?)?)?$/i;

function parseCssByte(token: string): number | null {
  if (!/^\d{1,3}$/.test(token)) return null;
  const n = Number(token);
  return Number.isInteger(n) && n >= 0 && n <= 255 ? n : null;
}

function parseCssAlpha(token: string): number | null {
  if (token.endsWith('%')) {
    const raw = token.slice(0, -1);
    if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(raw)) return null;
    const pct = Number(raw);
    return Number.isFinite(pct) && pct >= 0 && pct <= 100 ? pct / 100 : null;
  }
  if (!/^(?:\d+(?:\.\d+)?|\.\d+)$/.test(token)) return null;
  const val = Number(token);
  return Number.isFinite(val) && val >= 0 && val <= 1 ? val : null;
}

function byteToHex(value: number): string {
  return Math.round(Math.min(255, Math.max(0, value))).toString(16).padStart(2, '0');
}

/**
 * Parses a human-entered or pasted CSS colour (`#RGB`, `#RRGGBB`, bare `RGB`/`RRGGBB`,
 * 4/8-digit alpha hex when `alpha`, `rgb(r, g, b)` / `rgb(r g b)` / `rgba(...)` with integer
 * 0–255 channels, and single-token declarations like `--brand-bg: #f4f1ea;`) into canonical
 * lowercase `#rrggbb` (or `#rrggbbaa` when `alpha`). Returns `null` for anything else.
 */
export function parseCssColorInput(input: string, options?: { alpha?: boolean }): string | null {
  const alpha = options?.alpha === true;
  const trimmed = input.trim();
  if (!trimmed) return null;
  const decl = CSS_DECLARATION_RE.exec(trimmed);
  const token = decl ? decl[1].trim() : trimmed;
  if (!token) return null;

  const hexMatch = CSS_HEX_RE.exec(token);
  if (hexMatch) {
    let digits = hexMatch[1].toLowerCase();
    if (digits.length === 3 || digits.length === 4) {
      digits = [...digits].map((d) => d + d).join('');
    }
    if (digits.length === 8 && !alpha) return null;
    if (alpha && digits.length === 6) digits += 'ff';
    return `#${digits}`;
  }

  const rgbMatch = CSS_RGB_COMMA_RE.exec(token) ?? CSS_RGB_SPACE_RE.exec(token);
  if (!rgbMatch) return null;
  const r = parseCssByte(rgbMatch[1]);
  const g = parseCssByte(rgbMatch[2]);
  const b = parseCssByte(rgbMatch[3]);
  if (r === null || g === null || b === null) return null;
  const alphaToken = rgbMatch[4];
  let a = 1;
  if (alphaToken !== undefined) {
    const parsedAlpha = parseCssAlpha(alphaToken);
    if (parsedAlpha === null) return null;
    if (!alpha && parsedAlpha < 1) return null;
    a = parsedAlpha;
  }
  const base = `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
  return alpha ? `${base}${byteToHex(a * 255)}` : base;
}

/**
 * True while a user is mid-way through typing a valid hex or `rgb(...)` colour, so inputs do not
 * flash invalid on every partial keystroke. Impossible characters still flag immediately.
 */
export function isPartialCssColorDraft(input: string, alpha = false): boolean {
  const trimmed = input.trim();
  if (!trimmed) return true;
  const maxHexDigits = alpha ? 8 : 6;
  const hexPrefix = trimmed.startsWith('#') ? trimmed.slice(1) : trimmed;
  if (hexPrefix.length <= maxHexDigits && /^[0-9a-f]*$/i.test(hexPrefix)) return true;
  return CSS_PARTIAL_RGB_RE.test(trimmed);
}

export function rgbaToHex(color: RgbaColor): string {
  const toByte = (value: number) => Math.round(clamp01(value) * 255).toString(16).padStart(2, '0');
  return `#${toByte(color.r)}${toByte(color.g)}${toByte(color.b)}`;
}

export function rgbaToLinearTuple(color: RgbaColor): readonly [number, number, number, number] {
  return [
    srgbToLinearChannel(color.r),
    srgbToLinearChannel(color.g),
    srgbToLinearChannel(color.b),
    clamp01(color.a),
  ];
}

export function byteRgbaToHex(data: Uint8Array | Uint8ClampedArray, offset: number): string {
  return rgbaToHex({
    r: (data[offset] ?? 0) / 255,
    g: (data[offset + 1] ?? 0) / 255,
    b: (data[offset + 2] ?? 0) / 255,
    a: (data[offset + 3] ?? 255) / 255,
  });
}

export function lumaSrgb(color: RgbaColor): number {
  return clamp01(srgbLuma709(color.r, color.g, color.b));
}

export interface HsvColor {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

/** Convert an sRGB color (channels in 0..1) to HSV. Hue is 0 for achromatic input. */
export function rgbToHsv(r: number, g: number, b: number): HsvColor {
  const cr = clamp01(r);
  const cg = clamp01(g);
  const cb = clamp01(b);
  const max = Math.max(cr, cg, cb);
  const min = Math.min(cr, cg, cb);
  const delta = max - min;

  let h = 0;
  if (delta !== 0) {
    if (max === cr) {
      h = ((cg - cb) / delta) % 6;
    } else if (max === cg) {
      h = (cb - cr) / delta + 2;
    } else {
      h = (cr - cg) / delta + 4;
    }
    h *= 60;
    if (h < 0) {
      h += 360;
    }
  }

  return { h, s: max === 0 ? 0 : delta / max, v: max };
}

export function hsvToRgb(h: number, s: number, v: number): RgbaColor {
  const hue = ((h % 360) + 360) % 360;
  const saturation = clamp01(s);
  const value = clamp01(v);
  const chroma = value * saturation;
  const x = chroma * (1 - Math.abs((hue / 60) % 2 - 1));
  const m = value - chroma;

  let r = 0;
  let g = 0;
  let b = 0;

  if (hue < 60) {
    r = chroma;
    g = x;
  } else if (hue < 120) {
    r = x;
    g = chroma;
  } else if (hue < 180) {
    g = chroma;
    b = x;
  } else if (hue < 240) {
    g = x;
    b = chroma;
  } else if (hue < 300) {
    r = x;
    b = chroma;
  } else {
    r = chroma;
    b = x;
  }

  return { r: r + m, g: g + m, b: b + m, a: 1 };
}
