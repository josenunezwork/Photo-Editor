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
  for (let y = 0, p = 0; y < height; y += 1) for (let at = Math.floor(y / by) * wide, end = at + wide, row = y * width * 4; at < end; at += 1) {
    const last = Math.min(row + width * 4, p + by * 4);
    let r = 0, g = 0, b = 0;
    count[at]! += (last - p) / 4;
    for (; p < last; p += 4) { r += data[p]!; g += data[p + 1]!; b += data[p + 2]!; }
    colors[at * 3]! += r; colors[at * 3 + 1]! += g; colors[at * 3 + 2]! += b;
  }
  for (let at = 0; at < count.length; at += 1) for (let c = 0; c < 3; c += 1) colors[at * 3 + c]! /= count[at]!;
  return { wide, high, by, colors };
}
/** 1 for each cell with a marked pixel in it. */
function cellsWith(mark: Uint8Array, width: number, by: number, wide: number, high: number): Uint8Array {
  const out = new Uint8Array(wide * high), height = mark.length / width;
  for (let y = 0, p = 0; y < height; y += 1) for (let at = Math.floor(y / by) * wide, row = y * width, end = row + width; p < end; at += 1) for (const last = Math.min(end, p + by); p < last; p += 1) if (mark[p]) out[at] = 1;
  return out;
}
/** 1 for each marked pixel whose cell holds. */
function pixelsOf(mark: Uint8Array, holds: (at: number) => boolean, width: number, by: number, wide: number): Uint8Array {
  const out = new Uint8Array(mark.length), height = mark.length / width;
  for (let y = 0, p = 0; y < height; y += 1) for (let at = Math.floor(y / by) * wide, end = (y + 1) * width; p < end; at += 1) { const is = holds(at); for (const last = Math.min(end, p + by); p < last; p += 1) if (is && mark[p]) out[p] = 1; }
  return out;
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
export const wholeMark = (photo: Pixels, mark: Uint8Array, stays: Uint8Array, isDrawn: boolean): Uint8Array => marked(photo, mark, stays, isDrawn);
/** Of an outline drawn by eye what is the thing itself, and no ground drawn along with it. */
export function ownIn(photo: Pixels, mark: Uint8Array): Uint8Array {
  const { cells: { by, wide }, own } = toldApart(photo, mark, true);
  return pixelsOf(mark, (at) => own[at] === 1, photo.width, by, wide);
}
/** So many cells hang together at least in what the finder left out, and so near they come to what it saw. */
const REST = 3, HANGS = 2;
/**
 * What the finder left out of a thing in a box: it hangs on the thing, stands out from the ground around, is no shadow on it, and does not run
 * out over the edge of the box, as the corner of a neighbor does. `box` and `thing`: 1 inside.
 */
export function restIn(photo: Pixels, box: Uint8Array, thing: Uint8Array): Uint8Array {
  const { cells: { by, colors, high, wide }, far, own } = toldApart(photo, box, true), { width } = photo, taken = cellsWith(thing, width, by, wide, high);
  const outside = [...far.keys()].filter((at) => far[at]! > 1 && far[at] !== 255), grounds = outside.filter((_, n) => n % Math.max(1, Math.ceil(outside.length / ASKED)) === 0);
  const { components, labels } = labelComponents(own.map((is, at) => Number(is && !taken[at] && !isShadeOf(colors, at, grounds))), wide, high), hangs = new Set<number>(), out = new Set(components.filter(({ pixels }) => pixels < REST).map(({ id }) => id)), near = stepsFrom(taken, wide, high, HANGS);
  labels.forEach((id, at) => { if (id && (at % wide === 0 || at % wide === wide - 1 || [at - 1, at + 1, at - wide, at + wide].some((to) => far[to] !== 0))) out.add(id); if (id && near[at] !== 255) hangs.add(id); });
  return pixelsOf(box, (at) => { const id = labels[at]!; return hangs.has(id) && !out.has(id); }, width, by, wide);
}
/** Less light on one of these cells of the ground, and no other color. */
/** So much of a piece is the ground with less light on it: then it is a shadow. And it is that of so much of the ground around: a thing goes on outside of the box, too, and is dimmed there against itself. */
const SHADED = 0.6, OF_GROUND = 0.25, DIMMED = 0.97;
/** Of the pieces `beside` what goes from a box those that are things; the finder takes a thing and its shadow for one, and a shadow is no neighbor that stays. */
export function thingsIn(photo: Pixels, box: Uint8Array, beside: Uint8Array): Uint8Array {
  if (!beside.includes(1)) return beside;
  const { cells: { by, colors, high, wide }, far } = toldApart(photo, box, true), { width } = photo, pieces = cellsWith(beside, width, by, wide, high), outside = [...far.keys()].filter((at) => far[at]! > 1 && far[at] !== 255 && !pieces[at]), grounds = outside.filter((_, n) => n % Math.max(1, Math.ceil(outside.length / ASKED)) === 0);
  const { components, labels } = labelComponents(pieces, wide, high), shaded = new Uint32Array(components.length + 1);
  labels.forEach((id, at) => { if (id && grounds.filter((to) => isDimmed(colors, at, to, DIMMED)).length >= OF_GROUND * grounds.length) shaded[id]! += 1; });
  const shadows = new Set(components.filter(({ id, pixels }) => shaded[id]! >= SHADED * pixels).map(({ id }) => id));
  return shadows.size ? pixelsOf(beside, (at) => !shadows.has(labels[at]!), width, by, wide) : beside;
}
function isShadeOf(colors: Float32Array, at: number, grounds: readonly number[]): boolean { return grounds.some((to) => isDimmed(colors, at, to, 1.02)); }
/** Whether a cell has the color of another one with less light on it: no more than `most` of it. */
function isDimmed(colors: Float32Array, at: number, to: number, most: number): boolean {
  const c = [0, 1, 2].map((k) => colors[at * 3 + k]!), g = [0, 1, 2].map((k) => colors[to * 3 + k]!), share = c.reduce((sum, one, k) => sum + one * g[k]!, 0) / Math.max(1, g.reduce((sum, one) => sum + one * one, 0));
  return share > DARKEST && share < most && Math.hypot(...c.map((one, k) => one - share * g[k]!)) < LEAST_OFF * 1.5;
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
 * `boxed`: 1 in boxes around things that stay. A box holds ground, too, and what of it lies in the shadow of what goes is lit again with the rest.
 * A place in `keep` that lies wholly in what goes shows no color of its own outside of it: there all that stands out from the ground stays.
 */
export function keptThings(photo: Pixels, keep: Uint8Array, goes: Uint8Array, boxed: Uint8Array | null = null): Kept {
  const none = new Uint8Array(keep.length);
  if (!keep.includes(1)) return { stays: keep, bare: none };
  const { height, width } = photo, by = Math.max(1, Math.round(Math.max(width, height) * OFF_DRAWN / STEPS)), { colors, high, wide } = cellsOf(photo, by), cellOf = (p: number): number => Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by);
  const kept = cellsWith(keep, width, by, wide, high), going = cellsWith(goes, width, by, wide, high), thin = (list: number[]): number[] => list.filter((_, n) => n % Math.max(1, Math.ceil(list.length / ASKED)) === 0);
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
  if (boxed?.includes(1)) {
    const inBoxes = cellsWith(boxed, width, by, wide, high), freed = new Set([...going.keys()].filter((at) => going[at] && !isStaying[at]));
    let front = [...freed];
    for (let step = 0; step < REACH && front.length; step += 1) { const next: number[] = []; for (const at of front) for (const to of around(at)) if (!freed.has(to) && inBoxes[to] && (!isThing(to) || isShade(to))) { freed.add(to); isStaying[to] = 0; next.push(to); } front = next; }
  }
  const out = new Uint8Array(keep.length);
  for (let p = 0; p < out.length; p += 1) { const at = cellOf(p); out[p] = Number(isStaying[at] && (keep[p] || !kept[at] || going[at])); }
  const isBare = Uint8Array.from(kept, (is, at) => Number(is && isStaying[at] && !around(at).some(isThing)));
  return { stays: out, bare: out.map((is, p) => Number(is && isBare[cellOf(p)])) };
}
/** Cells are square, and a straight step in a filling shows: what they added gets a round outline. Nothing of what stays is in it. */
function rounded(cells: Uint8Array, mark: Uint8Array, stays: Uint8Array, width: number, by: number): Uint8Array {
  const height = cells.length / width, sums = new Uint32Array((width + 1) * (height + 1)), row = width + 1, off = Math.max(1, Math.round(by * 1.5)), out = new Uint8Array(cells.length);
  for (let y = 0, p = 0, to = row + 1; y < height; y += 1, to += 1) for (let x = 0, line = 0; x < width; x += 1, p += 1, to += 1) { line += cells[p]!; sums[to] = sums[to - row]! + line; }
  for (let y = 0, p = 0; y < height; y += 1) {
    const top = Math.max(0, y - off), low = Math.min(height, y + off + 1), t = top * row, b = low * row;
    for (let x = 0; x < width; x += 1, p += 1) {
      if (stays[p]) continue;
      if (mark[p]) { out[p] = 1; continue; }
      const l = x > off ? x - off : 0, r = x + off + 1 < width ? x + off + 1 : width;
      if ((sums[b + r]! - sums[t + r]! - sums[b + l]! + sums[t + l]!) * 2 >= (r - l) * (low - top)) out[p] = 1;
    }
  }
  return out;
}
/** Some of the cells, row by row: where each row begins in the list, how far across each lies, and its color. */
interface Listed { readonly before: Int32Array; readonly across: Int32Array; readonly colors: Float32Array }
function listed(of: Uint8Array, { colors, wide }: Cells): Listed {
  const before = new Int32Array(of.length + 1);
  for (let at = 0; at < of.length; at += 1) before[at + 1] = before[at]! + of[at]!;
  const many = before[of.length]!, across = new Int32Array(many), own = new Float32Array(many * 3);
  for (let at = 0, n = 0; at < of.length; at += 1) if (of[at]) { across[n] = at % wide; own[n * 3] = colors[at * 3]!; own[n * 3 + 1] = colors[at * 3 + 1]!; own[n * 3 + 2] = colors[at * 3 + 2]!; n += 1; }
  return { before, across, colors: own };
}
/** So many cells each way a color is looked for. */
const REACH = STEPS * 3;
/** How far a cell's color is from the nearest one near by in this list that lies at least so many cells away. */
function nearest({ colors, high, wide }: Cells, at: number, least: number, of: Listed): number {
  const x = at % wide, y = (at - x) / wide, left = Math.max(0, x - REACH), right = Math.min(wide - 1, x + REACH), r = colors[at * 3]!, g = colors[at * 3 + 1]!, b = colors[at * 3 + 2]!;
  let best = Infinity;
  for (let v = Math.max(0, y - REACH); v <= Math.min(high - 1, y + REACH); v += 1) {
    const isClose = Math.abs(v - y) < least;
    for (let n = of.before[v * wide + left]!, end = of.before[v * wide + right + 1]!; n < end; n += 1) { if (isClose && Math.abs(of.across[n]! - x) < least) continue; const dr = r - of.colors[n * 3]!, dg = g - of.colors[n * 3 + 1]!, db = b - of.colors[n * 3 + 2]!, off = dr * dr + dg * dg + db * db; if (off < best) best = off; }
  }
  return Math.sqrt(best);
}
interface Told { readonly cells: Cells; /** 1 where the mark lies. */ readonly inside: Uint8Array; /** Steps from the mark. */ readonly far: Uint8Array; /** What in the mark is the thing, and no ground drawn along with it. */ readonly own: Uint8Array; /** The ground farther out. */ readonly ground: Listed; /** What lies farther from its colors is none of it. */ readonly limit: number }
function toldApart(photo: Pixels, mark: Uint8Array, isDrawn: boolean): Told {
  const { height, width } = photo, off = Math.max(STEPS, Math.max(width, height) * (isDrawn ? OFF_DRAWN : OFF_CUT)), cells = cellsOf(photo, Math.max(1, Math.round(off / STEPS))), { by, high, wide } = cells;
  const inside = cellsWith(mark, width, by, wide, high), far = stepsFrom(inside, wide, high, STEPS * 2 + 1), isGround = Uint8Array.from(far, (step) => Number(step > STEPS && step !== 255)), ground = listed(isGround, cells), usual: number[] = [];
  for (let at = 0; at < far.length; at += 3) if (isGround[at]) usual.push(nearest(cells, at, STEPS, ground));
  const limit = Math.min(MOST_OFF, Math.max(LEAST_OFF, TIMES * (Float64Array.from(usual).sort()[Math.floor(usual.length * 0.8)] ?? 0)));
  return { cells, inside, far, ground, limit, own: Uint8Array.from(inside, (is, at) => Number(is && nearest(cells, at, 0, ground) > limit)) };
}
function marked(photo: Pixels, mark: Uint8Array, stays: Uint8Array, isDrawn: boolean): Uint8Array {
  const { width } = photo, { cells, far, ground, inside, limit, own } = toldApart(photo, mark, isDrawn), { by, colors, high, wide } = cells, kept = cellsWith(stays, width, by, wide, high), owns = listed(own, cells), goes = inside.slice(), things: number[] = [], near = Math.max(LEAST_OFF, limit / 2);
  for (let at = 0, n = 0, every = Math.max(1, Math.ceil(owns.across.length / 40)); at < own.length; at += 1) if (own[at]) { if (n % every === 0) things.push(at); n += 1; }
  /** An edge is both, the thing and the ground behind it, and a shadow is the ground with less light. Whatever else lies there stays. */
  const isRest = (at: number): boolean => {
    const x = at % wide, y = (at - x) / wide, left = Math.max(0, x - REACH), right = Math.min(wide - 1, x + REACH), top = Math.max(0, y - REACH), low = Math.min(high - 1, y + REACH), c0 = colors[at * 3]!, c1 = colors[at * 3 + 1]!, c2 = colors[at * 3 + 2]!;
    let all = 0;
    for (let v = top; v <= low; v += 1) all += ground.before[v * wide + right + 1]! - ground.before[v * wide + left]!;
    /** Whether the cell lies on the way from one color of the ground, `r` `g` `b`, to another. */
    const isBetween = (r: number, g: number, b: number, toR: number, toG: number, toB: number): boolean => {
      const w0 = toR - r, w1 = toG - g, w2 = toB - b, o0 = c0 - r, o1 = c1 - g, o2 = c2 - b, long = w0 * w0 + w1 * w1 + w2 * w2, t = long ? Math.min(1, Math.max(0, (w0 * o0 + w1 * o1 + w2 * o2) / long)) : 0, d0 = o0 - t * w0, d1 = o1 - t * w1, d2 = o2 - t * w2;
      return d0 * d0 + d1 * d1 + d2 * d2 < near * near * 1.001 && Math.hypot(d0, d1, d2) <= near;
    };
    const every = Math.max(1, Math.ceil(all / 60));
    for (let v = top, n = 0; v <= low; v += 1) {
      const from = ground.before[v * wide + left]!, many = ground.before[v * wide + right + 1]! - from;
      for (let k = (every - (n % every)) % every; k < many; k += every) {
        const q = (from + k) * 3, r = ground.colors[q]!, g = ground.colors[q + 1]!, b = ground.colors[q + 2]!;
        if (isBetween(r, g, b, r * DARKEST, g * DARKEST, b * DARKEST)) return true;
        for (const to of things) if (isBetween(r, g, b, colors[to * 3]!, colors[to * 3 + 1]!, colors[to * 3 + 2]!)) return true;
      }
      n += many;
    }
    return false;
  };
  // From the mark outward, so that what is added hangs together with it.
  for (let step = 1; step <= STEPS; step += 1) for (let at = 0; at < far.length; at += 1) {
    if (far[at] !== step || kept[at]) continue;
    const x = at % wide, y = (at - x) / wide;
    let isBeside = false;
    for (let v = Math.max(0, y - 1); v <= Math.min(high - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(wide - 1, x + 1); u += 1) if (goes[v * wide + u] && far[v * wide + u]! < step) isBeside = true;
    if (!isBeside) continue;
    const off = nearest(cells, at, 0, ground);
    if (off > LEAST_OFF && ((off > limit && (step <= NEAR || limit <= SMOOTH) && isRest(at)) || nearest(cells, at, 0, owns) < OWN * off)) goes[at] = 1;
  }
  // The cells beside what was added show a little of it, too.
  const added = Uint8Array.from(goes, (is, at) => Number(is && !inside[at])), beside = stepsFrom(added, wide, high, 1), out = mark.slice(), height = out.length / width;
  for (let y = 0, p = 0; y < height; y += 1) for (let at = Math.floor(y / by) * wide, end = (y + 1) * width; p < end; at += 1) { const last = Math.min(end, p + by); if (added[at] || (beside[at] === 1 && !kept[at] && (inside[at] || far[at]! <= STEPS + 1))) out.fill(1, p, last); p = last; }
  return rounded(out, mark, stays, width, by);
}
