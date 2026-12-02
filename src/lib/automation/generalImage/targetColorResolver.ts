import { srgb8ToLab, type CieLab } from '@/lib/automation/agent/agentColorDifference';
import { encodeLinear, linearRgbToOklab, oklabToLinearRgb, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Rgb } from './layerProgramTypes';
import { CSS_NAMED_SWATCHES } from './recolorNamedSwatches';

export type RecolorFinish = 'preserve' | 'matte' | 'satin' | 'gloss';

export interface RecolorTarget {
  readonly kind: 'named' | 'exact';
  readonly rgb: Rgb;
  readonly lab: CieLab;
  readonly finish: RecolorFinish;
}

const PAINT_SWATCHES: Readonly<Record<string, string>> = {
  // RAL Classic colours anchor these approximate screen swatches: https://www.ral-farben.de/en/all-ral-colours
  blue: '4c6085', // RAL 5023 Distant blue
  'dark blue': '23305a', // Inspired by RAL 5022 Night blue
  'deep blue': '263661', // Inspired by RAL 5022 Night blue
  green: '426b4b', // Inspired by RAL 6001 Emerald green
  'dark green': '2f4538', // RAL 6005 Moss green
  'forest green': '314f3b', // Inspired by RAL 6005 Moss green
  'hunter green': '2d4838', // Inspired by RAL 6009 Fir green
  red: 'a15750', // Inspired by RAL 3013 Tomato red
  'dark red': '793c3a', // Inspired by RAL 3009 Oxide red
  grey: '7b8084', // Inspired by RAL 7042 Traffic grey A
  'dark grey': '51565c', // RAL 7015 Slate grey
  'light grey': 'cbd0cc', // RAL 7035 Light grey
  black: '0e0e10', // RAL 9005 Jet black
  white: 'f6f6f6', // RAL 9016 Traffic white
  brown: '754e38', // Inspired by RAL 8007 Fawn brown
  bronze: '92704c', // Inspired by RAL 8003 Clay brown
  beige: 'c2b078', // RAL 1001 Beige
  sandstone: 'c5ae8f', // Inspired by RAL 1019 Grey beige
  burgundy: '64363e', // Inspired by RAL 3004 Purple red
  charcoal: '383a3e',
  'warm tan': 'd2b48c',
  navy: '203056',
  gold: 'c39a48',
  'off white': 'f7f4ed',
  'warm white': 'f8f4ec',
  ivory: 'fffff0',
  cream: 'fff1d8',
};

// Screen previews of common RAL Classic paints. Physical RAL samples remain the colour reference.
const RAL_CLASSIC_SWATCHES: Readonly<Record<string, readonly [hex: string, name: string]>> = {
  '1001': ['c2b078', 'beige'],
  '1013': ['eae6ca', 'oyster white'],
  '3000': ['af2b1e', 'flame red'],
  '5011': ['232c3f', 'steel blue'],
  '5015': ['2271b3', 'sky blue'],
  '6005': ['2f4538', 'moss green'],
  '7015': ['51565c', 'slate grey'],
  '7016': ['383e42', 'anthracite grey'],
  '7035': ['cbd0cc', 'light grey'],
  '9001': ['fdf4e3', 'cream'],
  '9005': ['0e0e10', 'jet black'],
  '9010': ['f4f4ed', 'pure white'],
  '9016': ['f6f6f6', 'traffic white'],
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
  const ral = /^ral\s*-?\s*(\d{4})(?:\s+(.+))?$/u.exec(text);
  if (ral) {
    const swatch = RAL_CLASSIC_SWATCHES[ral[1]!];
    const name = ral[2]?.replace(/^\((.+)\)$/u, '$1').trim().replace(/[\s-]+/gu, ' ').replace(/\bgray\b/gu, 'grey');
    return swatch && (!name || name === swatch[1]) ? fromHex(swatch[0]) : null;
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

function namedBase(words: string): Rgb | null {
  const paint = words === 'navy blue' ? 'navy' : words;
  if (Object.hasOwn(PAINT_SWATCHES, paint)) return fromHex(PAINT_SWATCHES[paint]!);
  const css = words.replaceAll(' ', '');
  if (!Object.hasOwn(CSS_NAMED_SWATCHES, css)) return null;
  const [red, green, blue] = fromHex(CSS_NAMED_SWATCHES[css]!);
  const { l, a, b } = linearRgbToOklab(SRGB8_TO_LINEAR[red]!, SRGB8_TO_LINEAR[green]!, SRGB8_TO_LINEAR[blue]!);
  // Leave room for rounding to sRGB bytes at the 0.13 paint chroma ceiling.
  const scale = Math.min(1, 0.128 / Math.hypot(a, b));
  if (scale === 1) return [red, green, blue];
  const [r, g, bl] = oklabToLinearRgb({ l, a: a * scale, b: b * scale });
  return [encodeLinear(r), encodeLinear(g), encodeLinear(bl)];
}

function namedSwatch(text: string): Rgb | null {
  const words = text.replace(/[-\s]+/gu, ' ').replace(/\bgray\b/gu, 'grey');
  if (Object.hasOwn(PAINT_SWATCHES, words)) return fromHex(PAINT_SWATCHES[words]!);
  const shade = /^(light|pale|dark|deep) (.+)$/u.exec(words);
  if (!shade) return namedBase(words);
  const value = namedBase(shade[2]!);
  if (!value) return namedBase(words);
  const light = shade[1] === 'light' || shade[1] === 'pale';
  const mix = light ? (shade[1] === 'pale' ? 0.42 : 0.23) : (shade[1] === 'deep' ? 0.74 : 0.63);
  const rgb = value.map(v => {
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
  const exact = numericSwatch(body);
  const rgb = exact ?? namedSwatch(body);
  return rgb ? Object.freeze({ kind: exact ? 'exact' : 'named', rgb: Object.freeze(rgb), lab: Object.freeze(srgb8ToLab(...rgb)), finish }) : null;
}

const RECOLOR_VERB = /\b(?:recolou?r|paint|repaint|make|turn|change|tint)\s+(?=(?:(?:the|this|these|that|those|my|our|both)\s|(?:it|them)\b))/iu;
const PRESERVATION_OR_OTHER_EDIT = /^(?:keep\w*|leav\w*|preserv\w*|protect\w*|retain\w*|without|not|replace|remove|crop|center|centre|resize|straighten|frame|upscale|sharpen)\b/iu;
const SIMPLE_SUBJECT = /^[\p{L}\p{N}-]+(?:\s+(?:body|case|casing|door|drawer|face|frame|lid|panel|shell|side|top))?$/iu;

interface RecolorClause {
  readonly subject: string;
  readonly target: RecolorTarget | null;
  readonly unambiguous: boolean;
}

export function normalizeRecolorSubject(text: string): string {
  return text.trim().toLowerCase().replace(/^(?:the|this|these|that|those|my|our|both)\s+/u, '')
    .replace(/[\s:_-]+/gu, ' ').trim();
}

function splitRecolorClauses(instruction: string): string[] {
  const clauses: string[] = [];
  let start = 0;
  // Commas and decimal points in functional colour values belong to the swatch.
  for (const match of instruction.matchAll(/\([^()]*\)|[,;!?]|\.(?=\s|$)|\s+(?:(?:and|but|while|then)\s+|(?=leaving\b|keeping\b|without\b))/giu)) {
    if (match[0].startsWith('(')) continue;
    clauses.push(instruction.slice(start, match.index));
    start = match.index + match[0].length;
  }
  clauses.push(instruction.slice(start));
  return clauses.map(clause => clause.trim().replace(/^(?:(?:and|but|while|then)\s+)+/iu, '')).filter(Boolean);
}

function readClause(text: string): RecolorClause {
  const verb = RECOLOR_VERB.exec(text);
  const body = (verb?.index === 0 ? text.slice(verb[0].length) : text).replace(/\s+instead of\s+.*$/iu, '');
  const direct = /^(.+?)\s+(?:from\s+.+?\s+to|to|in)\s+(.+)$/iu.exec(body);
  if (direct) {
    return { subject: normalizeRecolorSubject(direct[1]!.replace(/\s+colou?r$/iu, '')),
      target: resolveTargetColor(direct[2]!), unambiguous: true };
  }
  const subjectAndColor = body.replace(/^(?:the|this|these|that|those|my|our|both)\s+/iu, '');
  for (const gap of subjectAndColor.matchAll(/\s+/gu)) {
    const target = resolveTargetColor(subjectAndColor.slice(gap.index + gap[0].length));
    const subject = subjectAndColor.slice(0, gap.index);
    if (target) return { subject: normalizeRecolorSubject(subject), target, unambiguous: SIMPLE_SUBJECT.test(subject) };
  }
  return { subject: normalizeRecolorSubject(subjectAndColor), target: null, unambiguous: false };
}

/** Read the whole instruction before allowing a swatch to override planner RGB. */
export function readRecolorRequest(goal: string | undefined) {
  if (!goal || /\b(?:each|respectively|either|alternating|gradient|two[- ]tone)\b/iu.test(goal)) return null;
  const start = RECOLOR_VERB.exec(goal);
  if (!start || /\b(?:do not|don['’]t|avoid|never|instead of|rather than|without|no need to)\b/iu.test(goal.slice(0, start.index))) return null;
  const clauses = splitRecolorClauses(goal.slice(start.index))
    .filter(clause => !PRESERVATION_OR_OTHER_EDIT.test(clause)).map(readClause);
  const first = clauses[0];
  const shared = clauses.length === 1 && first?.unambiguous ? first.target : null;
  return { clauses, shared };
}

export function requestedRecolorTarget(goal: string | undefined): RecolorTarget | null {
  return readRecolorRequest(goal)?.shared ?? null;
}
