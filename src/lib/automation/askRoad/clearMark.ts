/** Which pixels go with a thing that is taken away. All is told in cells of some pixels each, so that grain counts for nothing. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

/** Whoever draws an outline by eye is off by so much, in shares of the photo's long side; a cut-out by its soft rim. */
const OFF_DRAWN = 0.018, OFF_CUT = 0.005;
/** That way is so many cells long. */
const STEPS = 8;
/** What only differs from the ground goes within so many of them, and farther out only on ground this smooth; what has the thing's own colors, so many times nearer to those than to the ground's, goes in all. */
const NEAR = 5, SMOOTH = 7, OWN = 0.6;
/** Of 255: colors that near are one ground, however smooth it is; and a rough one varies by itself, so many times that. */
const LEAST_OFF = 4, TIMES = 1.4;
/** A shadow leaves so much of the light. */
const DARKEST = 0.3;
/** Past this no ground varies. */
const MOST_OFF = 34;

export interface Cells { readonly wide: number; readonly high: number; readonly by: number; readonly colors: Float32Array }
export function cellsOf({ data, height, width }: Pixels, by: number): Cells {
  const wide = Math.ceil(width / by), high = Math.ceil(height / by), colors = new Float32Array(wide * high * 3), count = new Uint32Array(wide * high);
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 4) { const at = Math.floor(y / by) * wide + Math.floor(x / by); count[at]! += 1; for (let c = 0; c < 3; c += 1) colors[at * 3 + c]! += data[p + c]!; }
  for (let at = 0; at < count.length; at += 1) for (let c = 0; c < 3; c += 1) colors[at * 3 + c]! /= count[at]!;
  return { wide, high, by, colors };
}
const apart = (colors: Float32Array, a: number, b: number): number => { const r = colors[a * 3]! - colors[b * 3]!, g = colors[a * 3 + 1]! - colors[b * 3 + 1]!, u = colors[a * 3 + 2]! - colors[b * 3 + 2]!; return Math.sqrt(r * r + g * g + u * u); };

/** Steps from the nearest marked cell, up to `most`. */
export function stepsFrom(marked: Uint8Array, wide: number, high: number, most: number): Uint8Array {
  const far = new Uint8Array(marked.length).fill(255);
  let front: number[] = [];
  marked.forEach((is, at) => { if (is) { far[at] = 0; front.push(at); } });
  for (let step = 1; step <= most && front.length; step += 1) {
    const next: number[] = [];
    for (const at of front) { const x = at % wide, y = (at - x) / wide; for (let v = Math.max(0, y - 1); v <= Math.min(high - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(wide - 1, x + 1); u += 1) { const to = v * wide + u; if (far[to] === 255) { far[to] = step; next.push(to); } } }
    front = next;
  }
  return far;
}

/**
 * The mark with what it left out: a sliver of the thing, the dark line under it, its narrow shadow. Beside the mark a cell goes
 * too when nothing a little farther out looks like it; what goes on out there, like the plate the thing touches, stays. Nothing of what stays goes.
 */
export const wholeMark = (photo: Pixels, mark: Uint8Array, stays: Uint8Array, isDrawn: boolean): Uint8Array => marked(photo, mark, stays, isDrawn).whole;
/** Of an outline drawn by eye what is the thing itself, and no ground drawn along with it. */
export function ownIn(photo: Pixels, mark: Uint8Array): Uint8Array {
  const { cells: { by, wide }, own } = marked(photo, mark, new Uint8Array(mark.length), true);
  return mark.map((is, p) => Number(is && own[Math.floor(Math.floor(p / photo.width) / by) * wide + Math.floor((p % photo.width) / by)]));
}
/** So many cells hang together at least in what the finder left out, and so near they come to what it saw. */
const REST = 3, HANGS = 2;
/**
 * What the finder left out of a thing in a box: it hangs on the thing, stands out from the ground around, is no shadow on it, and does not run
 * out over the edge of the box, as the corner of a neighbor does. `box` and `thing`: 1 inside.
 */
export function restIn(photo: Pixels, box: Uint8Array, thing: Uint8Array): Uint8Array {
  const { cells: { by, colors, high, wide }, far, own } = marked(photo, box, new Uint8Array(box.length), true), { width } = photo, cellOf = (p: number): number => Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by), taken = new Uint8Array(wide * high);
  thing.forEach((is, p) => { if (is) taken[cellOf(p)] = 1; });
  const outside = [...far.keys()].filter((at) => far[at]! > 1 && far[at] !== 255), grounds = outside.filter((_, n) => n % Math.max(1, Math.ceil(outside.length / ASKED)) === 0);
  const { components, labels } = labelComponents(own.map((is, at) => Number(is && !taken[at] && !isShadeOf(colors, at, grounds))), wide, high), hangs = new Set<number>(), out = new Set(components.filter(({ pixels }) => pixels < REST).map(({ id }) => id)), near = stepsFrom(taken, wide, high, HANGS);
  labels.forEach((id, at) => { if (id && (at % wide === 0 || at % wide === wide - 1 || [at - 1, at + 1, at - wide, at + wide].some((to) => far[to] !== 0))) out.add(id); if (id && near[at] !== 255) hangs.add(id); });
  return box.map((is, p) => { const id = is ? labels[cellOf(p)]! : 0; return Number(hangs.has(id) && !out.has(id)); });
}
/** Less light on one of these cells of the ground, and no other color. */
function isShadeOf(colors: Float32Array, at: number, grounds: readonly number[]): boolean {
  const c = [0, 1, 2].map((k) => colors[at * 3 + k]!);
  return grounds.some((to) => { const g = [0, 1, 2].map((k) => colors[to * 3 + k]!), share = c.reduce((sum, one, k) => sum + one * g[k]!, 0) / Math.max(1, g.reduce((sum, one) => sum + one * one, 0)); return share > DARKEST && share < 1.02 && Math.hypot(...c.map((one, k) => one - share * g[k]!)) < LEAST_OFF * 1.5; });
}
/** So many cells' colors of a thing are asked, and a cell so far off counts as so much less alike. */
const ASKED = 160, BESIDE = 0.1;
/** What so few others there are like, this near, is no ground: the end of a cable that lies outside of its outline. */
const ALIKE = 24, RARE = 0.06;
/** Drawn by eye, a thing that stays goes on a little past its line. There it has to be that much nearer to its own colors than to any other. */
const PAST = 0.6;
/** Things are told apart by what stands out from the ground so clearly: their light on it joins them otherwise. */
const CLEAR = 9;
/** From so many cells on there is something to hang on. */
const FEW = 5, SLIVER = 0.2;
/** The soft rim of what goes is so many cells wide. */
const RIMS = 3;
/** `bare`: what of that is only the ground around the thing. It stays too, but a hole beside it may go on from it. */
export interface Kept { readonly stays: Uint8Array; readonly bare: Uint8Array }
/**
 * `keep`: 1 in what was drawn around things that stay, `goes`: around what goes. Where both lie over each other, and right beside
 * what was drawn, a cell belongs to the one whose colors it has: a lamp's pole between the leaves of a plant, the rim of a bucket. All else in `keep` stays.
 * A place in `keep` that lies wholly in what goes shows no color of its own outside of it: there all that stands out from the ground stays.
 */
export function keptThings(photo: Pixels, keep: Uint8Array, goes: Uint8Array): Kept {
  const none = new Uint8Array(keep.length);
  if (!keep.includes(1)) return { stays: keep, bare: none };
  const { height, width } = photo, by = Math.max(1, Math.round(Math.max(width, height) * OFF_DRAWN / STEPS)), { colors, high, wide } = cellsOf(photo, by), cellOf = (p: number): number => Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by);
  const kept = new Uint8Array(wide * high), going = new Uint8Array(wide * high), thin = (list: number[]): number[] => list.filter((_, n) => n % Math.max(1, Math.ceil(list.length / ASKED)) === 0);
  keep.forEach((is, p) => { if (is) kept[cellOf(p)] = 1; });
  goes.forEach((is, p) => { if (is) going[cellOf(p)] = 1; });
  const past = stepsFrom(kept, wide, high, STEPS), close = stepsFrom(going, wide, high, STEPS), asked = [...past.keys()].filter((at) => past[at] !== 255 && close[at] !== 255 && (!kept[at] || going[at]));
  if (!asked.length) return { stays: keep, bare: none };
  const far = stepsFrom(kept.map((is, at) => is | going[at]!), wide, high, STEPS), borders = thin([...far.keys()].filter((at) => far[at]! > 1 && far[at] !== 255)), grounds = borders.filter((at) => borders.filter((to) => apart(colors, at, to) < ALIKE).length >= RARE * borders.length);
  const near = (at: number, list: readonly number[]): number => { const x = at % wide, y = Math.floor(at / wide); return list.reduce((best, to) => Math.min(best, apart(colors, at, to) + BESIDE * Math.hypot(x - to % wide, y - Math.floor(to / wide))), Infinity); };
  const isThing = (at: number): boolean => near(at, grounds) > LEAST_OFF * 3, stand = thin([...kept.keys()].filter((at) => kept[at] && !going[at] && close[at] !== 255 && isThing(at))), go = thin([...going.keys()].filter((at) => going[at] && !kept[at] && past[at]! > 2 && isThing(at)));
  // What looks like the ground there is no thing of either: it was drawn along with what goes.
  const isStaying = kept.map((is, at) => Number(is && !going[at])), times = new Float32Array(wide * high).fill(-1);
  for (const at of asked) { times[at] = near(at, stand) / Math.max(1, Math.min(near(at, go), near(at, grounds))); if (kept[at]) isStaying[at] = Number(times[at]! < 1); }
  const around = (at: number): number[] => { const x = at % wide, y = Math.floor(at / wide), out: number[] = []; for (let v = Math.max(0, y - 1); v <= Math.min(high - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(wide - 1, x + 1); u += 1) out.push(v * wide + u); return out; };
  // Two things may have one color, a white cable and a white dial. So where both lie over each other only that stays which hangs together with the rest of what stays.
  const isOver = (at: number): boolean => Boolean(kept[at] && going[at]), standsOut = (at: number): boolean => near(at, grounds) > LEAST_OFF * CLEAR, open = new Set(asked.filter((at) => isOver(at) && isStaying[at] && standsOut(at))), rest = new Set([...kept.keys()].filter((at) => kept[at] && !going[at] && close[at] !== 255 && standsOut(at))), pieces: Set<number>[] = [];
  for (const from of rest) { const piece = new Set([from]); rest.delete(from); for (const at of piece) for (const to of around(at)) if (rest.delete(to)) piece.add(to); pieces.push(piece); }
  const most = Math.max(0, ...pieces.map(({ size }) => size));
  if (most >= FEW) {
    // A sliver beside the outline of what goes is a rest of that.
    const hangs = new Set(pieces.filter(({ size }) => size >= SLIVER * most).flatMap((piece) => [...piece])), loose = pieces.filter(({ size }) => size < SLIVER * most).flatMap((piece) => [...piece]);
    for (const at of hangs) for (const to of around(at)) if (open.delete(to)) hangs.add(to);
    const rim = new Set([...hangs].flatMap(around));
    let led = new Set([...open, ...loose]);
    for (let step = 0; step < RIMS; step += 1) led = new Set([...led, ...[...led].flatMap(around)]);
    for (const at of led) if (kept[at] && !rim.has(at)) isStaying[at] = 0;
  }
  // Past the line one cell alone says little: those around it count as well, and what stays there hangs together with the thing.
  // Less light on the ground is no thing.
  const isShade = (at: number): boolean => isShadeOf(colors, at, grounds);
  const isAlike = (at: number): boolean => { if (isShade(at)) return false; const all = around(at).flatMap((to) => (times[to]! >= 0 ? [times[to]!] : isStaying[to] ? [0] : [])); return times[at]! < 1 && all.reduce((sum, one) => sum + Math.min(1.5, one), 0) < PAST * all.length; };
  let front = [...isStaying.keys()].filter((at) => isStaying[at]);
  while (front.length) { const next: number[] = []; for (const at of front) for (const to of around(at)) if (!isStaying[to] && !kept[to] && times[to]! >= 0 && isAlike(to)) { isStaying[to] = 1; next.push(to); } front = next; }
  const seen = new Set<number>();
  for (const from of kept.keys()) if (kept[from] && !seen.has(from)) {
    const piece = new Set([from]);
    for (const at of piece) for (const to of around(at)) if (kept[to]) piece.add(to);
    const isInside = [...piece].every((at) => going[at]);
    for (const at of piece) { seen.add(at); if (isInside) isStaying[at] = Number(isThing(at)); }
  }
  const out = new Uint8Array(keep.length);
  for (let p = 0; p < out.length; p += 1) { const at = cellOf(p); out[p] = Number(isStaying[at] && (keep[p] || !kept[at] || going[at])); }
  const isBare = Uint8Array.from(kept, (is, at) => Number(is && isStaying[at] && !around(at).some(isThing)));
  return { stays: out, bare: out.map((is, p) => Number(is && isBare[cellOf(p)])) };
}
/** Cells are square, and a straight step in a filling shows: what they added gets a round outline. */
function rounded(cells: Uint8Array, mark: Uint8Array, width: number, by: number): Uint8Array {
  const height = cells.length / width, sums = new Uint32Array((width + 1) * (height + 1)), row = width + 1, off = Math.max(1, Math.round(by * 1.5));
  for (let y = 0; y < height; y += 1) for (let x = 0, line = 0; x < width; x += 1) { line += cells[y * width + x]!; sums[(y + 1) * row + x + 1] = sums[y * row + x + 1]! + line; }
  return mark.map((is, p) => { const x = p % width, y = (p - x) / width, l = Math.max(0, x - off), r = Math.min(width, x + off + 1), t = Math.max(0, y - off), b = Math.min(height, y + off + 1); return Number(is || (sums[b * row + r]! - sums[t * row + r]! - sums[b * row + l]! + sums[t * row + l]!) * 2 >= (r - l) * (b - t)); });
}
function marked(photo: Pixels, mark: Uint8Array, stays: Uint8Array, isDrawn: boolean): { readonly whole: Uint8Array; readonly own: Uint8Array; readonly cells: Cells; /** Steps from the mark. */ readonly far: Uint8Array } {
  const { height, width } = photo, off = Math.max(STEPS, Math.max(width, height) * (isDrawn ? OFF_DRAWN : OFF_CUT)), cells = cellsOf(photo, Math.max(1, Math.round(off / STEPS))), { by, colors, high, wide } = cells;
  const inside = new Uint8Array(wide * high), kept = new Uint8Array(wide * high);
  stays.forEach((is, p) => { if (is) kept[Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by)] = 1; });
  mark.forEach((is, p) => { if (is) inside[Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by)] = 1; });
  const far = stepsFrom(inside, wide, high, STEPS * 2 + 1), reach = STEPS * 3;
  /** The ground farther out; and what in the mark is the thing, and no ground drawn along with it. */
  const ground = Uint8Array.from(far, (step) => Number(step > STEPS && step !== 255));
  /** How far a cell's color is from the nearest one near by that `of` holds, and that lies at least so many cells away. */
  const nearest = (at: number, least: number, of: Uint8Array): number => {
    const x = at % wide, y = (at - x) / wide, left = Math.max(0, x - reach), right = Math.min(wide - 1, x + reach), r = colors[at * 3]!, g = colors[at * 3 + 1]!, b = colors[at * 3 + 2]!;
    let best = Infinity;
    for (let v = Math.max(0, y - reach); v <= Math.min(high - 1, y + reach); v += 1) {
      const isClose = Math.abs(v - y) < least;
      for (let u = left, to = v * wide + left; u <= right; u += 1, to += 1) { if (of[to] !== 1 || (isClose && Math.abs(u - x) < least)) continue; const dr = r - colors[to * 3]!, dg = g - colors[to * 3 + 1]!, db = b - colors[to * 3 + 2]!, off = dr * dr + dg * dg + db * db; if (off < best) best = off; }
    }
    return Math.sqrt(best);
  };
  const usual: number[] = [];
  far.forEach((step, at) => { if (ground[at] && at % 3 === 0) usual.push(nearest(at, STEPS, ground)); });
  usual.sort((a, b) => a - b);
  const limit = Math.min(MOST_OFF, Math.max(LEAST_OFF, TIMES * (usual[Math.floor(usual.length * 0.8)] ?? 0))), goes = inside.slice();
  const own = Uint8Array.from(inside, (is, at) => Number(is && nearest(at, 0, ground) > limit));
  const thin = (list: number[], most: number): number[] => list.filter((_, n) => n % Math.max(1, Math.ceil(list.length / most)) === 0), things = thin([...own.keys()].filter((at) => own[at]), 40);
  /** An edge is both, the thing and the ground behind it, and a shadow is the ground with less light. Whatever else lies there stays. */
  const isRest = (at: number): boolean => {
    const x = at % wide, y = (at - x) / wide, c = [0, 1, 2].map((k) => colors[at * 3 + k]!), all: number[] = [];
    for (let v = Math.max(0, y - reach); v <= Math.min(high - 1, y + reach); v += 1) for (let u = Math.max(0, x - reach), to = v * wide + u; u <= Math.min(wide - 1, x + reach); u += 1, to += 1) if (ground[to]) all.push(to);
    const beside = thin(all, 60);
    const isBetween = (to: number, end: (k: number) => number): boolean => {
      const way = [0, 1, 2].map((k) => end(k) - colors[to * 3 + k]!), long = way.reduce((sum, one) => sum + one * one, 0), t = long ? Math.min(1, Math.max(0, way.reduce((sum, one, k) => sum + one * (c[k]! - colors[to * 3 + k]!), 0) / long)) : 0;
      return Math.hypot(...way.map((one, k) => c[k]! - colors[to * 3 + k]! - t * one)) <= Math.max(LEAST_OFF, limit / 2);
    };
    return beside.some((to) => isBetween(to, (k) => colors[to * 3 + k]! * DARKEST) || things.some((one) => isBetween(to, (k) => colors[one * 3 + k]!)));
  };
  // From the mark outward, so that what is added hangs together with it.
  for (let step = 1; step <= STEPS; step += 1) far.forEach((away, at) => {
    if (away !== step) return;
    const x = at % wide, y = (at - x) / wide, off = nearest(at, 0, ground);
    let isBeside = false;
    for (let v = Math.max(0, y - 1); v <= Math.min(high - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(wide - 1, x + 1); u += 1) if (goes[v * wide + u] && far[v * wide + u]! < step) isBeside = true;
    if (isBeside && !kept[at] && off > LEAST_OFF && ((off > limit && (step <= NEAR || limit <= SMOOTH) && isRest(at)) || nearest(at, 0, own) < OWN * off)) goes[at] = 1;
  });
  // The cells beside what was added show a little of it, too.
  const added = Uint8Array.from(goes, (is, at) => Number(is && !inside[at])), beside = stepsFrom(added, wide, high, 1), out = mark.slice();
  for (let p = 0; p < out.length; p += 1) { const at = Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by); if (added[at] || (beside[at] === 1 && !kept[at] && (inside[at] || far[at]! <= STEPS + 1))) out[p] = 1; }
  const whole = rounded(out, mark, width, by);
  return { whole: whole.map((is, p) => Number(is && !stays[p])), own, cells, far };
}
