/**
 * What Content-Aware Fill puts into a hole: first the lines, then the ground on either side of them.
 *
 * Where a straight edge runs into the hole and out of it again (a skirting board, the edge of a table, a horizon), it is
 * drawn through the hole, and what lies on its two sides is filled as two holes, each from its own side: wall from
 * wall, floor from floor. Without such an edge the hole is filled in one piece.
 */
import { carriedThrough } from './carriedEdges';
import { carryLight } from './carriedLight';
import { Reader, arcPose, outlinesOf, raysAt, smallCopy, type Box, type Color, type Point, type Ray, type SmallCopy } from './edgeRays';
import { stripBetween, stripTo, type End, type Strip } from './edgeStrips';
import { viewOf, type HoleView } from './holeView';
import { buildSurroundGrid, keepToPlainSurround } from './plainSurround';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, fillTexture, holeDepth, largest, type TextureFillImage, type TextureFillOptions } from './textureFill';
import { setThingsAside } from './thingsAside';

/** A hole narrower than this has no room for a line to go wrong in. */
const NARROW = 24;
/** Surround a part is filled from: this share of its width and height together, and at least so many pixels. */
const MARGIN_SHARE = 0.2;
const MARGIN_LEAST = 64;
/** So many cells to each side of an edge its grounds are compared, and how far apart one ground may lie from itself. */
const WIDE = 48;
const SAME_GROUND = 1;
/** A line is looked for at so many places along its way. */
const LOOKS = 40;

/** Restricts patch sources to the ground (plain or patterned) using one shared downsampled grid. */
function restrictSurround(image: TextureFillImage, roles: Uint8Array): Uint8Array | null {
  const grid = buildSurroundGrid(image, roles);
  return keepToPlainSurround(image, roles, grid) ?? setThingsAside(image, roles, grid);
}

/** The fill of a hole in one piece: from the ground alone where that can be told, else from all there is. */
function fillPiece(image: TextureFillImage, roles: Uint8Array, ground: Uint8Array | null, options: TextureFillOptions): Uint8ClampedArray | null {
  return (ground && fillTexture(image, ground, options)) ?? fillTexture(image, roles, options);
}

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
interface Path { readonly strip: Strip; readonly ends: readonly PathEnd[]; readonly step: Color; readonly parts: boolean; readonly leaves: boolean }

function pathsOf(image: TextureFillImage, state: Uint8Array, small: SmallCopy): Path[] {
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
    for (const { from, to, by, leaves = false } of carriedThrough(reader, walk, raysAt(reader, walk))) {
      const a = endOf(from), b = to && endOf(to);
      const parts = apartness(reader, to ? [from, to] : [from]) > SAME_GROUND;
      const step: Color = [from.before[0] - from.after[0], from.before[1] - from.after[1], from.before[2] - from.after[2]];
      if (by) paths.push({ ends: b ? [a, b] : [a], step, parts, leaves, strip: stripTo(picture, a, full(by), b, f) });
      else if (b) paths.push({ ends: [a, b], step, parts, leaves, strip: stripBetween(picture, a, b, f) });
    }
  }
  return paths;
}

/** A hole nowhere as wide as this, such as a scratch or a wire, is filled well from what lies beside it. */
const ROOM_FOR_IDEAS = 64;
/** So many edges end at a hole that hides more than the ground behind it. Measured on two dozen things taken out of photos. */
const LOOSE_ENDS = 3;

/**
 * What to show a small model of a hole whose surround alone cannot say what stood there: edges run into it, and no line
 * through it takes them up, as where a table, its shadow and the wall behind it meet. Those are the holes an idea is for
 * (startFromIdea.ts). Null for all others: on an even ground this fill does better by itself, and the model paints
 * things that are not there.
 */
export function viewForIdea(image: TextureFillImage, roles: Uint8Array): HoleView | null {
  const box = holesOf(roles, null, image.width).get(0);
  if (!box) return null;
  const small = smallCopy(image, roles, box), reader = new Reader(small);
  if (2 * small.f * largest(holeDepth(small.role, small.w, small.h)) < ROOM_FOR_IDEAS) return null;
  let loose = 0;
  for (const walk of outlinesOf(small)) {
    const rays = raysAt(reader, walk), taken = new Set<Ray>();
    for (const { from, to } of carriedThrough(reader, walk, rays)) {
      taken.add(from);
      if (to) for (const ray of rays) if (Math.hypot(ray.p.x - to.p.x, ray.p.y - to.p.y) < 1) taken.add(ray);
    }
    loose += rays.length - taken.size;
  }
  return loose < LOOSE_ENDS ? null : viewOf(image.width, image.height, box);
}

/**
 * Whether a filled hole shows the line already: its step, met nearly everywhere along the way. Between two grounds it is
 * met equally far off all along, as one straight edge: here and there a wild texture has such a step too.
 */
function shows(filled: Uint8ClampedArray, width: number, { strip, step, parts }: Path, cell: number): boolean {
  const near = 2 * cell + 1, size = step[0] ** 2 + step[1] ** 2 + step[2] ** 2;
  const metAt = new Uint8Array(2 * near + 1);
  let met = 0;
  for (let k = 0; k < LOOKS; k += 1) {
    const a = strip.at((k + 0.25) / LOOKS), b = strip.at((k + 0.75) / LOOKS), long = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / long, ny = (b.x - a.x) / long;
    const at = (n: number): number => (Math.round(a.y + n * ny) * width + Math.round(a.x + n * nx)) * 4;
    let is = false;
    for (let n = -near; n <= near; n += 1) {
      const one = at(n + near), other = at(n - near);
      let along = 0;
      for (let c = 0; c < 3; c += 1) along += step[c]! * ((filled[one + c] ?? 0) - (filled[other + c] ?? 0));
      if (along <= 0.5 * size) continue;
      metAt[n + near]! += 1;
      is = true;
    }
    if (is) met += 1;
  }
  return (parts ? Math.max(...metAt) : met) >= 0.9 * LOOKS;
}

/** Which side of the lines every pixel lies on: 0 where that is not known, else the number of its part. */
function partsOf(small: SmallCopy, width: number, height: number, paths: readonly Path[]): Uint8Array {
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

/** Fills the hole's pixels in `box` that belong to part `n` (0: whatever is left), from the known pixels that do. */
function fillInto(image: TextureFillImage, state: Uint8Array, own: Uint8Array, n: number, box: Box, options: TextureFillOptions): boolean {
  const { width, height, data } = image;
  const margin = Math.max(MARGIN_LEAST, Math.ceil(MARGIN_SHARE * (box.x1 - box.x0 + box.y1 - box.y0)));
  const x0 = Math.max(0, box.x0 - margin), y0 = Math.max(0, box.y0 - margin);
  const w = Math.min(width, box.x1 + margin) - x0, h = Math.min(height, box.y1 + margin) - y0;
  const part = new Uint8ClampedArray(w * h * 4), roles = new Uint8Array(w * h);
  for (let y = 0, q = 0; y < h; y += 1) {
    const from = (y0 + y) * width + x0;
    part.set(data.subarray(from * 4, (from + w) * 4), y * w * 4);
    for (let p = from; p < from + w; p += 1, q += 1) roles[q] = n === 0 || own[p] === n ? state[p]! : FILL_IGNORED;
  }
  const piece = { width: w, height: h, data: part };
  const ground = restrictSurround(piece, roles);
  const filled = fillPiece(piece, roles, ground, options);
  if (!filled) return false;
  carryLight({ width: w, height: h, data: filled }, ground ?? roles, options.native);
  for (let q = roles.indexOf(FILL_HOLE); q >= 0; q = roles.indexOf(FILL_HOLE, q + 1)) {
    const to = (y0 + Math.floor(q / w)) * width + x0 + (q % w);
    state[to] = FILL_KNOWN;
    for (let c = 0; c < 3; c += 1) data[to * 4 + c] = filled[q * 4 + c]!;
  }
  return true;
}

/** The hole's pixels by the part they belong to: how many there are, and the box around them. */
export function holesOf(state: Uint8Array, own: Uint8Array | null, width: number): Map<number, { x0: number; y0: number; x1: number; y1: number; pixels: number }> {
  const holes = new Map<number, { x0: number; y0: number; x1: number; y1: number; pixels: number }>();
  const end = state.lastIndexOf(FILL_HOLE) + 1;
  let last = -1, hole = { x0: 0, y0: 0, x1: 0, y1: 0, pixels: 0 };
  for (let q = Math.max(0, state.indexOf(FILL_HOLE)), y = Math.floor(q / width), x = q - y * width; q < end; q += 1, x += 1) {
    if (x === width) { x = 0; y += 1; }
    if (state[q] !== FILL_HOLE) continue;
    const n = own ? own[q]! : 0;
    if (n !== last) {
      last = n;
      const known = holes.get(n);
      hole = known ?? { x0: x, y0: y, x1: x, y1: y, pixels: 0 };
      if (!known) holes.set(n, hole);
    }
    hole.pixels += 1;
    if (x < hole.x0) hole.x0 = x;
    if (x >= hole.x1) hole.x1 = x + 1;
    hole.y1 = y + 1;
  }
  return holes;
}

/** The fill along the lines that run through the hole. */
function fillAlong(image: TextureFillImage, roles: Uint8Array, small: SmallCopy, paths: readonly Path[], options: TextureFillOptions): Uint8ClampedArray | null {
  const { width, height } = image;
  const own = partsOf(small, width, height, paths.filter(({ parts }) => parts));
  const work = { width, height, data: image.data.slice() }, state = roles.slice();
  // Each pixel is drawn by the line it lies nearest to.
  const near = new Float32Array(width * height).fill(Infinity);
  for (const { strip } of paths) strip.draw((q, n, color) => {
    if (Math.abs(n) >= near[q]!) return;
    near[q] = Math.abs(n);
    state[q] = FILL_KNOWN;
    for (let c = 0; c < 3; c += 1) work.data[q * 4 + c] = color[c]!;
  });
  const holes = holesOf(state, own, width);
  let all = 0, done = 0;
  for (const { pixels } of holes.values()) all += pixels;
  const fill = (n: number, part: Box, pixels: number): boolean => {
    const before = done;
    done += pixels;
    return fillInto(work, state, own, n, part, { ...options, onProgress: (fraction) => options.onProgress?.((before + fraction * pixels) / all) });
  };
  for (const [n, part] of holes) if (n > 0 && !fill(n, part, part.pixels)) done -= part.pixels;
  // What no part could fill has everything around it by now.
  const rest = holesOf(state, null, width).get(0);
  return !rest || fill(0, rest, rest.pixels) ? work.data : null;
}

/**
 * Fills the pixels `roles` marks as the hole and returns the picture. Null when the surround is too thin to copy from.
 * `options` are those of `fillTexture`.
 */
export function fillContentAware(image: TextureFillImage, roles: Uint8Array, options: TextureFillOptions = {}): Uint8ClampedArray | null {
  const whole = (progress = options.onProgress): Uint8ClampedArray | null =>
    fillPiece(image, roles, restrictSurround(image, roles), { ...options, onProgress: progress });
  const box = holesOf(roles, null, image.width).get(0);
  if (!box || Math.min(box.x1 - box.x0, box.y1 - box.y0) < NARROW) return whole();
  const small = smallCopy(image, roles, box);
  const paths = pathsOf(image, roles, small);
  if (paths.length === 0) return whole();
  const along = (progress = options.onProgress): Uint8ClampedArray | null => fillAlong(image, roles, small, paths, { ...options, onProgress: progress });
  if (paths.some(({ parts, leaves }) => parts && !leaves)) return along() ?? whole();
  // Joints and stripes inside one ground, and lines seen on one side only: often they go on by themselves, and then better than drawn ones.
  const filled = whole((fraction) => options.onProgress?.(fraction / 2));
  if (!filled || paths.every((path) => shows(filled, image.width, path, small.f))) return filled;
  return along((fraction) => options.onProgress?.((1 + fraction) / 2)) ?? filled;
}
