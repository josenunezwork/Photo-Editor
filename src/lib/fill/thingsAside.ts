/**
 * Keeps things out of what a patterned ground is copied from: a cable on floorboards, the arm of glasses on a table.
 *
 * `keepToPlainSurround` does this for a wall. A pattern has no one colour, so here a thing is told by its place: its
 * colours show in one or two spots of the outline and nowhere else, while those of the pattern come back all along it.
 */
import { Ground, HARD_STEP, depths } from './plainSurround';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** Cells along the longer side of the picture. */
const CELLS = 420;
/** Colours that at least this share of the outline resembles belong to the ground. */
const COMMON = 0.04;
/** So many spots of the outline may show something else, and so much of it beyond those. */
const MOST_THINGS = 3;
const MOST_STRAY = 0.03;
/** Ground that must be left to copy from, as a share of what was known. */
const LEAST_GROUND = 0.35;
/** A cable that cuts a corner of the hole goes in no farther than this share of the way to its middle, and is this much smaller than what goes. */
const CORNER = 0.45;
const MOSTLY_ELSE = 3;

/**
 * `state` with the things set aside (`FILL_IGNORED`). A cable that only cuts a corner of the hole, beside what is to go,
 * is left out of the hole as well. Null when there are no such things, or when they cannot be told from the ground.
 */
export function setThingsAside(image: TextureFillImage, state: Uint8Array): Uint8Array | null {
  const { width, height, data } = image;
  const f = Math.max(2, Math.ceil(Math.max(width, height) / CELLS));
  const w = Math.ceil(width / f), h = Math.ceil(height / f);
  const role = new Uint8Array(w * h), key = new Uint16Array(w * h), light = new Uint8Array(w * h);
  for (let y = 0, q = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, q += 1) {
    const sums = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    for (let j = y * f; j < Math.min(height, y * f + f); j += 1) for (let p = j * width + x * f, end = Math.min((j + 1) * width, p + f); p < end; p += 1) {
      const at = state[p]! * 4;
      for (let c = 0; c < 3; c += 1) sums[at + c] = sums[at + c]! + data[p * 4 + c]!;
      sums[at + 3] = sums[at + 3]! + 1;
    }
    role[q] = sums[FILL_HOLE * 4 + 3]! > 0 ? FILL_HOLE : sums[FILL_IGNORED * 4 + 3]! > 0 ? FILL_IGNORED : FILL_KNOWN;
    const at = role[q]! * 4, n = sums[at + 3]!, r = sums[at]! / n, g = sums[at + 1]! / n, b = sums[at + 2]! / n;
    key[q] = Ground.key(r | 0, g | 0, b | 0);
    light[q] = (r + 2 * g + b) / 4;
  }
  const around = (q: number, reach: number, visit: (cell: number) => void): void => {
    const x = q % w, y = (q / w) | 0;
    for (let j = Math.max(0, y - reach); j <= Math.min(h - 1, y + reach); j += 1) for (let i = Math.max(0, x - reach); i <= Math.min(w - 1, x + reach); i += 1) visit(j * w + i);
  };
  const onOutline = new Uint8Array(w * h), outline: number[] = [], ground = new Ground();
  for (let q = 0; q < role.length; q += 1) {
    if (role[q] !== FILL_HOLE || (role[q - 1] === FILL_HOLE && role[q + 1] === FILL_HOLE && role[q - w] === FILL_HOLE && role[q + w] === FILL_HOLE)) continue;
    around(q, 2, (cell) => { if (role[cell] === FILL_KNOWN && !onOutline[cell]) { onOutline[cell] = 1; outline.push(cell); ground.add(key[cell]!); } });
  }
  if (outline.length < 60) return null;
  ground.settle(COMMON);

  // The spots of the outline that show something else. One without a hard edge is a shadow, which lies on the ground.
  const spots: number[][] = [], soft: number[][] = [], seen = new Uint8Array(w * h);
  for (const start of outline) {
    if (seen[start] || ground.has(key[start]!)) continue;
    const cells = [start];
    seen[start] = 1;
    let step = 0;
    for (let n = 0; n < cells.length; n += 1) {
      const q = cells[n]!;
      around(q, 1, (cell) => { if (role[cell] === FILL_KNOWN) step = Math.max(step, Math.abs(light[cell]! - light[q]!)); });
      around(q, 2, (cell) => { if (onOutline[cell] && !seen[cell] && !ground.has(key[cell]!)) { seen[cell] = 1; cells.push(cell); } });
    }
    (step < HARD_STEP ? soft : spots).push(cells);
  }
  ground.accept(new Set(soft.flat().map((q) => key[q]!)));
  spots.sort((a, b) => b.length - a.length);
  if (spots.length === 0 || spots.slice(MOST_THINGS).reduce((sum, { length }) => sum + length, 0) > outline.length * MOST_STRAY) return null;

  const aside = new Uint8Array(w * h);
  let known = 0, left = 0;
  for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_KNOWN && !ground.has(key[q]!)) around(q, 1, (cell) => { if (role[cell] === FILL_KNOWN) aside[cell] = 1; });
  for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_KNOWN) { known += 1; if (!aside[q]) left += 1; }
  if (left < known * LEAST_GROUND) return null;

  const depth = depths(role, w, h), middle = depth.reduce((most, own) => Math.max(most, own), 0);
  for (const spot of spots) {
    // Along its own colours from this spot to the next one, never far in.
    const colors = [...new Set(spot.map((q) => key[q]!))], way = new Uint8Array(w * h), cells = spot.slice();
    const x = spot[0]! % w, y = Math.floor(spot[0]! / w);
    let out = 0, deep = 0;
    for (const q of spot) way[q] = 1;
    for (let n = 0; n < cells.length && deep <= middle * CORNER; n += 1) around(cells[n]!, 1, (cell) => {
      if (way[cell] || (role[cell] !== FILL_HOLE && !onOutline[cell]) || ground.has(key[cell]!) || !colors.some((color) => Ground.alike(color, key[cell]!))) return;
      way[cell] = 1;
      cells.push(cell);
      if (role[cell] !== FILL_HOLE) out = Math.max(out, Math.abs((cell % w) - x), Math.abs(Math.floor(cell / w) - y));
      deep = Math.max(deep, depth[cell]!);
    });
    // A rim that the outline runs along comes in and goes out as well, but right beside, and it is longer than deep.
    if (out < Math.max(8, spot.length / 2) || deep > middle * CORNER || deep < spot.length / 5) continue;
    // What goes is by far the larger part of what else is in the hole.
    let others = 0;
    for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_HOLE && !way[q] && !ground.has(key[q]!)) others += 1;
    if (others > MOSTLY_ELSE * cells.length) for (const q of cells) around(q, 1, (cell) => { aside[cell] = 1; });
  }
  const next = state.slice();
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) if (aside[((y / f) | 0) * w + ((x / f) | 0)]) next[p] = FILL_IGNORED;
  return next.includes(FILL_HOLE) ? next : null;
}
