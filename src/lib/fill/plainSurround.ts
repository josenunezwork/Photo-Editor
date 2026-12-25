/**
 * Whether a selection lies on plain ground, judged along its own outline, before Content-Aware Fill looks for sources.
 *
 * The fill settles its structure on a small copy, where one pixel can stand for 32. There, anything within some 60
 * pixels of the selection counts as its surround, and an object the selection only grazes counts as much as the wall
 * it stands on: a lock taken off a white page came back as two other locks. So the outline is read at half size first.
 * Where it is plain but for objects that end at it, every pixel that is not that ground is set aside.
 */
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** Colour distance within which two colours are the same ground. */
const REACH = 26;
/** A colour that at least this share of the outline resembles is ground. */
const COMMON = 0.12;
/** With more of the outline than this taken up by objects, the selection does not lie on plain ground. */
const MOST_OBJECT = 0.45;
/** The same for a single object: one this large is itself a surface the selection lies on. */
const LARGEST_OBJECT = 0.25;
/** An object has a step of at least this much between neighbours somewhere; a soft shadow has none, and is ground. */
export const HARD_STEP = 30;
/** Two sides of an object are different ground from this colour distance on; between, it is the soft edge of the object. */
const OTHER_GROUND = 44;
/** Neighbours of ground this far apart are a line or a pattern, and the share of the outline that may show one. */
const PATTERN_STEP = 12;
const MOST_PATTERN = 0.12;
/** Fewest cells of an object at the outline; less is grain. */
const LEAST_RUN = 2;
/** How far a selection may reach into an object it only grazes, as a share of the way to its middle and in cells. */
const GRAZE_SHARE = 0.1;
const GRAZE_LEAST = 2;
const GRAZE_MOST = 20;
/** More than this of the hole taken up by something beside a line, in cells and as a share: that is what goes, not the line. */
const BESIDE_LEAST = 12;
const BESIDE_SHARE = 0.005;
/** Ground that must be left to copy from, as a share of what was known. */
const LEAST_GROUND = 0.2;

const BITS = 5;
const DROP = 8 - BITS;
const CELL = 1 << DROP;

/** Colours by 8-level cells: how many outline cells each holds, and whether a colour is ground. */
export class Ground {
  private readonly counts = new Map<number, number>();
  private readonly known = new Map<number, boolean>();
  private readonly ground: number[] = [];
  private total = 0;

  static key(r: number, g: number, b: number): number { return ((r >> DROP) << (2 * BITS)) | ((g >> DROP) << BITS) | (b >> DROP); }
  static alike(a: number, b: number, reach = REACH): boolean {
    const mask = (1 << BITS) - 1;
    const dr = ((a >> (2 * BITS)) - (b >> (2 * BITS))) * CELL;
    const dg = (((a >> BITS) & mask) - ((b >> BITS) & mask)) * CELL;
    const db = ((a & mask) - (b & mask)) * CELL;
    return dr * dr + dg * dg + db * db <= reach * reach;
  }

  add(key: number): void { this.counts.set(key, (this.counts.get(key) ?? 0) + 1); this.total += 1; }
  settle(common = COMMON): void {
    for (const key of this.counts.keys()) if (this.share(key) >= this.total * common) this.ground.push(key);
  }
  /** How many outline cells look like this colour. */
  share(key: number): number {
    let alike = 0;
    for (const [other, count] of this.counts) if (Ground.alike(key, other)) alike += count;
    return alike;
  }
  /** Whether shades of the ground lead from one colour to the other in small steps, as they do on lit paper or a wall. */
  runsInto(from: number, to: number): boolean {
    const reached = [from];
    const left = new Set(this.ground);
    for (let n = 0; n < reached.length; n += 1) {
      if (Ground.alike(reached[n]!, to)) return true;
      for (const other of left) if (Ground.alike(reached[n]!, other)) { left.delete(other); reached.push(other); }
    }
    return false;
  }
  /** Colours of a soft shadow join the ground. */
  accept(keys: Iterable<number>): void { this.ground.push(...keys); this.known.clear(); }
  has(key: number): boolean {
    let is = this.known.get(key);
    if (is === undefined) { is = this.ground.some((other) => Ground.alike(key, other)); this.known.set(key, is); }
    return is;
  }
}

/** How many cells each cell of the hole lies from its nearest edge. */
export function depths(role: Uint8Array, w: number, h: number): Uint16Array {
  const depth = new Uint16Array(w * h);
  for (let q = 0; q < depth.length; q += 1) if (role[q] === FILL_HOLE) depth[q] = 1 + Math.min(q % w > 0 ? depth[q - 1]! : 0, q >= w ? depth[q - w]! : 0);
  for (let q = depth.length - 1; q >= 0; q -= 1) if (role[q] === FILL_HOLE) {
    depth[q] = Math.min(depth[q]!, 1 + Math.min(q % w < w - 1 ? depth[q + 1]! : 0, q < depth.length - w ? depth[q + w]! : 0));
  }
  return depth;
}
/** The same for the middle of the hole. */
const deepest = (role: Uint8Array, w: number, h: number): number => depths(role, w, h).reduce((most, depth) => Math.max(most, depth), 0);

/**
 * `state` with everything that is not the plain ground around the selection set aside (`FILL_IGNORED`), and with the
 * edge of a merely grazed object left out of the hole. Null when the selection does not lie on plain ground, or when
 * nothing needs setting aside: the fill then goes on as it is.
 */
export function keepToPlainSurround(image: TextureFillImage, state: Uint8Array): Uint8Array | null {
  const { width, height, data } = image;
  const w = (width + 1) >> 1, h = (height + 1) >> 1;
  const role = new Uint8Array(w * h);
  const key = new Uint16Array(w * h);
  const luma = new Uint8Array(w * h);
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let hole = false, ignored = false;
    for (let j = y * 2; j < Math.min(height, y * 2 + 2); j += 1) for (let i = x * 2; i < Math.min(width, x * 2 + 2); i += 1) {
      const s = state[j * width + i];
      if (s === FILL_HOLE) hole = true; else if (s === FILL_IGNORED) ignored = true;
    }
    const q = y * w + x;
    const own = hole ? FILL_HOLE : ignored ? FILL_IGNORED : FILL_KNOWN;
    role[q] = own;
    let r = 0, g = 0, b = 0, n = 0;
    for (let j = y * 2; j < Math.min(height, y * 2 + 2); j += 1) for (let i = x * 2; i < Math.min(width, x * 2 + 2); i += 1) {
      const p = j * width + i;
      if (state[p] !== own) continue;
      r += data[p * 4]!; g += data[p * 4 + 1]!; b += data[p * 4 + 2]!; n += 1;
    }
    r = (r / n) | 0; g = (g / n) | 0; b = (b / n) | 0;
    key[q] = Ground.key(r, g, b);
    luma[q] = (r + 2 * g + b) >> 2;
    if (hole) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  if (x1 < 0) return null;

  /** Calls `visit` for the cells within `reach` of `q`, itself left out. */
  const around = (q: number, reach: number, visit: (cell: number) => void): void => {
    const x = q % w, y = (q / w) | 0;
    for (let j = Math.max(0, y - reach); j <= Math.min(h - 1, y + reach); j += 1) {
      for (let i = Math.max(0, x - reach); i <= Math.min(w - 1, x + reach); i += 1) if (j !== y || i !== x) visit(j * w + i);
    }
  };

  // The outline: known cells within two of the hole.
  const onOutline = new Uint8Array(w * h);
  for (let y = y0; y <= y1; y += 1) for (let x = x0; x <= x1; x += 1) {
    const q = y * w + x;
    if (role[q] !== FILL_HOLE || (x > 0 && x < w - 1 && y > 0 && y < h - 1
      && role[q - 1] === FILL_HOLE && role[q + 1] === FILL_HOLE && role[q - w] === FILL_HOLE && role[q + w] === FILL_HOLE)) continue;
    around(q, 2, (cell) => { if (role[cell] === FILL_KNOWN) onOutline[cell] = 1; });
  }
  const outline: number[] = [];
  const ground = new Ground();
  for (let q = 0; q < onOutline.length; q += 1) if (onOutline[q]) { outline.push(q); ground.add(key[q]!); }
  if (outline.length < 24) return null;
  ground.settle();

  // A pattern (doors, bricks, print) has to be continued with all that belongs to it, not only with its usual colour.
  let patterned = 0, meets = false;
  for (const q of outline) {
    if (!ground.has(key[q]!)) continue;
    let step = 0;
    around(q, 1, (cell) => {
      if (!onOutline[cell] || !ground.has(key[cell]!)) return;
      step = Math.max(step, Math.abs(luma[cell]! - luma[q]!));
      // Two surfaces that meet right here: the edge between them has to go on through the hole.
      meets ||= !Ground.alike(key[q]!, key[cell]!, OTHER_GROUND) && !ground.runsInto(key[q]!, key[cell]!);
    });
    if (step >= PATTERN_STEP) patterned += 1;
  }
  if (meets || patterned > outline.length * MOST_PATTERN) return null;

  // What is not ground on the outline, in connected runs.
  const runs: { readonly cells: number[]; readonly ends: number[]; readonly step: number }[] = [];
  const seen = new Uint8Array(w * h);
  for (const start of outline) {
    if (seen[start] || ground.has(key[start]!)) continue;
    const cells = [start];
    const ends: number[] = [];
    let step = 0;
    seen[start] = 1;
    for (let n = 0; n < cells.length; n += 1) {
      const q = cells[n]!;
      around(q, 1, (cell) => { if (role[cell] === FILL_KNOWN) step = Math.max(step, Math.abs(luma[cell]! - luma[q]!)); });
      around(q, 2, (cell) => {
        if (!onOutline[cell] || seen[cell]) return;
        if (ground.has(key[cell]!)) { ends.push(key[cell]!); return; }
        seen[cell] = 1; cells.push(cell);
      });
    }
    if (cells.length >= LEAST_RUN) runs.push({ cells, ends, step });
  }
  const objects = runs.filter((run) => run.step >= HARD_STEP);

  /** The cells of the hole that `like` accepts and that hang together with these outline cells. */
  const reachedFrom = (cells: readonly number[], like: (cell: number) => boolean): Uint8Array => {
    const reached = new Uint8Array(w * h);
    const list: number[] = [];
    const take = (from: number, reach: number): void => around(from, reach, (cell) => {
      if (role[cell] === FILL_HOLE && !reached[cell] && like(cell)) { reached[cell] = 1; list.push(cell); }
    });
    for (const q of cells) take(q, 2);
    for (let n = 0; n < list.length; n += 1) take(list[n]!, 1);
    return reached;
  };
  const touches = (reached: Uint8Array, cells: readonly number[]): boolean => cells.some((q) => {
    let is = false;
    around(q, 2, (cell) => { if (reached[cell]) is = true; });
    return is;
  });
  /**
   * Whether the same thing comes out on two sides of what is being removed: a cable behind a bottle has to go on. Two
   * drawings that end in the selection are not that, and neither is a cable seen all the way through it with nothing
   * else there: that cable is what is being removed.
   */
  const goesOnBehind = (parts: readonly (readonly number[])[]): boolean => parts.some((one, index) => {
    const colors = [...new Set(one.map((q) => key[q]!))];
    const like = (cell: number): boolean => colors.some((color) => Ground.alike(color, key[cell]!));
    const matching = parts.slice(index + 1).filter((other) => other.filter(like).length > other.length / 2);
    if (matching.length === 0) return false;
    const covered = reachedFrom(one, (cell) => !ground.has(key[cell]!));
    const joined = matching.filter((other) => touches(covered, other));
    if (joined.length === 0) return false;
    const seen = reachedFrom(one, (cell) => like(cell) && !ground.has(key[cell]!));
    if (joined.some((other) => !touches(seen, other))) return true;
    // Something of the line's own color sits on it: what was followed is thicker than the line where it comes in.
    if (deepest(seen, w, h) > one.length / 4 + 2) return true;
    let holes = 0, beside = 0;
    for (let q = 0; q < role.length; q += 1) if (role[q] === FILL_HOLE) {
      holes += 1;
      if (seen[q] || ground.has(key[q]!)) continue;
      let edge = false;
      around(q, 2, (cell) => { if (seen[cell]) edge = true; });
      if (!edge) beside += 1;
    }
    return beside > Math.max(BESIDE_LEAST, holes * BESIDE_SHARE);
  });
  ground.accept(new Set(runs.filter((run) => run.step < HARD_STEP).flatMap((run) => run.cells.map((q) => key[q]!))));
  if (objects.reduce((sum, run) => sum + run.cells.length, 0) > outline.length * MOST_OBJECT) return null;
  if (objects.some((run) => run.cells.length > outline.length * LARGEST_OBJECT)) return null;
  for (const run of objects) {
    // Different ground on its two sides: the edge between two surfaces, which has to go on through the hole.
    // The end that most of the outline looks like: the few cells right beside the object are half object.
    let usual = 0, most = -1;
    for (const end of new Set(run.ends)) { const share = ground.share(end); if (share > most) { most = share; usual = end; } }
    const others = run.ends.filter((end) => !Ground.alike(usual, end, OTHER_GROUND));
    if (others.length <= run.ends.length * 0.25) continue;
    // A soft edge has such colors too, but only a few cells of each; a second surface goes on along the outline.
    const surface = outline.filter((q) => !Ground.alike(usual, key[q]!, OTHER_GROUND) && others.some((end) => Ground.alike(end, key[q]!))
      && !run.cells.includes(q)).length;
    if (surface > outline.length * COMMON) return null;
  }
  if (goesOnBehind(objects.map((run) => run.cells))) return null;

  // Everything known that is not this ground, with two cells around it for its soft edge.
  const foreign = new Uint8Array(w * h);
  let known = 0, aside = 0;
  for (let q = 0; q < role.length; q += 1) {
    if (role[q] !== FILL_KNOWN) continue;
    known += 1;
    if (ground.has(key[q]!)) continue;
    let company = 0;
    around(q, 1, (cell) => { if (role[cell] !== FILL_IGNORED && !ground.has(key[cell]!)) company += 1; });
    if (company >= 2) foreign[q] = 1;
  }
  const wide = foreign.slice();
  for (let q = 0; q < foreign.length; q += 1) if (foreign[q]) around(q, 2, (cell) => { if (role[cell] === FILL_KNOWN) wide[cell] = 1; });
  for (const mark of wide) aside += mark;
  if (aside === 0 || known - aside < known * LEAST_GROUND) return null;

  // Objects the selection only grazes: their edge inside it is theirs, not what is being removed.
  // Along a hair or a scratch the selection is so narrow that all of it lies near its edge: there nothing is grazed.
  const middle = deepest(role, w, h);
  const graze = Math.min(GRAZE_MOST, Math.max(GRAZE_LEAST, Math.round(GRAZE_SHARE * middle)));
  const inside = new Uint8Array(w * h);
  for (const run of middle < GRAZE_LEAST * 4 ? [] : objects) {
    const cells: number[] = [];
    const take = (from: number): void => around(from, 1, (cell) => {
      if (role[cell] === FILL_HOLE && !inside[cell] && !ground.has(key[cell]!)) { inside[cell] = 1; cells.push(cell); }
    });
    for (const q of run.cells) take(q);
    let reached = 0;
    for (let n = 0; n < cells.length && reached <= graze; n += 1) {
      const q = cells[n]!;
      const x = q % w, y = (q / w) | 0;
      // Straight out to the nearest side of the hole.
      let depth = 1;
      while (depth <= graze && x - depth >= 0 && x + depth < w && y - depth >= 0 && y + depth < h
        && role[q - depth] === FILL_HOLE && role[q + depth] === FILL_HOLE && role[q - depth * w] === FILL_HOLE && role[q + depth * w] === FILL_HOLE) depth += 1;
      reached = Math.max(reached, depth);
      take(q);
    }
    // A hair just inside the edge stays shallow as well, but it runs on far longer than it is wide where it comes in.
    if (reached > graze || cells.length > run.cells.length * (graze + 2)) continue;
    for (const q of cells) { wide[q] = 1; around(q, 1, (cell) => { if (role[cell] === FILL_HOLE) wide[cell] = 1; }); }
  }

  const next = state.slice();
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) if (wide[(y >> 1) * w + (x >> 1)]) next[p] = FILL_IGNORED;
  return next.includes(FILL_HOLE) ? next : null;
}
