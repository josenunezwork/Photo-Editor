/**
 * The lines that run through a hole, and the grounds on either side of them: a wall and its floor, a table and what stands
 * behind it. All that is told of light or filled there is told of each ground by itself, for what is right for the one is a patch on the other.
 */
import { boxOfValue } from '@/lib/pixelOps/stepsToValue';

import { carriedThrough } from './carriedEdges';
import { Reader, arcPose, outlinesOf, raysAt, smallCopy, type Color, type Point, type Ray, type SmallCopy } from './edgeRays';
import { stripBetween, stripTo, type End, type Strip } from './edgeStrips';
import { FILL_HOLE, FILL_KNOWN } from './fillRoles';
import type { TextureFillImage } from './textureFill';

/** So many cells to each side of an edge its grounds are compared, and how far apart one ground may lie from itself. */
const WIDE = 48;
const SAME_GROUND = 1;
/** A hole narrower than this has no room for a line to go wrong in. */
const NARROW = 24;
/** Two edges no more than so many cells apart that run alike (the cosine between them) are those of one bar. */
const BAR = 12, PARALLEL = 0.985;

/**
 * How far apart the grounds on the two sides of an edge lie, measured by how much they change from place to place: a
 * wall and its floor several times that, two boards or two rows of bricks not once.
 */
function apartness(reader: Reader, ends: readonly Ray[]): number {
  const between = [0, 0, 0];
  let changes = 0, places = 0, counted = 0;
  ends.forEach(({ p, d }, end) => {
    const sides = [1, -1].map((side) => {
      const sum = [0, 0, 0], row: (Color | null)[] = [];
      let n = 0;
      for (let across = 3; across <= WIDE; across += 3) for (let along = 2, k = 0, last: Color | null = null; along <= WIDE; along += 3, k += 1) {
        const color: Color | null = reader.read(p.x - along * d.x - side * across * d.y, p.y - along * d.y + side * across * d.x) ? [reader.r, reader.g, reader.b] : null;
        const nearer = row[k] ?? null;
        if (color) {
          n += 1;
          for (let c = 0; c < 3; c += 1) sum[c] = sum[c]! + color[c]!;
          for (const other of [last, nearer]) if (other) { changes += (color[0] - other[0]) ** 2 + (color[1] - other[1]) ** 2 + (color[2] - other[2]) ** 2; places += 1; }
        }
        row[k] = color;
        last = color;
      }
      return { n, mean: sum.map((value) => value / n) };
    });
    const [a, b] = [sides[0]!, sides[1]!];
    if (a.n < 12 || b.n < 12) return;
    for (let c = 0; c < 3; c += 1) between[c] = between[c]! + (end === 0 ? 1 : -1) * (a.mean[c]! - b.mean[c]!);
    counted += 1;
  });
  return counted === 0 ? Infinity : Math.hypot(...between) / counted / Math.sqrt(changes / Math.max(1, places) / 2 + 1);
}

/** An end with its curvature so `partsOf` can trace curved surround barriers along the rim. */
interface PathEnd extends End { readonly curve: number }

/** A line through the hole, the ends from which it goes on outside, the step across it, whether another ground begins there, and whether it leaves the photo. */
export interface Path { readonly strip: Strip; readonly ends: readonly PathEnd[]; readonly step: Color; readonly parts: boolean; readonly leaves: boolean }

/** How far beside this end, in cells, the other edge of the same bar comes to the hole, some more with it; 0 where there is none. */
function barAt(rays: readonly Ray[], end: Ray): number {
  const steep = ({ after, before }: Ray): number => Math.hypot(before[0] - after[0], before[1] - after[1], before[2] - after[2]);
  let wide = 0;
  for (const ray of rays) {
    const x = ray.p.x - end.p.x, y = ray.p.y - end.p.y, off = Math.abs(x * end.d.y - y * end.d.x);
    if (ray !== end && off > wide && off < BAR && Math.abs(x * end.d.x + y * end.d.y) < BAR && ray.d.x * end.d.x + ray.d.y * end.d.y > PARALLEL && steep(ray) > steep(end) / 2) wide = off + 1.5;
  }
  return wide;
}

/** `state` is what the lines are drawn into; `small` may have been read before the hole got a little wider. */
export function pathsOf(image: TextureFillImage, state: Uint8Array, small: SmallCopy): Path[] {
  const reader = new Reader(small), paths: Path[] = [];
  const { f, x0, y0 } = small;
  const full = ({ x, y }: Point): Point => ({ x: x0 + (x + 0.5) * f - 0.5, y: y0 + (y + 0.5) * f - 0.5 });
  const endOf = ({ p, d, reach, curve }: Ray): PathEnd => ({
    p: full(p),
    d,
    // Tube samples straight along -d; on a curved edge stop before the curve drifts more than ~2 px off the tangent.
    reach: curve === 0 ? reach * f : Math.min(reach * f, Math.max(14, Math.sqrt((229 * f) / Math.abs(curve)))),
    curve,
  });
  const picture = { width: image.width, height: image.height, data: image.data, state };
  for (const walk of outlinesOf(small)) {
    const rays = raysAt(reader, walk);
    for (const { from, to, by, leaves = false } of carriedThrough(reader, walk, rays)) {
      const a = endOf(from), b = to && endOf(to);
      const parts = apartness(reader, to ? [from, to] : [from]) > SAME_GROUND;
      const step: Color = [from.before[0] - from.after[0], from.before[1] - from.after[1], from.before[2] - from.after[2]];
      if (by) paths.push({ ends: b ? [a, b] : [a], step, parts, leaves, strip: stripTo(picture, a, full(by), b, f) });
      else if (b) paths.push({ ends: [a, b], step, parts, leaves, strip: stripBetween(picture, a, b, f, Math.ceil(f * Math.max(barAt(rays, from), to ? barAt(rays, to) : 0))) });
    }
  }
  return paths;
}

/** Which side of the lines every pixel lies on: 0 where that is not known, else the number of its part. */
export function partsOf(small: SmallCopy, width: number, height: number, paths: readonly Path[]): Uint8Array {
  const { f, x0, y0, w, h } = small;
  const own = new Uint8Array(width * height);
  if (paths.length === 0) return own;
  // The lines, as cells that hold the place and the slant of the line in them.
  const walls = new Map<number, readonly [number, number, number, number]>();
  const mark = (x: number, y: number, nx: number, ny: number): boolean => {
    const i = Math.floor((x - x0 + 0.5) / f), j = Math.floor((y - y0 + 0.5) / f);
    if (i < 0 || j < 0 || i >= w || j >= h) return false;
    walls.set(j * w + i, [x, y, nx, ny]);
    return true;
  };
  for (const { strip, ends } of paths) {
    let before = strip.at(0);
    const steps = Math.ceil((4 * strip.length) / f);
    for (let k = 1; k <= steps; k += 1) {
      const p = strip.at(k / steps), size = Math.hypot(p.x - before.x, p.y - before.y) || 1;
      mark(p.x, p.y, -(p.y - before.y) / size, (p.x - before.x) / size);
      before = p;
    }
    ends.forEach(({ d, curve }, n) => {
      const p = strip.at(n);
      if (curve === 0) {
        for (let u = 0; mark(p.x - u * d.x, p.y - u * d.y, -d.y, d.x); u += f / 4);
      } else {
        // Trace outward along the circular arc up to 90 deg, then continue along the tangent so the barrier always exits `small`.
        const kappa = -(curve * Math.PI) / (180 * f), ox = -d.x, oy = -d.y, arcEnd = Math.PI / (2 * Math.abs(kappa));
        let lx = p.x, ly = p.y, tx = ox, ty = oy, inside = true;
        for (let u = 0; u <= arcEnd; u += f / 4) {
          [lx, ly, tx, ty] = arcPose(p, ox, oy, kappa, u);
          if (!mark(lx, ly, ty, -tx)) { inside = false; break; }
        }
        if (inside) for (let v = f / 4; mark(lx + v * tx, ly + v * ty, ty, -tx); v += f / 4);
      }
      // One that stops at another line reaches into it, so that nothing leaks past its end.
      if (ends.length === 1) for (let u = 0; u < 1.5 * f; u += f / 4) mark(before.x + u * d.x, before.y + u * d.y, -d.y, d.x);
    });
  }
  const label = new Uint8Array(w * h);
  let count = 0;
  const list: number[] = [];
  for (let start = 0; start < label.length && count < 254; start += 1) {
    if (label[start] || walls.has(start)) continue;
    count += 1;
    label[start] = count;
    list.length = 0;
    list.push(start);
    for (let n = 0; n < list.length; n += 1) {
      const q = list[n]!, x = q % w;
      for (const next of [x > 0 ? q - 1 : -1, x < w - 1 ? q + 1 : -1, q - w, q + w]) {
        if (next < 0 || next >= label.length || label[next] || walls.has(next)) continue;
        label[next] = count;
        list.push(next);
      }
    }
  }
  for (let j = 0, q = 0; j < h; j += 1) for (let i = 0; i < w; i += 1, q += 1) {
    const left = x0 + i * f, top = y0 + j * f, right = Math.min(width, left + f), low = Math.min(height, top + f);
    const wall = walls.get(q);
    if (!wall) { for (let y = top; y < low; y += 1) own.fill(label[q]!, y * width + left, y * width + right); continue; }
    // A line runs through this cell: each pixel belongs to what lies beyond its own side of it.
    const [px, py, nx, ny] = wall;
    for (let y = top; y < low; y += 1) for (let x = left; x < right; x += 1) {
      const n = (x - px) * nx + (y - py) * ny, on = (n > 0 ? 1 : -1) * 1.6 * f - n;
      const a = Math.floor((x + on * nx - x0 + 0.5) / f), b = Math.floor((y + on * ny - y0 + 0.5) / f);
      own[y * width + x] = a < 0 || b < 0 || a >= w || b >= h ? 0 : label[b * w + a]!;
    }
  }
  return own;
}

/** Draws the lines into the hole: changes `image`, and `state`, where they are ground to go on from now. */
export function drawLines({ data, height, width }: TextureFillImage, state: Uint8Array, paths: readonly Path[]): void {
  // Each pixel is drawn by the line it lies nearest to.
  const near = new Float32Array(width * height).fill(Infinity);
  for (const { strip } of paths) strip.draw((q, n, color) => {
    if (Math.abs(n) >= near[q]!) return;
    near[q] = Math.abs(n);
    state[q] = FILL_KNOWN;
    for (let c = 0; c < 3; c += 1) data[q * 4 + c] = color[c]!;
  });
}

/** `state`: the hole that is drawn into, where it is wider than the one the lines were read at. The grounds that meet in the hole: for each pixel the number of its ground, 0 where that is not known, and the lines between them. Null where all is one ground. */
export function groundsOf(image: TextureFillImage, roles: Uint8Array, state = roles): { readonly own: Uint8Array; readonly lines: readonly Path[] } | null {
  const box = boxOfValue(roles, FILL_HOLE, image.width);
  if (!box || Math.min(box[2] - box[0], box[3] - box[1]) < NARROW) return null;
  // A border or a strip between the two has a second edge: all lines are drawn, whether another ground begins there or not.
  const small = smallCopy(image, roles, { x0: box[0], y0: box[1], x1: box[2], y1: box[3] }), lines = pathsOf(image, state, small).filter(({ leaves }) => !leaves), between = lines.filter(({ parts }) => parts);
  return between.length ? { own: partsOf(small, image.width, image.height, between), lines } : null;
}
