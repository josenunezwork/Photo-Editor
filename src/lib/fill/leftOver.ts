/**
 * What a careless mark leaves standing at its rim: the handle of a cup, a loop of a cable, a strip of shadow. The large
 * model (largeFill.ts) takes it for something that goes on behind the hole, and draws it on into it: there its picture
 * looks like what was to be taken out, in a color that the ground around does not have. Then what is left over is hidden,
 * and the model is asked again. Its first picture stays where it drew none of the thing, or draws it again even so.
 */
import { VIEW_SIZE, pictureOf, type HoleView } from './holeView';
import { FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** Pixels of the view to a cell: finer differences are texture. */
const CELL = 4, N = VIEW_SIZE / CELL;
/** It is followed for this share of the hole's length, and what is left over ends within so much of that. The ground is what lies beyond, and near enough: within so many times that way. */
const REACH = 0.3, ENDS = 0.9, NEAR = 1.7;
/** Colors so far apart are one, and a color is the ground's when so much of the ground has it. */
const SAME = 20, COMMON = 0.02;
/** Places of the ground that are looked at. */
const PLACES = 300;
/** The model drew the thing where its color is so many times nearer to the thing's than the ground's is, and did not where it is so far from it. */
const REDRAWN = 0.5, GONE = 0.65;
/** Cells drawn again that make it worth asking twice, as a share of the hole, and those that must be gone the second time. */
const LEAST = 0.005, LEAST_GONE = 0.01;
/** What was drawn again belongs to the thing: it differs from the ground at least so much, and hangs together with this share of the hole. */
const CLEAR = 55, BODY = 0.07;
/** A color this near to the thing's is the thing's. */
const OWN = 14;
/** Cells of the thing whose colors stand for it. */
const COLORS = 160;
/** A step between two neighbors from which on they belong to two things. */
const STEP = 30;
/** The soft edge that goes with what is left over, in cells. */
const SOFT = 3;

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

/**
 * The view of a hole without what is left over beside it, and the model's picture of that; null where its first picture,
 * `drawn` from `shown`, is the one to take. `shown` has in the hole what stands there now, and `long` is the hole's length.
 */
export async function drawWithoutLeftOver(image: TextureFillImage, state: Uint8Array, view: HoleView, shown: Uint8ClampedArray, drawn: Uint8ClampedArray, long: number, draw: (view: Uint8ClampedArray<ArrayBuffer>) => Promise<Uint8ClampedArray | null>): Promise<{ readonly shown: Uint8ClampedArray; readonly drawn: Uint8ClampedArray } | null> {
  const { width, height } = image, photo = cellsOf(shown), model = cellsOf(drawn), clear = new Uint8Array(N * N), inHole = new Uint8Array(N * N), far = new Float32Array(N * N).fill(Infinity), px = view.w / N, py = view.h / N;
  let hole = 0;
  for (let p = 0; p < VIEW_SIZE ** 2; p += 1) if (shown[p * 4 + 3] !== 255) clear[Math.floor(p / VIEW_SIZE / CELL) * N + Math.floor((p % VIEW_SIZE) / CELL)]! += 1;
  for (let q = 0; q < N * N; q += 1) if (2 * clear[q]! >= CELL ** 2) { inHole[q] = 1; far[q] = 0; hole += 1; }
  const pass = (q: number, dx: number, dy: number, cost: number): void => { const x = (q % N) + dx, y = Math.floor(q / N) + dy; if (x >= 0 && y >= 0 && x < N && y < N) far[q] = Math.min(far[q]!, far[y * N + x]! + cost); };
  for (let q = 0; q < far.length; q += 1) { pass(q, -1, 0, px); pass(q, 0, -1, py); }
  for (let q = far.length - 1; q >= 0; q -= 1) { pass(q, 1, 0, px); pass(q, 0, 1, py); }
  const reach = REACH * long, beyond: number[] = [];
  for (let q = 0; q < far.length; q += 1) if (far[q]! > reach) beyond.push(q);
  const every = Math.max(1, beyond.length / PLACES), places = Array.from({ length: Math.min(PLACES, beyond.length) }, (_, n) => beyond[Math.floor(n * every)]!);
  const ways = new Float32Array(places.length), steps = new Float32Array(places.length);
  /** How far this cell's color lies from the ground's around it: 0 where the photo ends and there is none to ask. */
  const offGround = (q: number): number => {
    const x = q % N, y = Math.floor(q / N), r = photo[q * 3]!, g = photo[q * 3 + 1]!, b = photo[q * 3 + 2]!;
    let nearest = Infinity, asked = 0;
    for (let n = 0; n < places.length; n += 1) {
      const place = places[n]!, dx = ((place % N) - x) * px, dy = (Math.floor(place / N) - y) * py;
      ways[n] = Math.sqrt(dx * dx + dy * dy);
      if (ways[n]! < nearest) nearest = ways[n]!;
    }
    for (let n = 0; n < places.length; n += 1) if (ways[n]! < nearest + (NEAR - 1) * reach) {
      const at = places[n]! * 3, dr = photo[at]! - r, dg = photo[at + 1]! - g, db = photo[at + 2]! - b;
      steps[asked] = Math.sqrt(dr * dr + dg * dg + db * db);
      asked += 1;
    }
    return asked < 10 ? 0 : steps.subarray(0, asked).sort()[Math.floor(COMMON * asked)]!;
  };
  const offs = new Map<number, number>(), off = (q: number): number => { let known = offs.get(q); if (known === undefined) { known = offGround(q); offs.set(q, known); } return known; };
  const isOther = (q: number): boolean => off(q) >= SAME;
  const around = (q: number, visit: (cell: number) => void): void => { const x = q % N, y = Math.floor(q / N); for (let j = Math.max(0, y - 1); j <= Math.min(N - 1, y + 1); j += 1) for (let i = Math.max(0, x - 1); i <= Math.min(N - 1, x + 1); i += 1) visit(j * N + i); };
  const isRedrawn = (q: number): boolean => inHole[q] === 1 && isOther(q) && apart(model, q, photo, q) < REDRAWN * off(q);

  /** `cells`, and all that can be reached from them step by step. */
  const reached = (cells: readonly number[], goesTo: (cell: number, from: number) => boolean): number[] => {
    const list = cells.slice(), own = new Set(cells);
    for (let n = 0; n < list.length; n += 1) around(list[n]!, (cell) => { if (!own.has(cell) && goesTo(cell, list[n]!)) { own.add(cell); list.push(cell); } });
    return list;
  };

  const seen = new Uint8Array(N * N), aside = new Set<number>(), again: number[] = [];
  for (let start = 0; start < seen.length; start += 1) {
    if (seen[start] || !isRedrawn(start)) continue;
    // Inward over what was drawn again, and outward over what is not the ground's.
    const cells = reached([start], (cell, from) => (inHole[cell] ? isRedrawn(cell) : far[cell]! <= reach && apart(photo, cell, photo, from) < STEP && isOther(cell)));
    const inside = cells.filter((q) => { seen[q] = 1; return inHole[q]; }), outside = cells.filter((q) => !inHole[q]);
    if (inside.length < LEAST * hole || outside.length === 0 || inside.reduce((sum, q) => sum + off(q), 0) < CLEAR * inside.length) continue;
    const body = reached(inside, (cell, from) => inHole[cell] === 1 && apart(photo, cell, photo, from) < STEP && isOther(cell));
    if (body.length < BODY * hole) continue;
    // All of it that shows outside, also where it is as light as the ground: there it is nearer to the thing's colors.
    const colors = Array.from({ length: COLORS }, (_, n) => body[Math.floor((n * body.length) / COLORS)]!);
    const isThing = (cell: number): boolean => { const from = Math.min(...colors.map((own) => apart(photo, own, photo, cell))); return from < Math.max(OWN, off(cell) - 4); };
    const all = reached(cells, (cell) => clear[cell]! < CELL ** 2 && far[cell]! <= reach && isThing(cell));
    // What goes on that far belongs to the photo.
    if (all.some((q) => far[q]! > ENDS * reach)) continue;
    again.push(...inside);
    for (const q of all) if (clear[q]! < CELL ** 2) aside.add(q);
  }
  if (aside.size === 0) return null;
  for (let soft = 0; soft < SOFT; soft += 1) for (const q of [...aside]) around(q, (cell) => aside.add(cell));
  const next = state.slice();
  for (const q of aside) {
    const x0 = Math.floor(view.x + (q % N) * px), y0 = Math.floor(view.y + Math.floor(q / N) * py);
    for (let y = y0; y < Math.min(height, y0 + Math.ceil(py) + 1); y += 1) for (let p = y * width + x0, end = y * width + Math.min(width, x0 + Math.ceil(px) + 1); p < end; p += 1) if (next[p] === FILL_KNOWN) next[p] = FILL_IGNORED;
  }
  const hidden = pictureOf(image, next, view), second = await draw(hidden.slice());
  if (!second) return null;
  const cells = cellsOf(second), gone = again.filter((q) => apart(cells, q, photo, q) > GONE * off(q)).length;
  return gone < LEAST_GONE * hole ? null : { shown: hidden, drawn: second };
}
