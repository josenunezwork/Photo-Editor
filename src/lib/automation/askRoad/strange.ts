/**
 * How strange a filled place looks beside the photo's own ground: for each small patch of it the most alike patch of the ground
 * near by. Between several fillings of one place the least strange one is mostly the best to the eye. How much a ground varies by
 * itself is different in every photo, so whether one can be taken at all is told beside bare places of the same photo.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { boxOfValue } from '@/lib/pixelOps/stepsTo';

/** The place's longer side in cells, a patch in cells, and the ground around it in shares of that side. */
const CELLS = 40, PATCH = 5, AROUND = 0.8;
/** What is alike but lies far away counts as less alike: so many steps of 255 for each cell. */
const FAR = 0.25;
/** A patch belongs to the place from this share of it on; the ground is compared at no more than so many patches; the strangest share of the place counts. */
const SHARE = 0.3, MOST = 6000, WORST = 0.03;

interface Ground { readonly x0: number; readonly y0: number; readonly wide: number; readonly high: number; readonly by: number; readonly cellsWide: number; readonly cellsHigh: number; readonly across: number; readonly down: number; readonly inside: readonly number[]; readonly some: Int32Array; /** Where in `some` each row of cells begins. */ readonly rows: Int32Array; readonly isGround: Uint8Array }
/** The part of the photo that is looked at, in cells, and which patches of it belong to the place and which to the ground. */
function groundOf({ height, width }: Pixels, place: Uint8Array): Ground | null {
  const box = boxOfValue(place, 1, width);
  if (!box) return null;
  const [left, top, right, bottom] = box, long = Math.max(right - left, bottom - top), more = Math.round(long * AROUND), by = Math.max(1, Math.round(long / CELLS)), x0 = Math.max(0, left - more), y0 = Math.max(0, top - more), wide = Math.min(width, right + more) - x0, high = Math.min(height, bottom + more) - y0;
  const cellsWide = Math.ceil(wide / by), cellsHigh = Math.ceil(high / by), sums = new Float32Array(cellsWide * cellsHigh), count = new Uint32Array(sums.length);
  for (let y = 0; y < high; y += 1) for (let x = 0, p = (y + y0) * width + x0, q = Math.floor(y / by) * cellsWide, n = 0; x < wide; x += 1, p += 1) { count[q]! += 1; if (place[p]) sums[q]! += 255; n += 1; if (n === by) { n = 0; q += 1; } }
  for (let q = 0; q < sums.length; q += 1) sums[q]! /= count[q]!;
  const across = cellsWide - PATCH + 1, down = cellsHigh - PATCH + 1, inside: number[] = [], ground: number[] = [], isGround = new Uint8Array(sums.length);
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    let sum = 0;
    for (let v = 0; v < PATCH; v += 1) for (let u = 0; u < PATCH; u += 1) sum += sums[(y + v) * cellsWide + x + u]! / 255;
    if (sum > SHARE * PATCH ** 2) inside.push(y * cellsWide + x); else if (sum < 0.02 * PATCH ** 2) { ground.push(y * cellsWide + x); isGround[y * cellsWide + x] = 1; }
  }
  if (!inside.length || ground.length < PATCH ** 2) return null;
  const some = Int32Array.from(ground.filter((_, n) => n % Math.ceil(ground.length / MOST) === 0)), rows = new Int32Array(cellsHigh + 1);
  for (const at of some) rows[Math.floor(at / cellsWide) + 1]! += 1;
  for (let y = 0; y < cellsHigh; y += 1) rows[y + 1]! += rows[y]!;
  return { x0, y0, wide, high, by, cellsWide, cellsHigh, across, down, inside, some, rows, isGround };
}
/** The mean color of each cell, and for each patch the sum over its cells. */
interface Colors { readonly cells: Float32Array; readonly sums: Float32Array }
function colorsOf({ data, width }: Pixels, { across, by, cellsHigh, cellsWide, down, high, wide, x0, y0 }: Ground): Colors {
  const cells = new Float32Array(cellsWide * cellsHigh * 3), count = new Uint32Array(cellsWide * cellsHigh), sums = new Float32Array(cells.length);
  for (let y = 0; y < high; y += 1) for (let x = 0, p = ((y + y0) * width + x0) * 4, q = Math.floor(y / by) * cellsWide, n = 0; x < wide; x += 1, p += 4) { const to = q * 3; count[q]! += 1; cells[to]! += data[p]!; cells[to + 1]! += data[p + 1]!; cells[to + 2]! += data[p + 2]!; n += 1; if (n === by) { n = 0; q += 1; } }
  for (let q = 0; q < count.length; q += 1) for (let c = 0; c < 3; c += 1) cells[q * 3 + c]! /= count[q]!;
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) for (let c = 0; c < 3; c += 1) { let sum = 0; for (let v = 0; v < PATCH; v += 1) for (let u = 0; u < PATCH; u += 1) sum += cells[((y + v) * cellsWide + x + u) * 3 + c]!; sums[(y * cellsWide + x) * 3 + c] = sum; }
  return { cells, sums };
}
/** For each patch of `places` how far it lies from its most alike one on the ground; none of `own` counts. The nearest rows come first, and what cannot be more alike than the best so far, by its way or by its mean color, is not looked at. */
function offsOf({ cells, sums }: Colors, { cellsHigh, cellsWide: wide, rows, some }: Ground, places: readonly number[], own: Uint8Array | null): number[] {
  const size = PATCH ** 2 * 3, way = FAR ** 2 * size;
  // What was most alike to the last patch lies beside what is most alike to this one, mostly.
  let last = -1;
  return places.map((at, n) => {
    const x = at % wide, y = Math.floor(at / wide), r = sums[at * 3]!, g = sums[at * 3 + 1]!, b = sums[at * 3 + 2]!;
    let best = Infinity, found = -1;
    const hold = (from: number, end: number): void => {
      for (let k = from; k < end; k += 1) {
        const to = some[k]!, u = x - to % wide, v = y - Math.floor(to / wide);
        let sum = (u * u + v * v) * way;
        if (sum >= best || (own && own[to])) continue;
        const dr = r - sums[to * 3]!, dg = g - sums[to * 3 + 1]!, db = b - sums[to * 3 + 2]!;
        if (sum + (dr * dr + dg * dg + db * db) / PATCH ** 2 * 0.999 - 0.01 >= best) continue;
        for (let row = 0; row < PATCH && sum < best; row += 1) for (let i = (at + row * wide) * 3, j = (to + row * wide) * 3, stop = i + PATCH * 3; i < stop; i += 1, j += 1) { const off = cells[i]! - cells[j]!; sum += off * off; }
        if (sum < best) { best = sum; found = k; }
      }
    };
    if (last >= 0 && n) hold(Math.max(0, last - 1), Math.min(some.length, last + 3));
    for (let step = 0; step < cellsHigh && step * step * way < best; step += 1) { if (y - step >= 0) hold(rows[y - step]!, rows[y - step + 1]!); if (step && y + step < cellsHigh) hold(rows[y + step]!, rows[y + step + 1]!); }
    last = found;
    return Math.sqrt(best / size);
  });
}
/** The mean of the strangest share. */
const worstOf = (offs: readonly number[]): number => { const worst = [...offs].sort((a, b) => b - a).slice(0, Math.max(1, Math.round(offs.length * WORST))); return worst.reduce((sum, off) => sum + off, 0) / worst.length; };

/** For each filling a number, larger for a stranger one. `place`: 1 where any of them changed the photo. Null where there is no ground to compare with. */
export function strangenessOf(fillings: readonly Pixels[], place: Uint8Array): (number | null)[] {
  const ground = groundOf(fillings[0]!, place);
  return fillings.map((one) => (ground ? worstOf(offsOf(colorsOf(one, ground), ground, ground.inside, null)) : null));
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
  const { across, by, cellsHigh, cellsWide: wide, down, isGround, some, x0, y0 } = ground, others = new Uint8Array(wide * cellsHigh);
  for (let y = y0; y < Math.min(filling.height, y0 + cellsHigh * by); y += 1) for (let x = x0, p = y * filling.width + x0; x < Math.min(filling.width, x0 + wide * by); x += 1, p += 1) if (stays[p]) others[Math.floor((y - y0) / by) * wide + Math.floor((x - x0) / by)] = 1;
  const isOther = (at: number): boolean => { for (let v = 0; v < PATCH; v += 1) for (let u = 0; u < PATCH; u += 1) if (others[at + v * wide + u]) return true; return false; };
  // A patch that shows a part of a thing beside the place is strange by that thing, and not by the filling.
  const inside = ground.inside.filter((at) => !isOther(at));
  if (!inside.length) return null;
  const colors = colorsOf(filling, ground), xs = inside.map((at) => at % wide), ys = inside.map((at) => Math.floor(at / wide)), mean = (list: readonly number[]): number => list.reduce((sum, one) => sum + one, 0) / list.length, midX = mean(xs), midY = mean(ys), bare: number[] = [];
  // The same places each time: a number that changed by itself would be no measure.
  let seed = 7;
  const lot = (most: number): number => { seed = (seed * 48271) % 2147483647; return seed % most; };
  const stamped = new Uint16Array(isGround.length);
  for (let n = 0; n < TRIES && bare.length < PLACES; n += 1) {
    const by1 = SIZES[lot(SIZES.length)]!, x = lot(across), y = lot(down), shape: number[] = [];
    let out = 0, strange = 0;
    for (let i = 0; i < inside.length && out <= 0.1 * inside.length; i += 1) { const u = Math.trunc((xs[i]! - midX) * by1) + x, v = Math.trunc((ys[i]! - midY) * by1) + y, at = v * wide + u; if (u < 0 || v < 0 || u >= across || v >= down) out += 1; else if (stamped[at] !== n + 1) { stamped[at] = n + 1; shape.push(at); if (!isGround[at]) strange += 1; } }
    if (out > 0.1 * inside.length || strange > 0.05 * shape.length) continue;
    const own = new Uint8Array(isGround.length);
    for (const at of shape) for (let v = -PATCH; v <= PATCH; v += 1) for (let u = -PATCH; u <= PATCH; u += 1) { const to = at + v * wide + u; if (to >= 0 && to < own.length) own[to] = 1; }
    if (some.reduce((sum, at) => sum + (own[at] ? 0 : 1), 0) >= PATCH ** 2) bare.push(worstOf(offsOf(colors, ground, shape.filter((at) => isGround[at]), own)));
  }
  if (bare.length < LEAST_PLACES) return null;
  const offs = offsOf(colors, ground, inside, null), most = inside[offs.indexOf(offs.reduce((a, b) => Math.max(a, b)))]!, left = x0 + (most % wide) * by, top = y0 + Math.floor(most / wide) * by;
  const worst = worstOf(offs);
  return { times: worst < SHOWS ? 0 : worst / ([...bare].sort((a, b) => a - b)[Math.floor((bare.length - 1) * 0.9)]! + HAIR), at: [left, top, left + PATCH * by, top + PATCH * by] };
}
