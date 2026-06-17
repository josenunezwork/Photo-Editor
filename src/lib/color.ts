export interface RgbaColor {
  r: number;
  g: number;
  b: number;
  a: number;
}

export function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

export function srgbToLinearChannel(value: number): number {
  const c = clamp01(value);
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function linearToSrgbChannel(value: number): number {
  const c = clamp01(value);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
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
  return clamp01(color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722);
}
