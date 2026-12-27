// The thing as the finder outlines it on a second look from close by. That line is the most exact there is, but it still
// lets go of small places: the seam of a cushion, the handle of a basket. What two other looks have there, the finder's
// first answer drawn along the photo's edges and the thing by color and edge, is taken place by place, where it ends in
// the sharper line. They only ever add: what the close look has and they lack belonged to the thing nearly every time.

import type { ObjectOutline } from './objectMark';
import { groundOf } from './finderHoles';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray; /** The longer side of the photo, where this is only a part of one. */ readonly long?: number }
/** A part of a photo, in its pixels. */
export interface PhotoPart { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** Smaller places than this share of the photo are left as they are. */
const LEAST = 3e-5;
/** How much sharper the line round a place must be than the one that cuts it off, where one look has it, and where both have it. */
const SHARPER = 1.1, BOTH = 0.7;
/** What only color and edge have ends in a line at least this sharp beside the thing's whole one: the shade at the foot of a mug does not. */
const PLAIN = 0.7;
/** The light on the ground in the shadow a thing throws, as a share of that beside it. */
const IN_SHADOW = 0.2;
/** Least of the line round such a place that it must share with the thing: the wheel behind a person hangs on by a few cells. */
const TOUCHES = 0.1;
/** Least of a gap's rim that color and edge must have as well: elsewhere they leave it open only because they do not know that part. */
const ROUND = 0.3;
/** A hole all round of at least this share of the thing is one whatever it shows: the wood of a bangle colors the light on the table in its opening. The windows of a paper bag are smaller. */
const OPENING = 0.06;
/** A gap of more cells than this reaches further than the ground beside the thing is looked for. */
const LARGE = 96 * 96;
/** How much sharper the redrawn line must be to take something away: a thin cord is lost more easily than found. */
const TAKES_AWAY = 1.5;
/** Longest side at which a step in color is read from one pixel to the next but one; on a larger photo it is read further apart. */
const STEP_EDGE = 1500;

type Step = (i: number, side: number) => number;
/** The step in color across the line between a cell and the next one on that side. */
function stepIn({ data, height, long, width }: Photo): Step {
  const n = width * height * 4, off = Math.max(1, Math.round((long ?? Math.max(width, height)) / STEP_EDGE));
  return (i, side) => {
    const a = (i - side * off) * 4, b = (i + side * (off + 1)) * 4;
    return a < 0 || b < 0 || a >= n || b >= n ? 0 : Math.hypot(data[a]! - data[b]!, data[a + 1]! - data[b + 1]!, data[a + 2]! - data[b + 2]!);
  };
}

/** The places of at least `least` cells where `other` differs from `now` in the same way all over, away from the rim. */
function* placesBetween(now: Uint8Array, other: Uint8Array, width: number, least: number): Generator<number[]> {
  const n = now.length, sides = [-1, 1, -width, width], seen = new Uint8Array(n), isRim = (i: number): boolean => i < width || i >= n - width || i % width === 0 || i % width === width - 1;
  for (let start = 0; start < n; start += 1) {
    if (now[start] === other[start] || seen[start] || isRim(start)) continue;
    const cells = [start], on = other[start];
    seen[start] = 1;
    for (const i of cells) for (const side of sides) { const j = i + side; if (!seen[j] && now[j] !== other[j] && other[j] === on && !isRim(j)) { seen[j] = 1; cells.push(j); } }
    if (cells.length >= least) yield cells;
  }
}

/** The line between a place and the thing, and the one between it and the rest: how long each is, and its mean step. */
function linesOf(cells: readonly number[], now: Uint8Array, other: Uint8Array, width: number, step: Step): { readonly inner: number; readonly innerStep: number; readonly outer: number; readonly outerStep: number } {
  let inner = 0, inSteps = 0, outer = 0, outSteps = 0;
  for (const i of cells) for (const side of [-1, 1, -width, width]) {
    if (now[i + side] !== other[i + side]) continue;
    if (now[i + side]) { inner += 1; inSteps += step(i, side); } else { outer += 1; outSteps += step(i, side); }
  }
  return { inner, innerStep: inSteps / Math.max(1, inner), outer, outerStep: outSteps / Math.max(1, outer) };
}

const GAP = 3;

/** Which look the thing is taken from at each cell of the small photo, 0 being the close one, and where the thing then is. */
export interface TakenLooks { readonly who: Uint8Array; readonly on: Uint8Array }

/** Each look lies on a grid of its own over the whole photo; `small` is the photo made smaller, where they are held against each other. */
export function takeLooks(close: ObjectOutline, drawn: ObjectOutline, own: ObjectOutline | null, small: Photo): TakenLooks {
  const { height: h, width: w } = small, n = w * h, least = n * LEAST, step = stepIn(small), sides = [-1, 1, -w, w];
  const grid = ({ alpha, height, width }: ObjectOutline): Uint8Array => Uint8Array.from({ length: n }, (_, i) => Number(i >= w && i < n - w && i % w > 0 && i % w < w - 1 && alpha[Math.floor((Math.floor(i / w) + 0.5) * height / h) * width + Math.floor((i % w + 0.5) * width / w)]! >= 128));
  const now = grid(close), byDrawing = grid(drawn), byColor = own && grid(own), says = new Uint8Array(n);
  let area = 0, line = 0, steps = 0;
  now.forEach((on, i) => { area += on; if (on) for (const side of sides) if (!now[i + side]) { line += 1; steps += step(i, side); } });
  const mean = steps / Math.max(1, line);
  const add = (look: Uint8Array, who: number, belongs: (lines: ReturnType<typeof linesOf>, cells: readonly number[]) => boolean): void => {
    const taken: number[][] = [];
    for (const cells of placesBetween(now, look, w, least)) if (look[cells[0]!]) {
      const lines = linesOf(cells, now, look, w, step);
      if (lines.inner && belongs(lines, cells)) taken.push(cells);
    }
    for (const cells of taken) for (const i of cells) { now[i] = 1; says[i] = who; }
  };
  const mostly = (cells: readonly number[], is: (i: number) => boolean): boolean => cells.filter(is).length * 2 >= cells.length;
  add(byDrawing, 1, ({ innerStep, outer, outerStep }) => outer > 0 && outerStep >= innerStep * SHARPER);
  const isOutside = (i: number): boolean => !now[i] && !byDrawing[i] && !byColor?.[i], isGround = groundOf(small, isOutside, 2);
  const isOpening = (cells: readonly number[]): boolean => cells.length >= area * OPENING || mostly(cells, isGround);
  // A hole all round that the first answer does not have, and that does not show the ground, is none: the berries on a plate.
  add(byDrawing, 1, ({ outer }, cells) => !outer && !isOpening(cells));
  if (byColor) {
    const isShade = groundOf(small, isOutside, undefined, IN_SHADOW);
    // A hole that neither of the others has, and that does not show the ground, is none.
    add(byDrawing.map((on, i) => on & byColor[i]!), 1, ({ innerStep, outer, outerStep }, cells) => (outer ? outerStep >= innerStep * BOTH && !mostly(cells, isGround) : !isOpening(cells)));
    add(byColor, 2, ({ inner, innerStep, outer, outerStep }, cells) => outer > 0 && inner >= (inner + outer) * TOUCHES && outerStep >= Math.max(innerStep * SHARPER, mean * PLAIN) && !mostly(cells, isShade));
    // The other way round, a gap that color and edge leave open in what they have of the thing stays open where it shows the ground and has a plain edge: the loop at a shoe's heel.
    const shows = new Uint8Array(n), rest = now.slice(), anyGround = groundOf(small, isOutside);
    for (const cells of placesBetween(now, byColor, w, least)) if (!byColor[cells[0]!]) {
      // The middle of a large one, as in a mug's handle, lies too far from the ground to be held against what is near.
      const isWhole = cells.length > LARGE && !linesOf(cells, now, byColor, w, step).outer && mostly(cells, anyGround);
      for (const i of cells) if (isWhole || isGround(i)) shows[i] = 1;
    }
    shows.forEach((on, i) => { if (on) rest[i] = 0; });
    for (const gap of placesBetween(rest, now, w, least)) {
      const lines = linesOf(gap, rest, now, w, step);
      let rim = 0, known = 0;
      for (const i of gap) for (const side of sides) if (rest[i + side]) { rim += 1; known += byColor[i + side]!; }
      if (!lines.outer && lines.innerStep >= mean * PLAIN && known >= rim * ROUND) for (const i of gap) says[i] = GAP;
    }
  }
  // A place reaches one cell further than it was seen to: its rim lies between the cells.
  const who = says.slice();
  for (let i = w; i < n - w; i += 1) {
    if (!says[i]) for (const side of sides) if (says[i + side] && says[i + side] !== GAP) who[i] = says[i + side]!;
    if (says[i] === GAP) now[i] = 0;
  }
  return { who, on: now };
}

/** What a look tells of a part of the photo of `width` by `height`, at the photo's own size. */
export function lookIn({ alpha, height: h, width: w }: ObjectOutline, part: PhotoPart, width: number, height: number): Uint8Array {
  const out = new Uint8Array(part.w * part.h), columns = Float64Array.from({ length: part.w }, (_, x) => Math.max(0, Math.min(w - 1.001, (x + part.x + 0.5) * w / width - 0.5)));
  for (let y = 0, i = 0; y < part.h; y += 1) {
    const gy = Math.max(0, Math.min(h - 1.001, (y + part.y + 0.5) * h / height - 0.5)), iy = Math.floor(gy), fy = gy - iy;
    for (let x = 0; x < part.w; x += 1, i += 1) {
      const gx = columns[x]!, ix = Math.floor(gx), fx = gx - ix, at = iy * w + ix, a = alpha[at]!, b = alpha[at + 1]!, c = alpha[at + w]!, d = alpha[at + w + 1]!;
      // Most of a mask is flat.
      out[i] = a === b && a === c && a === d ? a : Math.round((a * (1 - fx) + b * fx) * (1 - fy) + (c * (1 - fx) + d * fx) * fy);
    }
  }
  return out;
}

/** The thing in that part, each place from the look it was taken from. */
export function thingIn(part: PhotoPart, { who }: TakenLooks, small: Photo, close: ObjectOutline, drawn: ObjectOutline, own: ObjectOutline | null, width: number, height: number): Uint8Array {
  const out = lookIn(close, part, width, height), byDrawing = who.includes(1) ? lookIn(drawn, part, width, height) : out, byColor = own && who.some(v => v > 1) ? lookIn(own, part, width, height) : out;
  for (let y = 0, i = 0; y < part.h; y += 1) {
    const row = Math.floor((y + part.y + 0.5) * small.height / height) * small.width;
    for (let x = 0; x < part.w; x += 1, i += 1) {
      const from = who[row + Math.floor((x + part.x + 0.5) * small.width / width)]!;
      if (from) out[i] = from === GAP ? byColor[i]! : Math.max(out[i]!, (from === 1 ? byDrawing : byColor)[i]!);
    }
  }
  return out;
}

/** A thing and the same one drawn anew along the photo's edges, all of one size: the sharper line of the two in each stretch between them. */
export function sharperStretches(thing: Uint8Array, redrawn: Uint8Array, photo: Photo): Uint8Array {
  const { width } = photo, now = thing.map(v => Number(v >= 128)), other = redrawn.map(v => Number(v >= 128)), step = stepIn(photo), out = thing.slice();
  for (const cells of placesBetween(now, other, width, 1)) {
    const { inner, innerStep, outer, outerStep } = linesOf(cells, now, other, width, step);
    if (!inner || !outer || !(other[cells[0]!] ? outerStep > innerStep * SHARPER : innerStep > outerStep * TAKES_AWAY)) continue;
    // With the cells right beside it, where the line is soft.
    for (const i of cells) for (const j of [i, i - 1, i + 1, i - width, i + width]) out[j] = redrawn[j]!;
  }
  return out;
}
