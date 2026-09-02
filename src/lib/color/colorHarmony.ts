import { hexToRgba, hsvToRgb, normalizeHexColor, rgbToHsv, rgbaToHex } from './color';

export interface ColorHarmonySwatch {
  id: string;
  label: string;
  color: string;
}

function rotateHue(hue: number, degrees: number): number {
  return ((hue + degrees) % 360 + 360) % 360;
}

function harmonyColor(hue: number, saturation: number, value: number): string {
  return rgbaToHex(hsvToRgb(hue, saturation, value));
}

export function colorHarmonySwatches(hex: string): ColorHarmonySwatch[] {
  const normalized = normalizeHexColor(hex);

  if (!normalized) {
    return [];
  }

  const rgb = hexToRgba(normalized);
  const hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
  const recipes = [
    { id: 'complement', label: 'Complement', degrees: 180 },
    { id: 'analog-left', label: 'Analog -30', degrees: -30 },
    { id: 'analog-right', label: 'Analog +30', degrees: 30 },
    { id: 'triad-left', label: 'Triad +120', degrees: 120 },
    { id: 'triad-right', label: 'Triad +240', degrees: 240 },
  ];

  return recipes.map((recipe) => ({
    color: harmonyColor(rotateHue(hsv.h, recipe.degrees), hsv.s, hsv.v),
    id: recipe.id,
    label: recipe.label,
  }));
}
