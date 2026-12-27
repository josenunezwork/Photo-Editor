/**
 * What a careless mark leaves standing at its rim: the handle of a cup, a loop of a cable, the edge of a sole. The large
 * model (largeFill.ts) takes it for something that goes on behind the hole, and draws it on into it. So it is also asked
 * for the ground without all that lies right around the hole. What the photo shows there instead, in the colors of the
 * thing in the hole and hanging together with it, is left over: that is hidden, and the model is asked again. Its first
 * picture stays where there is no such thing, or where the last one does not take it out of the hole.
 */
import { VIEW_SIZE, pictureOf, type HoleView } from './holeView';
import { FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** Pixels of the view to a cell: finer differences are texture. */
const CELL = 4, N = VIEW_SIZE / CELL;
/** What is left over is looked for within this share of the hole's length, and ends within so much of that: what goes on belongs to the photo. */
const REACH = 0.3, ENDS = 0.95;
/** So does what goes on with so small a step along more than this share of its edge. */
const GOES_ON = 0.15, SAME = 14, ALIKE = 5;
/** The photo's own colors are looked up out to so many times that reach. */
const FURTHER = 3;
/** Another color than the ground's: in the hole, and beside it. */
const THING = 30, BESIDE = 18;
/** Smaller things in the hole than this share of it are none, and so many cells stand for the colors of the rest. */
const LEAST_THING = 0.03, COLORS = 200;
/** A step between two neighbors from which on they belong to two things. */
const STEP = 30;
/** It has the thing's color when that is so near, or so many times nearer than the ground's. */
const OWN = 14, NEARER = 0.5;
/** A piece of it has so many cells, is so far from the ground's color, and what is said of it holds for so much of it. */
const LEAST_CELLS = 8, CLEARLY = 45, MOSTLY = 0.7;
/** Smaller steps than this between neighbors are those of even ground. */
const SMOOTH = 10;
/** The soft edge that goes with it, in cells. */
const SOFT = 2;
/** The model drew the thing where its color is so many times nearer to the thing's than the ground's is, and did not where it is so far from it. */
const REDRAWN = 0.5, GONE = 0.65;
/** As much of the hole has to be cured. */
const LEAST_GONE = 0.01;

type Draw = (view: Uint8ClampedArray<ArrayBuffer>) => Promise<Uint8ClampedArray | null>;

/** The mean color of every cell of a view. */
function cellsOf(picture: Uint8ClampedArray): Float32Array {
  const out = new Float32Array(N * N * 3);
  for (let y = 0, at = 0; y < VIEW_SIZE; y += 1) for (let x = 0; x < VIEW_SIZE; x += 1, at += 4) {
    const to = (Math.floor(y / CELL) * N + Math.floor(x / CELL)) * 3;
    out[to]! += picture[at]! / CELL ** 2; out[to + 1]! += picture[at + 1]! / CELL ** 2; out[to + 2]! += picture[at + 2]! / CELL ** 2;
  }
  return out;
}
const apart = (a: Float32Array, p: number, b: Float32Array, q: number): number => Math.hypot(a[p * 3]! - b[q * 3]!, a[p * 3 + 1]! - b[q * 3 + 1]!, a[p * 3 + 2]! - b[q * 3 + 2]!);

const mean = (cells: readonly number[], of: (cell: number) => number): number => cells.reduce((sum, q) => sum + of(q), 0) / cells.length;

/** `cells`, and all that can be reached from them step by step. */
function reached(cells: readonly number[], goesTo: (cell: number, from: number) => boolean): number[] {
  const list = cells.slice(), own = new Set(cells);
  for (const from of list) for (let y = Math.max(0, Math.floor(from / N) - 1); y <= Math.min(N - 1, Math.floor(from / N) + 1); y += 1) for (let x = Math.max(0, (from % N) - 1); x <= Math.min(N - 1, (from % N) + 1); x += 1) {
    const cell = y * N + x;
    if (!own.has(cell) && goesTo(cell, from)) { own.add(cell); list.push(cell); }
  }
  return list;
}

/**
 * The view of a hole without what is left over beside it, and the model's picture of that; null where its first picture,
 * `drawn` from `shown`, is the one to take. `shown` has in the hole what stands there now, and `long` is the hole's length.
 */
export async function drawWithoutLeftOver(image: TextureFillImage, state: Uint8Array, view: HoleView, shown: Uint8ClampedArray, drawn: Uint8ClampedArray, long: number, draw: Draw): Promise<{ readonly shown: Uint8ClampedArray; readonly drawn: Uint8ClampedArray; readonly state: Uint8Array } | null> {
  const { width, height } = image, px = view.w / N, py = view.h / N, reach = REACH * long, cellAt = (p: number): number => Math.floor(p / VIEW_SIZE / CELL) * N + Math.floor((p % VIEW_SIZE) / CELL);
  /** Pixels of the hole in each cell, and how far it lies from the hole. */
  const clear = new Uint8Array(N * N), far = new Float32Array(N * N).fill(Infinity);
  for (let p = 0; p < VIEW_SIZE ** 2; p += 1) if (shown[p * 4 + 3] !== 255) clear[cellAt(p)]! += 1;
  const inHole = (q: number): boolean => 2 * clear[q]! >= CELL ** 2, hole: number[] = [];
  for (let q = 0; q < N * N; q += 1) if (inHole(q)) { far[q] = 0; hole.push(q); }
  const pass = (q: number, dx: number, dy: number, cost: number): void => { const x = (q % N) + dx, y = Math.floor(q / N) + dy; if (x >= 0 && y >= 0 && x < N && y < N) far[q] = Math.min(far[q]!, far[y * N + x]! + cost); };
  for (let q = 0; q < far.length; q += 1) { pass(q, -1, 0, px); pass(q, 0, -1, py); }
  for (let q = far.length - 1; q >= 0; q -= 1) { pass(q, 1, 0, px); pass(q, 0, 1, py); }

  const bare = shown.slice();
  for (let p = 0; p < VIEW_SIZE ** 2; p += 1) if (far[cellAt(p)]! <= reach) bare[p * 4 + 3] = 0;
  const even = await draw(bare);
  if (!even) return null;
  const photo = cellsOf(shown), first = cellsOf(drawn), ground = cellsOf(even), off = Float32Array.from(far, (_, q) => apart(photo, q, ground, q));

  // The thing in the hole, and from it on out over what has its colors.
  const pieces: number[][] = [], seen = new Set<number>();
  for (const start of hole) if (!seen.has(start) && off[start]! >= THING) {
    pieces.push(reached([start], (cell, from) => inHole(cell) && off[cell]! >= THING && apart(photo, cell, photo, from) < STEP));
    for (const q of pieces.at(-1)!) seen.add(q);
  }
  // A cable is many small pieces.
  const larger = (share: number): number[] => pieces.filter((piece) => piece.length >= share * hole.length).flat(), most = larger(LEAST_THING), thing = most.length ? most : larger(LEAST_THING / 3);
  /** The model's first picture still has it there. */
  const isRedrawn = (q: number): boolean => inHole(q) && off[q]! >= BESIDE && apart(first, q, photo, q) < REDRAWN * off[q]!;
  const some = (cells: readonly number[]): number[] => Array.from({ length: Math.min(COLORS, cells.length) }, (_, n) => cells[Math.floor((n * cells.length) / Math.min(COLORS, cells.length))]!);
  const nearest = (q: number, cells: readonly number[]): number => Math.min(...cells.map((own) => apart(photo, own, photo, q)));
  // A loose mark takes ground along: what the model drew again and what stands further out as well is no color of the thing.
  const further: number[] = [], core = thing.filter((q) => !isRedrawn(q));
  for (let q = 0; q < N * N; q += 1) if (far[q]! > reach && far[q]! <= FURTHER * reach) further.push(q);
  const others = some(further), colors = some(thing.filter((q) => !isRedrawn(q) || nearest(q, others) > SAME));
  if (colors.length === 0) return null;
  const aside = new Set<number>();
  const isLeft = (q: number): boolean => clear[q]! < CELL ** 2 && far[q]! <= reach && off[q]! >= BESIDE && nearest(q, colors) < Math.max(OWN, Math.min(NEARER * off[q]!, nearest(q, others)));
  // All that hangs together; where that is none of the thing, what hangs together without an edge.
  for (const step of [Infinity, STEP]) if (aside.size === 0) {
    const met = new Set<number>();
    for (const start of reached(thing, (cell, from) => !inHole(from) ? false : isLeft(cell))) {
      if (inHole(start) || met.has(start)) continue;
      const piece = reached([start], (cell, from) => isLeft(cell) && apart(photo, cell, photo, from) < step);
      for (const q of piece) met.add(q);
      if (piece.length < LEAST_CELLS) continue;
      // What goes on out there is the photo's, unless hardly anything there has that color: then the mark cut through the thing.
      const isRare = mean(piece, (q) => nearest(q, colors)) <= SAME / 2 && mean(piece, (q) => others.filter((far) => apart(photo, far, photo, q) < SAME).length) <= 0.05 * others.length;
      if ((!isRare && piece.some((q) => far[q]! > ENDS * reach)) || reached(piece, isRedrawn).length - piece.length < LEAST_GONE * hole.length) continue;
      const own = new Set(piece), edge = new Map<number, boolean>();
      reached(piece, (cell, from) => {
        if (own.has(from) && !inHole(cell)) edge.set(cell, edge.get(cell) === true || ((far[cell]! > reach || off[cell]! >= BESIDE) && apart(photo, cell, photo, from) < SAME));
        return false;
      });
      if (!isRare && [...edge.values()].filter(Boolean).length > GOES_ON * edge.size) continue;
      // Its color stands nowhere further out. Or the ground has that color too: then it is all in the thing's own, and has light and shade as no ground has.
      const share = (cells: readonly number[], is: (q: number) => boolean): number => cells.filter(is).length / piece.length;
      const isItsOwn = share(piece, (q) => nearest(q, others) > SAME) >= MOSTLY;
      const isShaded = (): boolean => mean(piece, (q) => nearest(q, colors)) <= SAME / 2
        && share(reached(core, (cell, from) => (inHole(cell) ? off[cell]! >= BESIDE : own.has(cell)) && apart(photo, cell, photo, from) < SMOOTH), (q) => own.has(q)) < MOSTLY;
      if (mean(piece, (q) => off[q]!) >= CLEARLY && (isRare || isItsOwn || isShaded())) for (const q of piece) aside.add(q);
    }
  }
  if (aside.size === 0) return null;
  for (let soft = 0; soft < SOFT; soft += 1) for (const q of reached([...aside], (_, from) => aside.has(from))) aside.add(q);

  const next = state.slice();
  for (const q of aside) {
    const x0 = Math.floor(view.x + (q % N) * px), y0 = Math.floor(view.y + Math.floor(q / N) * py);
    for (let y = y0; y < Math.min(height, y0 + Math.ceil(py) + 1); y += 1) for (let p = y * width + x0, end = y * width + Math.min(width, x0 + Math.ceil(px) + 1); p < end; p += 1) if (next[p] === FILL_KNOWN) next[p] = FILL_IGNORED;
  }
  const hidden = pictureOf(image, next, view), last = await draw(hidden.slice());
  if (!last) return null;
  const again = cellsOf(last), isGone = (q: number): boolean => isRedrawn(q) && apart(again, q, photo, q) > GONE * off[q]!;
  const cured = reached([...aside], isGone).filter((q) => isGone(q) && nearest(q, others) > ALIKE).length;
  return cured < LEAST_GONE * hole.length ? null : { shown: hidden, drawn: last, state: next };
}
