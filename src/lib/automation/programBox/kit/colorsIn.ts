/** The colors that a picture is made of, and its light: what a program would otherwise reckon pixel by pixel. */
import { apart, toSame, type Tone } from './tones';
import { colorName, colorText, type Picture } from './pictures';

export interface OwnColor { /** The middle of it, in all its light and shade. */ readonly color: string; readonly name: string; /** Of all that is painted, 0 to 1. */ readonly share: number }
export interface OwnLight { /** 0 black to 1 white: a twentieth of the pixels is darker than `dark`, half of them than `middle`, a twentieth lighter than `bright`. */ readonly dark: number; readonly middle: number; readonly bright: number }

/** So many pixels tell it. A color with less than LEAST of them is an edge or a crumb. */
const SAMPLES = 24_000, MOST = 6, LEAST = 0.008;
/** Nearer than this, light and shade apart, two pixels have the same color. */
const SAME = 24;
const STEP = 12;

const middleOf = (all: readonly Tone[]): Tone => [0, 1, 2].map((c) => all.map((one) => one[c]!).sort((a, b) => a - b)[all.length >> 1]!) as unknown as Tone;

/** Pixels that are painted whole, in even steps over all of the picture. */
export function samplesOf({ data }: Pick<Picture, 'data'>): Tone[] {
  const count = data.length / 4, step = Math.max(1, Math.floor(count / SAMPLES)) | 1, all: Tone[] = [];
  for (let at = 0; at < count; at += step) if (data[at * 4 + 3]! > 250) all.push([data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!]);
  return all;
}

/** Largest first. The most frequent shade begins a color; what is that color in more or less light belongs to it. */
export function tonesIn(all: readonly Tone[]): { readonly tone: Tone; readonly share: number }[] {
  const found: { tone: Tone; share: number }[] = [];
  let left = all;
  while (found.length < MOST && left.length > all.length * LEAST && left.length > 3) {
    const bins = new Map<number, Tone[]>();
    for (const one of left) { const key = Math.floor(one[0] / STEP) * 10_000 + Math.floor(one[1] / STEP) * 100 + Math.floor(one[2] / STEP), bin = bins.get(key); if (bin) bin.push(one); else bins.set(key, [one]); }
    const first = middleOf([...bins.values()].reduce((best, bin) => (bin.length > best.length ? bin : best))), near = left.filter((one) => toSame(one, first) < SAME), tone = middleOf(near.length ? near : [first]);
    const own: Tone[] = [], others: Tone[] = [];
    for (const one of left) (toSame(one, tone) < SAME || apart(one, first) < SAME ? own : others).push(one);
    if (!own.length) break;
    if (own.length >= all.length * LEAST) found.push({ tone, share: own.length / all.length });
    left = others;
  }
  return found.sort((one, other) => other.share - one.share);
}

export function colorsIn(picture: Picture): { readonly colors: OwnColor[]; readonly light: OwnLight | null } {
  const all = samplesOf(picture);
  if (!all.length) return { colors: [], light: null };
  const lights = all.map(([r, g, b]) => (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255).sort((a, b) => a - b), at = (share: number): number => Math.round(lights[Math.min(lights.length - 1, Math.floor(lights.length * share))]! * 100) / 100;
  return { colors: tonesIn(all).map(({ share, tone }) => ({ color: colorText(tone), name: colorName(tone), share: Math.round(share * 100) / 100 })), light: { dark: at(0.05), middle: at(0.5), bright: at(0.95) } };
}
