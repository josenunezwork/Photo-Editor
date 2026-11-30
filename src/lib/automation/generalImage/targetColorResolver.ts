import { srgb8ToLab, type CieLab } from '@/lib/automation/agent/agentColorDifference';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Rgb } from './layerProgramTypes';
import { CSS_NAMED_SWATCHES } from './recolorNamedSwatches';

export type RecolorFinish = 'preserve' | 'matte' | 'satin' | 'gloss';

export interface RecolorTarget {
  readonly rgb: Rgb;
  readonly lab: CieLab;
  readonly finish: RecolorFinish;
}

const PAINT_SWATCHES: Readonly<Record<string, string>> = {
  charcoal: '383a3e',
  'warm tan': 'd2b48c',
  'navy blue': '203056',
  'off white': 'f7f4ed',
  'warm white': 'f8f4ec',
  ivory: 'fffff0',
  cream: 'fff1d8',
};

// Screen previews of common RAL Classic paints. Physical RAL samples remain the colour reference.
const RAL_CLASSIC_SWATCHES: Readonly<Record<string, string>> = {
  '1001': 'c2b078', // Beige
  '1013': 'eae6ca', // Oyster white
  '3000': 'af2b1e', // Flame red
  '5011': '232c3f', // Steel blue
  '5015': '2271b3', // Sky blue
  '6005': '2f4538', // Moss green
  '7016': '383e42', // Anthracite grey
  '7035': 'cbd0cc', // Light grey
  '9001': 'fdf4e3', // Cream
  '9005': '0e0e10', // Jet black
  '9010': 'f4f4ed', // Pure white
  '9016': 'f6f6f6', // Traffic white
};

function fromHex(hex: string): Rgb {
  const rgb = Number.parseInt(hex.length === 3 ? hex.replace(/./gu, c => c + c) : hex, 16);
  return [rgb >> 16, (rgb >> 8) & 255, rgb & 255];
}

function fromLab(l: number, a: number, b: number): Rgb {
  // CSS Lab uses D50. This matrix also adapts D50 XYZ to the D65 sRGB white point.
  const f = (x: number) => x > 6 / 29 ? x ** 3 : 3 * (6 / 29) ** 2 * (x - 4 / 29);
  const fy = (l + 16) / 116;
  const xyz = (chroma: number) => {
    const x = 0.9642957 * f(fy + a * chroma / 500);
    const y = f(fy);
    const z = 0.8251046 * f(fy - b * chroma / 200);
    return [
      3.134136 * x - 1.617386 * y - 0.490662 * z,
      -0.978796 * x + 1.916254 * y + 0.033443 * z,
      0.071956 * x - 0.228976 * y + 1.405386 * z,
    ] as const;
  };
  const fits = (rgb: Rgb) => rgb.every(c => c >= -1e-6 && c <= 1 + 1e-6);
  let rgb = xyz(1);
  if (!fits(rgb)) {
    let min = 0, max = 1;
    for (let i = 0; i < 16; i++) {
      const m = (min + max) / 2;
      if (fits(xyz(m))) min = m;
      else max = m;
    }
    rgb = xyz(min);
  }
  return [encodeLinear(rgb[0]), encodeLinear(rgb[1]), encodeLinear(rgb[2])];
}

function numericSwatch(text: string): Rgb | null {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/u.exec(text);
  if (hex) return fromHex(hex[1]!);
  const ral = /^ral\s*-?\s*(\d{4})$/u.exec(text);
  if (ral) {
    const swatch = RAL_CLASSIC_SWATCHES[ral[1]!];
    return swatch ? fromHex(swatch) : null;
  }

  const css = /^(rgb|lab|lch)\(\s*([^()]+)\s*\)$/u.exec(text);
  if (!css) return null;
  const values = css[2]!.trim().split(css[1] === 'rgb' ? /\s*,\s*|\s+/u : /\s+/u);
  if (values.length !== 3 || !values.every(v => /^[-+]?(?:\d+\.?\d*|\.\d+)%?$/u.test(v))) return null;
  const [x, y, z] = values.map(Number.parseFloat) as [number, number, number];
  if (css[1] === 'rgb') {
    const rgb = values.map((v, i) => v.endsWith('%') ? Math.round([x, y, z][i]! * 255 / 100) : Math.round([x, y, z][i]!));
    return rgb.every(v => v >= 0 && v <= 255) ? [rgb[0]!, rgb[1]!, rgb[2]!] : null;
  }
  if (x < 0 || x > 100 || values.slice(1).some(v => v.endsWith('%')) || Math.abs(y) > 150 || Math.abs(z) > 360) return null;
  if (css[1] === 'lab') return Math.abs(z) <= 150 ? fromLab(x, y, z) : null;
  if (y < 0) return null;
  const hue = z * Math.PI / 180;
  return fromLab(x, y * Math.cos(hue), y * Math.sin(hue));
}

function namedSwatch(text: string): Rgb | null {
  const words = text.replace(/[-\s]+/gu, ' ');
  const known = Object.hasOwn(PAINT_SWATCHES, words) ? PAINT_SWATCHES[words] : undefined;
  const key = words.replaceAll(' ', '');
  const css = Object.hasOwn(CSS_NAMED_SWATCHES, key) ? CSS_NAMED_SWATCHES[key] : undefined;
  if (known || css) return fromHex((known ?? css)!);
  const shade = /^(light|pale|dark|deep) (.+)$/u.exec(words);
  if (!shade) return null;
  const base = shade[2]!;
  const value = PAINT_SWATCHES[base] ?? (Object.hasOwn(CSS_NAMED_SWATCHES, base) ? CSS_NAMED_SWATCHES[base] : undefined);
  if (!value) return null;
  const light = shade[1] === 'light' || shade[1] === 'pale';
  const mix = light ? (shade[1] === 'pale' ? 0.42 : 0.23) : (shade[1] === 'deep' ? 0.74 : 0.63);
  const rgb = fromHex(value).map(v => {
    const linear = SRGB8_TO_LINEAR[v]!;
    return encodeLinear(light ? linear + (1 - linear) * mix : linear * mix);
  });
  return [rgb[0]!, rgb[1]!, rgb[2]!];
}

export function resolveTargetColor(swatch: string): RecolorTarget | null {
  const text = swatch.trim().toLowerCase().replace(/^(?:a|an)\s+/u, '').replace(/\s+(?:paint|colou?r)$/u, '').trim();
  const match = /^(matte|matt|satin|gloss|glossy)\s+(.+)$/u.exec(text);
  const finish = match?.[1] === 'matte' || match?.[1] === 'matt' ? 'matte'
    : match?.[1] === 'satin' ? 'satin' : match ? 'gloss' : 'preserve';
  const body = match?.[2] ?? text;
  const rgb = numericSwatch(body) ?? namedSwatch(body);
  return rgb ? Object.freeze({ rgb: Object.freeze(rgb), lab: Object.freeze(srgb8ToLab(...rgb)), finish }) : null;
}

/** Only a concrete destination in a recolour instruction can override the proposed swatch. */
export function requestedRecolorTarget(goal: string | undefined): RecolorTarget | null {
  if (!goal || /\b(?:each|respectively|either|alternating|gradient|two[- ]tone)\b/iu.test(goal)) return null;
  const starts = [...goal.matchAll(/\b(?:recolou?r|paint|repaint|make|turn|change|tint)\s+(?:the |this |these |that |those |it\b|them\b|my |our |both )/giu)];
  if (starts.length !== 1) return null;
  if (/\b(?:do not|don['’]t|avoid|never|instead of|rather than|without|no need to)\b/iu.test(goal.slice(0, starts[0]!.index))) return null;
  const instruction = goal.slice(starts[0]!.index).trim();
  const clause = instruction.split(/[.!?]\s+|\s*[,;]\s*(?=(?:and |but |while |leav|keep|preserv|without ))|\s+(?:while|but|leaving|keeping|without|and (?:keep|leave|preserve))\s+/iu)[0]!
    .replace(/[.!?]+$/u, '').trim();
  const direct = /\b(?:to|in)\s+(.+)$/iu.exec(clause);
  if (direct) {
    const resolved = resolveTargetColor(direct[1]!);
    if (resolved) return resolved;
    // An unknown destination must not bind a short colour suffix from within its name.
    if (/\bto\s/iu.test(clause)) return null;
  }
  const complement = /^\S+\s+(?:(?:it|them)|(?:the|this|these|that|those|my|our|both)\s+[\p{L}\p{N}-]+)\s+(.+)$/iu.exec(clause);
  return complement ? resolveTargetColor(complement[1]!) : null;
}
