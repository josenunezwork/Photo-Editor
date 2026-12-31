/** What was measured of what a line is for (photoChain.ts, `facts`): the kit's own measure and colors of the thing by itself, and what a thing knows of itself. */
import type { PixelKit } from '@/lib/automation/programBox/pixelKit/pixelKit';

import { colorsIn, type OwnColor } from './colorsIn';
import type { Facts, Side } from './lineFront';
import type { Thing } from './linePieces';
import { noteFacts } from './lineSeen';
import { back, pointBy, type Way } from './lineWays';
import { inkBox, measure, readColor } from './pictures';
import { apart } from './tones';

/** Nearer than this two colors are one to an eye, as in colorsIn.ts: the smaller one goes into the larger. */
const SAME = 24;
const OUT = { left: [-1, 0], top: [0, -1], right: [1, 0], bottom: [0, 1] } as const;
/** The side that this one was before the photo came to lie as `from` leads back. */
const sideBy = ([a, b, , d, e]: Way, side: Side): Side => { const [x, y] = OUT[side], u = a * x + b * y, v = d * x + e * y; return Math.abs(u) >= Math.abs(v) ? (u < 0 ? 'left' : 'right') : v < 0 ? 'top' : 'bottom'; };
const rounded = (value: number, to = 100): number => Math.round(value * to) / to;

/** What the deep floor reads of it, by the names and in the numbers it has there. A part too thin for a square of pixels has no sharpness. */
function seeingOf(px: PixelKit, thing: Thing): Pick<Facts, 'detail' | 'sharpness' | 'tilt'> {
  const read = (name: string): number => (px[name] as unknown as (picture: Thing) => number)(thing);
  let sharpness: number | null;
  try { sharpness = rounded(read('sharpness')); } catch (error) { if (!(error instanceof Error && error.message.includes('too thin'))) throw error; sharpness = null; }
  return { sharpness, tilt: rounded(read('tilt'), 10), detail: read('detail') };
}
/** Largest first, and no two of them alike. */
export function unlikeColors(colors: readonly OwnColor[]): OwnColor[] {
  const all: { readonly one: OwnColor; share: number }[] = [];
  for (const one of colors) { const near = all.find((other) => apart(readColor(one.color), readColor(other.one.color)) < SAME); if (near) near.share += one.share; else all.push({ one, share: one.share }); }
  return all.sort((one, other) => other.share - one.share).map(({ one, share }) => ({ ...one, share: rounded(share) }));
}

/**
 * `way`: from the photo as it was given to the picture in which the thing lies now; `by`: how many of the photo's pixels one is that was seen.
 * Whatever else is measured of a thing joins here, and in `Facts`.
 */
export function factsOf(thing: Thing, way: Way, by: number, px: PixelKit | null = null, given?: { readonly width: number; readonly height: number }): Facts {
  const { brightness, color, filled, name } = measure(thing), ink = inkBox(thing);
  if (!ink || color === null || name === null || brightness === null) throw new Error('facts: nothing is there that could be measured.');
  const from = back(way), seen = (x: number, y: number): readonly [number, number] => { const [u, v] = pointBy(from, [x, y]); return [rounded(u / by), rounded(v / by)]; };
  const corners = [seen(ink.left, ink.top), seen(ink.right, ink.top), seen(ink.right, ink.bottom), seen(ink.left, ink.bottom)], xs = corners.map(([x]) => x), ys = corners.map(([, y]) => y);
  const [left, top, right, bottom] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], { colors, light } = colorsIn(thing), mean = rounded(brightness, 1000);
  const box = Object.defineProperties([left, top, right, bottom], { left: { value: left }, top: { value: top }, right: { value: right }, bottom: { value: bottom } }) as unknown as Facts['box'];
  if (given) noteFacts(box, { left: Math.round(left * by), top: Math.round(top * by), right: Math.round(right * by), bottom: Math.round(bottom * by) }, { width: given.width, height: given.height });
  return {
    box,
    foot: seen((ink.left + ink.right) / 2, thing.foot ?? ink.bottom)[1], cutOff: (thing.cutOff ?? []).filter((side): side is Side => Object.hasOwn(OUT, side)).map((side) => sideBy(from, side)),
    filled: rounded(Math.min(1, filled * thing.width * thing.height / ((ink.right - ink.left) * (ink.bottom - ink.top))), 1000), color, name,
    colors: colors.length ? unlikeColors(colors) : [{ color, name, share: 1 }], brightness: mean, light: light ?? { dark: mean, middle: mean, bright: mean }, ...(px ? seeingOf(px, thing) : {}),
  };
}
