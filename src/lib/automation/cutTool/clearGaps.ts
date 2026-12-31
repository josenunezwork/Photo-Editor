/**
 * Clears the gaps that `closedGaps` is sure of, at the photo's own size. A pixel at the rim gives up only the share of the ground that is in it:
 * a line drawn round it and faded, as for an opening in a solid thing, would eat a thin cord or a drawn letter from both sides.
 */
import type { Pixels, Size } from '@/lib/automation/askChain/types';

import { chosenOf, eachRun, filledIn, grownRuns, partsOf, runsOf } from './runs';

/** How wide the rim is, in cells of the copy and in pixels at least. */
const RIM = 2, RIM_LEAST = 3;
/** So near to the ground beside it, in levels, a pixel is all ground; the thing's own color lies at least so far off, and from this share of the way on a pixel is all thing. */
const LIKE = 10, APART = 40, MOSTLY = 0.85, THING = 230;

/** A crumb left in a gap, with clear ground all round it, is no thing: less than this many pixels for each cell of the copy. */
const CRUMB = 12, CLEAR = 6;

/** `cells` are those of a copy as large as `small`; `cover` is as large as `photo`. */
export function clearGaps({ data, height, width }: Pixels, cover: Uint8Array, small: Size, cells: readonly number[]): Uint8Array {
  const out = cover.slice(), touched = new Uint8Array(cover.length), across = width / small.width, down = height / small.height, far = Math.max(RIM_LEAST, Math.ceil(RIM * Math.max(across, down)));
  const mine = new Set(cells), isInside = (cell: number): boolean => mine.has(cell) && mine.has(cell - 1) && mine.has(cell + 1) && mine.has(cell - small.width) && mine.has(cell + small.width);
  if (!cells.length) return cover;
  const xs = cells.map((cell) => cell % small.width), ys = cells.map((cell) => Math.floor(cell / small.width)), most = (all: readonly number[]): number => all.reduce((a, b) => Math.max(a, b)), least = (all: readonly number[]): number => all.reduce((a, b) => Math.min(a, b));
  const x0 = Math.max(0, Math.floor(least(xs) * across) - far * 2), x1 = Math.min(width, Math.ceil((most(xs) + 1) * across) + far * 2), y0 = Math.max(0, Math.floor(least(ys) * down) - far * 2), y1 = Math.min(height, Math.ceil((most(ys) + 1) * down) + far * 2), w = x1 - x0;
  /** For each pixel the one of the gap that it was reached from, counted from 1: the ground beside it, in the same shade. */
  const from = new Int32Array(w * (y1 - y0)), at = (q: number): number => (Math.floor(q / w) + y0) * width + q % w + x0;
  const cellOf = (q: number): number => Math.min(small.height - 1, Math.floor((Math.floor(q / w) + y0 + 0.5) / down)) * small.width + Math.min(small.width - 1, Math.floor((q % w + x0 + 0.5) / across));
  // The rim of a gap is judged pixel by pixel; one so narrow that it is all rim begins at its own cells.
  const on = new Uint8Array(small.width * small.height), begins = new Uint8Array(on.length);
  for (const cell of cells) on[cell] = 1;
  const all = runsOf(on, small.width, small.height, 1), places = partsOf(all, 0), isWide = new Uint8Array(places.parts.length + 1);
  eachRun(all, (first, end, run) => { for (let cell = first; cell < end; cell += 1) if (isInside(cell)) { begins[cell] = 1; isWide[places.ids[run]!] = 1; } });
  filledIn(begins, chosenOf(all, places, ({ id }) => !isWide[id]), 1);
  let edge: number[] = [];
  for (let q = 0; q < from.length; q += 1) if (begins[cellOf(q)]) { from[q] = q + 1; edge.push(q); }
  for (const q of edge) { out[at(q)] = 0; touched[at(q)] = 1; }
  for (let step = 0; step <= far && edge.length; step += 1) {
    const next: number[] = [];
    for (const q of edge) for (const [by, isThere] of [[-1, q % w > 0], [1, q % w < w - 1], [-w, q >= w], [w, q < from.length - w]] as const) if (isThere && !from[q + by]) { from[q + by] = from[q]!; next.push(q + by); }
    // Where the thing begins the way ends: what lies behind its outermost pixels is all its own.
    edge = next.filter((q) => { const p = at(q), kept = Math.round(shareOf(p, at(from[q]! - 1)) * 255); touched[p] = 1; if (kept < out[p]!) out[p] = kept; return kept < THING; });
  }
  filledIn(touched, grownRuns(runsOf(touched, width, height, 1), 1), 1);
  const left = runsOf(out, width, height, CLEAR + 1), parts = partsOf(left, 1), isTouched = new Uint8Array(parts.parts.length + 1);
  eachRun(left, (from, end, run) => { if (!isTouched[parts.ids[run]!] && touched.subarray(from, end).includes(1)) isTouched[parts.ids[run]!] = 1; });
  return filledIn(out, chosenOf(left, parts, ({ id, pixels }) => isTouched[id] === 1 && pixels < CRUMB * across * down), 0);

  function apart(p: number, ground: number): number { return Math.max(Math.abs(data[p * 4]! - data[ground * 4]!), Math.abs(data[p * 4 + 1]! - data[ground * 4 + 1]!), Math.abs(data[p * 4 + 2]! - data[ground * 4 + 2]!)); }
  /** How much of a pixel is thing: how far it lies on the way from the ground to the plainest color near it. The bright line that a camera draws round a dark edge lies the other way, and is ground. */
  function shareOf(p: number, ground: number): number {
    const x = p % width, y = (p - x) / width;
    let plainest = p, most = apart(p, ground);
    for (let v = Math.max(0, y - far); v <= Math.min(height - 1, y + far); v += 1) for (let u = Math.max(0, x - far); u <= Math.min(width - 1, x + far); u += 1) { const off = apart(v * width + u, ground); if (off > most) { most = off; plainest = v * width + u; } }
    if (most < APART) return 1;
    let along = 0, all = 0;
    for (let c = 0; c < 3; c += 1) { const way = data[plainest * 4 + c]! - data[ground * 4 + c]!; along += (data[p * 4 + c]! - data[ground * 4 + c]!) * way; all += way * way; }
    return Math.min(1, Math.max(0, along / all * most - LIKE) / (most * MOSTLY - LIKE));
  }
}
