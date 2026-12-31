/**
 * The soft shadow of a thing that lies outside of its mark. Left standing, it is what one sees when the thing is gone: a gray patch in its
 * shape, and every filling takes its light from there. Its ground is still in the photo, only with less light on it. So it gets that light back
 * and keeps its own grain, boards and threads, and what is filled goes on from clean ground.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN } from '@/lib/fill/fillRoles';
import { stepsTo } from '@/lib/pixelOps/stepsTo';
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
/** Least squares with one more unknown for each row; null where the rows do not tell. */
function solved(all: Float64Array[]): Float64Array | null {
  const many = all.length;
  for (let i = 0; i < many; i += 1) {
    let top = i;
    for (let j = i + 1; j < many; j += 1) if (Math.abs(all[j]![i]!) > Math.abs(all[top]![i]!)) top = j;
    [all[i], all[top]] = [all[top]!, all[i]!];
    if (Math.abs(all[i]![i]!) < 1e-9) return null;
    for (let j = 0; j < many; j += 1) if (j !== i) { const by = all[j]![i]! / all[i]![i]!; for (let k = i; k <= many; k += 1) all[j]![k]! -= by * all[i]![k]!; }
  }
  return Float64Array.from(all, (row, i) => row[many]! / row[i]!);
}
/** What is left of a shadow at a share of its way: 1 at the rim, 0 at its end. */
const fall = (at: number, stays: number): number => { if (at >= 1) return 0; if (stays < 0) return (1 - at) ** 2; const u = Math.max(0, (at - stays) / (1 - stays)); return 1 - u * u * (3 - 2 * u); };

interface Stretch { readonly x: number; readonly y: number; /** Missing light at the rim; 0 where there is no shadow. */ dark: number; /** What it would be, were it one, where the stretch by itself is not sure. */ readonly maybe: number; readonly end: number; readonly stays: number; readonly tint: readonly number[]; readonly gain: number; /** The light of the open ground beside it: no place gets lighter than that. */ readonly most: number }

/** Gives the ground beside the hole its light back: changes `image`, and `roles` where a sliver of the thing stands out of its mark. `roles` as of a filling. Null where too little ground is to be seen. */
export function lightRound(image: Pixels, roles: Uint8Array): Round | null {
  const { height, width } = image;
  let left = width, top = height, right = 0, bottom = 0;
  for (let p = 0; p < roles.length; p += 1) if (roles[p] === FILL_HOLE) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  if (right <= left) return null;
  // Only what lies around the hole is read: a photo may be far larger.
  const room = Math.ceil(MOST_REACH * Math.max(right - left, bottom - top)) + SOME * 2, x0 = Math.max(0, left - room), y0 = Math.max(0, top - room), wide = Math.min(width, right + room) - x0, high = Math.min(height, bottom + room) - y0, part = new Uint8ClampedArray(wide * high * 4), own = new Uint8Array(wide * high);
  for (let y = 0; y < high; y += 1) { const from = (y + y0) * width + x0; part.set(image.data.subarray(from * 4, (from + wide) * 4), y * wide * 4); own.set(roles.subarray(from, from + wide), y * wide); }
  const at = [left - x0, top - y0, right - x0, bottom - y0] as const, wideOne = around({ width: wide, height: high, data: part }, own, at, 1), foot = wideOne?.missing ? around({ width: wide, height: high, data: part }, own, at, CLOSE) : null;
  const told = wideOne && { ...wideOne, missing: Math.max(wideOne.missing, foot?.missing ?? 0) };
  if (told?.missing) for (let y = 0; y < high; y += 1) { const to = (y + y0) * width + x0; image.data.set(part.subarray(y * wide * 4, (y + 1) * wide * 4), to * 4); roles.set(own.subarray(y * wide, (y + 1) * wide), to); }
  return told;
}
/** The photo with the shadow given its light back that lies beside what goes; the same photo where there is none. Nothing of what stays changes. All that goes lies in `place`; only that and the ground around it is read, for a photo may be far larger. */
export function withoutShade(photo: Picture, place: Box, isGoing: (p: number) => boolean, isStaying: (p: number) => boolean): Picture {
  const room = Math.ceil(MOST_REACH * Math.max(place.right - place.left, place.bottom - place.top)) + SOME * 2, left = Math.max(0, place.left - room), top = Math.max(0, place.top - room), width = Math.min(photo.width, place.right + room) - left, height = Math.min(photo.height, place.bottom + room) - top, data = new Uint8ClampedArray(width * height * 4), roles = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const from = (y + top) * photo.width + left;
    data.set(photo.data.subarray(from * 4, (from + width) * 4), y * width * 4);
    for (let x = 0; x < width; x += 1) roles[y * width + x] = isGoing(from + x) ? FILL_HOLE : isStaying(from + x) || photo.data[(from + x) * 4 + 3]! < CLEAR ? FILL_IGNORED : FILL_KNOWN;
  }
  if (!lightRound({ width, height, data }, roles)?.missing) return photo;
  const now = { ...photo, data: photo.data.slice() };
  for (let y = 0; y < height; y += 1) now.data.set(data.subarray(y * width * 4, (y + 1) * width * 4), ((y + top) * photo.width + left) * 4);
  return now;
}
function around({ data, height, width }: Pixels, roles: Uint8Array, [left, top, right, bottom]: readonly [number, number, number, number], share: number): Round | null {
  // How thick the thing is: the way from its middle to its rim.
  const deep = stepsTo((p) => roles[p] !== FILL_HOLE, width, height, Math.min(60_000, Math.max(width, height))), thick = deep.reduce((most, one) => Math.max(most, one), 0), reach = Math.max(SOME, Math.round(share * Math.min(Math.round(REACH * thick) + SOME, Math.max(SOME, Math.round(MOST_REACH * Math.max(right - left, bottom - top))))));
  const by = Math.max(1, Math.round(reach / CELLS)), l = Math.max(0, left - reach - by), t = Math.max(0, top - reach - by), wide = Math.ceil((Math.min(width, right + reach + by) - l) / by), high = Math.ceil((Math.min(height, bottom + reach + by) - t) / by), size = wide * high, far = stepsTo((p) => roles[p] === FILL_HOLE, width, height, RIM + 1), long = reach / by;
  const light = new Float32Array(size * 3), count = new Uint32Array(size), hole = new Uint8Array(size), open = new Uint8Array(size);
  for (let y = t; y < Math.min(height, t + high * by); y += 1) for (let x = l; x < Math.min(width, l + wide * by); x += 1) {
    const p = y * width + x, q = Math.floor((y - t) / by) * wide + Math.floor((x - l) / by);
    if (roles[p] === FILL_HOLE) hole[q] = 1; else if (far[p]! > RIM && roles[p] === FILL_KNOWN) { count[q]! += 1; for (let c = 0; c < 3; c += 1) light[q * 3 + c]! += Math.log(data[p * 4 + c]! + 2); }
  }
  for (let q = 0; q < size; q += 1) if (!hole[q] && count[q]! >= by * by * 0.3) { open[q] = 1; for (let c = 0; c < 3; c += 1) light[q * 3 + c]! /= count[q]!; }
  const calm = evened(light, open, wide, high), nearest = nearestSet(hole, { width: wide, height: high }), rim = { ...nearest, far: (q: number): number => Math.sqrt(nearest.far(q)) }, near = (q: number): number[] => { const x = q % wide; return [x ? q - 1 : -1, x < wide - 1 ? q + 1 : -1, q - wide, q + wide].filter((p) => p >= 0 && p < size); };
  // The ground is what one gets to from the mark over no edge, and of its color: a box beside the thing is none.
  const tints = [0, 1].map((c) => { const all: number[] = []; for (let q = 0; q < size; q += 3) if (open[q]) all.push(calm[q * 3 + c]! - calm[q * 3 + c + 1]!); return all.sort((a, b) => a - b)[all.length >> 1] ?? 0; });
  const onward = (q: number, step: number): number => { let at = q; for (let n = 0; n < FARTHER; n += 1) { const next = at + step, x = next % wide; if (next < 0 || next >= size || !open[next] || Math.abs(x - at % wide) > 1) break; at = next; } return at; };
  // An edge is a jump between two sides that are calm; a deep shadow goes on getting lighter.
  const isHard = (q: number): boolean => { const x = q % wide; return [[x ? q - 1 : q, x < wide - 1 ? q + 1 : q, 1], [q >= wide ? q - wide : q, q + wide < size ? q + wide : q, wide]].some(([a, b, step]) => open[a!] && open[b!] && [0, 1, 2].some((c) => { const by = Math.abs(calm[a! * 3 + c]! - calm[b! * 3 + c]!); return by > HARD && by > JUMP * Math.abs(calm[onward(q, -step!) * 3 + c]! - calm[onward(q, step!) * 3 + c]!); })); };
  // And nothing lighter than it: a white vase beside the thing would make its gray wall a shadow.
  const usual = surfaceOf(calm, open, wide, high), isGround = (q: number): boolean => open[q] === 1 && usual.over(q) < 1 && tints.every((tint, c) => Math.abs(calm[q * 3 + c]! - calm[q * 3 + c + 1]! - tint) < OTHER) && !isHard(q), ground = new Uint8Array(size), reached: number[] = [];
  for (let q = 0; q < size; q += 1) if (rim.far(q) <= 3 + RIM / by && isGround(q)) { ground[q] = 1; reached.push(q); }
  for (const q of reached) for (const p of near(q)) if (!ground[p] && isGround(p)) { ground[p] = 1; reached.push(p); }
  // One stretch of the rim after the other.
  const stretches: Stretch[] = [], varied: number[] = [], cells: number[] = reached.filter((q) => rim.far(q) <= long), foot = (q: number): readonly [number, number] => [q % wide + rim.dx[q]!, Math.floor(q / wide) + rim.dy[q]!];
  for (const q of cells) { const [x, y] = foot(q); if (stretches.some((one) => Math.hypot(one.x - x, one.y - y) < long * EVERY)) continue; stretches.push(readAt(x, y)); }
  function readAt(x: number, y: number): Stretch {
    const none: Stretch = { x, y, dark: 0, maybe: 0, end: 1, stays: 0, tint: [1, 1, 1], gain: 0, most: 0 }, side = Math.max(3, long * SIDE), own: number[] = [], weights: number[] = [];
    for (const q of cells) { const [u, v] = foot(q), off = Math.hypot(u - x, v - y) / side; if (off < 1) { own.push(q); weights.push((1 - off * off) ** 2); } }
    if (own.length < 60) return none;
    const mean = own.map((q) => lightIn(light, q)), base = own.map((q) => { const d = rim.far(q) / long; return [1, d, (q % wide - x) / long, (Math.floor(q / wide) - y) / long]; });
    let sure = weights.slice();
    const fit = (values: readonly number[], g: Float64Array | null): { readonly by: Float64Array; readonly left: number; readonly off: Float64Array } | null => {
      const many = g ? 5 : 4, all = Array.from({ length: many }, () => new Float64Array(many + 1));
      own.forEach((_, n) => { const w = sure[n]!, row = base[n]!, at = (i: number): number => (i < 4 ? row[i]! : g![n]!); for (let i = 0; i < many; i += 1) { const wi = w * at(i); for (let j = 0; j < many; j += 1) all[i]![j]! += wi * at(j); all[i]![many]! += wi * values[n]!; } });
      const total = sure.reduce((sum, w) => sum + w, 0);
      // Only as much slope as the ground shows.
      for (let i = 1; i < 4; i += 1) all[i]![i]! += total * 2e-3;
      const by = solved(all);
      if (!by) return null;
      let rest = 0;
      const off = Float64Array.from(own, (_, n) => { const row = base[n]!, one = values[n]! - by[0]! - by[1]! * row[1]! - by[2]! * row[2]! - by[3]! * row[3]! - (g ? by[4]! * g[n]! : 0); rest += sure[n]! * one * one; return one; });
      return { by, left: rest, off };
    };
    let best: { readonly by: Float64Array; readonly left: number; readonly off: Float64Array; readonly end: number; readonly stays: number; readonly g: Float64Array } | null = null, flat = fit(mean, null);
    for (let round = 0; round < 2 && flat; round += 1) {
      best = null;
      for (const end of ENDS) for (const stays of STAYS) { const g = Float64Array.from(own, (q) => fall(rim.far(q) / long / end, stays)), one = fit(mean, g); if (one && one.by[4]! < 0 && (!best || one.left < best.left * (end > LAST ? 1 - NEARER : 1))) best = { ...one, end, stays, g }; }
      if (!best) return none;
      // What stands out of both is a mark in the ground, and tells nothing.
      const usual = 1.5 * [...best.off].map(Math.abs).sort((a, b) => a - b)[own.length >> 1]! + 1e-4, off = best.off;
      sure = weights.map((w, n) => w / (1 + (off[n]! / usual / 2) ** 2));
      flat = fit(mean, null);
    }
    if (!best || !flat) return none;
    const total = sure.reduce((sum, w) => sum + w, 0), dark = -best.by[4]!, gain = (flat.left - best.left) / Math.max(1e-9, best.left) * total / 9;
    varied.push(Math.sqrt(best.left / total));
    if (dark < SEEN || dark > BLACK || best.end > LAST) return none;
    const stands = dark / Math.sqrt(best.left / total), isSure = (gain >= BESIDE || (gain > PLAIN[0] && dark > PLAIN[1] && stands > PLAIN[2])) && stands >= OUT;
    const own3 = [0, 1, 2].map((c) => -(fit(own.map((q) => light[q * 3 + c]!), best!.g)?.by[4] ?? -dark));
    const past = own.filter((q) => rim.far(q) / long >= best!.end * 0.9).map((q) => lightIn(calm, q)).sort((a, b) => a - b);
    if (past.length < 10) return none;
    return { x, y, dark: isSure ? dark : 0, maybe: dark, end: best.end, stays: best.stays, tint: own3.map((one) => one / dark), gain, most: past[Math.floor(past.length * LIGHTEST)]! };
  }
  const varies = varied.sort((a, b) => a - b)[varied.length >> 1] ?? 0, isBeside = (a: Stretch, b: Stretch): boolean => a !== b && b.dark > 0 && Math.hypot(a.x - b.x, a.y - b.y) < long * EVERY * 2.2;
  // A faint one counts beside a clear one, and none by itself.
  let sureOnes = stretches.filter((one) => one.gain >= CLEARLY && stretches.some((other) => isBeside(one, other)));
  for (let many = -1; many !== sureOnes.length;) { many = sureOnes.length; sureOnes = stretches.filter((one) => one.dark > 0 && (sureOnes.includes(one) || sureOnes.some((other) => isBeside(one, other)))); }
  for (const one of stretches) if (!sureOnes.includes(one)) one.dark = 0;
  const found = [...sureOnes];
  if (!stretches.length) return null;
  if (found.length < Math.max(2, stretches.length * (varies > UNEVEN ? ALONG[1] : ALONG[0]))) return { missing: 0, varies, thick };
  // Now that there is a shadow, a stretch between two that show it has it, too: as dark as it looks there, and no darker than they are.
  for (const one of stretches.filter(({ dark, maybe }) => !dark && maybe)) { const beside = sureOnes.filter((other) => Math.hypot(one.x - other.x, one.y - other.y) < long * EVERY * BETWEEN); if (beside.length > 1) { one.dark = Math.min(one.maybe, Math.max(...beside.map(({ dark }) => dark))); found.push(one); } }
  const all = found.reduce((sum, { dark }) => sum + dark, 0), tint = [0, 1, 2].map((c) => Math.min(1 + GRAY, Math.max(1 - GRAY, found.reduce((sum, one) => sum + one.tint[c]! * one.dark, 0) / all)));
  const slivers = found.filter(({ end }) => end < SLIVER).map((one) => ({ ...one }));
  for (const one of found) if (one.end < SLIVER) one.dark = 0;
  // Between the stretches it changes slowly.
  const back = new Float32Array(size), near2 = (long * EVERY * 1.2) ** 2;
  for (let q = 0; q < size; q += 1) {
    const d = rim.far(q) / long;
    if (!ground[q] || d >= 1) continue;
    const [x, y] = foot(q);
    let sum = 0, share = 0, most = 0, lit = 0;
    for (const one of stretches) { const w = Math.exp(-((one.x - x) ** 2 + (one.y - y) ** 2) / near2); if (w < 1e-4) continue; share += w; if (one.dark) { sum += w * one.dark * fall(d / one.end, one.stays); most += w * one.most; lit += w; } }
    if (lit) back[q] = Math.min(sum / share, Math.max(0, most / lit - lightIn(calm, q)), Math.max(0, usual.room(q)));
  }
  // The outermost cells beside the mark show some of the thing: they get what the ground beside them gets.
  let known = ground;
  for (let round = 0; round < Math.ceil(RIM / by) + 2; round += 1) { const next = known.slice(); for (let q = 0; q < size; q += 1) if (!known[q] && rim.far(q) <= 3 + RIM / by) { const beside = near(q).filter((p) => known[p]); if (beside.length) { next[q] = 1; back[q] = beside.reduce((sum, p) => sum + back[p]!, 0) / beside.length; } } known = next; }
  const at = (i: number, j: number): number => back[Math.min(high - 1, Math.max(0, j)) * wide + Math.min(wide - 1, Math.max(0, i))]!;
  for (let y = t; y < Math.min(height, t + high * by); y += 1) for (let x = l; x < Math.min(width, l + wide * by); x += 1) {
    const p = y * width + x;
    if (roles[p] !== FILL_KNOWN) continue;
    const q = Math.floor((y - t) / by) * wide + Math.floor((x - l) / by), d = rim.far(q) / long;
    if (d < SLIVER && slivers.length) { const [fx, fy] = foot(q); if (slivers.some((one) => d <= one.end && Math.hypot(one.x - fx, one.y - fy) < long * EVERY * 0.6)) { roles[p] = FILL_HOLE; continue; } }
    const u = (x - l + 0.5) / by - 0.5, v = (y - t + 0.5) / by - 0.5, i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j, more = (at(i, j) * (1 - a) + at(i + 1, j) * a) * (1 - b) + (at(i, j + 1) * (1 - a) + at(i + 1, j + 1) * a) * b;
    if (more > 0.001) for (let c = 0; c < 3; c += 1) data[p * 4 + c] = Math.round((data[p * 4 + c]! + 2) * Math.exp(more * tint[c]!) - 2);
  }
  return { missing: 1 - Math.exp(-all / stretches.length), varies, thick };
}

const lightIn = (of: Plane, q: number): number => (of[q * 3]! + of[q * 3 + 1]! + of[q * 3 + 2]!) / 3;
/** One smooth light through most of what is open; what is darker than it counts `darker` times less. `over`: how far a cell lies above it, 1 where it is no ground any more. `room`: how much lighter it may get. */
export function surfaceOf(calm: Plane, open: Uint8Array, wide: number, high: number, darker = DARKER): { readonly over: (q: number) => number; readonly room: (q: number) => number; /** Lighter or darker than it, as a step of a logarithm. */ readonly off: (q: number) => number; readonly spread: number } {
  const some: number[] = [], every = Math.max(1, Math.floor(open.length / 4000));
  for (let q = 0; q < open.length; q += every) if (open[q]) some.push(q);
  const row = (q: number): number[] => { const x = (q % wide) / wide * 2 - 1, y = Math.floor(q / wide) / high * 2 - 1; return [1, x, y, x * x, y * y, x * y]; }, rows = some.map(row);
  let by: Float64Array | null = null, spread = 1, offs = some.map(() => 0);
  const at = (one: readonly number[]): number => one.reduce((sum, value, i) => sum + value * (by?.[i] ?? 0), 0);
  for (let round = 0; round < 10; round += 1) {
    const all = Array.from({ length: 6 }, () => new Float64Array(7));
    rows.forEach((one, n) => { const w = round ? 1 / (1 + (offs[n]! * (offs[n]! < 0 ? darker : 1) / spread / 1.5) ** 2) ** 2 : 1; for (let i = 0; i < 6; i += 1) { for (let j = 0; j < 6; j += 1) all[i]![j]! += w * one[i]! * one[j]!; all[i]![6]! += w * one[i]! * lightIn(calm, some[n]!); } });
    for (let i = 1; i < 6; i += 1) all[i]![i]! += rows.length * 1e-3;
    by = solved(all);
    if (!by) return { over: () => 0, room: () => Infinity, off: () => 0, spread: Infinity };
    offs = rows.map((one, n) => lightIn(calm, some[n]!) - at(one));
    spread = 1.5 * (offs.map(Math.abs).sort((a, b) => a - b)[offs.length >> 1] ?? 0) + 1e-3;
  }
  return { over: (q) => (lightIn(calm, q) - at(row(q))) / Math.max(LIGHTER, ABOVE * spread), room: (q) => at(row(q)) + 2 * spread - lightIn(calm, q), off: (q) => lightIn(calm, q) - at(row(q)), spread };
}

/** The mean of what is known right around each cell. */
function evened(from: Plane, open: Uint8Array, wide: number, high: number): Plane {
  const out = new Float32Array(from.length);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const q = y * wide + x, sum = [0, 0, 0];
    let count = 0;
    if (!open[q]) continue;
    for (let v = Math.max(0, y - 1); v <= Math.min(high - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(wide - 1, x + 1); u += 1) { const p = v * wide + u; if (open[p]) { count += 1; for (let c = 0; c < 3; c += 1) sum[c]! += from[p * 3 + c]!; } }
    for (let c = 0; c < 3; c += 1) out[q * 3 + c] = sum[c]! / count;
  }
  return out;
}
