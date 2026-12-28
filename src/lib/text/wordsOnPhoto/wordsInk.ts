import { hexToRgba, linearLuma709, linearToSrgb, rgbaToHex, srgbToLinear } from '@/lib/color/color';
import { linearRgbOf, oklchOf, type Oklch } from '@/lib/color/oklab';
import { readableStrengthFor, type ReadableText } from '@/lib/text/readableText';

import type { CalmMap, Letters } from './calmMap';

/** What a cut-out's see-through ground will stand on when exported or placed on a page. */
export type CutoutGround = 'light' | 'dark';

export interface WordsInk {
  readonly color: string;
  /** The soft shade each of the letters needs with this color, null where the color alone reads. */
  readonly shades: readonly (ReadableText | null)[];
  /** How dense the densest of them is, 0 to 1. */
  readonly veil: number;
  /** True when the words stand on see-through ground (a cut-out). */
  readonly isSeeThrough: boolean;
}

/** The least contrast with what lies behind the letters, and with its lightest or darkest specks, which large letters bear better. */
const READS = 4.5, LARGE_READS_ON_SPECKS = 3;
/** Dark letters look duller than their contrast says: they need this, and a ground at least this light. */
const DARK_READS = 5.6, LIGHT_GROUND = 0.285;
/** This much of what lies behind counts as odd specks, at either end. */
const SPECKS = 0.05;
/** Nobody sees a veil this thin: a better color is worth it. */
const UNSEEN = 0.1;
/** A dark veil on a photo looks like shade, a light one like fog: it shows by this much more. */
const FOG = 0.08;
const WHITE = '#ffffff';
/** Crisp dark ink for words on a light page behind a cut-out. */
const DARK_ON_LIGHT = '#111111';
const CUTOUT_GROUND: Readonly<Record<CutoutGround, Ground>> = {
  light: { dark: 0.92, mean: 0.95, light: 1, color: { l: 0.98, c: 0, h: 0 }, isSmall: false },
  dark: { dark: 0, mean: 0.03, light: 0.06, color: { l: 0.12, c: 0, h: 0 }, isSmall: false },
};
/** Lighter than this, letters are light ones and take a dark veil. */
const LIGHT_INK = 0.18;
/** The deep tone of the ground's own color: how light it is at most, and how strong. */
const DEEP = { lightness: 0.34, chroma: 0.08, stronger: 1.6 };
const LIGHTNESSES = Array.from({ length: 23 }, (_, step) => 0.98 - step * 0.04);
const linearOf = Float32Array.from({ length: 256 }, (_, value) => srgbToLinear(value / 255));

/** What letters stand on: its luminance, darkest to lightest, and its mean color. */
interface Ground { readonly dark: number; readonly mean: number; readonly light: number; readonly color: Oklch; readonly isSmall: boolean }

/** Null where there is mostly transparency: nobody knows what the letters will stand on there. */
function groundUnder({ height, picture, width }: CalmMap, { isSmall, lines }: Letters): Ground | null {
  const across = picture.width / width, down = picture.height / height;
  const seen: number[] = [];
  let r = 0, g = 0, b = 0, all = 0;
  for (const line of lines) {
    const left = Math.max(0, Math.min(picture.width - 1, Math.floor(line.x * across)));
    const top = Math.max(0, Math.min(picture.height - 1, Math.floor(line.y * down)));
    const right = Math.max(left + 1, Math.min(picture.width, Math.ceil((line.x + line.w) * across)));
    const bottom = Math.max(top + 1, Math.min(picture.height, Math.ceil((line.y + line.h) * down)));
    const step = Math.max(1, Math.round(Math.sqrt((right - left) * (bottom - top) / 600)));
    for (let y = top; y < bottom; y += step) for (let x = left; x < right; x += step) {
      const at = (y * picture.width + x) * 4;
      all += 1;
      if (picture.data[at + 3]! < 128) continue;
      const pixel = [linearOf[picture.data[at]!]!, linearOf[picture.data[at + 1]!]!, linearOf[picture.data[at + 2]!]!] as const;
      r += pixel[0]; g += pixel[1]; b += pixel[2];
      seen.push(linearLuma709(...pixel));
    }
  }
  if (seen.length * 2 <= all) return null;
  seen.sort((one, other) => one - other);
  const mean = [r / seen.length, g / seen.length, b / seen.length] as const;
  return {
    dark: seen[Math.floor((seen.length - 1) * SPECKS)]!, light: seen[Math.ceil((seen.length - 1) * (1 - SPECKS))]!,
    mean: linearLuma709(...mean), color: oklchOf(...mean), isSmall,
  };
}

const linearOfHex = (hex: string) => { const { b, g, r } = hexToRgba(hex); return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)] as const; };

/** Weaker colors than this look gray, and there are white and black for that. Two that differ by fewer degrees than this are one. */
const COLORFUL = 0.04, SAME_HUE = 28, MOST_INKS = 4;

/** The colors among a photo's main ones that words can take, the strongest first. */
export function inksFromPhoto(colors: readonly string[]): readonly string[] {
  const kept: { readonly hex: string; readonly color: Oklch }[] = [];
  const strong = colors.map((hex) => ({ hex, color: oklchOf(...linearOfHex(hex)) })).filter(({ color }) => color.c >= COLORFUL).sort((one, other) => other.color.c - one.color.c);
  for (const next of strong) {
    const isNew = kept.every(({ color }) => Math.abs((color.h - next.color.h + 540) % 360 - 180) >= SAME_HUE);
    if (isNew && kept.length < MOST_INKS) kept.push(next);
  }
  return kept.map(({ hex }) => hex);
}

/** A color as `#rrggbb`, paler where the screen cannot show it that strong. */
function hexOf(color: Oklch): string {
  for (let { c } = color; ; c = c < 0.004 ? 0 : c * 0.9) {
    const channels = linearRgbOf({ ...color, c });
    if (c > 0 && channels.some((value) => value < -0.0005 || value > 1.0005)) continue;
    const [r, g, b] = channels.map((value) => linearToSrgb(Math.max(0, Math.min(1, value)))) as [number, number, number];
    return rgbaToHex({ r, g, b, a: 1 }).slice(0, 7);
  }
}

/** How dense a veil letters of this luminance need behind them, 0 to 1: a black one behind light letters, a white one behind dark ones. */
function veilNeeded(ink: number, { dark, isSmall, light, mean }: Ground): number {
  const against = (contrast: number, ground: number) => {
    if (ink > LIGHT_INK) {
      const lightest = Math.max(0, (ink + 0.05) / contrast - 0.05);
      return ground <= lightest ? 0 : 1 - lightest / ground;
    }
    const darkest = Math.min(1, contrast * (ink + 0.05) - 0.05);
    return ground >= darkest ? 0 : (darkest - ground) / (1 - ground);
  };
  return Math.max(against(ink > LIGHT_INK ? READS : DARK_READS, mean), against(isSmall ? READS : LARGE_READS_ON_SPECKS, ink > LIGHT_INK ? light : dark));
}

/** A deep dark or soft light shade color taken from the photo's own hue behind the words. */
export function shadeColorFromGround(groundColor: Oklch, lightLetters: boolean): string {
  if (lightLetters) {
    return hexOf({ l: 0.09, c: Math.min(0.045, groundColor.c * 0.75), h: groundColor.h });
  }
  return hexOf({ l: 0.96, c: Math.min(0.03, groundColor.c * 0.6), h: groundColor.h });
}

function inkOn(grounds: readonly (Ground | null)[], color: string, isSeeThrough = false): WordsInk {
  const ink = linearLuma709(...linearOfHex(color));
  const light = ink > LIGHT_INK;
  const veils = grounds.map((ground) => (ground ? veilNeeded(ink, ground) : 0));
  return {
    color,
    veil: Math.max(...veils),
    shades: veils.map((veil, index) => {
      if (veil <= 0) return null;
      const ground = grounds[index];
      const shadeColor = ground ? shadeColorFromGround(ground.color, light) : undefined;
      return shadeColor ? { strength: readableStrengthFor(veil), color: shadeColor } : { strength: readableStrengthFor(veil) };
    }),
    isSeeThrough,
  };
}

const isLightInk = (color: string) => linearLuma709(...linearOfHex(color)) > LIGHT_INK;

/** How much one sees of the veil that letters of this color need. */
function seenVeil({ color, veil }: WordsInk): number {
  if (veil <= UNSEEN) return UNSEEN;
  return isLightInk(color) ? veil : veil + FOG;
}

/** This color darker and lighter, the nearest to it first. */
const tonesOf = (color: Oklch) => LIGHTNESSES.map((l) => ({ l, hex: hexOf({ ...color, l }) }))
  .sort((one, other) => Math.abs(one.l - color.l) - Math.abs(other.l - color.l));

/** The first of these tones that reads on all of the ground, or else the one whose veil one sees least. */
function readingTone(grounds: readonly (Ground | null)[], tones: readonly { readonly hex: string }[], isSeeThrough = false): WordsInk {
  return tones.map(({ hex }) => inkOn(grounds, hex, isSeeThrough)).reduce((best, tone) => (seenVeil(tone) < seenVeil(best) - 0.001 ? tone : best));
}

/**
 * The color for letters that stand there, one for all of them. By itself: white, or a deep tone of the ground's own color
 * where that reads better. On a cut-out's see-through ground: crisp dark on light, or white on dark. A color from the photo
 * is taken lighter or darker until it reads; black and white stay.
 */
export function inkForWords(map: CalmMap, letters: readonly Letters[], chosen: string | null, cutoutGround: CutoutGround = 'light'): WordsInk {
  const grounds = letters.map((each) => groundUnder(map, each));
  const area = ({ lines }: Letters) => lines.reduce((sum, { h, w }) => sum + w * h, 0);
  const largest = grounds[letters.reduce((best, each, index) => (area(each) > area(letters[best]!) ? index : best), 0)];
  const isSeeThrough = !largest;
  const effectiveGrounds = isSeeThrough ? grounds.map((ground) => ground ?? CUTOUT_GROUND[cutoutGround]) : grounds;
  const isDim = isSeeThrough ? cutoutGround === 'dark' : Boolean(largest && largest.mean < LIGHT_GROUND);
  if (chosen !== null) {
    const color = oklchOf(...linearOfHex(chosen));
    if (color.c < COLORFUL) return inkOn(isSeeThrough ? grounds : effectiveGrounds, chosen, isSeeThrough);
    const tone = readingTone(effectiveGrounds, tonesOf(color).filter(({ hex }) => !isDim || isLightInk(hex)), isSeeThrough);
    return isSeeThrough ? { ...tone, shades: grounds.map((ground, index) => (ground ? tone.shades[index] ?? null : null)), veil: 0 } : tone;
  }
  if (isSeeThrough) return inkOn(grounds, cutoutGround === 'dark' ? WHITE : DARK_ON_LIGHT, true);
  const white = inkOn(grounds, WHITE);
  if (isDim || white.veil <= UNSEEN) return white;
  const { c, h } = largest.color;
  const deep = readingTone(grounds, tonesOf({ l: DEEP.lightness, c: Math.min(DEEP.chroma, c * DEEP.stronger), h }).filter(({ l }) => l <= DEEP.lightness));
  return seenVeil(deep) < seenVeil(white) ? deep : white;
}
