/**
 * The straight edges that run into a hole: a skirting board, the edge of a table, a door frame, a horizon.
 *
 * They are looked for on a copy of the surround small enough to do it in an instant, along an outline two cells off the
 * hole, and each is followed outwards as far as it stays one line.
 */
import { FILL_HOLE, FILL_KNOWN, type TextureFillImage } from './textureFill';

export interface Point { readonly x: number; readonly y: number }
export type Color = readonly [number, number, number];
export interface Box { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number }

/** An edge where it comes to the hole. Places are cells of the small copy. */
export interface Ray {
  /** Its place in the order of the outline. */
  readonly s: number;
  readonly p: Point;
  /** The way into the hole. */
  readonly d: Point;
  /** The colours on its two sides, in the order of the outline. */
  readonly before: Color;
  readonly after: Color;
  /** How strong it is, and how far out from the hole it is seen. */
  readonly power: number;
  readonly reach: number;
  /** How far, in cells, its pieces lie off one line: those of a board hardly, those of a rock or a fold of cloth a good deal. */
  readonly rough: number;
  /** How much of the way out to the photo's edge it is seen on, or of the longest way it is followed. */
  readonly share: number;
  /** How many times stronger it is than an edge here has to be. */
  readonly clear: number;
}

/** Longest side of the hole on the small copy, and how much of the surround comes with it. */
const HOLE_CELLS = 320;
const BAND = 72;
/** A cell off the photo. */
export const NOWHERE = 3;
/** Cells an edge is followed at a time, and at most. */
const PIECE = 4;
const FARTHEST = 64;
/** How far to each side of an edge its colours are compared. */
const BESIDE = 2;
/** The least step an edge has, and how much stronger it is than a line laid anywhere near it. */
const LEAST_POWER = 5;
const OUTSTANDING = 2.2;
/** Every so many cells of the outline are asked what a line laid anywhere finds, and so many answers count for one place. */
const ASKED = 9;
const ANSWERS = 5;

export interface SmallCopy {
  /** Pixels to a cell, and the pixel its first cell starts at. */
  readonly f: number;
  readonly x0: number;
  readonly y0: number;
  readonly w: number;
  readonly h: number;
  readonly rgb: Float32Array;
  readonly role: Uint8Array;
}

/** The hole and a band around it. A cell with any of the hole in it is hole; only the colours of known cells mean anything. */
export function smallCopy(image: TextureFillImage, state: Uint8Array, box: Box): SmallCopy {
  const { width, height, data } = image;
  let half = 0;
  while (Math.max(box.x1 - box.x0, box.y1 - box.y0) / (1 << half) > HOLE_CELLS) half += 1;
  const f = 1 << half;
  const x0 = Math.max(0, box.x0 - BAND * f), y0 = Math.max(0, box.y0 - BAND * f);
  const w = Math.ceil((Math.min(width, box.x1 + BAND * f) - x0) / f), h = Math.ceil((Math.min(height, box.y1 + BAND * f) - y0) / f);
  const wide = Math.min(width - x0, w * f), high = Math.min(height - y0, h * f);
  const rgb = new Float32Array(w * h * 3);
  const role = new Uint8Array(w * h);
  // Pixel by pixel in one plain loop: every fill pays for it, also one that has no edge near it.
  for (let y = 0; y < high; y += 1) for (let x = 0, p = (y0 + y) * width + x0, row = (y >> half) * w; x < wide; x += 1, p += 1) {
    const q = row + (x >> half), own = state[p]!;
    if (own !== FILL_KNOWN && role[q] !== FILL_HOLE) role[q] = own;
    rgb[q * 3] = rgb[q * 3]! + data[p * 4]!; rgb[q * 3 + 1] = rgb[q * 3 + 1]! + data[p * 4 + 1]!; rgb[q * 3 + 2] = rgb[q * 3 + 2]! + data[p * 4 + 2]!;
  }
  if (f > 1) for (let y = 0, q = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, q += 1) {
    const n = Math.min(f, wide - x * f) * Math.min(f, high - y * f);
    rgb[q * 3] = rgb[q * 3]! / n; rgb[q * 3 + 1] = rgb[q * 3 + 1]! / n; rgb[q * 3 + 2] = rgb[q * 3 + 2]! / n;
  }
  return { f, x0, y0, w, h, rgb, role };
}

const STEPS: readonly (readonly [number, number])[] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];

/** The outline of each part of the hole, two cells off it, clockwise. It may run off the photo. */
export function outlinesOf(small: SmallCopy): Point[][] {
  const pad = 4, w = small.w + 2 * pad, h = small.h + 2 * pad;
  // 1: within two cells of the hole; 2: seen as part of what was walked round.
  const near = new Uint8Array(w * h);
  for (let y = 0, q = 0; y < small.h; y += 1) for (let x = 0; x < small.w; x += 1, q += 1) {
    if (small.role[q] !== FILL_HOLE) continue;
    const p = (y + pad) * w + x + pad, inside = x > 0 && y > 0 && small.role[q - 1] === FILL_HOLE && small.role[q - small.w] === FILL_HOLE;
    // What the cells before it have marked already is left out.
    if (inside) { near[p + 2 * w + 2] = 1; continue; }
    for (let j = -2; j <= 2; j += 1) near.fill(1, p + j * w - 2, p + j * w + 3);
  }
  const outlines: Point[][] = [];
  const list = new Int32Array(w * h);
  for (let start = near.indexOf(1); start >= 0; start = near.indexOf(1, start + 1)) {
    // The whole part is marked, so that each is walked round once.
    let count = 1;
    list[0] = start; near[start] = 2;
    for (let n = 0; n < count; n += 1) {
      const p = list[n]!;
      for (let j = -w; j <= w; j += w) for (let i = -1; i <= 1; i += 1) if (near[p + j + i] === 1) { near[p + j + i] = 2; list[count] = p + j + i; count += 1; }
    }
    const walk: Point[] = [];
    let at = start, dir = 7, first = -1;
    for (let guard = 0; guard < near.length; guard += 1) {
      let next = -1;
      for (let k = 0; k < 8; k += 1) {
        const way = (dir + 7 - (dir & 1) + k) & 7;
        if (near[at + STEPS[way]![1] * w + STEPS[way]![0]]) { next = way; break; }
      }
      if (next < 0 || (at === start && next === first)) break;
      if (first < 0) first = next;
      walk.push({ x: (at % w) - pad, y: Math.floor(at / w) - pad });
      at += STEPS[next]![1] * w + STEPS[next]![0];
      dir = next;
    }
    outlines.push(walk);
  }
  return outlines;
}

/** Reads colours between the cells of a small copy. */
export class Reader {
  /** The colour read last. */
  r = 0;
  g = 0;
  b = 0;

  constructor(readonly small: SmallCopy) {}

  role(x: number, y: number): number {
    const { w, h, role } = this.small;
    return x < 0 || y < 0 || x >= w || y >= h ? NOWHERE : role[y * w + x]!;
  }

  /** Whether the place lies on known cells only; its colour is then read. */
  read(x: number, y: number): boolean {
    const { w, rgb } = this.small;
    const i = Math.floor(x), j = Math.floor(y), fx = x - i, fy = y - j;
    if (this.role(i, j) !== FILL_KNOWN || this.role(i + 1, j) !== FILL_KNOWN || this.role(i, j + 1) !== FILL_KNOWN || this.role(i + 1, j + 1) !== FILL_KNOWN) return false;
    const q = (j * w + i) * 3, l = q + w * 3;
    const a = (1 - fx) * (1 - fy), b = fx * (1 - fy), c = (1 - fx) * fy, d = fx * fy;
    this.r = rgb[q]! * a + rgb[q + 3]! * b + rgb[l]! * c + rgb[l + 3]! * d;
    this.g = rgb[q + 1]! * a + rgb[q + 4]! * b + rgb[l + 1]! * c + rgb[l + 4]! * d;
    this.b = rgb[q + 2]! * a + rgb[q + 5]! * b + rgb[l + 2]! * c + rgb[l + 5]! * d;
    return true;
  }
}

interface Line { readonly p: Point; readonly ox: number; readonly oy: number; readonly power: number; readonly r: number; readonly g: number; readonly b: number }

const steps = new Float64Array(3 * FARTHEST);

/** How strongly an edge leaves `p` in one direction: the step across it, as far as it agrees with itself on the way. Not followed when it starts out below `least`. */
function lineFrom(reader: Reader, p: Point, ox: number, oy: number, length: number, least = 0): Line {
  let r = 0, g = 0, b = 0, n = 0;
  for (; n < length; n += 1) {
    const x = p.x + (n + 1) * ox, y = p.y + (n + 1) * oy;
    if (!reader.read(x + BESIDE * oy, y - BESIDE * ox)) break;
    const r0 = reader.r, g0 = reader.g, b0 = reader.b;
    if (!reader.read(x - BESIDE * oy, y + BESIDE * ox)) break;
    steps[n * 3] = reader.r - r0; steps[n * 3 + 1] = reader.g - g0; steps[n * 3 + 2] = reader.b - b0;
    r += reader.r - r0; g += reader.g - g0; b += reader.b - b0;
    if (n === 4 && r * r + g * g + b * b < 75 * least * least) { n = 0; break; }
  }
  if (n < 6) return { p, ox, oy, power: 0, r, g, b };
  r /= n; g /= n; b /= n;
  const size = r * r + g * g + b * b;
  let agree = 0;
  for (let k = 0; k < 3 * n; k += 3) if (steps[k]! * r + steps[k + 1]! * g + steps[k + 2]! * b > 0.45 * size) agree += 1;
  return { p, ox, oy, power: Math.sqrt(size / 3) * (agree / n) ** 2 * Math.min(1, n / 12), r, g, b };
}

/** The strongest edge that comes to the outline within `slide` cells of `s`, if it is stronger than `least`. */
function strongest(reader: Reader, walk: readonly Point[], s: number, slide: number, least: number): Line | null {
  const at = (n: number): Point => walk[(n + walk.length) % walk.length]!;
  let tx = 0, ty = 0;
  for (let k = 1; k <= 5; k += 1) { tx += at(s + k).x - at(s - k).x; ty += at(s + k).y - at(s - k).y; }
  const outward = Math.atan2(-tx, ty);
  let best: Line | null = null;
  for (let step = -19; step <= 19; step += 1) {
    const angle = outward + (step * 4 * Math.PI) / 180, ox = Math.cos(angle), oy = Math.sin(angle);
    for (let k = -slide; k <= slide; k += 1) {
      const found = lineFrom(reader, at(s + k), ox, oy, 16, 0.4 * Math.max(least, best?.power ?? 0));
      if (found.power > (best?.power ?? least)) best = found;
    }
  }
  return best;
}

/** Follows an edge outwards piece by piece and lays a line through where it was seen, as far out as it stays one. */
function follow(reader: Reader, s: number, start: Line, least: number, nearer = 0): Ray | null {
  if (start.power === 0) return null;
  let { ox, oy } = start;
  let px = start.p.x, py = start.p.y, rough = Infinity;
  const norm = Math.hypot(start.r, start.g, start.b);
  const r = start.r / norm, g = start.g / norm, b = start.b / norm;
  const row = new Float64Array(9);
  let reach = 0;
  for (let round = 0, limit = 16; round < 4; round += 1, limit = Math.min(FARTHEST, limit * 2)) {
    let sw = 0, su = 0, sn = 0, suu = 0, sun = 0, missed = 0, usual = 0, count = 0;
    let slope = 0, shift = 0, seen = 0;
    const pieces: [number, number][] = [];
    for (let u = 1; u + PIECE <= limit + 1; u += PIECE) {
      const middle = u + (PIECE - 1) / 2;
      const offset = shift + slope * middle;
      row.fill(0);
      let whole = true;
      for (let k = 0; k < PIECE && whole; k += 1) for (let n = 0; n < 9; n += 1) {
        const side = n - 4 + offset;
        if (!reader.read(px + (u + k) * ox - side * oy, py + (u + k) * oy + side * ox)) { whole = false; break; }
        row[n] = row[n]! + (reader.r * r + reader.g * g + reader.b * b) / PIECE;
      }
      if (!whole) break;
      let top = 0, where = 0;
      for (let n = 2; n < 7; n += 1) { const step = row[n + 1]! - row[n - 1]!; if (step > top) { top = step; where = n; } }
      if (count > 0 && top < 0.35 * (usual / count)) { missed += 1; if (missed > 1) break; continue; }
      if (top <= 0) break;
      missed = 0;
      const lower = row[where]! - row[where - 2]!, upper = row[where + 2]! - row[where]!;
      const bow = lower - 2 * top + upper;
      const n = where - 4 + offset + (bow < 0 ? Math.max(-0.5, Math.min(0.5, (0.5 * (lower - upper)) / bow)) : 0);
      const weight = Math.min(top, 60);
      usual += top; count += 1; seen = u + PIECE - 1;
      pieces.push([middle, n]);
      sw += weight; su += weight * middle; sn += weight * n; suu += weight * middle * middle; sun += weight * middle * n;
      // The line so far leads the way; with one or two pieces its slope means nothing yet.
      const spread = suu * sw - su * su;
      slope = count > 2 && spread > 0 ? (sun * sw - su * sn) / spread : 0;
      shift = (sn - slope * su) / sw;
    }
    if (count < 2) return null;
    const off = Math.sqrt(pieces.reduce((sum, [u, n]) => sum + (n - shift - slope * u) ** 2, 0) / Math.max(1, count - 2));
    // Farther out it bends or breaks up: the nearer part is the one that leads into the hole.
    if (round > 0 && off > Math.max(0.3, 1.5 * rough)) break;
    rough = off; reach = seen;
    px += -shift * oy; py += shift * ox;
    const nx = ox - slope * oy, ny = oy + slope * ox, size = Math.hypot(nx, ny);
    ox = nx / size; oy = ny / size;
  }
  const known = (u: number): boolean => reader.role(Math.round(px + u * ox), Math.round(py + u * oy)) === FILL_KNOWN;
  // One that comes in at a flat angle still runs beside the hole for a while: it counts from where it goes in.
  let more = 0;
  while (more < 8 && known(-more - 2) && known(-more - 3)) more += 1;
  if (more > 2 && nearer < 9) {
    const next = follow(reader, s, lineFrom(reader, { x: px - more * ox, y: py - more * oy }, ox, oy, 16), least, nearer + 1);
    if (next && Math.abs(turn(next.d, { x: -ox, y: -oy })) < 6) return next;
  }
  let room = 0;
  while (room < FARTHEST && known(room + 1)) room += 1;
  const sum = [0, 0, 0, 0, 0, 0];
  let n = 0;
  for (let u = 1; u <= Math.min(reach, 12); u += 1) for (let side = 1.5; side <= 3; side += 0.75) {
    const x = px + u * ox, y = py + u * oy;
    if (!reader.read(x + side * oy, y - side * ox)) continue;
    const { r: r0, g: g0, b: b0 } = reader;
    if (!reader.read(x - side * oy, y + side * ox)) continue;
    sum[0]! += r0; sum[1]! += g0; sum[2]! += b0; sum[3]! += reader.r; sum[4]! += reader.g; sum[5]! += reader.b;
    n += 1;
  }
  if (n === 0) return null;
  const { power } = lineFrom(reader, { x: px, y: py }, ox, oy, Math.max(8, Math.min(24, reach)));
  if (power < least) return null;
  return {
    s, p: { x: px, y: py }, d: { x: -ox, y: -oy }, before: [sum[0]! / n, sum[1]! / n, sum[2]! / n], after: [sum[3]! / n, sum[4]! / n, sum[5]! / n], power, reach, rough,
    share: Math.min(1, reach / Math.max(2 * PIECE, room - PIECE)), clear: power / least,
  };
}

/** The angle from one direction to another, in degrees. */
export const turn = (a: Point, b: Point): number => (Math.atan2(a.x * b.y - a.y * b.x, a.x * b.x + a.y * b.y) * 180) / Math.PI;

/** The edges that come to one outline and stand out from what the ground beside them shows everywhere, in its order. */
export function raysAt(reader: Reader, walk: readonly Point[]): Ray[] {
  const length = walk.length;
  const colors = new Float32Array(length * 3).fill(NaN);
  walk.forEach(({ x, y }, s) => { if (reader.read(x, y)) colors.set([reader.r, reader.g, reader.b], s * 3); });
  const steps = new Float32Array(length);
  for (let s = 0; s < length; s += 1) {
    let sum = 0;
    for (let c = 0; c < 3; c += 1) {
      let step = 0;
      for (let k = 1; k <= 3; k += 1) step += colors[((s + k) % length) * 3 + c]! - colors[((s - k + length) % length) * 3 + c]!;
      sum += (step * step) / 9;
    }
    steps[s] = Math.sqrt(sum / 3) || 0;
  }
  // A wall answers nothing, grass answers everywhere: only more than that is an edge.
  const answers: number[] = [], all = Math.ceil(length / ASKED);
  const usual = (s: number): number => {
    const near: number[] = [];
    for (let k = -ANSWERS; k <= ANSWERS; k += 1) {
      const n = (Math.round(s / ASKED) + k + ANSWERS * all) % all;
      near.push(answers[n] ??= strongest(reader, walk, n * ASKED, 0, 0)?.power ?? 0);
    }
    return near.sort((a, b) => a - b)[ANSWERS]!;
  };
  const rays: Ray[] = [];
  for (let s = 0; s < length; s += 1) {
    const step = steps[s]!;
    if (step < 3) continue;
    let top = true;
    for (let k = 1; k <= 2 && top; k += 1) top = step >= steps[(s + k) % length]! && step > steps[(s - k + length) % length]!;
    if (!top) continue;
    const least = Math.max(LEAST_POWER, OUTSTANDING * usual(s));
    const start = strongest(reader, walk, s, 2, 0.7 * least);
    if (!start) continue;
    const ray = follow(reader, s, start, least);
    // One that is seen only a short way has to be strong: grain has such pieces everywhere.
    if (!ray || (ray.share < 0.4 && ray.clear < 2)) continue;
    // Two places of the outline may lead to one edge.
    const twin = rays.findIndex((other) => Math.hypot(other.p.x - ray.p.x, other.p.y - ray.p.y) < 2.5 && Math.abs(turn(other.d, ray.d)) < 12
      && (other.after[0] - other.before[0]) * (ray.after[0] - ray.before[0]) + (other.after[1] - other.before[1]) * (ray.after[1] - ray.before[1])
        + (other.after[2] - other.before[2]) * (ray.after[2] - ray.before[2]) > 0);
    if (twin < 0) rays.push(ray); else if (rays[twin]!.power < ray.power) rays[twin] = ray;
  }
  return rays;
}
