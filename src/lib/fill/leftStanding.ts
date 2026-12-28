/**
 * What a mark left out of the thing it was drawn around: the handle of a cup, the sole of a shoe. The object finder is
 * asked for the thing at several places in the hole, in the photo as it was. Where it names the same thing again and
 * again, and that reaches a little way out of the mark, the rest of the thing still stands there. A fill that is shown it
 * goes on with it into the hole.
 */
import type { HoleView } from './holeView';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** The finder answers in so many cells each way over the view of the hole. */
export const FOUND_CELLS = 128;
/** The finder is asked at so many places, at least so deep in the hole, in shares of its deepest place. */
const PLACES = 5, DEEP = 0.3;
/** A thing that was meant fills so much of the hole, and does not go on further out than this share of the hole's length. */
const FILLS = 0.4, REACH = 0.4;
/** So many answers have to agree, each sharing so much of the thing with the one they agree with. */
const AGREE = 2, SAME = 0.9;
/** A smaller rest, in cells, is the unsteady edge of a mark. */
const LEAST = 6;
/** The mark was meant for all of the thing when no more than this share of its outline runs across the thing, and the rest is no larger than this share of the hole. Else a sticker was marked, or a stain, and the thing it is on is the ground. */
const ACROSS = 0.5, MOST = 0.4;
/** The rest is taken a little wider, in cells: its soft edge belongs to it. */
const WIDER = 2;

/** The cells of a view of the hole: 1 where the hole is, 2 where a cell is partly hole, 0 elsewhere. */
export function holeCells({ width, height }: Pick<TextureFillImage, 'width' | 'height'>, state: Uint8Array, view: HoleView): Uint8Array {
  const cells = new Uint8Array(FOUND_CELLS ** 2), samples = 4;
  for (let q = 0; q < cells.length; q += 1) {
    let n = 0;
    for (let k = 0; k < samples ** 2; k += 1) {
      const x = Math.floor(view.x + ((q % FOUND_CELLS + (k % samples + 0.5) / samples) * view.w) / FOUND_CELLS), y = Math.floor(view.y + ((Math.floor(q / FOUND_CELLS) + (Math.floor(k / samples) + 0.5) / samples) * view.h) / FOUND_CELLS);
      if (state[Math.min(height - 1, y) * width + Math.min(width - 1, x)] === FILL_HOLE) n += 1;
    }
    cells[q] = n === samples ** 2 ? 1 : n > 0 ? 2 : 0;
  }
  return cells;
}

/** How far every cell lies from the nearest one that `is`, near enough to a circle. */
function farFrom(is: (q: number) => boolean): Float32Array {
  const n = FOUND_CELLS, far = Float32Array.from({ length: n * n }, (_, q) => (is(q) ? 0 : Infinity));
  const near = (q: number, dx: number, dy: number): void => { const x = (q % n) + dx, y = Math.floor(q / n) + dy; if (x >= 0 && x < n && y >= 0 && y < n) far[q] = Math.min(far[q]!, far[y * n + x]! + Math.hypot(dx, dy)); };
  for (let q = 0; q < far.length; q += 1) { near(q, -1, 0); near(q, 0, -1); near(q, -1, -1); near(q, 1, -1); }
  for (let q = far.length - 1; q >= 0; q -= 1) { near(q, 1, 0); near(q, 0, 1); near(q, 1, 1); near(q, -1, 1); }
  return far;
}

/** Where to ask for the thing: the middle of the hole, then the places furthest from those before. In cells. */
export function placesToAsk(cells: Uint8Array): { readonly x: number; readonly y: number }[] {
  const deep = farFrom((q) => cells[q] !== 1), most = deep.reduce((a, b) => Math.max(a, b), 0), places: number[] = [];
  if (!(most > 0) || !Number.isFinite(most)) return [];
  const apart = Float32Array.from(deep, (d) => (d >= DEEP * most ? Infinity : 0));
  for (let next = deep.indexOf(most); places.length < PLACES && apart[next]! > 0;) {
    places.push(next);
    let best = next;
    for (let q = 0; q < apart.length; q += 1) {
      apart[q] = Math.min(apart[q]!, Math.hypot(q % FOUND_CELLS - next % FOUND_CELLS, Math.floor(q / FOUND_CELLS) - Math.floor(next / FOUND_CELLS)));
      if (apart[q]! > apart[best]!) best = q;
    }
    next = best;
  }
  return places.map((q) => ({ x: q % FOUND_CELLS + 0.5, y: Math.floor(q / FOUND_CELLS) + 0.5 }));
}

/** The part of an answer that hangs together with what it says of the hole; a like thing elsewhere is another one. */
function together(answer: Uint8Array, cells: Uint8Array): Uint8Array {
  const own = new Uint8Array(answer.length), list: number[] = [], add = (q: number): void => { if (answer[q] && !own[q]) { own[q] = 1; list.push(q); } };
  cells.forEach((v, q) => { if (v === 1) add(q); });
  for (const q of list) {
    if (q % FOUND_CELLS > 0) add(q - 1);
    if (q % FOUND_CELLS < FOUND_CELLS - 1) add(q + 1);
    if (q >= FOUND_CELLS) add(q - FOUND_CELLS);
    if (q + FOUND_CELLS < own.length) add(q + FOUND_CELLS);
  }
  return own;
}

/** The cells outside the mark that belong to the thing in it, from the finder's answers (not 0 is the thing); null where nothing was left out, or where the answers do not agree. `agree` of them have to, and `least` cells have to be left; the answer is `edge` cells wider than it needs to be. */
export function leftStanding(cells: Uint8Array, answers: readonly Uint8Array[], agree = AGREE, least = LEAST, edge = 0): Uint8Array | null {
  const hole = cells.reduce((sum, v) => sum + Number(v === 1), 0), far = farFrom((q) => cells[q] === 1);
  let x0 = FOUND_CELLS, x1 = 0, y0 = FOUND_CELLS, y1 = 0;
  cells.forEach((v, q) => { if (v === 1) { const x = q % FOUND_CELLS, y = Math.floor(q / FOUND_CELLS); x0 = Math.min(x0, x); x1 = Math.max(x1, x + 1); y0 = Math.min(y0, y); y1 = Math.max(y1, y + 1); } });
  const reach = REACH * Math.max(x1 - x0, y1 - y0);
  const things = answers.map((answer) => together(answer, cells)).filter((answer) => {
    let inside = 0, isBeyond = false;
    answer.forEach((v, q) => { if (!v) return; if (cells[q] === 1) inside += 1; else if (far[q]! > reach) isBeyond = true; });
    return inside >= FILLS * hole && !isBeyond;
  });
  const alike = (a: Uint8Array, b: Uint8Array): boolean => { let both = 0, any = 0; a.forEach((v, q) => { if (v || b[q]) { any += 1; if (v && b[q]) both += 1; } }); return both >= SAME * any; };
  const agreed = things.map((one) => things.filter((other) => alike(one, other))).sort((a, b) => b.length - a.length)[0];
  if (!agreed || agreed.length < agree) return null;
  const isThing = (q: number): boolean => 2 * agreed.filter((one) => one[q]).length > agreed.length;
  const rest = new Uint8Array(cells.length);
  let n = 0;
  for (let q = 0; q < rest.length; q += 1) if (cells[q] !== 1 && isThing(q)) { rest[q] = 1; n += Number(cells[q] === 0); }
  if (n < least) return null;
  const around = farFrom((q) => rest[q] === 1), wide = Uint8Array.from(rest, (_, q) => Number(cells[q] !== 1 && around[q]! <= WIDER));
  let outline = 0, across = 0, all = 0;
  for (let q = 0; q < wide.length; q += 1) {
    all += wide[q]!;
    if (cells[q] !== 0 || ![q % FOUND_CELLS ? q - 1 : q, (q + 1) % FOUND_CELLS ? q + 1 : q, q - FOUND_CELLS, q + FOUND_CELLS].some((near) => cells[near])) continue;
    outline += 1; across += wide[q]!;
  }
  return across > ACROSS * outline || all > MOST * hole ? null : edge ? Uint8Array.from(wide, (_, q) => Number(cells[q] !== 1 && around[q]! <= WIDER + edge)) : wide;
}

/** Hides the rest of the thing from what a fill may look at: changes `state`. */
export function hideStanding({ width, height }: Pick<TextureFillImage, 'width' | 'height'>, state: Uint8Array, view: HoleView, rest: Uint8Array): void {
  const from = (cell: number, start: number, length: number): number => Math.ceil(start + (cell * length) / FOUND_CELLS);
  rest.forEach((is, q) => {
    if (!is) return;
    const x = q % FOUND_CELLS, y = Math.floor(q / FOUND_CELLS), x1 = Math.min(width, from(x + 1, view.x, view.w)), y1 = Math.min(height, from(y + 1, view.y, view.h));
    for (let v = from(y, view.y, view.h); v < y1; v += 1) for (let p = v * width + from(x, view.x, view.w); p < v * width + x1; p += 1) if (state[p] === FILL_KNOWN) state[p] = FILL_IGNORED;
  });
}

/** A view for the finder, with what stands in the hole: square, a few of the photo's pixels to each. */
export function pictureForFinder({ width, height, data }: TextureFillImage, view: HoleView, side: number): Uint8Array {
  const out = new Uint8Array(side * side * 4), n = Math.max(1, Math.min(3, Math.round(Math.max(view.w, view.h) / side)));
  const at = (k: number, start: number, length: number, most: number): number => Math.min(most - 1, Math.floor(start + ((k + 0.5) * length) / (side * n)));
  const across = Array.from({ length: side * n }, (_, k) => at(k, view.x, view.w, width));
  for (let y = 0, to = 0; y < side; y += 1) for (let x = 0; x < side; x += 1, to += 4) {
    let r = 0, g = 0, b = 0;
    for (let v = 0; v < n; v += 1) for (let u = 0, row = at(y * n + v, view.y, view.h, height) * width; u < n; u += 1) { const p = (row + across[x * n + u]!) * 4; r += data[p]!; g += data[p + 1]!; b += data[p + 2]!; }
    out[to] = r / n ** 2; out[to + 1] = g / n ** 2; out[to + 2] = b / n ** 2; out[to + 3] = 255;
  }
  return out;
}
