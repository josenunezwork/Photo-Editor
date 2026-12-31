/** Where a refused cut is wrong, in the photo's own pixels, as far as it can be measured: whoever mends it need not look for the place. */
import { scaled } from '@/lib/automation/askChain/picture';
import { outlined } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { RIM_DOUBT, rimStretches } from '@/lib/automation/cutTool/rimCheck';
import type { WrongPlace } from '@/lib/automation/programBox/kit/maskOf';
import { seenEdge, toldPlace, type CountedAs } from '@/lib/automation/programBox/seenUnit';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import type { Thing } from './contract';

/** The long side of the copy it is measured on, the most places that are told, and the least share of the thing a piece has to be told of. */
const COPY = 1000, MOST = 6, LEAST = 0.004;
/** A stretch of the rim that counts half as much as one that speaks against a cut is a place to look at. */
const HINT = 0.5;
/** Room round a stretch: what is wrong lies beside the line, up to so many pixels of the copy away. */
const BESIDE = 12;
const SAY = { bitten: 'the photo has its edge farther out here', beyond: 'the photo has its edge farther in here', open: 'the line follows no edge here' };

/** `other`: what a second finder took for the same thing. */
export function wrongIn(photo: Pixels, thing: Pick<Thing, 'box' | 'pixels'>, other: Pick<Thing, 'box' | 'pixels'> | null): WrongPlace[] {
  const all = [thing.box, ...(other ? [other.box] : [])], room = Math.round(Math.max(thing.pixels.width, thing.pixels.height) * 0.05) + 16;
  const area: Box = { left: Math.max(0, Math.min(...all.map(({ left }) => left)) - room), top: Math.max(0, Math.min(...all.map(({ top }) => top)) - room), right: Math.min(photo.width, Math.max(...all.map(({ right }) => right)) + room), bottom: Math.min(photo.height, Math.max(...all.map(({ bottom }) => bottom)) + room) };
  const width = area.right - area.left, height = area.bottom - area.top, part: Pixels = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const coverOf = (one: Pick<Thing, 'box' | 'pixels'>): Uint8Array => {
    for (let y = 0; y < height; y += 1) part.data.set(photo.data.subarray(((y + area.top) * photo.width + area.left) * 4, ((y + area.top) * photo.width + area.right) * 4), y * width * 4);
    for (let p = 3; p < part.data.length; p += 4) part.data[p] = 0;
    const { height: high, width: wide, data } = one.pixels;
    for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) part.data[((y + one.box.top - area.top) * width + x + one.box.left - area.left) * 4 + 3] = data[(y * wide + x) * 4 + 3]!;
    const small = scaled(part, COPY);
    return Uint8Array.from({ length: small.width * small.height }, (_, p) => small.data[p * 4 + 3]!);
  };
  const cover = coverOf(thing), its = other && coverOf(other);
  for (let p = 3; p < part.data.length; p += 4) part.data[p] = 255;
  const small = scaled(part, COPY), { height: h, width: w } = small, by = width / w, is = cover.map((value) => Number(value >= 128)), size = Math.max(1, is.reduce((sum, one) => sum + one, 0));
  const found: { readonly place: WrongPlace; readonly weight: number }[] = [];
  const add = (what: WrongPlace['what'], say: string, weight: number, [l, t, r, b]: readonly [number, number, number, number], beside: number): void => { found.push({ weight, place: { what, say, left: Math.max(0, Math.round((l - beside) * by) + area.left), top: Math.max(0, Math.round((t - beside) * by) + area.top), right: Math.min(photo.width, Math.round((r + beside) * by) + area.left), bottom: Math.min(photo.height, Math.round((b + beside) * by) + area.top) } }); };
  /** Pieces of a set of pixels that are large enough to be told of. */
  const pieces = (set: Uint8Array, tell: (pixels: number, box: readonly [number, number, number, number], isClosed: boolean, id: number) => void): void => { for (const { box: { height: high, width: wide, x, y }, id, pixels, touchesFrame } of labelComponents(set, w, h, 4).components) if (pixels >= size * LEAST) tell(pixels, [x, y, x + wide, y + high], !touchesFrame, id); };
  if (its) {
    const has = its.map((value) => Number(value >= 128));
    pieces(has.map((one, p) => one & (1 - is[p]!)), (pixels, box) => { add('missing', 'a second finder has this along', pixels / size, box, 0); });
    pieces(is.map((one, p) => one & (1 - has[p]!)), (pixels, box) => { add('ground', 'a second finder leaves this out', pixels / size, box, 0); });
  }
  const main = labelComponents(is, w, h, 8).components.reduce((most, { pixels }) => Math.max(most, pixels), 0);
  pieces(is, (pixels, box) => { if (pixels < main) add('ground', 'a piece by itself, not joined to the thing', pixels / size, box, 0); });
  pieces(is.map((one) => 1 - one), (pixels, box, isClosed) => { if (isClosed) add('hole', 'closed in all round: an opening, or a hole that belongs filled', pixels / size, box, 0); });
  for (const { cells, kind, share } of rimStretches(small, cover)) if (share > RIM_DOUBT[kind] * HINT) { const xs = cells.map((p) => p % w), ys = cells.map((p) => Math.floor(p / w)); add(kind === 'bitten' ? 'missing' : 'ground', SAY[kind], share, [Math.min(...xs), Math.min(...ys), Math.max(...xs) + 1, Math.max(...ys) + 1], BESIDE); }
  return found.sort((a, b) => b.weight - a.weight).slice(0, MOST).map(({ place }) => place);
}
const NAMES = { missing: 'something missing', ground: 'too much', hole: 'a hole' };
/** The worst of them, short: a refusal has room for 1000 letters. In pixels of the small picture, as its writer reads places, or in the photo's own. */
export const toldWrong = (all: readonly WrongPlace[], size: Pick<Pixels, 'height' | 'width'>, /** `true` is 'own'. */ counted: CountedAs | boolean = 3): string => { const way: CountedAs = counted === true ? 'own' : counted || 3; return all.slice(0, 3).map((place) => { const box = toldPlace(place, size, way); return `${NAMES[place.what]} at ${way === 3 ? `seen(photo, ${box})` : box}`; }).join(', '); };

/** A thing that was cut out of a photo as one number for each pixel of that photo. */
export function coverOn({ box: { left, top }, pixels }: Pick<Thing, 'box' | 'pixels'>, { height, width }: Pick<Pixels, 'height' | 'width'>): Uint8Array {
  const cover = new Uint8Array(width * height);
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) cover[(y + top) * width + x + left] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  return cover;
}
/** The photo as its writer has it before them, just as large, with the outline of a refused cut on it. */
export function refusedOn(photo: Pixels, { box: { left, top }, pixels }: Pick<Thing, 'box' | 'pixels'>): Pixels {
  const gray: Pixels = { width: photo.width, height: photo.height, data: new Uint8ClampedArray(photo.data.length) };
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0; x < pixels.width; x += 1) gray.data[((y + top) * photo.width + x + left) * 4 + 3] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  const small = scaled(photo, seenEdge(3)), { data } = scaled(gray, seenEdge(3));
  return outlined(small, Uint8Array.from({ length: small.width * small.height }, (_, p) => data[p * 4 + 3]!));
}
