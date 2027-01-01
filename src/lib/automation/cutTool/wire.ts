/**
 * Things of wire: a basket, a spoked wheel, a rack, a chair of rods. A finder draws them too full: the old ground stays in the corners where two wires
 * meet, and as specks along them. No part of such a thing is wide enough for a shade or a print, so there its colors tell it from the ground pixel by pixel.
 * In anything else they do not, and nothing is done.
 */
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { squaredDistanceTransformInto } from '@/lib/marketplace/morphology';

import { labelComponents } from './labelled';
import { both, boxIn, eachRun, filledIn, grownRuns, outsideOf, pixelsIn, runsOf } from './runs';
import { shrunk } from './small';

/** Thin is what a square of this half side does not fit into, as a share of the thing's long side, on a copy this large; from this share of the thing on it is of wire. */
const HALF_SIDE = 0.015, COPY = 1000, OF_WIRE = 1 / 3;
/** All ways below are in pixels of a photo with this long side, and longer in a larger one. */
const MEASURED_AT = 1200;
/** Of 255: with no more cover than this it is clear, from this on solid. */
const CLEAR = 6, HELD = 128, SOLID = 250;
/** The thing's own colors are read along the middle of its parts, this far from their rim, in cells this many levels wide. One is its own with this share of the middle, and with so many times the share that it has of the clear ground this near. */
const MIDDLE = 1.5, CELL = 16, MANY = 0.02, TIMES = 2, AROUND = 40;
/** So much of the middle has to have a color of its own: chrome and gloss hold the colors of their ground. */
const KNOWN = 0.85;
/** Colors, in levels of the channel that differs most: so near to one of the thing's own it is the thing, so near to the ground's within `NEAR` pixels it is the ground. */
const SAME = 10, LIKE = 14, NEAR = 12;
/** At the rim of such ground the thing stands out by so much within so many pixels, by this share of the most a few pixels farther on, and along so much of the rim: a shade comes slowly. */
const STRONG = 80, RIM = 3, FARTHER = 4, AT_ONCE = 0.7, EDGED = 0.75;
/** And it lies on one side of the ground's color: from its light to its shade a wire goes through that color, with the lighter part on one side and the darker on the other. 1 is all one way. */
const ONE_WAY = 0.5;
/** How much of a pixel at the rim is thing: none below the first share of the way from the ground to the thing's nearest color, all from the second on; or this share of the way to the plainest color near it. */
const NONE = 0.15, ALL = 0.75, MOSTLY = 0.8;
/** Where the thing stands out from the ground by less than this, in levels, neither a finder nor its colors can tell the two apart. */
const FAINT = 60;

/** The share of it that is thin. */
export function thinShare(cover: Uint8Array, size: Size): number {
  const by = Math.min(1, COPY / Math.max(size.width, size.height)), on = runsOf(shrunk(cover, size, COPY), Math.max(1, Math.round(size.width * by)), Math.max(1, Math.round(size.height * by)), HELD), box = boxIn(on);
  if (!box) return 0;
  const half = Math.max(1, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * HALF_SIDE));
  return 1 - pixelsIn(both(on, grownRuns(outsideOf(grownRuns(outsideOf(on), half)), half))) / pixelsIn(on);
}
export const isOfWire = (cover: Uint8Array, size: Size): boolean => thinShare(cover, size) >= OF_WIRE;

/** The share of its outline at which a thing of wire has nearly the color of the ground beside it; 0 for anything else. */
export function faintShare(photo: Pixels, cover: Uint8Array): number {
  if (!isOfWire(cover, photo)) return 0;
  const { height, width } = photo, by = scaleOf(photo), off = new Uint8Array(width * height);
  eachOff(photo, cover, groundOf(cover, photo), by, (p, its) => { off[p] = its; });
  const most = mostNear(off, width, height, RIM * by);
  let rim = 0, faint = 0;
  eachRun(runsOf(cover, width, height, HELD), (from, end) => {
    for (let p = from; p < end; p += 1) if (p === from || p === end - 1 || (p >= width && cover[p - width]! < HELD) || (p < cover.length - width && cover[p + width]! < HELD)) { rim += 1; faint += Number(most[p]! < FAINT); }
  });
  return rim ? faint / rim : 0;
}

/** The same cover where the thing is of something else, or where its colors do not tell it from the ground. */
export function withoutGroundInWire(photo: Pixels, cover: Uint8Array): Uint8Array {
  if (!isOfWire(cover, photo)) return cover;
  const { data, height, width } = photo, many = width * height, by = scaleOf(photo), ground = groundOf(cover, photo), own = ownColors(photo, cover, ground, by);
  if (!own) return cover;
  /** How far each pixel lies from the ground beside it and from the thing's nearest color, and 1 where it may be ground. Where no clear ground is near nothing is known. */
  const off = new Uint8Array(many), fromOwn = new Uint8Array(many), like = new Uint8Array(many), reach = RIM * by;
  eachOff(photo, cover, ground, by, (p, its) => {
    off[p] = its; fromOwn[p] = Math.min(255, Math.round(own.reduce((least, color) => Math.min(least, apart(data, p, color[0], color[1], color[2])), 255)));
    if (its <= LIKE && fromOwn[p]! > SAME && cover[p]! > CLEAR) like[p] = 1;
  });
  const most = mostNear(off, width, height, reach), farther = mostNear(off, width, height, reach + FARTHER * by), isSharp = (p: number): boolean => most[p]! >= AT_ONCE * farther[p]!;
  const { components, labels } = labelComponents(like, width, height), found = components.map(() => ({ rim: 0, edged: 0, sides: 0, r: 0, g: 0, b: 0 })), isThing = (p: number): boolean => cover[p]! >= HELD && !like[p];
  const covered = runsOf(cover, width, height, 1), eachCovered = (visit: (p: number) => void): void => { eachRun(covered, (from, end) => { for (let p = from; p < end; p += 1) visit(p); }); };
  eachCovered((p) => {
    if (!like[p]) return;
    const one = found[labels[p]! - 1]!, x = p % width, y = (p - x) / width;
    let isRim = false;
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) isRim ||= isThing(v * width + u);
    if (!isRim) return;
    one.rim += 1;
    if (most[p]! >= STRONG && isSharp(p)) one.edged += 1;
    for (const [step, room] of [[1, width - 1 - x], [-1, x], [width, height - 1 - y], [-width, y]] as const) {
      let far = 0, at = p;
      for (let k = 1; k <= Math.min(reach, room) && isThing(p + step * k); k += 1) { const its = apart(data, p + step * k, data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!); if (its > far) { far = its; at = p + step * k; } }
      if (!far) continue;
      const r = data[at * 4]! - data[p * 4]!, g = data[at * 4 + 1]! - data[p * 4 + 1]!, b = data[at * 4 + 2]! - data[p * 4 + 2]!, long = Math.hypot(r, g, b);
      one.sides += 1; one.r += r / long; one.g += g / long; one.b += b / long;
    }
  });
  const isGround = found.map(({ b, edged, g, r, rim, sides }) => edged >= EDGED * Math.max(1, rim) && Math.hypot(r, g, b) >= ONE_WAY * Math.max(1, sides)), free = atMost(cover, CLEAR), out = cover.slice();
  eachCovered((p) => { if (like[p] && isGround[labels[p]! - 1]) { free[p] = 1; out[p] = 0; } });
  const near = filledIn(new Uint8Array(many), grownRuns(runsOf(free, width, height, 1), reach), 1);
  eachCovered((p) => {
    const g = off[p]!, t = fromOwn[p]!;
    if (!near[p] || free[p] || t <= SAME || most[p]! < STRONG || !isSharp(p)) return;
    const share = Math.max((g / Math.max(1, g + t) - NONE) / (ALL - NONE), (g - LIKE) / Math.max(1, most[p]! * MOSTLY - LIKE));
    out[p] = Math.min(cover[p]!, Math.round(Math.min(1, Math.max(0, share)) * 255));
  });
  return out;
}

const scaleOf = ({ height, width }: Size): number => Math.max(1, Math.round(Math.max(width, height) / MEASURED_AT));
const atMost = (cover: Uint8Array, most: number): Uint8Array => { const out = new Uint8Array(cover.length); for (let p = 0; p < out.length; p += 1) out[p] = cover[p]! <= most ? 1 : 0; return out; };
/** What is clear, and no pixel at the rim of the thing. */
const groundOf = (cover: Uint8Array, { height, width }: Size): Uint8Array => filledIn(new Uint8Array(cover.length), outsideOf(grownRuns(runsOf(cover, width, height, CLEAR + 1), 1)), 1);
const apart = (data: Uint8ClampedArray, p: number, r: number, g: number, b: number): number => Math.max(Math.abs(data[p * 4]! - r), Math.abs(data[p * 4 + 1]! - g), Math.abs(data[p * 4 + 2]! - b));
/** How far each covered pixel lies from the nearest color of the ground beside it, where there is some. */
function eachOff({ data, height, width }: Pixels, cover: Uint8Array, ground: Uint8Array, by: number, tell: (p: number, off: number) => void): void {
  const ways: (readonly [number, number])[] = [], step = 2 * by, most = NEAR * by;
  for (let y = -most; y <= most; y += step) for (let x = -most; x <= most; x += step) if (x * x + y * y <= most * most) ways.push([x, y]);
  eachRun(runsOf(cover, width, height, 1), (from, end) => {
    for (let p = from, x = from % width, y = (from - x) / width; p < end; p += 1, x += 1) {
      const r = data[p * 4]!, g = data[p * 4 + 1]!, b = data[p * 4 + 2]!;
      let least = 256;
      for (const [dx, dy] of ways) if (x + dx >= 0 && x + dx < width && y + dy >= 0 && y + dy < height) { const q = p + dy * width + dx; if (ground[q]) least = Math.min(least, apart(data, q, r, g, b)); }
      if (least < 256) tell(p, least);
    }
  });
}

type Color = readonly [number, number, number];
/** Null where they are also the ground's. */
function ownColors({ data, height, width }: Pixels, cover: Uint8Array, ground: Uint8Array, by: number): readonly Color[] | null {
  const side = 256 / CELL, cells = side ** 3, mine = new Float64Array(cells), its = new Float64Array(cells), sums = new Float64Array(cells * 3), cellOf = (p: number): number => (Math.floor(data[p * 4]! / CELL) * side + Math.floor(data[p * 4 + 1]! / CELL)) * side + Math.floor(data[p * 4 + 2]! / CELL);
  const solid = runsOf(cover, width, height, HELD), far = squaredDistanceTransformInto(filledIn(new Uint8Array(width * height), outsideOf(solid), 1), width, height, new Int32Array(width * height)), least = (MIDDLE * by) ** 2;
  let all = 0, around = 0;
  eachRun(solid, (from, end) => {
    for (let p = from; p < end; p += 1) {
      const x = p % width, y = (p - x) / width, its = far[p]!;
      if (cover[p]! < SOLID || its < least) continue;
      let isMiddle = true;
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) isMiddle &&= far[v * width + u]! <= its;
      if (!isMiddle) continue;
      const cell = cellOf(p);
      mine[cell]! += 1; all += 1;
      for (let c = 0; c < 3; c += 1) sums[cell * 3 + c]! += data[p * 4 + c]!;
    }
  });
  eachRun(grownRuns(solid, AROUND * by), (from, end) => { for (let p = from; p < end; p += 1) if (ground[p]) { its[cellOf(p)]! += 1; around += 1; } });
  if (all < 50 || around < 50) return null;
  const mineSoft = spread(mine, side), itsSoft = spread(its, side), own: Color[] = [];
  let known = 0;
  for (let cell = 0; cell < cells; cell += 1) if (mine[cell]! >= MANY * all && mineSoft[cell]! / all >= TIMES * itsSoft[cell]! / around) { known += mine[cell]!; own.push([0, 1, 2].map((c) => sums[cell * 3 + c]! / mine[cell]!) as unknown as Color); }
  return known >= KNOWN * all ? own : null;
}
/** A color at the border of a cell lies in the next one as often. */
function spread(cells: Float64Array, side: number): Float64Array {
  let from = cells;
  for (const step of [1, side, side * side]) {
    const out = new Float64Array(from.length);
    for (let n = 0; n < from.length; n += 1) { const at = Math.floor(n / step) % side; out[n] = 0.58 * from[n]! + 0.21 * ((at ? from[n - step]! : from[n]!) + (at < side - 1 ? from[n + step]! : from[n]!)); }
    from = out;
  }
  return from;
}
/** The most within so many pixels to each side, along the rows and then down the columns. */
function mostNear(values: Uint8Array, width: number, height: number, reach: number): Uint8Array {
  const rows = new Uint8Array(values.length), out = new Uint8Array(values.length), line = (from: Uint8Array, to: Uint8Array, start: number, step: number, long: number): void => {
    // In blocks as long as the window: the most from the start of its block, and the most up to the end of it.
    const block = 2 * reach + 1, before = new Uint8Array(long), after = new Uint8Array(long);
    for (let n = 0; n < long; n += 1) before[n] = n % block ? Math.max(before[n - 1]!, from[start + n * step]!) : from[start + n * step]!;
    for (let n = long - 1; n >= 0; n -= 1) after[n] = n === long - 1 || (n + 1) % block === 0 ? from[start + n * step]! : Math.max(after[n + 1]!, from[start + n * step]!);
    for (let n = 0; n < long; n += 1) { const first = n - reach, last = Math.min(long - 1, n + reach); to[start + n * step] = first < 0 ? before[last]! : Math.max(after[first]!, before[last]!); }
  };
  for (let y = 0; y < height; y += 1) line(values, rows, y * width, 1, width);
  for (let x = 0; x < width; x += 1) line(rows, out, x, width, height);
  return out;
}
