/**
 * How strange a filled place looks beside the photo's own ground: for each small patch of it the most alike patch of the ground
 * near by. Between several fillings of one place the least strange one is mostly the best to the eye. How much a ground varies by
 * itself is different in every photo, so whether one can be taken at all is told beside bare places of the same photo.
 */
import type { Pixels } from '@/lib/automation/askChain/types';

import { cellsOf } from './clearMark';

/** The place's longer side in cells, a patch in cells, and the ground around it in shares of that side. */
const CELLS = 40, PATCH = 5, AROUND = 0.8;
/** What is alike but lies far away counts as less alike: so many steps of 255 for each cell. */
const FAR = 0.25;
/** A patch belongs to the place from this share of it on; the ground is compared at no more than so many patches; the strangest share of the place counts. */
const SHARE = 0.3, MOST = 6000, WORST = 0.03;

interface Ground { readonly x0: number; readonly y0: number; readonly wide: number; readonly high: number; readonly by: number; readonly cellsWide: number; readonly across: number; readonly down: number; readonly inside: readonly number[]; readonly some: readonly number[]; readonly isGround: Uint8Array }
/** The part of the photo that is looked at, in cells, and which patches of it belong to the place and which to the ground. */
function groundOf({ height, width }: Pixels, place: Uint8Array): Ground | null {
  let left = width, right = 0, top = height, bottom = 0;
  place.forEach((is, p) => { if (is) { const x = p % width, y = Math.floor(p / width); left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); } });
  if (right <= left) return null;
  const long = Math.max(right - left, bottom - top), more = Math.round(long * AROUND), by = Math.max(1, Math.round(long / CELLS)), x0 = Math.max(0, left - more), y0 = Math.max(0, top - more), wide = Math.min(width, right + more) - x0, high = Math.min(height, bottom + more) - y0;
  const data = new Uint8ClampedArray(wide * high * 4);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) data[(y * wide + x) * 4] = place[(y + y0) * width + x + x0]! * 255;
  const marks = cellsOf({ width: wide, height: high, data }, by), across = marks.wide - PATCH + 1, down = marks.high - PATCH + 1, inside: number[] = [], ground: number[] = [], isGround = new Uint8Array(marks.wide * marks.high);
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    let sum = 0;
    for (let v = 0; v < PATCH; v += 1) for (let u = 0; u < PATCH; u += 1) sum += marks.colors[((y + v) * marks.wide + x + u) * 3]! / 255;
    if (sum > SHARE * PATCH ** 2) inside.push(y * marks.wide + x); else if (sum < 0.02 * PATCH ** 2) { ground.push(y * marks.wide + x); isGround[y * marks.wide + x] = 1; }
  }
  return !inside.length || ground.length < PATCH ** 2 ? null : { x0, y0, wide, high, by, cellsWide: marks.wide, across, down, inside, some: ground.filter((_, n) => n % Math.ceil(ground.length / MOST) === 0), isGround };
}
function colorsOf({ data, width }: Pixels, { by, high, wide, x0, y0 }: Ground): Float32Array {
  const part = new Uint8ClampedArray(wide * high * 4);
  for (let y = 0; y < high; y += 1) part.set(data.subarray(((y + y0) * width + x0) * 4, ((y + y0) * width + x0 + wide) * 4), y * wide * 4);
  return cellsOf({ width: wide, height: high, data: part }, by).colors;
}
/** How far the patch at `at` lies from its most alike one in `among`. */
function offOf(colors: Float32Array, wide: number, at: number, among: readonly number[]): number {
  const size = PATCH ** 2 * 3, x = at % wide, y = Math.floor(at / wide);
  let best = Infinity;
  for (const to of among) {
    let sum = ((x - to % wide) ** 2 + (y - Math.floor(to / wide)) ** 2) * FAR ** 2 * size;
    for (let v = 0; v < PATCH && sum < best; v += 1) for (let k = 0, a = (at + v * wide) * 3, b = (to + v * wide) * 3; k < PATCH * 3; k += 1) sum += (colors[a + k]! - colors[b + k]!) ** 2;
    if (sum < best) best = sum;
  }
  return Math.sqrt(best / size);
}
/** The mean of the strangest share. */
const worstOf = (offs: readonly number[]): number => { const worst = [...offs].sort((a, b) => b - a).slice(0, Math.max(1, Math.round(offs.length * WORST))); return worst.reduce((sum, off) => sum + off, 0) / worst.length; };

/** For each filling a number, larger for a stranger one. `place`: 1 where any of them changed the photo. Null where there is no ground to compare with. */
export function strangenessOf(fillings: readonly Pixels[], place: Uint8Array): (number | null)[] {
  const ground = groundOf(fillings[0]!, place);
  return fillings.map((one) => { if (!ground) return null; const colors = colorsOf(one, ground); return worstOf(ground.inside.map((at) => offOf(colors, ground.cellsWide, at, ground.some))); });
}

/** So many places on the bare ground are held against it, and at least so many are found; a smaller copy of its shape does, too. */
const PLACES = 10, LEAST_PLACES = 3, TRIES = 400, SIZES = [1, 0.7, 0.5];
/** Beside these the strangest patches of a calm ground differ by a hair. */
const HAIR = 1.5;
/** Off by less than that, of 255, a patch does not show on any ground. */
const SHOWS = 8;
/**
 * How many times as strange a filling is as the strangest of some places of its shape on the bare ground beside it, each looked at as
 * if it had been filled, too: its own patches do not count. `at` is its strangest patch. Null where there is no room for such places.
 */
export function strangeBesideGround(filling: Pixels, place: Uint8Array, stays: Uint8Array): { readonly times: number; readonly at: readonly [number, number, number, number] } | null {
  const ground = groundOf(filling, place);
  if (!ground) return null;
  const { across, by, cellsWide: wide, down, isGround, some, x0, y0 } = ground, isOther = (at: number): boolean => { const left = x0 + (at % wide) * by, top = y0 + Math.floor(at / wide) * by; for (let y = top; y < Math.min(filling.height, top + PATCH * by); y += 1) for (let x = left; x < Math.min(filling.width, left + PATCH * by); x += 1) if (stays[y * filling.width + x]) return true; return false; };
  // A patch that shows a part of a thing beside the place is strange by that thing, and not by the filling.
  const inside = ground.inside.filter((at) => !isOther(at));
  if (!inside.length) return null;
  const colors = colorsOf(filling, ground), xs = inside.map((at) => at % wide), ys = inside.map((at) => Math.floor(at / wide)), mean = (list: readonly number[]): number => list.reduce((sum, one) => sum + one, 0) / list.length, midX = mean(xs), midY = mean(ys), bare: number[] = [];
  // The same places each time: a number that changed by itself would be no measure.
  let seed = 7;
  const lot = (most: number): number => { seed = (seed * 48271) % 2147483647; return seed % most; };
  for (let n = 0; n < TRIES && bare.length < PLACES; n += 1) {
    const by1 = SIZES[lot(SIZES.length)]!, x = lot(across), y = lot(down), shape = new Set<number>();
    let out = 0;
    inside.forEach((_, i) => { const u = Math.trunc((xs[i]! - midX) * by1) + x, v = Math.trunc((ys[i]! - midY) * by1) + y; if (u < 0 || v < 0 || u >= across || v >= down) out += 1; else shape.add(v * wide + u); });
    if (out > 0.1 * inside.length || [...shape].filter((at) => !isGround[at]).length > 0.05 * shape.size) continue;
    const own = new Uint8Array(isGround.length);
    for (const at of shape) for (let v = -PATCH; v <= PATCH; v += 1) for (let u = -PATCH; u <= PATCH; u += 1) { const to = at + v * wide + u; if (to >= 0 && to < own.length) own[to] = 1; }
    const others = some.filter((at) => !own[at]);
    if (others.length >= PATCH ** 2) bare.push(worstOf([...shape].filter((at) => isGround[at]).map((at) => offOf(colors, wide, at, others))));
  }
  if (bare.length < LEAST_PLACES) return null;
  const offs = inside.map((at) => offOf(colors, wide, at, some)), most = inside[offs.indexOf(offs.reduce((a, b) => Math.max(a, b)))]!, left = x0 + (most % wide) * by, top = y0 + Math.floor(most / wide) * by;
  const worst = worstOf(offs);
  return { times: worst < SHOWS ? 0 : worst / ([...bare].sort((a, b) => a - b)[Math.floor((bare.length - 1) * 0.9)]! + HAIR), at: [left, top, left + PATCH * by, top + PATCH * by] };
}
