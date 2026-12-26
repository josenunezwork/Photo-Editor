/**
 * From a part to the whole thing. A click on a sofa marks one half of it, because the object finder sees each cushion
 * and each half as a thing of its own. This looks for patches next to the mark in the mark's own colors, asks the
 * finder what lies there, and joins every piece that touches the mark and is made of the same material. Where nothing
 * joins, the thing the whole mark lies in is the larger one (the jar round its wax). Otherwise the mark is the whole
 * thing already.
 *
 * Pure: the finder is a function handed in, and everything is measured on one small grid over the photo.
 */

/** Places the finder is asked about at most, beside the four of the last step (about 10 ms each on a laptop GPU). */
export const WHOLE_THING_MAX_ASKS = 14;
/** Cells this far apart still touch: a seam, a fold, the soft outline between two pieces. */
export const WHOLE_THING_GAP = 3;
/** Only colors that this share of the mark has are looked for: its material, not the spoon beside the mug. */
const COLOR_SHARE = 0.1;
/** How far a piece's colors must be the mark's, both counted in shares: 1 for all of them, 0 for none. */
const SAME_MATERIAL = 0.6;
/** A piece that lies partly in the mark may add little... */
const MIN_GROWTH = 0.02;
/** ...one that only lies beside it is a book on the table until it is this large against the thing so far. */
const MIN_NEIGHBOR = 0.15;
/** The share of a piece inside the mark that makes it a part of the same thing and not a neighbor. */
const OVERLAPS = 0.25;
/** A thing covers at most this much of the photo; past it the finder has taken the room. */
const MAX_COVERAGE = 0.65;
/** This share of a mark lies in the thing it is a part of, and that is this many times as large as the mark. */
const HOLDS = 0.9;
const HOLDS_GROWTH = 1.15;
/** Two answers are one thing from this overlap on (shared over joined). */
const SAME_ANSWER = 0.8;
/** How far around a place without an answer nothing is asked again. */
const NO_ANSWER_REACH = 8;

export interface WholeThingInput {
  /** The grid: `width` x `height` square cells over the whole photo. */
  readonly width: number;
  readonly height: number;
  /** The photo at grid size, 4 bytes a cell. */
  readonly rgba: ArrayLike<number>;
  /** The mark, non-zero inside. */
  readonly mark: Uint8Array;
  /** The finder's piece at the middle of a cell, non-zero inside, or null for none (the backdrop, or no answer). */
  readonly ask: (x: number, y: number) => Promise<Uint8Array | null>;
}

export interface WholeThing {
  /** The whole thing on the grid, non-zero inside. */
  readonly cells: Uint8Array;
  /** The cells whose pieces were joined to the mark. */
  readonly places: readonly Readonly<{ x: number; y: number }>[];
  /** The one piece is the thing the mark lies in ({@link pieceRound}), not another part of the same thing. */
  readonly round: boolean;
}

const BINS = 52;
const binAt = (light: number, green: number, blue: number) => (light * BINS + green) * BINS + blue;

/** A cell's color as one number. Hue is a difference over the brightness, so a thing keeps it from its lit side to its shaded one. */
function colorBin(pixels: ArrayLike<number>, i: number, bytes = 4): number {
  const r = pixels[i * bytes]!, g = pixels[i * bytes + 1]!, b = pixels[i * bytes + 2]!, sum = r + g + b + 60;
  return binAt(Math.floor((r + g + b) / 62), 25 + Math.round(((r - g) / sum) * 50), 25 + Math.round(((r + g - 2 * b) / (2 * sum)) * 50));
}

/** Each cell's color, and for each color the share of the mark that has it or one right beside it. */
function colorsOf({ width, height, rgba, mark }: WholeThingInput): { bins: Int32Array; share: Map<number, number> } {
  const bins = new Int32Array(width * height), count = new Map<number, number>(), share = new Map<number, number>();
  for (let i = 0; i < bins.length; i++) bins[i] = colorBin(rgba, i);
  let area = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    // Inner cells only: the outermost ones hold some of what lies behind the thing.
    if (!mark[i] || !mark[i - 1] || !mark[i + 1] || !mark[i - width] || !mark[i + width]) continue;
    count.set(bins[i]!, (count.get(bins[i]!) ?? 0) + 1);
    area++;
  }
  for (const key of new Set(bins)) {
    let near = 0;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) near += count.get(key + binAt(a, b, c)) ?? 0;
    share.set(key, area ? near / area : 0);
  }
  return { bins, share };
}

/** How far a piece's new cells have the mark's colors: each color counts up to the share the mark has of it. */
function sameMaterial(piece: Uint8Array, whole: Uint8Array, fresh: number, bins: Int32Array, share: ReadonlyMap<number, number>): number {
  const count = new Map<number, number>();
  for (let i = 0; i < piece.length; i++) if (piece[i] && !whole[i]) count.set(bins[i]!, (count.get(bins[i]!) ?? 0) + 1);
  let sum = 0;
  for (const [key, value] of count) sum += Math.min(value / fresh, share.get(key)!);
  return sum;
}

/** The share of colors two outlines have in common, of the one that shares less; `rgb` holds 3 bytes a cell. Inner cells only. */
export function sharedColors(a: Uint8Array, b: Uint8Array, rgb: ArrayLike<number>, width: number): number {
  const read = (cells: Uint8Array) => {
    const count = new Map<number, number>();
    let area = 0;
    for (let i = width; i < cells.length - width; i++) {
      if (!cells[i] || !cells[i - 1] || !cells[i + 1] || !cells[i - width] || !cells[i + width]) continue;
      const key = colorBin(rgb, i, 3);
      count.set(key, (count.get(key) ?? 0) + 1);
      area++;
    }
    return { count, area };
  };
  const one = read(a), other = read(b);
  const taken = (from: typeof one, by: typeof one) => {
    let sum = 0;
    for (const [key, value] of from.count) {
      let near = 0;
      for (let l = -1; l <= 1; l++) for (let g = -1; g <= 1; g++) for (let u = -1; u <= 1; u++) near += by.count.get(key + binAt(l, g, u)) ?? 0;
      sum += Math.min(value / from.area, near / by.area);
    }
    return sum;
  };
  return one.area && other.area ? Math.min(taken(one, other), taken(other, one)) : 0;
}

function areaOf(cells: Uint8Array): number {
  let n = 0;
  for (const v of cells) if (v) n++;
  return n;
}

/** Steps (diagonal ones too) from each cell to the nearest one that is inside `cells`, or outside them. */
function stepsTo(cells: Uint8Array, inside: boolean, width: number, height: number): Uint16Array {
  const d = new Uint16Array(cells.length);
  for (let i = 0; i < d.length; i++) d[i] = Boolean(cells[i]) === inside ? 0 : 0xfffe;
  const from = (i: number, j: number) => { if (d[j]! + 1 < d[i]!) d[i] = d[j]! + 1; };
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    if (x) from(i, i - 1);
    if (y) { from(i, i - width); if (x) from(i, i - width - 1); if (x < width - 1) from(i, i - width + 1); }
  }
  for (let y = height - 1; y >= 0; y--) for (let x = width - 1; x >= 0; x--) {
    const i = y * width + x;
    if (x < width - 1) from(i, i + 1);
    if (y < height - 1) { from(i, i + width); if (x) from(i, i + width - 1); if (x < width - 1) from(i, i + width + 1); }
  }
  return d;
}

/** The photo edges the cells touch, as top, bottom, left and right bits. */
function edgesOf(cells: Uint8Array, width: number, height: number): number {
  let bits = 0;
  for (let x = 0; x < width; x++) { if (cells[x]) bits |= 1; if (cells[(height - 1) * width + x]) bits |= 2; }
  for (let y = 0; y < height; y++) { if (cells[y * width]) bits |= 4; if (cells[y * width + width - 1]) bits |= 8; }
  return bits;
}
const countBits = (bits: number) => (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1) + ((bits >> 3) & 1);

/** The middle of the largest patch of `open` cells that lies next to `whole`, or -1 when none has `least` cells. */
function nextPlace(whole: Uint8Array, open: Uint8Array, width: number, height: number, least: number): number {
  const reach = stepsTo(whole, true, width, height), depth = stepsTo(open, false, width, height);
  // The photo's edge ends a patch too: a place on it is a poor one to ask about.
  for (let i = 0; i < depth.length; i++) { const x = i % width, y = (i - x) / width; depth[i] = Math.min(depth[i]!, x + 1, y + 1, width - x, height - y); }
  const seen = new Uint8Array(open.length), stack: number[] = [];
  let best = -1, bestSize = least;
  for (let start = 0; start < open.length; start++) {
    if (seen[start] || !open[start] || reach[start]! > WHOLE_THING_GAP) continue;
    let size = 0, middle = start;
    seen[start] = 1; stack.push(start);
    while (stack.length) {
      const i = stack.pop()!, x = i % width, y = (i - x) / width;
      size++;
      if (depth[i]! > depth[middle]!) middle = i;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
        const j = ny * width + nx;
        if (open[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    if (size >= bestSize && depth[middle]! >= 2) { best = middle; bestSize = size; }
  }
  return best;
}

/** The whole thing `mark` is a part of, or null when the finder sees no larger one. */
export async function wholeThing(input: WholeThingInput): Promise<WholeThing | null> {
  const { width, height, mark, ask } = input, n = width * height, first = areaOf(mark), frame = edgesOf(mark, width, height);
  // Nothing marked, or a wall or a floor: there is no thing to complete.
  if (!first || first > MAX_COVERAGE * n || countBits(frame) > 2) return null;
  const { bins, share } = colorsOf(input), whole = Uint8Array.from(mark, (v) => (v ? 1 : 0)), open = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (!whole[i] && share.get(bins[i]!)! >= COLOR_SHARE) open[i] = 1;
  const places: { x: number; y: number }[] = [];
  for (let asks = 0; asks < WHOLE_THING_MAX_ASKS; asks++) {
    const place = nextPlace(whole, open, width, height, MIN_GROWTH * first);
    if (place < 0) break;
    const x = place % width, y = (place - x) / width, piece = await ask(x, y);
    if (piece) {
      const reach = stepsTo(whole, true, width, height), size = areaOf(whole);
      let fresh = 0, inside = 0, touching = 0;
      for (let i = 0; i < n; i++) if (piece[i]) { if (whole[i]) inside++; else { fresh++; if (reach[i]! <= WHOLE_THING_GAP) touching++; } }
      const joins = fresh >= (inside >= OVERLAPS * (inside + fresh) ? MIN_GROWTH : MIN_NEIGHBOR) * size
        && size + fresh <= MAX_COVERAGE * n && countBits(edgesOf(piece, width, height) & ~frame) < 2
        && touching >= Math.sqrt(Math.min(fresh, size)) && sameMaterial(piece, whole, fresh, bins, share) >= SAME_MATERIAL;
      if (joins) places.push({ x, y });
      // Looked at once: a piece is joined, or it is another thing.
      for (let i = 0; i < n; i++) if (piece[i]) { open[i] = 0; if (joins) whole[i] = 1; }
    }
    const near = piece ? WHOLE_THING_GAP : NO_ANSWER_REACH, left = Math.max(0, x - near), right = Math.min(width, x + near + 1);
    for (let row = Math.max(0, y - near); row <= Math.min(height - 1, y + near); row++) open.fill(0, row * width + left, row * width + right);
  }
  return places.length ? { cells: whole, places, round: false } : thingRound(input, first, frame);
}

/** `piece` with the openings that `mark` lies in filled (the wax in the jar), or null when the mark does not lie in it. */
export function pieceRound(mark: Uint8Array, piece: Uint8Array, width: number): Uint8Array | null {
  const out = Uint8Array.from(piece, (v) => (v ? 1 : 0)), seen = new Uint8Array(piece.length);
  let size = 0, held = 0;
  for (let start = 0; start < mark.length; start++) {
    if (!mark[start]) continue;
    size++;
    if (!out[start] && !seen[start]) {
      const opening = [start];
      let enclosed = true;
      seen[start] = 1;
      for (let k = 0; k < opening.length; k++) {
        const i = opening[k]!, x = i % width;
        if (x === 0 || x === width - 1 || i < width || i >= mark.length - width) { enclosed = false; continue; }
        for (const j of [i - 1, i + 1, i - width, i + width]) if (!out[j] && !seen[j]) { seen[j] = 1; opening.push(j); }
      }
      if (enclosed) for (const i of opening) out[i] = 1;
    }
    if (out[start]) held++;
  }
  return held >= HOLDS * size ? out : null;
}

/** The thing the whole mark lies in, asked for beside it on four sides; two answers must agree on it. */
async function thingRound({ width, height, mark, ask }: WholeThingInput, first: number, frame: number): Promise<WholeThing | null> {
  let left = width, top = height, right = -1, bottom = -1;
  for (let i = 0; i < mark.length; i++) if (mark[i]) {
    const x = i % width, y = (i - x) / width;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  const middleX = Math.round((left + right) / 2), middleY = Math.round((top + bottom) / 2), step = 2 * WHOLE_THING_GAP;
  const answers: { x: number; y: number; cells: Uint8Array; size: number; votes: number }[] = [];
  for (const [x, y] of [[middleX, bottom + step], [middleX, top - step], [left - step, middleY], [right + step, middleY]] as const) {
    if (x < 0 || y < 0 || x >= width || y >= height || mark[y * width + x]) continue;
    const piece = await ask(x, y), cells = piece && pieceRound(mark, piece, width);
    if (!cells) continue;
    const size = areaOf(cells);
    if (size < HOLDS_GROWTH * first || size > MAX_COVERAGE * mark.length || countBits(edgesOf(cells, width, height) & ~frame) > 1) continue;
    const answer = { x, y, cells, size, votes: 0 };
    for (const other of answers) {
      let shared = 0;
      for (let i = 0; i < cells.length; i++) if (cells[i] && other.cells[i]) shared++;
      if (shared >= SAME_ANSWER * (size + other.size - shared)) { answer.votes++; other.votes++; }
    }
    answers.push(answer);
  }
  const best = answers.reduce<typeof answers[number] | null>((a, b) => (b.votes > (a?.votes ?? 0) ? b : a), null);
  if (!best) return null;
  for (let i = 0; i < mark.length; i++) if (mark[i]) best.cells[i] = 1;
  return { cells: best.cells, places: [{ x: best.x, y: best.y }], round: true };
}
