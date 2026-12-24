import { hexToRgba, normalizeHexColor, srgbToLinear } from '@/lib/color/color';

/** Where each hue word ends, in OKLab degrees; past the last one it is pink again. */
const HUES: readonly (readonly [end: number, word: string])[] = [
  [14, 'pink'], [36, 'red'], [75, 'orange'], [115, 'yellow'], [165, 'green'], [210, 'teal'], [283, 'blue'], [318, 'purple'], [344, 'magenta'],
];

/** `linearRgbToOklab` of the marketplace colors, which sits a layer above this one; four digits are plenty for a word. */
function oklab(red: number, green: number, blue: number): { l: number; a: number; b: number } {
  const l = Math.cbrt(0.4122 * red + 0.5363 * green + 0.0515 * blue);
  const m = Math.cbrt(0.2119 * red + 0.6807 * green + 0.1074 * blue);
  const s = Math.cbrt(0.0883 * red + 0.2817 * green + 0.63 * blue);
  return { l: 0.2105 * l + 0.7936 * m - 0.0041 * s, a: 1.978 * l - 2.4286 * m + 0.4506 * s, b: 0.0259 * l + 0.7828 * m - 0.8087 * s };
}

const sentence = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/**
 * What a person would call a color: "Dark blue", "Beige", "Brown". Empty for text that is not a color. Ask names colors by
 * the nearest one it can fill with, which calls a steel blue gray; here the eye's own lightness, strength and hue decide.
 */
export function colorName(hex: string): string {
  const normalized = normalizeHexColor(hex);
  if (!normalized) return '';
  const rgb = hexToRgba(normalized);
  const { l, a, b } = oklab(srgbToLinear(rgb.r), srgbToLinear(rgb.g), srgbToLinear(rgb.b));
  const strength = Math.hypot(a, b);
  if (l < 0.2 && strength < 0.05) return 'Black';
  if (strength < 0.02) return l > 0.985 ? 'White' : l > 0.94 ? 'Off-white' : l > 0.75 ? 'Light gray' : l > 0.48 ? 'Gray' : 'Dark gray';
  const hue = (Math.atan2(b, a) * 180 / Math.PI + 360) % 360;
  const word = HUES.find(([end]) => hue < end)?.[1] ?? 'pink';
  // Warm colors change their name, not only their shade, as they darken or fade.
  if (word === 'orange' || (word === 'red' && strength < 0.1) || (word === 'yellow' && strength < 0.1)) {
    if (l > 0.93) return 'Cream';
    if (l > 0.72 && strength < 0.075) return 'Beige';
    if (l > 0.8 && word !== 'yellow') return 'Peach';
    if (l < 0.35) return 'Dark brown';
    if (l < 0.62 && word !== 'yellow') return 'Brown';
    if (word === 'red') return 'Dusty pink';
  }
  if (word === 'yellow' && l < 0.68) return 'Olive';
  if (word === 'red' && l > 0.74) return 'Pink';
  if (word === 'blue' && l < 0.33) return 'Navy';
  if (word === 'blue' && l > 0.7 && strength > 0.07) return 'Sky blue';
  if (word === 'purple' && l > 0.78) return 'Lavender';
  if (strength < 0.055) return sentence((l < 0.4 ? 'dark ' : l > 0.8 ? 'pale ' : 'grayish ') + word);
  // A pure yellow is light already, and a pure blue dark.
  const [dark, light] = word === 'yellow' ? [0, 0.95] : word === 'blue' ? [0.42, 0.8] : [0.47, 0.83];
  return sentence((l < dark ? 'dark ' : l > light ? 'light ' : '') + word);
}
