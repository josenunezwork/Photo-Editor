/**
 * The closed gaps of a cut, between a bag and its rope, under an arm, through a handle, where the old ground is still seen, whole or half clear.
 * Its hue tells the ground also where it lies in the thing's shade; hue alone would open white print on a white ground. So code opens only what the
 * finder saw through in part, and what goes on from there. The rest it names.
 */
import type { Pixels } from '@/lib/automation/askChain/types';

import { chosenOf, eachRun, filledIn, grownRuns, outsideOf, partsOf, pixelsIn, runsOf } from './runs';

/** Side of the squares in which the ground beside the thing is averaged, and how far from the thing it begins. */
const TILE = 24, BESIDE = 3;
/** How dark and how light the ground of a gap may be beside that one: shade lies in it, and what is lighter is a gloss. How far off its hue in each channel, in levels, and how far in the mean, to be cleared and to be asked about. */
const DARKEST = 0.55, LIGHTEST = 1.08, GLOSS = 1.03, HUE = 7, SAME_HUE = 4.2, ASKED_HUE = 5;
/** From one pixel to the next the ground changes by no more than this, in levels; at the rim of a gap by at least that, along so much of it. */
const FLOWS = 14, SHARP = 24, EDGED = 0.75, EDGED_SOLID = 0.85;
/** In the deepest shade the ground takes on some of the thing's own hue: pockets of it in a gap, so wide as a share of the long side, may lie so far off. */
const SHADED = 14, POCKET = 0.008;
/** With less than this share still held a gap is clear already, and its line is better than any drawn anew. */
const HELD = 0.15;
/** The least gap in pixels of the copy; one that is only asked about, as a share of the thing; and the share of its rim that may lie open to the outside: a strip at the rim is no gap. */
const LEAST = 30, ASKED = 0.001, OPEN = 0.03;
/** Of 255: what is covered less the finder saw through, and over this share of a gap that is enough; what is covered no more than this is clear. */
const THROUGH = 200, SEEN = 0.25, CLEAR = 6;
/** So near, as a share of the long side, a gap goes on behind a stud or a cord, in the same hue and light. What touches it may lie in deeper shade; still darker and never seen through it is the thing: a dark ring round its own clear hole. */
const GOES_ON = 0.03, TOUCHES = 2, SAME_LIGHT = 0.08, SHADE = 0.25, SEEN_AT_ALL = 0.1;
/** Of 255: with no more cover than this it is as good as clear; along so much of its rim beside that, and nowhere deeper than its own rim, it is the soft line of a hole and no gap. */
const FAINT = 64, BESIDE_CLEAR = 0.25;
/** In a deeper shade than this gray print and gray yarn look just the same: there no gap is begun and none asked about. */
const SURE_LIGHT = 0.75;
/** What lies behind a thin part of the thing, along so much of its rim, and how thin, as a share of the long side: print lies farther inside. */
const THIN = 0.3, BEHIND = 0.08;

interface Place { readonly cells: readonly number[]; /** The share of it that the finder saw through. */ readonly seen: number; /** The share that is not clear yet. */ readonly held: number; readonly level: number; readonly hue: number; readonly edged: number; readonly thin: number }
export interface ClosedGaps { /** The ground, and to be cleared, all gaps together. */ readonly open: readonly number[]; /** It may as well be a part of the thing. */ readonly unclear: readonly (readonly number[])[] }

/** `cover` is as large as `photo`, a copy of at most about a thousand pixels. */
export function closedGaps(photo: Pixels, cover: Uint8Array): ClosedGaps {
  const { height, width } = photo, all = pixelsIn(runsOf(cover, width, height, 128)), near = Math.max(width, height) * GOES_ON, { places: found, widened } = groundInside(photo, cover), places = found.filter(({ edged, level }) => edged >= EDGED && level <= GLOSS), open = places.filter(({ hue, level, seen }) => hue <= SAME_HUE && level >= SURE_LIGHT && seen >= SEEN), rest = places.filter((one) => !open.includes(one));
  for (const one of open) for (const other of [...rest]) { const far = apart(one.cells, other.cells, width, near); const darker = Math.abs(one.level - other.level); if ((far <= TOUCHES && (darker <= SHADE || other.seen >= SEEN_AT_ALL)) || (far <= near && other.hue <= SAME_HUE && darker <= SAME_LIGHT)) { rest.splice(rest.indexOf(other), 1); open.push(other); } }
  return { open: widened(open.filter(({ held }) => held > HELD).flatMap(({ cells }) => cells)), unclear: rest.filter(({ cells, edged, hue, level, thin }) => hue <= ASKED_HUE && level >= SURE_LIGHT && cells.length >= all * ASKED && edged >= EDGED_SOLID && thin >= THIN).map(({ cells }) => cells) };
}

/** The least way between two places, or more than `most`. */
function apart(one: readonly number[], other: readonly number[], width: number, most: number): number {
  const rowOf = (p: number): number => Math.floor(p / width), theirs = new Map<number, number[]>();
  for (const p of other) { const y = rowOf(p), row = theirs.get(y); if (row) row.push(p % width); else theirs.set(y, [p % width]); }
  const ends = new Map([...theirs].map(([y, xs]) => [y, [xs.reduce((a, b) => Math.min(a, b)), xs.reduce((a, b) => Math.max(a, b))] as const]));
  let least = Infinity;
  for (const p of one) for (let y = rowOf(p) - Math.floor(most), last = rowOf(p) + most, x = p % width; y <= last; y += 1) { const row = ends.get(y); if (row) least = Math.min(least, Math.hypot(Math.max(0, row[0] - x, x - row[1]), y - rowOf(p))); }
  return least;
}

/** Every place in the thing that has the hue of the ground beside it and no way out. */
function groundInside({ data, height, width }: Pixels, cover: Uint8Array): { readonly places: readonly Place[]; readonly widened: (cells: readonly number[]) => readonly number[] } {
  const many = width * height, under = runsOf(cover, width, height, 128, true), out = chosenOf(under, partsOf(under, 0), ({ touchesFrame }) => touchesFrame), isOut = filledIn(new Uint8Array(many), out, 1), wide = Math.ceil(width / TILE), high = Math.ceil(height / TILE), sums = new Float64Array(wide * high * 4);
  const squareOf = (p: number): number => Math.floor(p / width / TILE) * wide + Math.floor(p % width / TILE);
  eachRun(outsideOf(grownRuns(runsOf(cover, width, height, CLEAR), BESIDE)), (from, end) => { for (let p = from; p < end; p += 1) if (isOut[p]) { const at = squareOf(p) * 4; for (let c = 0; c < 3; c += 1) sums[at + c]! += data[p * 4 + c]!; sums[at + 3]! += 1; } });
  const grounds = Array.from({ length: wide * high }, (_, n) => groundNear(sums, wide, high, n));
  const levelOf = (p: number, [r, g, b]: Ground): number => (data[p * 4]! * r + data[p * 4 + 1]! * g + data[p * 4 + 2]! * b) / Math.max(1, r * r + g * g + b * b), step = (p: number, q: number): number => Math.max(Math.abs(data[p * 4]! - data[q * 4]!), Math.abs(data[p * 4 + 1]! - data[q * 4 + 1]!), Math.abs(data[p * 4 + 2]! - data[q * 4 + 2]!));
  /** 1 where a place may be, 2 where one is. */
  const like = new Uint8Array(many), places: Place[] = [];
  for (let p = 0; p < many; p += 1) { if (isGround(p, HUE)) like[p] = 1; }
  for (let start = 0; start < many; start += 1) if (like[start] === 1) {
    const cells = [start], mine = new Set(cells);
    like[start] = 2;
    for (const p of cells) for (const q of beside(p)) if (like[q] === 1 && step(p, q) <= FLOWS) { like[q] = 2; mine.add(q); cells.push(q); }
    if (cells.length >= LEAST) { const place = placeOf(cells, mine); if (place) places.push(place); }
  }
  return { places, widened };

  function isGround(p: number, hue: number): boolean {
    const ground = isOut[p] ? null : grounds[squareOf(p)]!, level = ground ? levelOf(p, ground) : 0;
    return ground !== null && level >= DARKEST && level <= LIGHTEST && ground.every((value, c) => Math.abs(data[p * 4 + c]! - value * level) <= hue);
  }
  function widened(cells: readonly number[]): readonly number[] {
    if (!cells.length) return cells;
    const all = new Set(cells), on = new Uint8Array(many), by = Math.ceil(Math.max(width, height) * POCKET), out = cells.slice();
    for (const p of cells) on[p] = 1;
    eachRun(outsideOf(grownRuns(outsideOf(grownRuns(runsOf(on, width, height, 1), by)), by)), (from, end) => { for (let p = from; p < end; p += 1) if (!all.has(p) && isGround(p, SHADED)) out.push(p); });
    return out;
  }
  function beside(p: number): number[] { const x = p % width; return [...(x > 0 ? [p - 1] : []), ...(x < width - 1 ? [p + 1] : []), ...(p >= width ? [p - width] : []), ...(p < many - width ? [p + width] : [])]; }
  function placeOf(cells: readonly number[], mine: ReadonlySet<number>): Place | null {
    const reach = Math.round(Math.max(width, height) * BEHIND), off = [0, 0, 0];
    let rim = 0, edged = 0, thin = 0, open = 0, seen = 0, held = 0, level = 0, clear = 0, deep = 0;
    for (const p of cells) {
      const x = p % width, y = (p - x) / width, ground = grounds[squareOf(p)]!, its = levelOf(p, ground), before = rim;
      level += its; if (cover[p]! < THROUGH) seen += 1; if (cover[p]! > CLEAR) held += 1;
      ground.forEach((value, c) => { off[c]! += data[p * 4 + c]! - value * its; });
      for (const [by, most] of [[-1, x], [1, width - 1 - x], [-width, y], [width, height - 1 - y]] as const) if (!mine.has(p + by)) {
        rim += 1;
        if (most === 0 || isOut[p + by]) { open += 1; continue; }
        if (cover[p + by]! <= FAINT) clear += 1;
        for (let k = 1; k <= Math.min(4, most); k += 1) if (step(p, p + by * k) >= SHARP) { edged += 1; break; }
        for (let k = 1; k <= Math.min(reach, most); k += 1) if (isOut[p + by * k]) { thin += 1; break; }
      }
      if (rim === before) deep += 1;
    }
    const all = cells.length;
    return open > rim * OPEN || (!deep && clear > rim * BESIDE_CLEAR) ? null : { cells, seen: seen / all, held: held / all, level: level / all, hue: Math.max(...off.map((value) => Math.abs(value / all))), edged: edged / rim, thin: thin / rim };
  }
}

type Ground = readonly [number, number, number];
/** The mean color of the ground in the squares nearest to this one. */
function groundNear(sums: Float64Array, wide: number, high: number, square: number): Ground | null {
  const cx = square % wide, cy = Math.floor(square / wide);
  for (let far = 1; far < Math.max(wide, high) * 2; far *= 2) {
    const sum = [0, 0, 0, 0] as [number, number, number, number];
    for (let y = Math.max(0, cy - far); y <= Math.min(high - 1, cy + far); y += 1) for (let x = Math.max(0, cx - far); x <= Math.min(wide - 1, cx + far); x += 1) for (let c = 0; c < 4; c += 1) sum[c]! += sums[(y * wide + x) * 4 + c]!;
    if (sum[3] >= TILE * TILE / 2) return [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]];
  }
  return null;
}
