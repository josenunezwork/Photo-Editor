/**
 * The soft fade around a thing that has to go: the blurred edge of a shadow, the shade a tag lays on the table.
 *
 * A mark ends where the thing ends. What fades out beyond it stays, the fill takes it for the ground, and a ghost in the
 * shape of the thing is left. So from the mark outwards every cell goes too that is not yet as the ground farther out
 * is, as long as it comes nearer to it with each step. A hard edge, another thing's own shadow and busy ground end it.
 * Unlike `softRim`, which looks along rays from the middle of a round spot, this follows an outline of any shape.
 */
import { spanSurface } from './textureFill';

/** The fade is followed so far: this share of the picture's longer side. */
const REACH = 1 / 22;
/** Beside the mark its own outline may be a hard one, for so many cells. */
const OUTLINE = 3;
/** Levels across two cells that make a hard edge. */
const HARD = 24;
/** Ground whose cells differ more than this from those around them is busy: nothing can be told there. */
const BUSY = 3;
/** Fewer levels than this away from the ground cannot be seen; so much may a fade come back on its way, by its grain. */
const CLEAN = 2;
const GRAIN = 1.2;
/** Ground on the other side of an edge is the same one while it differs by less than this. */
const SAME = 16;
/** So many clean cells go with it. */
const MARGIN = 2;

const around = (w: number): readonly number[] => [-1, 1, -w, w, -w - 1, -w + 1, w - 1, w + 1];
const apart = (one: ArrayLike<number>, p: number, other: ArrayLike<number>, q: number): number => Math.max(
  Math.abs(one[p * 3]! - other[q * 3]!), Math.abs(one[p * 3 + 1]! - other[q * 3 + 1]!), Math.abs(one[p * 3 + 2]! - other[q * 3 + 2]!));

/** Each cell as the mean of the nine around it, so that grain is no edge. */
function evened(rgba: ArrayLike<number>, w: number, h: number): Float64Array {
  const out = new Float64Array(w * h * 3);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let n = 0, r = 0, g = 0, b = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u += 1) {
      const o = (v * w + u) * 4;
      n += 1; r += rgba[o]!; g += rgba[o + 1]!; b += rgba[o + 2]!;
    }
    out.set([r / n, g / n, b / n], (y * w + x) * 3);
  }
  return out;
}

/** The cells of the fade around `mark`, or null when there is none to be seen. */
export function softFade(rgba: ArrayLike<number>, w: number, h: number, mark: Uint8Array): Uint8Array | null {
  const reach = Math.round(Math.max(w, h) * REACH), light = evened(rgba, w, h), steps = around(w);
  const next = (p: number, step: number): number => { const q = p + step; return q < 0 || q >= mark.length || Math.abs((q % w) - (p % w)) > 1 ? -1 : q; };
  const isHard = (p: number): boolean => {
    const x = p % w, y = (p - x) / w;
    return apart(light, p - Math.min(1, x), light, p + Math.min(1, w - 1 - x)) > HARD || apart(light, y > 0 ? p - w : p, light, y < h - 1 ? p + w : p) > HARD;
  };
  // How many steps from the mark each cell lies, over no hard edge but the mark's own.
  const far = new Uint16Array(mark.length);
  let front: number[] = [];
  for (let p = 0; p < mark.length; p += 1) if (mark[p]) front.push(p);
  if (front.length === 0) return null;
  const near: number[] = [];
  for (let d = 1; d <= OUTLINE; d += 1) {
    const out: number[] = [];
    for (const p of front) for (const step of steps) { const q = next(p, step); if (q >= 0 && !mark[q] && !far[q]) { far[q] = d; out.push(q); } }
    near.push(...out); front = out;
  }
  const last = Math.ceil(reach * 1.5);
  front = front.filter((p) => !isHard(p));
  for (let d = OUTLINE + 1; d <= last; d += 1) {
    const out: number[] = [];
    for (const p of front) for (const step of steps) { const q = next(p, step); if (q >= 0 && !mark[q] && !far[q] && !isHard(q)) { far[q] = d; out.push(q); } }
    front = out;
  }
  // The pieces of ground those edges part, each with what it shows farther out.
  const piece = new Uint16Array(mark.length), grounds: { cells: number; seen: [number, number, number]; touches: number }[] = [];
  for (const seed of near) {
    if (piece[seed] || isHard(seed)) continue;
    const id = grounds.length + 1, ground = { cells: 0, seen: [0, 0, 0] as [number, number, number], touches: 0 };
    grounds.push(ground); piece[seed] = id;
    const all = [seed];
    for (let at = 0; at < all.length; at += 1) {
      const p = all[at]!;
      if (far[p]! <= OUTLINE) ground.touches += 1;
      if (far[p]! > reach) { ground.cells += 1; for (const c of [0, 1, 2] as const) ground.seen[c] += light[p * 3 + c]!; }
      for (const step of steps) { const q = next(p, step); if (q >= 0 && far[q] && !piece[q] && !isHard(q)) { piece[q] = id; all.push(q); } }
    }
    if (ground.cells > 0) for (const c of [0, 1, 2] as const) ground.seen[c] /= ground.cells;
  }
  const main = grounds.filter(({ cells }) => cells > 0).sort((a, b) => b.touches - a.touches)[0];
  if (!main) return null;
  const isGround = grounds.map(({ cells, seen }) => cells > 0 && apart(seen, 0, main.seen, 0) <= SAME);

  // The ground as it would be without the thing: what lies past the reach, spanned over all the rest.
  const ground = Float64Array.from(light), free = new Uint8Array(mark.length).fill(1);
  let known = 0, busy = 0;
  for (let p = 0; p < mark.length; p += 1) {
    if (!piece[p] || !isGround[piece[p]! - 1] || far[p]! <= reach) continue;
    free[p] = 0; known += 1;
    const o = p * 4;
    busy += Math.max(Math.abs(rgba[o]! - light[p * 3]!), Math.abs(rgba[o + 1]! - light[p * 3 + 1]!), Math.abs(rgba[o + 2]! - light[p * 3 + 2]!));
  }
  if (known < reach || busy / known > BUSY) return null;
  for (let p = 0; p < mark.length; p += 1) if (free[p]) ground.set(main.seen, p * 3);
  spanSurface(ground, free, w, h, undefined);

  // Outwards from the mark while a cell is off the ground, and no farther off than the one before it.
  const off = (p: number): number => apart(light, p, ground, p);
  const fade = new Uint8Array(mark.length);
  let edge = near.filter((p) => piece[p] && isGround[piece[p]! - 1] && off(p) > CLEAN);
  for (const p of edge) fade[p] = 1;
  while (edge.length > 0) {
    const out: number[] = [];
    for (const p of edge) for (const step of steps) {
      const q = next(p, step);
      if (q < 0 || mark[q] || fade[q] || far[q]! > reach || !piece[q] || !isGround[piece[q]! - 1]) continue;
      const left = off(q);
      if (left <= CLEAN || left > off(p) + GRAIN) continue;
      fade[q] = 1; out.push(q);
    }
    edge = out;
  }
  // Evening out lays the thing itself over the first cells beside it; that is no fade.
  if (!fade.some((on, p) => on && far[p]! >= OUTLINE)) return null;
  for (let round = 0; round < MARGIN; round += 1) {
    const rim: number[] = [];
    for (let p = 0; p < fade.length; p += 1) if (fade[p]) for (const step of steps) { const q = next(p, step); if (q >= 0 && !fade[q] && !mark[q] && piece[q] && isGround[piece[q]! - 1]) rim.push(q); }
    for (const q of rim) fade[q] = 1;
  }
  return fade;
}
