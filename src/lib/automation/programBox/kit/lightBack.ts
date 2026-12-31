/**
 * The soft shadow of a thing that lies outside of its mark. Left standing, it is what one sees when the thing is gone: a gray patch in its
 * shape, and every filling takes its light from there. Its ground is still in the photo, only with less light on it. So it gets that light back
 * and keeps its own grain, boards and threads, and what is filled goes on from clean ground.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { boxOfValue, stepsToValue } from '@/lib/pixelOps/stepsToValue';
import { CLEAR } from './clearGround';
import { nearestSet } from './maskPixels';
import type { Box, Picture } from './pictures';

/** A shadow reaches so many times as far as the thing is thick from its middle, and some pixels; and never past that share of its length. */
const REACH = 1.5, SOME = 12, MOST_REACH = 0.6;
/** Right at its foot a shadow is darker still. Once the wide one has its light back, that is read by itself, over such a share of the way. */
const CLOSE = 0.3;
/** So many cells to that way. */
const CELLS = 24;
/** The outermost pixels beside the mark still show some of the thing. */
const RIM = 3;
/** The rim is read in stretches: one every so many shares of the reach, and each looks so far to both sides. */
const EVERY = 0.2, SIDE = 0.35;
/** Two stretches that show a shadow, so many steps from one that is not sure, say that it lies there as well. */
const BETWEEN = 4;
/** Where a shadow may end, in shares of the reach, and how it falls off: from the rim on, or after a while in which it stays as dark. */
const ENDS = [0.12, 0.18, 0.25, 0.33, 0.42, 0.53, 0.66, 0.8], STAYS = [-0.6, 0, 0.35, 0.7];
/** One that does not end that near was not seen to end: it is the ground that grows darker there, a fold or the shade of something else. Unless a nearer end explains it nearly as well: by less than such a share worse. */
const LAST = 0.7, NEARER = 0.12;
/** A shadow ends to its sides, too: with its light back, the ground along the rim is more even than before. Where it gets less even by more than such a share, and by so much, a wall or a step in the ground behind the thing was taken for one. */
const UNEVENER = 0.03, STEPS = 0.5;
/** Missing light, as steps of a logarithm: less than that is not seen, and more is a thing or a fold. */
const SEEN = 0.004, BLACK = 0.95;
/** It has to explain that much more than a slope of light does, beside its like so much; to stand out so far from the grain; and to lie along so much of the rim: more of it on ground that varies more than that by itself, where veins and boards look like short shadows. */
const CLEARLY = 12, BESIDE = 4, OUT = 3.5, ALONG = [0.08, 0.18] as const, UNEVEN = 0.02;
/** A dark one that stands far out of the grain counts beside another, though a slope of light would do nearly as well: explained so much, so dark, so far out. */
const PLAIN = [0.5, 0.04, 9] as const;
/** One that ends sooner than that is the rim of the thing, that stands out of its mark: it goes with it. */
const SLIVER = 0.2;
/** So much lighter than the ground as a whole, or so many times what it varies, is something else. */
const LIGHTER = 0.08, ABOVE = 4;
/** What is darker than that light may be the shadow, and counts so many times less. */
const DARKER = 2.5;
/** Of the cells of the open ground beside it that share is no lighter than what a place may get. */
const LIGHTEST = 0.8;
/** The colors of a shadow are no farther from gray than that. */
const GRAY = 0.2;
/** A step across two cells that is the edge of something else, and a color so far from the ground's own. */
const HARD = 0.12, OTHER = 0.18;
/** It is one if so large a share of the way is made in those two cells of what is made in so many to each side. */
const JUMP = 0.6, FARTHER = 3;

export interface Round { /** The light that is missing right beside the mark, as a share of the light there. */ readonly missing: number; /** How far the ground varies by itself. */ readonly varies: number; /** The way from the middle of the mark to its rim, in pixels. */ readonly thick: number }

type Plane = Float32Array;
/** The light of each value, as a logarithm; so far above black that a dark pixel does not weigh too much. */
const LOG = Float64Array.from({ length: 256 }, (_, value) => Math.log(value + 2));
/** Least squares with one more unknown for each row; null where the rows do not tell. */
function solved(all: Float64Array[]): Float64Array | null {
  const many = all.length;
  for (let i = 0; i < many; i += 1) {
    let top = i;
    for (let j = i + 1; j < many; j += 1) if (Math.abs(all[j]![i]!) > Math.abs(all[top]![i]!)) top = j;
    const row = all[top]!, first = row[i]!;
    all[top] = all[i]!; all[i] = row;
    if (Math.abs(first) < 1e-9) return null;
    for (let j = 0; j < many; j += 1) if (j !== i) { const other = all[j]!, by = other[i]! / first; for (let k = i; k <= many; k += 1) other[k]! -= by * row[k]!; }
  }
  const out = new Float64Array(many);
  for (let i = 0; i < many; i += 1) out[i] = all[i]![many]! / all[i]![i]!;
  return out;
}
/** What is left of a shadow at a share of its way: 1 at the rim, 0 at its end. */
const fall = (at: number, stays: number): number => { if (at >= 1) return 0; if (stays < 0) return (1 - at) ** 2; const u = Math.max(0, (at - stays) / (1 - stays)); return 1 - u * u * (3 - 2 * u); };

interface Stretch { readonly x: number; readonly y: number; /** Missing light at the rim; 0 where there is no shadow. */ dark: number; /** What it would be, were it one, where the stretch by itself is not sure. */ readonly maybe: number; readonly end: number; readonly stays: number; readonly tint: readonly number[]; readonly gain: number; /** The light of the open ground beside it: no place gets lighter than that. */ readonly most: number }

/** Left, top, right, bottom. */
type Bounds = readonly [number, number, number, number];
/** Gives the ground beside the hole its light back: changes `image`, and `roles` where a sliver of the thing stands out of its mark. `roles` as of a filling. Null where too little ground is to be seen. */
export function lightRound(image: Pixels, roles: Uint8Array): Round | null {
  const box = boxOfValue(roles, FILL_HOLE, image.width);
  return box && givenBack(image, roles, box, reachOf(roles, image.width, image.height, box));
}
/** The photo with the shadow given its light back that lies beside what goes; the same photo where there is none. Nothing of what stays changes. All that goes lies in `place`; only that and the ground around it is read, for a photo may be far larger. */
export function withoutShade(photo: Picture, place: Box, isGoing: (p: number) => boolean, isStaying: (p: number) => boolean): Picture {
  const placeWide = Math.max(0, place.right - place.left), placeHigh = Math.max(0, place.bottom - place.top), goes = new Uint8Array(placeWide * placeHigh);
  for (let y = 0, q = 0; y < placeHigh; y += 1) for (let x = 0, p = (y + place.top) * photo.width + place.left; x < placeWide; x += 1, p += 1, q += 1) if (isGoing(p)) goes[q] = FILL_HOLE;
  const box = boxOfValue(goes, FILL_HOLE, placeWide);
  if (!box) return photo;
  // No more of the photo is copied than a shadow of this thing can reach, and its last cell whole.
  const way = reachOf(goes, placeWide, placeHigh, box), { reach } = way, most = Math.ceil(MOST_REACH * Math.max(placeWide, placeHigh)) + SOME * 2, by = cellOf(reach), room = reach + by, left = Math.max(0, place.left - most, place.left + box[0] - room), top = Math.max(0, place.top - most, place.top + box[1] - room), width = Math.min(photo.width, place.right + most, place.left + box[2] + room + by) - left, height = Math.min(photo.height, place.bottom + most, place.top + box[3] + room + by) - top, data = new Uint8ClampedArray(width * height * 4), roles = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const from = (y + top) * photo.width + left, v = y + top - place.top, u = left - place.left;
    data.set(photo.data.subarray(from * 4, (from + width) * 4), y * width * 4);
    for (let x = 0; x < width; x += 1) roles[y * width + x] = v >= 0 && v < placeHigh && x + u >= 0 && x + u < placeWide && goes[v * placeWide + x + u] ? FILL_HOLE : photo.data[(from + x) * 4 + 3]! < CLEAR || isStaying(from + x) ? FILL_IGNORED : FILL_KNOWN;
  }
  const x0 = place.left - left, y0 = place.top - top;
  if (!givenBack({ width, height, data }, roles, [box[0] + x0, box[1] + y0, box[2] + x0, box[3] + y0], way)?.missing) return photo;
  const now = { ...photo, data: photo.data.slice() };
  for (let y = 0; y < height; y += 1) now.data.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + top) * photo.width + left) * 4);
  return now;
}
interface Way { readonly reach: number; /** From the middle of the thing to its rim. */ readonly thick: number }
/** First the wide shadow, then what is left right at its foot. */
function givenBack(image: Pixels, roles: Uint8Array, box: Bounds, { reach, thick }: Way): Round | null {
  const wide = around(image, roles, box, reach), foot = wide?.missing ? around(image, roles, box, Math.max(SOME, Math.round(CLOSE * reach))) : null;
  return wide && { missing: Math.max(wide.missing, foot?.missing ?? 0), varies: wide.varies, thick };
}
/** How far a shadow of the thing in the hole may reach. */
function reachOf(roles: Uint8Array, width: number, height: number, [left, top, right, bottom]: Bounds): Way {
  // How thick the thing is: the way from its middle to its rim.
  const l = Math.max(0, left - 1), t = Math.max(0, top - 1), wide = Math.min(width, right + 1) - l, high = Math.min(height, bottom + 1) - t, open = new Uint8Array(wide * high);
  for (let y = 0, q = 0; y < high; y += 1) for (let x = 0, p = (y + t) * width + l; x < wide; x += 1, p += 1, q += 1) open[q] = roles[p] === FILL_HOLE ? 0 : 1;
  const steps = stepsToValue(open, 1, wide, high, Math.min(60_000, Math.max(width, height)));
  let thick = 0;
  for (let q = 0; q < steps.length; q += 1) if (steps[q]! > thick) thick = steps[q]!;
  return { thick, reach: Math.min(Math.round(REACH * thick) + SOME, Math.max(SOME, Math.round(MOST_REACH * Math.max(right - left, bottom - top)))) };
}
/** So many pixels to a cell. */
const cellOf = (reach: number): number => Math.max(1, Math.round(reach / CELLS));
/** The falls that are tried, one after the other: where it ends, and how long it stays. */
const FALLS = ENDS.flatMap((end) => STAYS.map((stays) => ({ end, stays })));
/** The cells beside one stretch of the rim, how much each counts, and the light that is laid through them: a slope, with or without a shadow of one fall on it. */
class Beside {
  readonly sure: Float64Array; readonly #across: Float64Array; readonly #down: Float64Array; readonly #far: Float64Array;
  readonly #rows = [0, 1, 2, 3, 4].map(() => new Float64Array(6)); readonly #sums = new Float64Array(9); total = 0;
  constructor(far: Float64Array, across: Float64Array, down: Float64Array, weights: Float64Array) { this.#far = far; this.#across = across; this.#down = down; this.sure = weights.slice(); }
  /** To be called when `sure` has changed. */
  weigh(): void {
    const w = this.sure, b1 = this.#far, b2 = this.#across, b3 = this.#down;
    let total = 0, s1 = 0, s2 = 0, s3 = 0, s11 = 0, s12 = 0, s13 = 0, s22 = 0, s23 = 0, s33 = 0;
    for (let n = 0; n < w.length; n += 1) { const a = w[n]!, one = b1[n]!, two = b2[n]!, three = b3[n]!, p = a * one, q = a * two, r = a * three; total += a; s1 += p; s2 += q; s3 += r; s11 += p * one; s12 += p * two; s13 += p * three; s22 += q * two; s23 += q * three; s33 += r * three; }
    this.total = total; this.#sums.set([s1, s2, s3, s11, s12, s13, s22, s23, s33]);
  }
  fit(values: Float64Array, g: Float64Array | null): Float64Array | null {
    const w = this.sure, b1 = this.#far, b2 = this.#across, b3 = this.#down, [s1, s2, s3, s11, s12, s13, s22, s23, s33] = this.#sums as unknown as readonly [number, number, number, number, number, number, number, number, number], end = g ? 5 : 4, ridge = this.total * 2e-3;
    let r0 = 0, r1 = 0, r2 = 0, r3 = 0, r4 = 0, g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0;
    if (g) for (let n = 0; n < w.length; n += 1) { const a = w[n]!, b = a * g[n]!, value = values[n]!, one = b1[n]!, two = b2[n]!, three = b3[n]!, c = a * value; r0 += c; r1 += c * one; r2 += c * two; r3 += c * three; r4 += c * g[n]!; g0 += b; g1 += b * one; g2 += b * two; g3 += b * three; g4 += b * g[n]!; }
    else for (let n = 0; n < w.length; n += 1) { const c = w[n]! * values[n]!; r0 += c; r1 += c * b1[n]!; r2 += c * b2[n]!; r3 += c * b3[n]!; }
    const all = this.#rows.slice(0, end), put = (row: Float64Array, a: number, b: number, c: number, d: number, e: number, right: number): void => { row[0] = a; row[1] = b; row[2] = c; row[3] = d; row[4] = e; row[end] = right; };
    // Only as much slope as the ground shows.
    put(all[0]!, this.total, s1, s2, s3, g0, r0); put(all[1]!, s1, s11 + ridge, s12, s13, g1, r1); put(all[2]!, s2, s12, s22 + ridge, s23, g2, r2); put(all[3]!, s3, s13, s23, s33 + ridge, g3, r3);
    if (g) put(all[4]!, g0, g1, g2, g3, g4, r4);
    return solved(all);
  }
  /** What the light laid through them leaves over, in `off` for each cell; as a whole in the answer. */
  over(values: Float64Array, g: Float64Array | null, by: Float64Array, off: Float64Array | null): number {
    const w = this.sure, b1 = this.#far, b2 = this.#across, b3 = this.#down, y0 = by[0]!, y1 = by[1]!, y2 = by[2]!, y3 = by[3]!, y4 = g ? by[4]! : 0;
    let rest = 0;
    for (let n = 0; n < w.length; n += 1) { const one = values[n]! - y0 - y1 * b1[n]! - y2 * b2[n]! - y3 * b3[n]! - (g ? y4 * g[n]! : 0); rest += w[n]! * one * one; if (off) off[n] = one; }
    return rest;
  }
}
/** Points in squares of `by`: for a place the numbers of all that may lie so near to it, in their own order. */
function nearIn(xs: ArrayLike<number>, ys: ArrayLike<number>, by: number): (x: number, y: number) => readonly number[] {
  const squares = new Map<string, number[]>(), told = new Map<string, readonly number[]>(), size = Math.max(1, Math.ceil(by));
  for (let n = 0; n < xs.length; n += 1) { const key = `${Math.floor(xs[n]! / size)} ${Math.floor(ys[n]! / size)}`, all = squares.get(key); if (all) all.push(n); else squares.set(key, [n]); }
  return (x, y) => {
    const i = Math.floor(x / size), j = Math.floor(y / size), key = `${i} ${j}`, has = told.get(key);
    if (has) return has;
    const all: number[] = [];
    for (let v = j - 1; v <= j + 1; v += 1) for (let u = i - 1; u <= i + 1; u += 1) all.push(...squares.get(`${u} ${v}`) ?? []);
    all.sort((a, b) => a - b); told.set(key, all);
    return all;
  };
}
const middleOf = (all: Float64Array): number => all.sort()[all.length >> 1] ?? 0;

function around({ data, height, width }: Pixels, roles: Uint8Array, [left, top, right, bottom]: Bounds, reach: number): Omit<Round, 'thick'> | null {
  const by = cellOf(reach), l = Math.max(0, left - reach - by), t = Math.max(0, top - reach - by), wide = Math.ceil((Math.min(width, right + reach + by) - l) / by), high = Math.ceil((Math.min(height, bottom + reach + by) - t) / by), size = wide * high, long = reach / by, endX = Math.min(width, l + wide * by), endY = Math.min(height, t + high * by), across = endX - l, own = new Uint8Array(across * (endY - t));
  for (let y = t; y < endY; y += 1) own.set(roles.subarray(y * width + l, y * width + endX), (y - t) * across);
  const out = stepsToValue(own, FILL_HOLE, across, endY - t, RIM + 1);
  const light = new Float32Array(size * 3), count = new Uint32Array(size), hole = new Uint8Array(size), open = new Uint8Array(size);
  for (let y = t; y < endY; y += 1) {
    const first = Math.floor((y - t) / by) * wide;
    for (let x = l, p = y * width + l, o = (y - t) * across, q = first, n = 0; x < endX; x += 1, p += 1, o += 1) {
      const role = roles[p];
      if (role === FILL_HOLE) hole[q] = 1; else if (role === FILL_KNOWN && out[o]! > RIM) { const to = q * 3, from = p * 4; count[q]! += 1; light[to]! += LOG[data[from]!]!; light[to + 1]! += LOG[data[from + 1]!]!; light[to + 2]! += LOG[data[from + 2]!]!; }
      n += 1; if (n === by) { n = 0; q += 1; }
    }
  }
  for (let q = 0; q < size; q += 1) if (!hole[q] && count[q]! >= by * by * 0.3) { open[q] = 1; for (let c = 0; c < 3; c += 1) light[q * 3 + c]! /= count[q]!; }
  const calm = evened(light, open, wide, high), nearest = nearestSet(hole, { width: wide, height: high }), far = new Float32Array(size), beside = (q: number): readonly number[] => { const x = q % wide, all: number[] = []; if (x) all.push(q - 1); if (x < wide - 1) all.push(q + 1); if (q >= wide) all.push(q - wide); if (q + wide < size) all.push(q + wide); return all; };
  // How far each cell lies from the mark, squared; and which cell of the mark is its nearest.
  for (let q = 0; q < size; q += 1) far[q] = nearest.far(q);
  const footX = (q: number): number => q % wide + nearest.dx[q]!, footY = (q: number): number => Math.floor(q / wide) + nearest.dy[q]!;
  // The ground is what one gets to from the mark over no edge, and of its color: a box beside the thing is none.
  const tints = [0, 1].map((c) => { const all: number[] = []; for (let q = 0; q < size; q += 3) if (open[q]) all.push(calm[q * 3 + c]! - calm[q * 3 + c + 1]!); return middleOf(Float64Array.from(all)); }) as [number, number];
  const onward = (q: number, step: number): number => { let at = q; for (let n = 0; n < FARTHER; n += 1) { const next = at + step, x = next % wide; if (next < 0 || next >= size || !open[next] || Math.abs(x - at % wide) > 1) break; at = next; } return at; };
  // An edge is a jump between two sides that are calm; a deep shadow goes on getting lighter.
  const jumps = (q: number, a: number, b: number, step: number): boolean => { if (!open[a] || !open[b]) return false; for (let c = 0; c < 3; c += 1) { const by = Math.abs(calm[a * 3 + c]! - calm[b * 3 + c]!); if (by > HARD && by > JUMP * Math.abs(calm[onward(q, -step) * 3 + c]! - calm[onward(q, step) * 3 + c]!)) return true; } return false; };
  const isHard = (q: number): boolean => { const x = q % wide; return jumps(q, x ? q - 1 : q, x < wide - 1 ? q + 1 : q, 1) || jumps(q, q >= wide ? q - wide : q, q + wide < size ? q + wide : q, wide); };
  // And nothing lighter than it: a white vase beside the thing would make its gray wall a shadow.
  const usual = surfaceOf(calm, open, wide, high), isGround = (q: number): boolean => open[q] === 1 && usual.over(q) < 1 && Math.abs(calm[q * 3]! - calm[q * 3 + 1]! - tints[0]) < OTHER && Math.abs(calm[q * 3 + 1]! - calm[q * 3 + 2]! - tints[1]) < OTHER && !isHard(q), ground = new Uint8Array(size), reached: number[] = [], rim = (3 + RIM / by) ** 2, other = new Uint8Array(size);
  const reaches = (q: number): void => { if (ground[q] || other[q]) return; if (isGround(q)) { ground[q] = 1; reached.push(q); } else other[q] = 1; };
  for (let q = 0; q < size; q += 1) if (far[q]! <= rim) reaches(q);
  for (let n = 0; n < reached.length; n += 1) { const q = reached[n]!, x = q % wide; if (x) reaches(q - 1); if (x < wide - 1) reaches(q + 1); if (q >= wide) reaches(q - wide); if (q + wide < size) reaches(q + wide); }
  // One stretch of the rim after the other: each takes the cells of the mark so far around it.
  const stretches: Stretch[] = [], varied: number[] = [], cells = Int32Array.from(reached.filter((q) => far[q]! <= long * long)), feetX = Int32Array.from(cells, footX), feetY = Int32Array.from(cells, footY), taken = new Uint8Array(size), every = (long * EVERY) ** 2;
  const cellsNear = nearIn(feetX, feetY, Math.max(3, long * SIDE));
  // Each fall at each way from the mark.
  const ways = Math.floor(long * long) + 1, falls = FALLS.map(({ end, stays }) => Float64Array.from({ length: ways }, (_, d) => fall(Math.sqrt(d) / long / end, stays)));
  for (let n = 0; n < cells.length; n += 1) {
    const x = feetX[n]!, y = feetY[n]!, room = Math.ceil(long * EVERY);
    if (taken[y * wide + x]) continue;
    for (let v = Math.max(0, y - room); v <= Math.min(high - 1, y + room); v += 1) for (let u = Math.max(0, x - room); u <= Math.min(wide - 1, x + room); u += 1) if ((u - x) ** 2 + (v - y) ** 2 < every) taken[v * wide + u] = 1;
    stretches.push(readAt(x, y));
  }
  function readAt(x: number, y: number): Stretch {
    const none: Stretch = { x, y, dark: 0, maybe: 0, end: 1, stays: 0, tint: [1, 1, 1], gain: 0, most: 0 }, side = Math.max(3, long * SIDE), most = side * side, own: number[] = [], share: number[] = [];
    for (const n of cellsNear(x, y)) { const u = feetX[n]! - x, v = feetY[n]! - y, off = u * u + v * v; if (off < most) { own.push(cells[n]!); share.push((1 - off / most) ** 2); } }
    const many = own.length;
    if (many < 60) return none;
    const numbers = (of: (n: number) => number): Float64Array => { const all = new Float64Array(many); for (let n = 0; n < many; n += 1) all[n] = of(n); return all; };
    const weights = Float64Array.from(share), way = Int32Array.from(numbers((n) => far[own[n]!]!)), mean = numbers((n) => lightIn(light, own[n]!)), at = new Beside(numbers((n) => Math.sqrt(way[n]!) / long), numbers((n) => (own[n]! % wide - x) / long), numbers((n) => (Math.floor(own[n]! / wide) - y) / long), weights), { sure } = at, fallen = falls.map((one) => { const all = new Float64Array(many); for (let n = 0; n < many; n += 1) all[n] = one[way[n]!]!; return all; }), off = new Float64Array(many);
    let best = -1, bestLeft = 0, bestBy: Float64Array | null = null, flatLeft = 0;
    at.weigh();
    if (!at.fit(mean, null)) return none;
    for (let round = 0; round < 2; round += 1) {
      best = -1;
      for (let n = 0; n < FALLS.length; n += 1) { const one = at.fit(mean, fallen[n]!); if (!one || !(one[4]! < 0)) continue; const rest = at.over(mean, fallen[n]!, one, null); if (best < 0 || rest < bestLeft * (FALLS[n]!.end > LAST ? 1 - NEARER : 1)) { best = n; bestLeft = rest; bestBy = one; } }
      if (best < 0) return none;
      // What stands out of both is a mark in the ground, and tells nothing.
      at.over(mean, fallen[best]!, bestBy!, off);
      const usual = 1.5 * middleOf(Float64Array.from(off, Math.abs)) + 1e-4;
      for (let n = 0; n < many; n += 1) sure[n] = weights[n]! / (1 + (off[n]! / usual / 2) ** 2);
      at.weigh();
      const flat = at.fit(mean, null);
      if (!flat) return none;
      flatLeft = at.over(mean, null, flat, null);
    }
    const { end, stays } = FALLS[best]!, { total } = at, dark = -bestBy![4]!, gain = (flatLeft - bestLeft) / Math.max(1e-9, bestLeft) * total / 9, grain = Math.sqrt(bestLeft / total);
    varied.push(grain);
    if (dark < SEEN || dark > BLACK || end > LAST) return none;
    const isSure = (gain >= BESIDE || (gain > PLAIN[0] && dark > PLAIN[1] && dark > PLAIN[2] * grain)) && dark >= OUT * grain;
    const own3 = [0, 1, 2].map((c) => -(at.fit(numbers((n) => light[own[n]! * 3 + c]!), fallen[best]!)?.[4] ?? -dark));
    const past = Float64Array.from(own.filter((_, n) => Math.sqrt(way[n]!) / long >= end * 0.9), (q) => lightIn(calm, q)).sort();
    if (past.length < 10) return none;
    return { x, y, dark: isSure ? dark : 0, maybe: dark, end, stays, tint: own3.map((one) => one / dark), gain, most: past[Math.floor(past.length * LIGHTEST)]! };
  }
  const varies = varied.sort((a, b) => a - b)[varied.length >> 1] ?? 0, next = (long * EVERY * 2.2) ** 2, isBeside = (a: Stretch, b: Stretch): boolean => a !== b && b.dark > 0 && (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < next;
  // A faint one counts beside a clear one, and none by itself.
  const sureOnes = new Set(stretches.filter((one) => one.gain >= CLEARLY && stretches.some((other) => isBeside(one, other))));
  for (const other of sureOnes) for (const one of stretches) if (one.dark > 0 && isBeside(one, other)) sureOnes.add(one);
  for (const one of stretches) if (!sureOnes.has(one)) one.dark = 0;
  const found = stretches.filter((one) => sureOnes.has(one));
  if (!stretches.length) return null;
  if (found.length < Math.max(2, stretches.length * (varies > UNEVEN ? ALONG[1] : ALONG[0]))) return { missing: 0, varies };
  // Now that there is a shadow, a stretch between two that show it has it, too: as dark as it looks there, and no darker than they are.
  for (const one of stretches.filter(({ dark, maybe }) => !dark && maybe)) { const beside = [...sureOnes].filter((other) => Math.hypot(one.x - other.x, one.y - other.y) < long * EVERY * BETWEEN); if (beside.length > 1) { one.dark = Math.min(one.maybe, Math.max(...beside.map(({ dark }) => dark))); found.push(one); } }
  const all = found.reduce((sum, { dark }) => sum + dark, 0), tint = [0, 1, 2].map((c) => Math.min(1 + GRAY, Math.max(1 - GRAY, found.reduce((sum, one) => sum + one.tint[c]! * one.dark, 0) / all))) as [number, number, number];
  const slivers = found.filter(({ end }) => end < SLIVER).map((one) => ({ ...one }));
  for (const one of found) if (one.end < SLIVER) one.dark = 0;
  // Between the stretches it changes slowly. Past `none` a stretch tells nothing.
  const back = new Float32Array(size), near2 = (long * EVERY * 1.2) ** 2, none = near2 * 9.22, stretchesNear = nearIn(stretches.map(({ x }) => x), stretches.map(({ y }) => y), Math.sqrt(none));
  const give = (): void => {
   let lastX = -1, lastY = -1, those: readonly number[] = [];
   for (let q = 0; q < size; q += 1) {
    back[q] = 0;
    if (!ground[q] || far[q]! >= long * long) continue;
    const d = Math.sqrt(far[q]!) / long, x = footX(q), y = footY(q);
    if (x !== lastX || y !== lastY) { those = stretchesNear(x, y); lastX = x; lastY = y; }
    let sum = 0, share = 0, most = 0, lit = 0;
    for (const n of those) { const one = stretches[n]!, off = (one.x - x) ** 2 + (one.y - y) ** 2; if (off > none) continue; const w = Math.exp(-off / near2); if (w < 1e-4) continue; share += w; if (one.dark) { sum += w * one.dark * fall(d / one.end, one.stays); most += w * one.most; lit += w; } }
    if (lit) back[q] = Math.min(sum / share, Math.max(0, most / lit - lightIn(calm, q)), Math.max(0, usual.room(q)));
   }
  };
  give();
  const wrong = unevened();
  if (wrong.length) { for (const one of wrong) one.dark = 0; if (!stretches.some(({ dark }) => dark)) return { missing: 0, varies }; give(); }
  /** The stretches that hang together and with whose light the ground beside them is less even along the rim. */
  function unevened(): Stretch[] {
    const groups: Stretch[][] = [], groupOf = new Map<Stretch, number>(), was: number[] = [], now: number[] = [];
    for (const first of found) if (first.dark && !groupOf.has(first)) { const all = [first]; groupOf.set(first, groups.length); for (const one of all) for (const other of found) if (!groupOf.has(other) && isBeside(one, other)) { groupOf.set(other, groups.length); all.push(other); } groups.push(all); was.push(0); now.push(0); }
    const dark = [...groupOf.keys()], asked = new Map<number, number>(), groupAt = (q: number): number => {
      const x = footX(q), y = footY(q), key = y * wide + x, has = asked.get(key);
      if (has !== undefined) return has;
      let best = -1, least = (long * EVERY * 4) ** 2;
      for (const one of dark) { const off = (one.x - x) ** 2 + (one.y - y) ** 2; if (off < least) { least = off; best = groupOf.get(one)!; } }
      asked.set(key, best);
      return best;
    };
    for (let q = 0; q < size; q += 1) {
      if (!ground[q] || !far[q] || far[q]! >= long * long) continue;
      const group = groupAt(q), across = nearest.dx[q]! ** 2 / far[q]!;
      if (group >= 0) for (const [to, share] of [[q + 1, 1 - across], [q + wide, across]] as const) if (to < size && ground[to]) { const step = lightIn(calm, to) - lightIn(calm, q); was[group]! += share * Math.abs(step); now[group]! += share * Math.abs(step + back[to]! - back[q]!); }
    }
    return groups.filter((_, n) => now[n]! > was[n]! * (1 + UNEVENER) && now[n]! > was[n]! + STEPS).flat();
  }
  // The outermost cells beside the mark show some of the thing: they get what the ground beside them gets.
  let waiting: number[] = [];
  const known = ground.slice();
  for (let q = 0; q < size; q += 1) if (!known[q] && far[q]! <= rim) waiting.push(q);
  for (let round = 0; round < Math.ceil(RIM / by) + 2; round += 1) {
    const done: number[] = [];
    waiting = waiting.filter((q) => { const some = beside(q).filter((p) => known[p]); if (!some.length) return true; back[q] = some.reduce((sum, p) => sum + back[p]!, 0) / some.length; done.push(q); return false; });
    for (const q of done) known[q] = 1;
  }
  const isSliver = new Uint8Array(size), aside = (long * EVERY * 0.6) ** 2;
  if (slivers.length) for (let q = 0; q < size; q += 1) { const d = Math.sqrt(far[q]!) / long; if (d < SLIVER) { const x = footX(q), y = footY(q); if (slivers.some((one) => d <= one.end && (one.x - x) ** 2 + (one.y - y) ** 2 < aside)) isSliver[q] = 1; } }
  for (let y = t; y < endY; y += 1) {
    const v = (y - t + 0.5) / by - 0.5, j = Math.floor(v), b = v - j, over = Math.max(0, j) * wide, under = Math.min(high - 1, j + 1) * wide, first = Math.floor((y - t) / by) * wide;
    for (let x = l, p = y * width + l, n = 0, q = first; x < endX; x += 1, p += 1) {
      const cell = q;
      n += 1; if (n === by) { n = 0; q += 1; }
      if (roles[p] !== FILL_KNOWN) continue;
      if (isSliver[cell]) { roles[p] = FILL_HOLE; continue; }
      const u = (x - l + 0.5) / by - 0.5, i = Math.floor(u), i0 = i < 0 ? 0 : i, i1 = i + 1 < wide ? i + 1 : wide - 1, lt = back[over + i0]!, rt = back[over + i1]!, lb = back[under + i0]!, rb = back[under + i1]!;
      if (lt === 0 && rt === 0 && lb === 0 && rb === 0) continue;
      const a = u - i, more = (lt * (1 - a) + rt * a) * (1 - b) + (lb * (1 - a) + rb * a) * b;
      if (more > 0.001) for (let c = 0; c < 3; c += 1) data[p * 4 + c] = Math.round((data[p * 4 + c]! + 2) * Math.exp(more * tint[c]!) - 2);
    }
  }
  return { missing: 1 - Math.exp(-all / stretches.length), varies };
}

const lightIn = (of: Plane, q: number): number => (of[q * 3]! + of[q * 3 + 1]! + of[q * 3 + 2]!) / 3;
/** One smooth light through most of what is open; what is darker than it counts `darker` times less. `over`: how far a cell lies above it, 1 where it is no ground any more. `room`: how much lighter it may get. */
export function surfaceOf(calm: Plane, open: Uint8Array, wide: number, high: number, darker = DARKER): { readonly over: (q: number) => number; readonly room: (q: number) => number; /** Lighter or darker than it, as a step of a logarithm. */ readonly off: (q: number) => number; readonly spread: number } {
  const some: number[] = [], every = Math.max(1, Math.floor(open.length / 4000)), all = Array.from({ length: 6 }, () => new Float64Array(7));
  for (let q = 0; q < open.length; q += every) if (open[q]) some.push(q);
  const many = some.length, lights = Float64Array.from(some, (q) => lightIn(calm, q)), offs = new Float64Array(many), rows = new Float64Array(many * 6);
  some.forEach((q, n) => { const x = (q % wide) / wide * 2 - 1, y = Math.floor(q / wide) / high * 2 - 1; rows.set([1, x, y, x * x, y * y, x * y], n * 6); });
  let by = new Float64Array(6), spread = 1;
  for (let round = 0; round < 10; round += 1) {
    for (const row of all) row.fill(0);
    for (let n = 0; n < many; n += 1) {
      const off = offs[n]!, w = round ? 1 / (1 + (off * (off < 0 ? darker : 1) / spread / 1.5) ** 2) ** 2 : 1, from = n * 6;
      for (let i = 0; i < 6; i += 1) { const row = all[i]!, one = w * rows[from + i]!; for (let j = 0; j < 6; j += 1) row[j]! += one * rows[from + j]!; row[6]! += one * lights[n]!; }
    }
    for (let i = 1; i < 6; i += 1) all[i]![i]! += many * 1e-3;
    const found = solved(all);
    if (!found) return { over: () => 0, room: () => Infinity, off: () => 0, spread: Infinity };
    by = found as Float64Array<ArrayBuffer>;
    for (let n = 0; n < many; n += 1) { const from = n * 6; offs[n] = lights[n]! - (by[0]! + rows[from + 1]! * by[1]! + rows[from + 2]! * by[2]! + rows[from + 3]! * by[3]! + rows[from + 4]! * by[4]! + rows[from + 5]! * by[5]!); }
    spread = 1.5 * middleOf(Float64Array.from(offs, Math.abs)) + 1e-3;
  }
  const at = (q: number): number => { const x = (q % wide) / wide * 2 - 1, y = Math.floor(q / wide) / high * 2 - 1; return by[0]! + x * by[1]! + y * by[2]! + x * x * by[3]! + y * y * by[4]! + x * y * by[5]!; };
  return { over: (q) => (lightIn(calm, q) - at(q)) / Math.max(LIGHTER, ABOVE * spread), room: (q) => at(q) + 2 * spread - lightIn(calm, q), off: (q) => lightIn(calm, q) - at(q), spread };
}

/** The mean of what is known right around each cell. */
function evened(from: Plane, open: Uint8Array, wide: number, high: number): Plane {
  const out = new Float32Array(from.length);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const q = y * wide + x;
    if (!open[q]) continue;
    let count = 0, r = 0, g = 0, b = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(high - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(wide - 1, x + 1); u += 1) { const p = v * wide + u; if (open[p]) { count += 1; r += from[p * 3]!; g += from[p * 3 + 1]!; b += from[p * 3 + 2]!; } }
    out[q * 3] = r / count; out[q * 3 + 1] = g / count; out[q * 3 + 2] = b / count;
  }
  return out;
}
