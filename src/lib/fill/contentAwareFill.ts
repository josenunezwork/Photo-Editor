/**
 * What Content-Aware Fill puts into a hole: first the lines, then the ground on either side of them.
 *
 * Where a straight edge runs into the hole and out of it again (a skirting board, the edge of a table, a horizon), it is
 * drawn through the hole, and what lies on its two sides is filled as two holes, each from its own side: wall from
 * wall, floor from floor. Without such an edge the hole is filled in one piece.
 */
import { carriedThrough } from './carriedEdges';
import { carryLight } from './carriedLight';
import { Reader, outlinesOf, raysAt, smallCopy, type Box, type Ray, type SmallCopy } from './edgeRays';
import { viewOf, type HoleView } from './holeView';
import { drawLines, partsOf, pathsOf, type Path } from './linesThrough';
import { buildSurroundGrid, keepToPlainSurround } from './plainSurround';
import { FILL_HOLE, FILL_IGNORED, FILL_KNOWN, fillTexture, holeDepth, largest, type TextureFillImage, type TextureFillOptions } from './textureFill';
import { setThingsAside } from './thingsAside';

/** A hole narrower than this has no room for a line to go wrong in. */
const NARROW = 24;
/** Surround a part is filled from: this share of its width and height together, and at least so many pixels. */
const MARGIN_SHARE = 0.2;
const MARGIN_LEAST = 64;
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
    if (n === 0) { roles.set(state.subarray(from, from + w), q); q += w; }
    else for (let p = from; p < from + w; p += 1, q += 1) roles[q] = own[p] === n ? state[p]! : FILL_IGNORED;
  }
  const piece = { width: w, height: h, data: part };
  const ground = restrictSurround(piece, roles);
  const filled = fillPiece(piece, roles, ground, options);
  if (!filled) return false;
  carryLight({ width: w, height: h, data: filled }, ground ?? roles, options.native);
  for (let y = 0, q = 0; y < h; y += 1) {
    const rowTo = (y0 + y) * width + x0;
    for (let x = 0; x < w; x += 1, q += 1) {
      if (roles[q] !== FILL_HOLE) continue;
      const to = rowTo + x, to4 = to * 4, q4 = q * 4;
      state[to] = FILL_KNOWN;
      data[to4] = filled[q4]!; data[to4 + 1] = filled[q4 + 1]!; data[to4 + 2] = filled[q4 + 2]!;
    }
  }
  return true;
}

/** The hole's pixels by the part they belong to: how many there are, and the box around them. */
export function holesOf(state: Uint8Array, own: Uint8Array | null, width: number): Map<number, { x0: number; y0: number; x1: number; y1: number; pixels: number }> {
  const holes = new Map<number, { x0: number; y0: number; x1: number; y1: number; pixels: number }>();
  const first = state.indexOf(FILL_HOLE);
  if (first < 0) return holes;
  const last = state.lastIndexOf(FILL_HOLE);
  const y0 = Math.floor(first / width), y1 = Math.floor(last / width);
  if (!own) {
    let x0 = width, x1 = 0, pixels = 0;
    for (let y = y0; y <= y1; y += 1) {
      const rowStart = y * width, rowEnd = Math.min(last + 1, rowStart + width);
      let q = state.indexOf(FILL_HOLE, y === y0 ? first : rowStart);
      if (q < 0 || q >= rowEnd) continue;
      const startX = q - rowStart;
      if (startX < x0) x0 = startX;
      let lastX = startX;
      pixels += 1;
      for (q += 1; q < rowEnd; q += 1) {
        if (state[q] === FILL_HOLE) { lastX = q - rowStart; pixels += 1; }
      }
      if (lastX >= x1) x1 = lastX + 1;
    }
    holes.set(0, { x0, y0, x1, y1: y1 + 1, pixels });
    return holes;
  }
  type Hole = { x0: number; y0: number; x1: number; y1: number; pixels: number };
  const byPart = new Array<Hole | undefined>(256);
  const order: number[] = [];
  let lastPart = -1, hole: Hole = { x0: 0, y0: 0, x1: 0, y1: 0, pixels: 0 };
  for (let y = y0; y <= y1; y += 1) {
    const rowStart = y * width, rowEnd = Math.min(last + 1, rowStart + width);
    let q = state.indexOf(FILL_HOLE, y === y0 ? first : rowStart);
    if (q < 0 || q >= rowEnd) continue;
    for (; q < rowEnd; q += 1) {
      if (state[q] !== FILL_HOLE) continue;
      const n = own[q]!;
      if (n !== lastPart) {
        lastPart = n;
        let known = byPart[n];
        if (!known) {
          const x = q - rowStart;
          known = { x0: x, y0: y, x1: x, y1: y, pixels: 0 };
          byPart[n] = known;
          order.push(n);
        }
        hole = known;
      }
      const x = q - rowStart;
      hole.pixels += 1;
      if (x < hole.x0) hole.x0 = x;
      if (x >= hole.x1) hole.x1 = x + 1;
      hole.y1 = y + 1;
    }
  }
  for (let i = 0; i < order.length; i += 1) {
    const n = order[i]!;
    holes.set(n, byPart[n]!);
  }
  return holes;
}

/** The fill along the lines that run through the hole. */
function fillAlong(image: TextureFillImage, roles: Uint8Array, small: SmallCopy, paths: readonly Path[], options: TextureFillOptions): Uint8ClampedArray | null {
  const { width, height } = image;
  const own = partsOf(small, width, height, paths.filter(({ parts }) => parts));
  const work = { width, height, data: image.data.slice() }, state = roles.slice();
  drawLines(work, state, paths);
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
