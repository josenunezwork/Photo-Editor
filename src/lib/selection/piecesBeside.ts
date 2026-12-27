// What a finder left out of a thing: the saucer under a cup, a side in the dark. It stands beside the thing, differs from
// the ground, and ends toward the ground in a line of its own; a shadow fades out. Whether it belongs to the thing is not
// told here: the finder is asked at the piece, and has the thing in its answer when it does.

import { depthOf, lookAt, middle, offGround, type Box, type Photo } from './openingsByGround';

/** Room round the thing's box in which a piece is looked for, and up to where the ground is read, as shares of the box. */
const ROOM = 0.12, GROUND_ROOM = 0.4;
/** A piece differs from the ground by this share of the step at the thing's own outline, in Lab, within these bounds. */
const DIFFERS = 0.3, BOUNDS = [6, 14] as const;
/** Smallest and largest piece, as shares of the thing, and how many are asked about. */
const LEAST = 0.02, MOST = 1.3, ASKED = 4;
/** The finder's answer at a piece has this much of the thing, and no more than this of itself is neither. */
const HAS = 0.6, ELSE = 0.1;
/** So much of the piece differs from the ground, and its own line toward the ground is this share of the thing's. */
const APART = 0.6, LINE = 0.45;
/** Share of a piece's line that it has in common with the thing: a hole all round has all of it, another thing next to it hardly any. */
const SHARED = [0.04, 0.95] as const;

export interface PiecesBeside {
  /** The middle of each piece, the largest first. */
  readonly places: readonly { readonly x: number; readonly y: number }[];
  /** The cells that a finder's answer at such a place adds to the thing; null where they are no part of it. */
  readonly added: (answer: Uint8Array, place: { readonly x: number; readonly y: number }) => Uint8Array | null;
}

/** All cells of `among` that hang together with the first ones. */
function together(among: Uint8Array, start: number, w: number): number[] {
  const cells = [start];
  among[start] = 0;
  for (const i of cells) for (const j of [i - 1, i + 1, i - w, i + w]) if (among[j]) { among[j] = 0; cells.push(j); }
  return cells;
}

/** `on` is 1 in the thing, in a small photo. Null where there is too little ground to tell. */
export function piecesBeside(on: Uint8Array, photo: Photo): PiecesBeside | null {
  const { height: h, width: w } = photo, sides = [-1, 1, -w, w];
  let x0 = w, x1 = 0, y0 = h, y1 = 0, area = 0;
  on.forEach((v, i) => { if (v) { const x = i % w, y = Math.floor(i / w); area += 1; x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); } });
  const size = Math.max(x1 - x0, y1 - y0), grown = (share: number, more: number): Box => { const by = Math.ceil(size * share) + more; return { x0: Math.max(0, x0 - by), y0: Math.max(0, y0 - by), x1: Math.min(w, x1 + by), y1: Math.min(h, y1 + by) }; };
  if (!area) return null;
  const box = grown(ROOM, 3), wide = grown(GROUND_ROOM, 12), { lab } = lookAt(photo, on, 1, w, h, wide), off = offGround({ w, h, lab, inside: new Uint8Array(w * h).fill(1) }, box, wide);
  if (!off) return null;
  const step = (i: number, side: number): number => { const a = (i - side) * 3, b = (i + side * 2) * 3; return Math.hypot(lab[a]! - lab[b]!, lab[a + 1]! - lab[b + 1]!, lab[a + 2]! - lab[b + 2]!) || 0; };
  const lineOf = (cells: Iterable<number>, inside: Uint8Array, beyond: Uint8Array): number[] => { const steps: number[] = []; for (const i of cells) for (const side of sides) if (!inside[i + side] && !beyond[i + side]) steps.push(step(i, side)); return steps; };
  const none = new Uint8Array(w * h), thing = [...on.keys()].filter(i => on[i]), own = Math.max(4, middle(Float32Array.from(lineOf(thing, on, none)))), apart = Math.max(BOUNDS[0], Math.min(BOUNDS[1], own * DIFFERS));
  // Two cells within the box: beyond it nothing is read, and the ground there counts as far off.
  const left = Uint8Array.from(off, (d, i) => { const x = i % w, y = Math.floor(i / w); return Number(!on[i] && d > apart && x >= box.x0 + 2 && x < box.x1 - 2 && y >= box.y0 + 2 && y < box.y1 - 2); });
  const deep = depthOf(left, w, h), found: number[][] = [];
  for (let i = 0; i < left.length; i += 1) if (left[i]) { const cells = together(left, i, w); if (cells.length >= area * LEAST && cells.some(j => sides.some(side => on[j + side]))) found.push(cells); }
  const places = found.sort((a, b) => b.length - a.length).slice(0, ASKED).map(cells => { const i = cells.reduce((best, j) => (deep[j]! > deep[best]! ? j : best)); return { x: i % w + 0.5, y: Math.floor(i / w) + 0.5 }; });
  return { places, added: (answer, { x, y }) => {
    const rest = answer.map((v, i) => Number(v >= 128 && !on[i])), at = Math.floor(y) * w + Math.floor(x), all = answer.reduce((sum, v) => sum + Number(v >= 128), 0), beside = rest.reduce((sum, v) => sum + v, 0);
    if (!rest[at] || all - beside < area * HAS) return null;
    const cells = together(rest, at, w), piece = new Uint8Array(w * h);
    for (const i of cells) piece[i] = 1;
    const outer = lineOf(cells, piece, on), inner = cells.reduce((sum, i) => sum + sides.filter(side => on[i + side]).length, 0), shared = inner / (inner + outer.length);
    return cells.length >= area * LEAST && cells.length <= area * MOST && beside - cells.length <= all * ELSE && shared >= SHARED[0] && shared <= SHARED[1]
      && cells.filter(i => off[i]! > apart).length >= cells.length * APART && middle(Float32Array.from(outer)) >= own * LINE ? piece : null;
  } };
}
