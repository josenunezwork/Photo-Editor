import { hexToRgba, normalizeHexColor, rgbaToHex, type RgbaColor } from './color';

export interface ColorToneSwatch {
  id: string;
  label: string;
  color: string;
}

function mix(a: number, b: number, amount: number): number {
  return a * (1 - amount) + b * amount;
}

function mixColor(color: RgbaColor, target: RgbaColor, amount: number): string {
  return rgbaToHex({
    a: 1,
    b: mix(color.b, target.b, amount),
    g: mix(color.g, target.g, amount),
    r: mix(color.r, target.r, amount),
  });
}

export function colorToneSwatches(hex: string): ColorToneSwatch[] {
  const normalized = normalizeHexColor(hex);

  if (!normalized) {
    return [];
  }

  const color = hexToRgba(normalized);
  const white = { r: 1, g: 1, b: 1, a: 1 };
  const black = { r: 0, g: 0, b: 0, a: 1 };
  const recipes = [
    { id: 'tint-75', label: 'Tint 75', target: white, amount: 0.75 },
    { id: 'tint-50', label: 'Tint 50', target: white, amount: 0.5 },
    { id: 'tint-25', label: 'Tint 25', target: white, amount: 0.25 },
    { id: 'shade-20', label: 'Shade 20', target: black, amount: 0.2 },
    { id: 'shade-45', label: 'Shade 45', target: black, amount: 0.45 },
    { id: 'shade-70', label: 'Shade 70', target: black, amount: 0.7 },
  ];

  return recipes.map((recipe) => ({
    color: mixColor(color, recipe.target, recipe.amount),
    id: recipe.id,
    label: recipe.label,
  }));
}
