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
const MOST_OBJECT = 0.25;
/** An object has a step of at least this much between neighbours somewhere; a soft shadow has none, and is ground. */
const HARD_STEP = 30;
/** Two sides of an object are different ground from this colour distance on; between, it is the soft edge of the object. */
const OTHER_GROUND = 44;
/** Neighbours of ground this far apart are a line or a pattern, and the share of the outline that may show one. */
const PATTERN_STEP = 12;
const MOST_PATTERN = 0.12;
/** Fewest cells of an object at the outline; less is grain. */
const LEAST_RUN = 2;
/** How far a selection may reach into an object it only grazes, as a share of its shorter side and in cells. */
const GRAZE_SHARE = 0.05;
const GRAZE_LEAST = 2;
const GRAZE_MOST = 20;
/** Ground that must be left to copy from, as a share of what was known. */
const LEAST_GROUND = 0.2;

const BITS = 5;
const DROP = 8 - BITS;
const CELL = 1 << DROP;

/** Colours by 8-level cells: how many outline cells each holds, and whether a colour is ground. */
class Ground {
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
  settle(): void {
    for (const key of this.counts.keys()) {
      let alike = 0;
      for (const [other, count] of this.counts) if (Ground.alike(key, other)) alike += count;
      if (alike >= this.total * COMMON) this.ground.push(key);
    }
  }
  /** Colours of a soft shadow join the ground. */
  accept(keys: Iterable<number>): void { this.ground.push(...keys); this.known.clear(); }
  has(key: number): boolean {
    let is = this.known.get(key);
    if (is === undefined) { is = this.ground.some((other) => Ground.alike(key, other)); this.known.set(key, is); }
    return is;
  }
}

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
  let patterned = 0;
  for (const q of outline) {
    if (!ground.has(key[q]!)) continue;
    let step = 0;
    around(q, 1, (cell) => { if (onOutline[cell] && ground.has(key[cell]!)) step = Math.max(step, Math.abs(luma[cell]! - luma[q]!)); });
    if (step >= PATTERN_STEP) patterned += 1;
  }
  if (patterned > outline.length * MOST_PATTERN) return null;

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
  ground.accept(new Set(runs.filter((run) => run.step < HARD_STEP).flatMap((run) => run.cells.map((q) => key[q]!))));
  if (objects.reduce((sum, run) => sum + run.cells.length, 0) > outline.length * MOST_OBJECT) return null;
  for (const run of objects) {
    // Different ground on its two sides: the edge between two surfaces, which has to go on through the hole.
    const counts = new Map<number, number>();
    for (const end of run.ends) counts.set(end, (counts.get(end) ?? 0) + 1);
    const usual = [...counts].reduce((most, entry) => (entry[1] > most[1] ? entry : most), [0, 0])[0];
    if (run.ends.filter((end) => !Ground.alike(usual, end, OTHER_GROUND)).length > run.ends.length * 0.25) return null;
    // The same thing on another side of the hole: a cable or a line that passes behind what is being removed.
    for (const other of objects) {
      if (other === run) continue;
      const matching = run.cells.filter((q) => other.cells.some((p) => Ground.alike(key[p]!, key[q]!))).length;
      if (matching > run.cells.length / 2) return null;
    }
  }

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
  const graze = Math.min(GRAZE_MOST, Math.max(GRAZE_LEAST, Math.round(GRAZE_SHARE * Math.min(x1 - x0 + 1, y1 - y0 + 1))));
  const inside = new Uint8Array(w * h);
  for (const run of objects) {
    const cells: number[] = [];
    const take = (from: number): void => around(from, 1, (cell) => {
      if (role[cell] === FILL_HOLE && !inside[cell] && !ground.has(key[cell]!)) { inside[cell] = 1; cells.push(cell); }
    });
    for (const q of run.cells) take(q);
    let deepest = 0;
    for (let n = 0; n < cells.length && deepest <= graze; n += 1) {
      const q = cells[n]!;
      const x = q % w, y = (q / w) | 0;
      // Straight out to the nearest side of the hole.
      let depth = 1;
      while (depth <= graze && x - depth >= 0 && x + depth < w && y - depth >= 0 && y + depth < h
        && role[q - depth] === FILL_HOLE && role[q + depth] === FILL_HOLE && role[q - depth * w] === FILL_HOLE && role[q + depth * w] === FILL_HOLE) depth += 1;
      deepest = Math.max(deepest, depth);
      take(q);
    }
    if (deepest > graze) continue;
    for (const q of cells) { wide[q] = 1; around(q, 1, (cell) => { if (role[cell] === FILL_HOLE) wide[cell] = 1; }); }
  }

  const next = state.slice();
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) if (wide[(y >> 1) * w + (x >> 1)]) next[p] = FILL_IGNORED;
  return next.includes(FILL_HOLE) ? next : null;
}
