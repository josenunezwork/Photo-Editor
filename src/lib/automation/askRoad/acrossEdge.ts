/**
 * A box around what goes is drawn by eye, and its edge may run through a thing. What lies mostly outside of it is a neighbor, and
 * its corner in the box stays; what only ends a little outside is the end of the thing itself, and goes along.
 */
import type { Pixels } from '@/lib/automation/askChain/types';

import { cellsOf, stepsFrom, type Cells } from './clearMark';

/** So many cells around the box are looked at; what goes on that far out is a neighbor. */
const AROUND = 26, FAR = 10;
/** A cell is so many pixels wide on a photo with this long side. */
const CELL = 3, LONG = 1400;
/** Colors that near, of 255, are one; the ground has at least this share of what lies around the box. */
const ONE = 24, SHARE = 0.22, ASKED = 420;
/** So near to a color of the ground, or to that with less light, is ground; a thing goes on over the edge in colors this near. */
const GROUND = 17, GOES_ON = 34, DARKEST = 0.8;
/** What runs over more of the box's edge than this share is no corner but ground. */
const CORNER = 0.25;
/** And so much of the box is no corner either. */
const LARGE = 0.15;
/** The corner in the box has a color of its thing, this near, and all around it most is such a cell. */
const OWN = 20, MOST = 5;
/** A thing ends at an edge: from its cells to the ground two farther out it is such a step, mostly. A fold or a light on water has none, and on a rough ground, a rock or a hedge, it stands out from the ground's own steps by so many times. */
const EDGE = 26, TIMES = 2, NEAR = 6;
/** A piece by itself, like the last letter of a line, belongs to an end that is so near. */
const LETTER = 7;
/** An end has so many cells at least; and where more such pieces lie around the box by themselves, the ground is made of them. */
const LEAST = 5, ROUGH = 12;

const offs = [-1, 0, 1].flatMap((v) => [-1, 0, 1].map((u) => [u, v] as const)).filter(([u, v]) => u || v);
const beside = (at: number, { high, wide }: Cells): number[] => { const x = at % wide, y = (at - x) / wide; return offs.flatMap(([u, v]) => (x + u >= 0 && x + u < wide && y + v >= 0 && y + v < high ? [at + v * wide + u] : [])); };

/** Told from the colors around the box: what is ground there. Null where nothing is so common that it could be. */
function groundOf({ colors }: Cells, ring: readonly number[]): ((at: number) => boolean) | null {
  const color = (at: number): readonly [number, number, number] => [colors[at * 3]!, colors[at * 3 + 1]!, colors[at * 3 + 2]!], off = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
  let left = ring.filter((_, n) => n % Math.max(1, Math.ceil(ring.length / ASKED)) === 0).map(color);
  const all = left.length, grounds: (readonly number[])[] = [];
  while (left.length) {
    const near = left.map((one) => left.filter((other) => off(one, other) < ONE).length), most = Math.max(...near), mid = left[near.indexOf(most)]!;
    if (most < SHARE * all) break;
    grounds.push(...left.filter((one) => off(one, mid) < ONE)); left = left.filter((one) => off(one, mid) >= ONE);
  }
  if (!grounds.length) return null;
  const few = grounds.filter((_, n) => n % Math.max(1, Math.ceil(grounds.length / 90)) === 0);
  return (at) => { const c = color(at); return few.some((g) => { const share = (c[0] * g[0]! + c[1] * g[1]! + c[2] * g[2]!) / Math.max(1, g[0]! ** 2 + g[1]! ** 2 + g[2]! ** 2); return off(c, g) < GROUND || (share > DARKEST && share < 1 && off(c, g.map((one) => one * share)) < GROUND / 2); }); };
}

/** `neighbors`: what stays of the box, the corner of a thing beside it. `ends`: what goes along with the box. */
export interface Across { readonly neighbors: Uint8Array; readonly ends: Uint8Array }
/** `mark`: 1 in one box. Null where nothing runs over its edge, or where its ground cannot be told. */
export function acrossEdge(photo: Pixels, mark: Uint8Array): Across | null {
  const { height, width } = photo, by = Math.max(1, Math.round(CELL * Math.max(width, height) / LONG)), cells = cellsOf(photo, by), { colors, high, wide } = cells, cellOf = (p: number): number => Math.floor(Math.floor(p / width) / by) * wide + Math.floor((p % width) / by);
  const inside = new Uint8Array(wide * high);
  mark.forEach((is, p) => { if (is) inside[cellOf(p)] = 1; });
  const far = stepsFrom(inside, wide, high, AROUND), isGround = groundOf(cells, [...far.keys()].filter((at) => far[at]! > 1 && far[at] !== 255));
  if (!isGround) return null;
  const isThing = Uint8Array.from(far, (step, at) => Number(step !== 255 && !isGround(at))), off = (a: number, b: number): number => Math.hypot(colors[a * 3]! - colors[b * 3]!, colors[a * 3 + 1]! - colors[b * 3 + 1]!, colors[a * 3 + 2]! - colors[b * 3 + 2]!);
  const pieceOf = (from: number, isIn: boolean, seen: Set<number>): number[] => { const out = [from]; seen.add(from); for (const at of out) for (const to of beside(at, cells)) if (isThing[to] && !seen.has(to) && Boolean(inside[to]) === isIn) { seen.add(to); out.push(to); } return out; };
  const isEdged = (all: ReadonlySet<number>, isIn: boolean): boolean => {
    const twoOff = (one: number): number[] => offs.flatMap(([u, v]) => { const x = one % wide + u * 2, y = Math.floor(one / wide) + v * 2; return x >= 0 && x < wide && y >= 0 && y < high ? [y * wide + x] : []; }), atShare = (list: number[], share: number): number => list.sort((a, b) => a - b)[Math.floor(list.length * share)] ?? 0;
    const steps = [...all].flatMap((one) => twoOff(one).filter((to) => !all.has(to) && Boolean(inside[to]) === isIn && !isThing[to]).map((to) => off(one, to)));
    const near = stepsFrom(Uint8Array.from(inside, (_, at) => Number(all.has(at))), wide, high, NEAR), usual = [...near.keys()].filter((at) => near[at]! > 1 && near[at] !== 255 && !inside[at] && !isThing[at]).flatMap((at) => twoOff(at).filter((to) => near[to]! > 1 && near[to] !== 255 && !inside[to] && !isThing[to]).map((to) => off(at, to)));
    return steps.length > 0 && atShare(steps, 0.5) > Math.max(EDGE, TIMES * atShare(usual, 0.7));
  };
  const border = far.reduce((sum, step) => sum + Number(step === 1), 0), room = inside.reduce((sum, is) => sum + is, 0), outer = new Set<number>(), stays = new Uint8Array(wide * high), ends = new Uint8Array(wide * high), loose: number[][] = [];
  let crumbs = 0;
  const broad = new Set<number>(), rims = new Uint8Array(wide * high);
  far.forEach((step, at) => {
    if (!step || step === 255 || !isThing[at] || outer.has(at)) return;
    const piece = pieceOf(at, false, outer), over = piece.flatMap((one) => (far[one] === 1 ? beside(one, cells).filter((to) => inside[to] && isThing[to] && off(one, to) < GOES_ON) : []));
    const most = piece.reduce((sum, one) => Math.max(sum, far[one]!), 0);
    if (!over.length) { crumbs += 1; if (most <= FAR + LETTER) loose.push(piece); return; }
    if (most > FAR) {
      for (const one of piece) broad.add(one);
      if (piece.filter((one) => far[one] === 1).length > CORNER * border) return;
      const corner = [...new Set(over)], own = piece.filter((one) => corner.some((to) => Math.max(Math.abs(one % wide - to % wide), Math.abs(Math.floor(one / wide) - Math.floor(to / wide))) < AROUND)), few = own.filter((_, n) => n % Math.max(1, Math.ceil(own.length / 200)) === 0), isOwn = (one: number): boolean => few.some((to) => off(one, to) < OWN), found = new Set(corner.filter(isOwn));
      for (const one of found) for (const to of beside(one, cells)) if (inside[to] && isThing[to] && !found.has(to) && isOwn(to)) found.add(to);
      if (found.size > LARGE * room || !isEdged(found, true)) return;
      for (const one of found) if (beside(one, cells).filter((to) => found.has(to) || (outer.has(to) && !inside[to])).length >= MOST) stays[one] = 1;
      far.forEach((_, one) => { if (inside[one] && !found.has(one) && beside(one, cells).filter((to) => found.has(to) || (outer.has(to) && !inside[to])).length > MOST) stays[one] = 1; });
      return;
    }
    const seen = new Set<number>(), within = over.reduce((sum, one) => sum + (seen.has(one) ? 0 : pieceOf(one, true, seen).length), 0);
    if (piece.length < LEAST) return;
    if (within >= piece.length && isEdged(new Set(piece), false)) for (const one of piece) ends[one] = 1; else loose.push(piece);
  });
  // A thing that lies right at the edge of the box has its thin rim outside of it, where plain ground begins right behind that.
  for (const at of far.keys()) if (inside[at] && isThing[at] && !stays[at]) for (const to of beside(at, cells)) if (far[to] === 1 && !broad.has(to) && beside(to, cells).flatMap((one) => (far[one] === 2 ? [one, ...beside(one, cells)] : [])).every((one) => far[one]! < 2 || !isThing[one])) rims[to] = 1;
  if (crumbs > ROUGH) { ends.fill(0); rims.fill(0); }
  if (!stays.includes(1) && !ends.includes(1) && !rims.includes(1)) return null;
  const near = stepsFrom(ends, wide, high, LETTER);
  for (const piece of loose) if (piece.some((one) => near[one] !== 255)) for (const one of piece) ends[one] = 1;
  // The soft rim of an end goes with it.
  const rim = stepsFrom(ends, wide, high, 1);
  return { neighbors: mark.map((is, p) => Number(is && stays[cellOf(p)])), ends: mark.map((is, p) => Number(!is && (rim[cellOf(p)] !== 255 || rims[cellOf(p)]! > 0))) };
}
