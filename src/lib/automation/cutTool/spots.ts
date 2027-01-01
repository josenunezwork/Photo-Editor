/**
 * Where a cut and the colors of its ground do not say the same: a hole that is still filled with the ground, a bite out of the rim
 * whose color is not the ground's, a strip of the ground that came along. Read off the photo alone, so that it finds what each finder missed.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { lookAt, middle, offGround, type Box as Cells } from '@/lib/selection/groundAround';
import { openingsByGround } from '@/lib/selection/openingsByGround';

import { atLeast } from './labelled';
import { both, boxIn, chosenOf, eachRun, filledIn, grownRuns, less, outsideOf, partsOf, pixelsIn, runsOf, thoseOf, type Runs } from './runs';

export interface Spot {
  /** `hole`: thing in the cut, ground by its color. `bite`: ground in the cut, not by its color. `strip`: as a hole, but at the rim. */
  readonly kind: 'hole' | 'bite' | 'strip';
  /** Its pixels in the copy, and the rectangle round it as shares of the part. */
  readonly cells: readonly number[];
  readonly box: { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number };
  /** Of the thing. */
  readonly share: number;
  /** How far its color lies from the ground's, in Lab, in the middle. */
  readonly off: number;
  /** The step in color across the line where it meets the thing, in Lab: small where the thing simply goes on. */
  readonly step: number;
  /** The same across its open side, where the ground begins; null when the thing is all round it. */
  readonly ends: number | null;
}
export interface Spots { readonly width: number; readonly height: number; readonly all: readonly Spot[] }

/** Half the width of the widest bite that is closed, as a share of the thing's long side; up to which difference from the ground, in Lab, a color is the ground's; and from which on it is not: so many times what the ground itself differs by, and between these two. */
const BITE = 0.035, SAME = 3, NOISE = 7, OTHER_LEAST = 4, OTHER_MOST = 14;
/** Tiles or a landscape: where the largest of these limits is too small for the ground, and this much of it lies beyond that, no color is foreign to it. */
const BUSY = 0.1;
/** The least spot, as a share of the thing, and how much of a bite's line must lie against the thing. */
const LEAST = 0.0004, HELD = 0.45;
/** A bite is given back where the thing goes on in it: the step at its line is less than this share of what tells it from the ground. A finger or a shadow has a step of its own. */
const GOES_ON = 0.45, GOES_ON_IN = 0.7, HELD_IN = 0.25, CLOSED = 0.12;
/** Paper and a white backdrop: the colors round the thing differ by less than this from their middle, in Lab, at three in four places. */
const FLAT = 1.2;
/** The step at the rim of a hole, in Lab: a gloss has none. */
const PLAIN = 5;
/** So near to the end of the photo, in pixels of the copy. */
const FRAME = 3;
/** A strip is at least this wide, as a share of the thing's long side. */
const STRIP = 0.006;

/** How far each cell lies from an even ground, or null where the ground is not even. It is read from every corner that is left, also where the thing fills the frame. */
function flatGround(lab: Float32Array, on: Runs, w: number, h: number, { x0, x1, y0, y1 }: Cells): Float32Array | null {
  const near = filledIn(new Uint8Array(w * h), grownRuns(on, 4), 1), at: number[] = [];
  for (let y = y0 + 2; y < y1 - 2; y += 2) for (let x = x0 + 2; x < x1 - 2; x += 2) if (!near[y * w + x]) at.push(y * w + x);
  if (at.length < 60) return null;
  const mid = [0, 1, 2].map((c) => middle(Float32Array.from(at, (p) => lab[p * 3 + c]!))), far = (p: number): number => Math.hypot(lab[p * 3]! - mid[0]!, lab[p * 3 + 1]! - mid[1]!, lab[p * 3 + 2]! - mid[2]!);
  if (Float32Array.from(at, far).sort()[Math.floor(at.length * 0.75)]! > FLAT) return null;
  const out = new Float32Array(w * h).fill(1e3);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) out[y * w + x] = far(y * w + x);
  return out;
}

/** `cover` is as large as `photo`, which is a copy of at most about a thousand pixels. */
export function spotsOf(photo: Pixels, cover: Uint8Array): Spots {
  const { height: h, width: w } = photo, on = atLeast(cover, 128), none: Spots = { width: w, height: h, all: [] };
  const thing = runsOf(on, w, h, 1), area = pixelsIn(thing), box = boxIn(thing);
  if (area < 400 || !box) return none;
  const { bottom: foot, left, right, top } = box;
  const long = Math.max(right - left, foot - top), room = (by: number): Cells => ({ x0: Math.max(0, Math.floor(left - long * by)), y0: Math.max(0, Math.floor(top - long * by)), x1: Math.min(w, Math.ceil(right + long * by)), y1: Math.min(h, Math.ceil(foot + long * by)) }), wide = room(0.26);
  const look = lookAt(photo, on, 1, w, h, wide), every = { ...look, inside: new Uint8Array(w * h).fill(1) }, off = flatGround(look.lab, thing, w, h, wide) ?? offGround(every, room(0.05), wide);
  const holes = openingsByGround(on, photo, true).filter(({ cells }) => cells.filter((p) => on[p]).length > cells.length * 0.5), all: Spot[] = holes.map(({ cells }) => spotOf('hole', cells, off));
  if (off) {
    const by = Math.max(3, Math.round(long * BITE)), closed = outsideOf(grownRuns(outsideOf(grownRuns(thing, by)), by));
    const around: number[] = [], under = outsideOf(thing), outside = chosenOf(under, partsOf(under, 0), ({ touchesFrame }) => touchesFrame);
    eachRun(outside, (from, end) => { for (let p = Math.ceil(from / 7) * 7; p < end; p += 7) if (off[p]! < 900) around.push(off[p]!); });
    const noise = middle(Float32Array.from(around)) * NOISE, other = Math.min(OTHER_MOST, Math.max(OTHER_LEAST, noise)), isBusy = noise > OTHER_MOST && around.filter((far) => far > OTHER_MOST).length > around.length * BUSY;
    // At the end of the photo nobody sees whether the thing goes on or its ground does: such a corner is no bite.
    const isAtFrame = (p: number): boolean => { const x = p % w, y = (p - x) / w; return x < FRAME || y < FRAME || x >= w - FRAME || y >= h - FRAME; };
    // A hole that is not closed by the first half width still has the thing all round.
    if (!isBusy) for (const { cells, rim } of parts(thoseOf(less(under, less(outside, closed)), (p) => off[p]! > other && off[p]! < 900))) if (!cells.some(isAtFrame) && rim.filter((p) => on[p]).length > rim.length * HELD) { const bite = spotOf('bite', cells, off); if (bite.step < bite.off * (bite.ends === null ? GOES_ON_IN : GOES_ON) && (bite.ends === null || bite.ends > Math.max(PLAIN, bite.step))) all.push(bite); }
    const thin = Math.max(2, Math.round(long * STRIP / 2)), core = grownRuns(outsideOf(grownRuns(outsideOf(thoseOf(thing, (p) => off[p]! < SAME)), thin)), thin), taken = new Set(all.flatMap((one) => one.cells));
    for (const { cells, rim } of parts(both(thing, core))) if (!cells.some((p) => taken.has(p))) {
      const isAtRim = rim.some((p) => !on[p]), spot = spotOf(isAtRim ? 'strip' : 'hole', cells, off);
      if (isAtRim || spot.step > PLAIN) all.push(spot);
    }
  }
  return { width: w, height: h, all };

  function spotOf(kind: Spot['kind'], cells: readonly number[], far: Float32Array | null): Spot {
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (const p of cells) { const x = p % w, y = (p - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); }
    const sorted = far ? cells.map((p) => far[p]!).sort((a, b) => a - b) : [0];
    const mine = new Set(cells), line = cells.flatMap((p) => [p + 1, p - 1, p + w, p - w].filter((q) => !mine.has(q))), ends = line.filter((q) => !on[q]).length < line.length * CLOSED ? null : stepOf(mine, (q) => on[q] === 0);
    // With the thing all round, a pale stone in a gold ring, the line is the ring's on one side: there a part of it is enough.
    return { kind, cells, step: stepOf(mine, (q) => on[q] === 1, kind === 'bite' && ends === null ? HELD_IN : 0.5) ?? 0, ends, box: { left: x0 / w, top: y0 / h, right: x1 / w, bottom: y1 / h }, share: cells.length / area, off: sorted[sorted.length >> 1]! };
  }
  /** Three cells to each side of the line, as the line itself is soft. */
  function stepOf(cells: ReadonlySet<number>, isThere: (q: number) => boolean, part = 0.5): number | null {
    const steps: number[] = [], { lab } = look;
    for (const p of cells) for (const by of [1, -1, w, -w]) if (!cells.has(p + by) && isThere(p + by)) {
      const a = [3, 2, 1, 0].map((n) => p - by * n).find((q) => cells.has(q))!, b = [4, 3, 2, 1].map((n) => p + by * n).find((q) => isThere(q) && !cells.has(q))!;
      steps.push(Math.hypot(lab[a * 3]! - lab[b * 3]!, lab[a * 3 + 1]! - lab[b * 3 + 1]!, lab[a * 3 + 2]! - lab[b * 3 + 2]!));
    }
    return steps.sort((a, b) => a - b)[Math.floor(steps.length * part)] ?? null;
  }
  /** Each part that is large enough, with what lies round it. */
  function parts(mask: Runs): { readonly cells: number[]; readonly rim: number[] }[] {
    const { ids, parts: all } = partsOf(mask, 0), out = all.map(({ pixels }) => (pixels > area * LEAST ? { cells: [] as number[], rim: [] as number[] } : null)), labels = new Int32Array(w * h);
    eachRun(mask, (from, end, run) => { labels.fill(ids[run]!, from, end); });
    eachRun(mask, (from, end, run) => { const id = ids[run]!, one = out[id - 1]; if (one) for (let p = from; p < end; p += 1) { one.cells.push(p); for (const by of [1, -1, w, -w]) if (labels[p + by] !== id) one.rim.push(p + by); } });
    return out.filter((one) => one !== null);
  }
}
