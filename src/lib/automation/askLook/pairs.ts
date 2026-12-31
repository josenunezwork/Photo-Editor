/** What is shown of a finished picture to the one who looks at it: the whole of it, small, and close pairs, before and now, of the places that count. They are cut as the jobs in steps cut theirs. */
import { blank, whole, within } from '@/lib/automation/askChain/picture';
import { places } from '@/lib/automation/askChain/places';
import { roomy, view } from '@/lib/automation/askChain/shown';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

import { changedIn, closeEdge, groundOf, isPartlyClear, signsOf, type Sign } from './signs';

/** `before`: the same place as it was given; null where there is nothing to compare with. */
export interface Place { readonly box: Box; /** The same place in the photo, where the picture is a part of it. */ readonly was?: Box; /** The size of the picture in which `box` lies, and of the photo in which `was` does. */ readonly on?: Size; readonly wasOn?: Size; /** What a program measured there; empty for a place that merely changed. */ readonly signs: readonly Sign[]; readonly before: Pixels | null; readonly now: Pixels }
export interface Close { readonly places: readonly Place[]; readonly isPair: boolean; /** Of the ground a clear picture was laid on, only to look at it. */ readonly ground: 'dark' | 'light' | null }

/** Edge of one half of a pair, and how many of them there are at most. */
const HALF = 480, MOST = 6;

/** Two pictures side by side, a white gap between them. */
export function beside(one: Pixels, other: Pixels): Pixels {
  const gap = 12, out = blank(one.width + gap + other.width, Math.max(one.height, other.height));
  out.data.fill(255);
  for (const [from, left] of [[one, 0], [other, one.width + gap]] as const) for (let y = 0; y < from.height; y += 1) out.data.set(from.data.subarray(y * from.width * 4, (y + 1) * from.width * 4), (y * out.width + left) * 4);
  return out;
}

/** A place in one picture, before on the left. */
export const pairOf = ({ before, now }: Pick<Place, 'before' | 'now'>): Pixels => (before ? beside(before, now) : now);

const BAND = 16;
/** A black band outside of the sides where the picture itself ends: a white strip there would be lost on a white page. */
function banded(from: Pixels, { bottom, left, right, top }: Box, size: Pixels): Pixels {
  const l = left <= 0 ? BAND : 0, t = top <= 0 ? BAND : 0, r = right >= size.width ? BAND : 0, b = bottom >= size.height ? BAND : 0, out = blank(from.width + l + r, from.height + t + b);
  for (let at = 3; at < out.data.length; at += 4) out.data[at] = 255;
  for (let y = 0; y < from.height; y += 1) out.data.set(from.data.subarray(y * from.width * 4, (y + 1) * from.width * 4), ((y + t) * out.width + l) * 4);
  return out;
}

/** On an even ground that its rim stands out from: on light squares nobody sees a white rim. */
function onGround(from: Pixels, ground: number): Pixels {
  const out = blank(from.width, from.height);
  for (let at = 0; at < from.data.length; at += 4) { const a = from.data[at + 3]! / 255; for (let c = 0; c < 3; c += 1) out.data[at + c] = from.data[at + c]! * a + ground * (1 - a); out.data[at + 3] = 255; }
  return out;
}

/** A long place is seen in a piece of it, close enough for its edge to be seen: around its middle, or at a side of the picture when it lies there. */
function near(box: Box, size: Pixels): Box {
  const most = closeEdge(size), room = Math.max(24, Math.round(most * 0.15)), piece = (from: number, to: number): [number, number] => (to - from <= most ? [from, to] : [(from + to - most) / 2, (from + to + most) / 2]);
  const [left, right] = piece(box.left, box.right), [top, bottom] = piece(box.top, box.bottom), grow = (from: number, to: number): [number, number] => { const by = Math.max(room, (most * 0.6 - (to - from)) / 2); return [from - by, to + by]; };
  const [l, r] = grow(left, right), [t, b] = grow(top, bottom);
  return within({ left: l, right: r, top: t, bottom: b }, size);
}
const holds = (one: Box, other: Box): boolean => { const x = (other.left + other.right) / 2, y = (other.top + other.bottom) / 2; return x >= one.left && x <= one.right && y >= one.top && y <= one.bottom; };

/** A thing that was laid there: all of it with some ground around it, and its foot by itself where that is lost in the whole. */
function laidPlaces(box: Box, size: Pixels): Box[] {
  const wide = box.right - box.left, high = box.bottom - box.top, all = roomy(box, size, 0.12);
  if (Math.max(wide, high) <= HALF * 1.5 || high < wide * 0.3) return [all];
  return [all, within({ left: box.left - wide * 0.08, top: box.bottom - high * 0.18, right: box.right + wide * 0.08, bottom: box.bottom + high * 0.1 }, size)];
}

/** The places worth a look: where something was laid, all of them; then up to `most` others, those with a sign first. Without a picture of the same size to compare with, only what is seen on the result itself; `carried` (look.ts) is then shown beside it, and nothing is measured on it. */
export function closePlaces(before: Pixels | null, after: Pixels, laid: readonly Box[] = [], most = MOST, carried: Pixels | null = null): Close {
  const isClear = isPartlyClear(after), isPair = before !== null && before.width === after.width && before.height === after.height, held = isPair ? before : carried, signs = signsOf(before, after), found: { box: Box; signs: Sign[] }[] = [];
  const old = before && isClear ? groundOf(before) : null, ground = isClear ? (old && Math.max(...old) < 110 ? 'light' : 'dark') : null, now = ground ? onGround(after, ground === 'dark' ? 40 : 245) : after;
  const add = (box: Box, sign: Sign | null): void => { const known = found.find((one) => holds(one.box, box)); if (known) { if (sign) known.signs.push(sign); } else if (found.length < most) found.push({ box, signs: sign ? [sign] : [] }); };
  for (const sign of signs) add(near(sign.box, after), sign);
  const seen = laid.flatMap((box) => laidPlaces(box, after)).map((box) => ({ box, signs: [] as Sign[] }));
  if (isPair && !isClear) for (const spot of places(changedIn(before, after), after.width, 4)) add(roomy(spot, after, 0.4), null);
  if (!found.length && !seen.length && isClear) add(whole(after), null);
  // A changed place inside of what is shown as a laid thing is seen there.
  const others = found.filter((one) => one.signs.length > 0 || !seen.some(({ box }) => holds(box, one.box)));
  return { places: [...seen, ...others].map((one) => { const plain = view(now, '', one.box, HALF).pixels; return { ...one, before: held ? view(held, '', one.box, HALF).pixels : null, now: one.signs.some(({ kind }) => kind === 'strip') ? banded(plain, one.box, after) : plain }; }), isPair: held !== null, ground };
}
/** A place that somebody named, with some ground around it. */
export function placeAt(before: Pixels | null, after: Pixels, named: Box): Place {
  const box = roomy(named, after, 0.25);
  return { box, signs: [], before: before && before.width === after.width && before.height === after.height ? view(before, '', box, HALF).pixels : null, now: view(after, '', box, HALF).pixels };
}
/** The same frame in a later picture of the same size: a mark never shows an older one than the picture it speaks of. */
export const placeNow = (place: Place, now: Pixels): Place => ({ ...place, now: view(now, '', place.box, HALF).pixels });
export { onGround };
