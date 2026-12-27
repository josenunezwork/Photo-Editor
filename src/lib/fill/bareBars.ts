/**
 * A cable or a pole that crosses the place a healing ring went over, with nothing on it or beside it, is what has to go
 * there. What is left of it around the hole is set aside, so that the fill neither goes on with it nor copies from it.
 *
 * One that something covers, that only runs along the rim or parts two grounds, and one of many, belongs to the photo.
 */
import { carriedThrough } from './carriedEdges';
import { holesOf } from './contentAwareFill';
import { Reader, outlinesOf, raysAt, smallCopy, turn, type Box, type Color, type Point, type Ray, type SmallCopy } from './edgeRays';
import { stripBetween, type Strip } from './edgeStrips';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, type TextureFillImage } from './textureFill';

/** The two sides of a bar come to the hole at most so many cells apart, and within so many degrees. */
const WIDEST = 56;
const PARALLEL = 15;
/** The ground on its two sides is one when it differs this much less than the bar does from it. More edges beside it than this are a pattern. */
const ONE_GROUND = 1.5;
const MOST_BESIDE = 2;
/** How far to each side of a bar its shade reaches, as a share of its width and at least so many cells. */
const SHADE = 0.75;
const LEAST_SHADE = 3;
/** Its color is looked for at so many places along its way and in so many across it; at this share of them it has to show, this closely. */
const LOOKS = 24;
const ACROSS = [0.25, 0.5, 0.75];
const BARE = 0.85;
const SAME_COLOR = 40;
/** The hole reaches at least this much as far to its one side as to the other. */
const MIDDLE = 0.4;
/** More cells of the hole than this, and more than this share of it, with colors that are not seen so many cells around: something else lies there. */
const LEAST_FOREIGN = 10;
const FOREIGN = 0.01;
const AROUND = 24;

const apart = (a: Color, b: Color): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** The mean color beside an edge outside the hole, between two distances to its `before` side; null where nothing is known. */
function besideEdge(reader: Reader, { p, d }: Ray, near: number, far: number, out: number): Color | null {
  let r = 0, g = 0, b = 0, count = 0;
  for (let n = near; n <= far; n += 1.5) for (let u = 2; u <= out; u += 2) if (reader.read(p.x - u * d.x - n * d.y, p.y - u * d.y + n * d.x)) { r += reader.r; g += reader.g; b += reader.b; count += 1; }
  return count === 0 ? null : [r / count, g / count, b / count];
}

/** How many cells to the `before` side of an edge the other side of its bar lies; 0 where it is the edge of something else. */
function acrossBar(reader: Reader, rays: readonly Ray[], ray: Ray): number {
  const beside = rays.flatMap((other) => {
    const x = other.p.x - ray.p.x, y = other.p.y - ray.p.y;
    return other !== ray && Math.hypot(x, y) < 2 * WIDEST && Math.abs(turn(ray.d, other.d)) < PARALLEL ? [y * ray.d.x - x * ray.d.y] : [];
  }).sort((a, b) => Math.abs(a) - Math.abs(b));
  for (const across of beside) {
    const wide = Math.abs(across), from = Math.min(0, across), to = from + wide, shade = Math.max(LEAST_SHADE, SHADE * wide);
    if (wide > WIDEST) break;
    const bar = besideEdge(reader, ray, from + 0.3 * wide, to - 0.3 * wide, 20);
    // Right beside the bar, or beyond the shade it throws to one side.
    const oneGround = [[1.5, 3], [shade, 12]].some(([gap, far]) => {
      const one = besideEdge(reader, ray, from - gap! - far!, from - gap!, 20), other = besideEdge(reader, ray, to + gap!, to + gap! + far!, 20);
      return bar && one && other && ONE_GROUND * apart(one, other) < Math.min(apart(one, bar), apart(other, bar));
    });
    if (oneGround) return beside.filter((n) => n < from - shade || n > to + shade).length > MOST_BESIDE ? 0 : across;
  }
  return 0;
}

/** A bar from one end to the other: the line its one side runs on, and how many cells to the side of that the other one does. */
interface Bar { readonly from: Ray; readonly to: Ray; readonly across: number; readonly at: (share: number, n: number) => number }

/** The bars that lie bare across the middle of the hole. */
function bareBars({ width, height, data }: TextureFillImage, state: Uint8Array, small: SmallCopy): Bar[] {
  const { f, x0, y0 } = small, reader = new Reader(small);
  const full = ({ x, y }: Point): Point => ({ x: x0 + (x + 0.5) * f - 0.5, y: y0 + (y + 0.5) * f - 0.5 });
  /** The pixel `n` cells to the side of a line at this share of its way. */
  const placeOn = (strip: Strip) => (share: number, n: number): number => {
    const a = strip.at(Math.max(0, share - 0.01)), b = strip.at(Math.min(1, share + 0.01)), long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return Math.round((a.y + b.y) / 2 + (n * f * (b.x - a.x)) / long) * width + Math.round((a.x + b.x) / 2 - (n * f * (b.y - a.y)) / long);
  };
  return outlinesOf(small).flatMap((walk) => {
    const rays = raysAt(reader, walk);
    return carriedThrough(reader, walk, rays).flatMap(({ from, to, by, leaves }): Bar[] => {
      // Healing bar removal masks surround pixels in straight rectangles, so leave curved rims untouched.
      const across = !to || by || leaves || from.curve !== 0 || to.curve !== 0 ? 0 : acrossBar(reader, rays, from) || -acrossBar(reader, rays, to);
      if (!to || across === 0) return [];
      const at = placeOn(stripBetween({ width, height, data, state }, { p: full(from.p), d: from.d, reach: from.reach * f }, { p: full(to.p), d: to.d, reach: to.reach * f }, f));
      const outside = ACROSS.map((share) => [besideEdge(reader, from, share * across, share * across, 12), besideEdge(reader, to, -share * across, -share * across, 12)]);
      const shows = (share: number, shift: number): boolean => ACROSS.every((part, k) => {
        const p = at(share, part * across + shift) * 4;
        return outside[k]!.some((color) => color && apart([data[p]!, data[p + 1]!, data[p + 2]!], color) < SAME_COLOR);
      });
      const seen = Array.from({ length: LOOKS }, (_, k) => (k + 0.5) / LOOKS).filter((share) => [0, -1, 1, -2, 2].some((shift) => shows(share, shift)));
      const room = [-1, 1].map((side) => { let n = 0; while (state[at(0.5, across / 2 + side * n)] === FILL_HOLE) n += 1; return n; });
      return seen.length < BARE * LOOKS || Math.min(...room) < MIDDLE * Math.max(...room) ? [] : [{ from, to, across, at }];
    });
  });
}

/** Whether the hole holds colors, off the cells in `aside`, that are not seen close around it: something lies there. */
function holdsMore({ f, x0, y0, w, h, rgb, role }: SmallCopy, hole: Box, aside: Uint8Array): boolean {
  const known = new Uint8Array(32 ** 3), bin = (q: number, c: number): number => Math.min(31, rgb[q * 3 + c]! >> 3);
  const left = Math.max(0, Math.floor((hole.x0 - x0) / f) - AROUND), right = Math.min(w, Math.ceil((hole.x1 - x0) / f) + AROUND);
  for (let y = Math.max(0, Math.floor((hole.y0 - y0) / f) - AROUND); y < Math.min(h, Math.ceil((hole.y1 - y0) / f) + AROUND); y += 1) for (let q = y * w + left; q < y * w + right; q += 1) if (role[q] === FILL_KNOWN && !aside[q]) {
    const [r, g, b] = [bin(q, 0), bin(q, 1), bin(q, 2)];
    for (let i = Math.max(0, r - 2); i <= Math.min(31, r + 2); i += 1) for (let j = Math.max(0, g - 2); j <= Math.min(31, g + 2); j += 1) known.fill(1, (i * 32 + j) * 32 + Math.max(0, b - 2), (i * 32 + j) * 32 + Math.min(31, b + 2) + 1);
  }
  let all = 0, foreign = 0;
  for (let q = 0; q < w * h; q += 1) if (role[q] === FILL_HOLE) {
    all += 1;
    if (!aside[q] && !known[(bin(q, 0) * 32 + bin(q, 1)) * 32 + bin(q, 2)]) foreign += 1;
  }
  return foreign > Math.max(LEAST_FOREIGN, FOREIGN * all);
}

/** `state` with the bars that lie bare across the hole set aside (`FILL_IGNORED`). */
export function setBarsAside(image: TextureFillImage, state: Uint8Array): Uint8Array {
  const { width, height } = image, hole = holesOf(state, null, width).get(0);
  if (!hole) return state;
  const small = smallCopy(image, state, hole), { f, x0, y0, w } = small, bars = bareBars(image, state, small);
  if (bars.length === 0) return state;
  const next = state.slice(), aside = new Uint8Array(small.role.length);
  const cellOf = (x: number, y: number): number => Math.floor((y - y0) / f) * w + Math.floor((x - x0) / f);
  for (const { from, to, across, at } of bars) {
    const shade = Math.max(LEAST_SHADE, SHADE * Math.abs(across)), least = Math.min(0, across) - shade, most = Math.max(0, across) + shade;
    for (let k = 0, steps = 2 * Math.hypot(to.p.x - from.p.x, to.p.y - from.p.y); k <= steps; k += 1) for (let n = least; n <= most; n += 0.5) { const p = at(k / steps, n), y = Math.floor(p / width); aside[cellOf(p - y * width, y)] = 1; }
    for (const [{ p, d, reach }, turned] of [[from, 1], [to, -1]] as const) {
      const box = Math.max(reach, -least, most) * f * 1.5, px = x0 + (p.x + 0.5) * f - 0.5, py = y0 + (p.y + 0.5) * f - 0.5;
      for (let y = Math.max(y0, Math.floor(py - box)); y < Math.min(height, y0 + small.h * f, py + box); y += 1) for (let x = Math.max(x0, Math.floor(px - box)); x < Math.min(width, x0 + w * f, px + box); x += 1) {
        const u = -(x - px) * d.x - (y - py) * d.y, n = turned * ((y - py) * d.x - (x - px) * d.y);
        if (u < -WIDEST * f || u > reach * f || n < least * f || n > most * f || state[y * width + x] !== FILL_KNOWN) continue;
        next[y * width + x] = FILL_IGNORED;
        aside[cellOf(x, y)] = 1;
      }
    }
  }
  return holdsMore(small, hole, aside) ? state : next;
}
