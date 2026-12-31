/**
 * The deep floor as a program gets it, `px`: every function of every family under its first name. Another word that models write for the
 * same job is taken, too, and does the first. Where one word names two jobs, what is given says which. A word nobody made is answered with the nearest.
 */
import { COLORS, COLORS_ALSO } from './pixelColors';
import { DRAWN, DRAWN_ALSO } from './pixelDrawn';
import { EFFECTS, EFFECTS_ALSO } from './pixelEffects';
import { FILTERS, FILTERS_ALSO } from './pixelFilters';
import { LOOKS, LOOKS_ALSO } from './pixelLooks';
import { MASKS, MASKS_ALSO } from './pixelMasks';
import { MEASURES, MEASURES_ALSO } from './pixelMeasures';
import { OVER, OVER_ALSO } from './pixelOver';
import { PATTERNS, PATTERNS_ALSO } from './pixelPatterns';
import { SECOND_WORDS } from './pixelSecondWords';
import { SEEING, SEEING_ALSO } from './pixelSeeing';
import { SHADING, SHADING_ALSO } from './pixelShading';
import { SHAPES, SHAPES_ALSO } from './pixelShapes';
import { WARP, WARP_ALSO } from './pixelWarp';
import { WORDS_ALSO, wordsKit, type Drawer, type DrawerSet } from './pixelWords';

/** The families without the words, which need the drawer of a box; in the order a guide tells them. */
export const PIXEL_FAMILIES: Readonly<Record<string, Readonly<Record<string, (...given: never[]) => unknown>>>> = { over: OVER, shapes: SHAPES, warp: WARP, masks: MASKS, measures: MEASURES, seeing: SEEING, shading: SHADING, colors: COLORS, filters: FILTERS, drawn: DRAWN, effects: EFFECTS, looks: LOOKS, patterns: PATTERNS };

const isPicture = (value: unknown): boolean => typeof value === 'object' && value !== null && 'data' in value && 'width' in value && 'height' in value;
type Slider = 'light' | 'saturation';
const slid = (slider: Slider, sign: 1 | -1) => (picture: unknown, by: unknown): unknown => {
  if (by === undefined || by === null) throw new Error(`Of a picture this needs how much, too: a number from 0, which changes nothing, to 1, as in px.${slider === 'saturation' ? 'saturate' : sign > 0 ? 'lighten' : 'darken'}(picture, 0.2).`);
  return FILTERS.adjust(picture as Parameters<typeof FILTERS.adjust>[0], { [slider]: typeof by === 'number' ? sign * by : by } as Parameters<typeof FILTERS.adjust>[1]);
};
/** Of a color and of a picture: the same word, and the same thing done to each. */
const ofEither = <Given extends readonly unknown[]>(ofColor: (...given: Given) => unknown, ofPicture: (picture: unknown, by: unknown) => unknown) => (...given: Given): unknown => (isPicture(given[0]) ? ofPicture(given[0], given[1]) : ofColor(...given));

/** One word, two jobs: these stand in place of both, and what is given decides. */
const BY_WHAT_IS_GIVEN = {
  brightness: (picture: unknown, second?: unknown): unknown => (typeof second === 'number' ? FILTERS.brightness(picture as Parameters<typeof FILTERS.brightness>[0], second) : MEASURES.brightness(picture as Parameters<typeof MEASURES.brightness>[0], second as Parameters<typeof MEASURES.brightness>[1])),
  lighten: ofEither(COLORS.lighten, slid('light', 1)),
  darken: ofEither(COLORS.darken, slid('light', -1)),
  saturate: ofEither(COLORS.saturate, slid('saturation', 1)),
  desaturate: ofEither(COLORS.desaturate, (picture, by) => (by === undefined ? FILTERS.grayscale(picture as Parameters<typeof FILTERS.grayscale>[0]) : slid('saturation', -1)(picture, by))),
  distort: (picture: unknown, how: unknown, size?: unknown): unknown => (typeof how === 'function' ? LOOKS.displace(picture as Parameters<typeof LOOKS.displace>[0], how as Parameters<typeof LOOKS.displace>[1]) : WARP.warp(picture as Parameters<typeof WARP.warp>[0], how as Parameters<typeof WARP.warp>[1], size as Parameters<typeof WARP.warp>[2])),
} as const;

/** Another word, and the first one. A later family wins where two claim a word. A word that does not do just what the first one does stands in `SECOND_WORDS`. */
const ALSO: Readonly<Record<string, string>> = { ...COLORS_ALSO, ...WORDS_ALSO, ...OVER_ALSO, ...SHAPES_ALSO, ...WARP_ALSO, ...MASKS_ALSO, ...MEASURES_ALSO, ...SEEING_ALSO, ...SHADING_ALSO, ...FILTERS_ALSO, ...DRAWN_ALSO, ...EFFECTS_ALSO, ...LOOKS_ALSO, ...PATTERNS_ALSO };

/** Letters put in, left out or changed, to find the word that was meant. */
function slipsBetween(one: string, other: string): number {
  let row = Array.from({ length: other.length + 1 }, (_, n) => n);
  for (let y = 1; y <= one.length; y += 1) {
    const next = [y];
    for (let x = 1; x <= other.length; x += 1) next.push(Math.min(row[x]! + 1, next[x - 1]! + 1, row[x - 1]! + Number(one[y - 1] !== other[x - 1])));
    row = next;
  }
  return row.at(-1)!;
}
const ALLOWED = 0.34;
function nearestOf(name: string, all: readonly string[]): string | undefined {
  const low = name.toLowerCase(), scored = all.map((one) => [one, slipsBetween(low, one.toLowerCase())] as const).filter(([one, slips]) => slips <= Math.max(1, Math.floor(Math.max(one.length, name.length) * ALLOWED)));
  return scored.sort((a, b) => a[1] - b[1])[0]?.[0] ?? all.find((one) => one.toLowerCase().includes(low) || low.includes(one.toLowerCase()));
}

export type PixelKit = Readonly<Record<string, (...given: never[]) => unknown>>;
/** `px` for one box: `letters` is the box's own drawer of words; `more` are functions that only the box can give (what a model draws anew). */
export function pixelKit(letters: Drawer | DrawerSet, more: Readonly<Record<string, (...given: never[]) => unknown>> = {}): PixelKit {
  const first: Record<string, unknown> = { ...Object.assign({}, ...Object.values(PIXEL_FAMILIES)), ...wordsKit(letters), ...more }, badge = first['badge'] as (words: unknown, how?: object) => unknown, names = Object.keys(first);
  for (const [name, both] of Object.entries(BY_WHAT_IS_GIVEN)) if (name in first) first[name] = both;
  const all = { ...first };
  for (const [name, both] of Object.entries(BY_WHAT_IS_GIVEN)) if (!(name in all)) Object.defineProperty(all, name, { value: both, enumerable: false });
  const beside: Readonly<Record<string, unknown>> = { ...SECOND_WORDS, pill: (words: unknown, how?: object) => badge(words, { ...how, shape: 'pill' }) };
  for (const [name, made] of Object.entries(beside)) Object.defineProperty(all, name, { value: made, enumerable: false });
  for (const [second, to] of Object.entries(ALSO)) if (!(second in all) && to in first) Object.defineProperty(all, second, { value: first[to], enumerable: false });
  const known = [...names, ...Object.keys(beside), ...Object.keys(ALSO)];
  return new Proxy(Object.freeze(all), {
    get(kit, name, whom) {
      if (typeof name !== 'string' || name in kit || name === 'then' || name === 'toJSON') return Reflect.get(kit, name, whom) as unknown;
      const near = nearestOf(name, known), meant = near === undefined ? undefined : near in first || near in beside ? near : ALSO[near];
      throw new Error(`px has no “${name}”.${meant ? ` Nearest: px.${meant}.` : ''} It has: ${names.join(', ')}.`);
    },
  }) as PixelKit;
}
/** Every first name, for a guide and a check. */
export const pixelNames = (letters: Drawer | DrawerSet): readonly string[] => Object.keys(pixelKit(letters));
/** Whether a word is one that `px` takes for another, and for which. */
export const pixelAlso = (name: string): string | undefined => (name in BY_WHAT_IS_GIVEN ? undefined : ALSO[name]);
