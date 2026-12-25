import type { SpotHealImage } from './spotHeal';

/**
 * Finds the scratch a healing stroke was drawn along. The ring is several times wider than a scratch, so over print
 * the repair must leave alone everything under the ring that is not the scratch itself.
 *
 * The pixels under the stroke are laid out straight, one row per pixel of the way. There a scratch is a line of one
 * color that keeps its width from end to end; letters, their gaps and the edges of a design do not.
 */

interface Point { readonly x: number; readonly y: number }

/** How strongly each pixel of a rectangle belongs to the scratch, 0 to 1. */
export interface ScratchCover {
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  readonly cover: Float32Array;
}

/** RGB distance within which a pixel has the scratch's color. */
const NEAR = 42;
/** Colors further apart than this are looked at one by one. */
const APART = 26;
const MOST_COLORS = 16;
/** A color seen on a smaller share of the way cannot be the scratch. */
const LEAST_SEEN = 0.1;
/** The widest scratch, as a share of the ring; a wider flaw is a spot, which the dabs heal. */
const WIDEST = 0.6;
/** Share of the way on which the line must have its color and width. Strokes over clean print reach 0.45 at most. */
const SURE = 0.7;
/** A stroke shorter than this many ring radii says nothing about a line. */
const LEAST_LENGTH = 4;
/** Rows in a row (nearly all of them) that must show the line before it counts as begun. */
const BEGIN = 12;
/** What is filled beyond the line on each side: its soft edge. */
const SOFT_EDGE = 2;
/** Rows filled past each end of the line. */
const ENDS = 6;

/** One point for each pixel of the way, evened out over `reach` so that a shaky hand does not swing the rows. */
function evenWay(points: readonly Point[], reach: number): Point[] {
  const way: Point[] = [];
  points.forEach((to, index) => {
    const from = points[index - 1];
    if (!from) return;
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y)));
    for (let k = 0; k < steps; k += 1) way.push({ x: from.x + (to.x - from.x) * k / steps, y: from.y + (to.y - from.y) * k / steps });
  });
  const last = points[points.length - 1];
  if (last) way.push(last);
  const sumX = new Float64Array(way.length + 1);
  const sumY = new Float64Array(way.length + 1);
  way.forEach((point, index) => { sumX[index + 1] = sumX[index]! + point.x; sumY[index + 1] = sumY[index]! + point.y; });
  return way.map((_, index) => {
    const half = Math.min(reach, index, way.length - 1 - index);
    const from = index - half;
    const to = index + half + 1;
    return { x: (sumX[to]! - sumX[from]!) / (to - from), y: (sumY[to]! - sumY[from]!) / (to - from) };
  });
}

/** `points` lie on the image; `radius` is the ring's. Null when no scratch can be told from the picture with certainty. */
export function findScratch(image: SpotHealImage, points: readonly Point[], radius: number): ScratchCover | null {
  const { width, height, data } = image;
  const half = Math.ceil(radius);
  const across = half * 2 + 1;
  const way = evenWay(points, half);
  const rows = way.length;
  if (rows < radius * LEAST_LENGTH) return null;

  /** The image point `side` pixels beside row `row`. */
  const placeAt = (row: number, side: number): Point => {
    const from = way[Math.max(0, row - half)]!;
    const to = way[Math.min(rows - 1, row + half)]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: way[row]!.x - (to.y - from.y) / length * side, y: way[row]!.y + (to.x - from.x) / length * side };
  };
  /** Byte offset of each straightened pixel, or -1 off the image and where it is see-through. */
  const at = new Int32Array(rows * across).fill(-1);
  for (let row = 0; row < rows; row += 1) for (let t = 0; t < across; t += 1) {
    const place = placeAt(row, t - half);
    const x = Math.floor(place.x);
    const y = Math.floor(place.y);
    const offset = (y * width + x) * 4;
    if (x >= 0 && y >= 0 && x < width && y < height && data[offset + 3] === 255) at[row * across + t] = offset;
  }

  // Which colors lie along most of the way.
  const seenOn = new Int32Array(4096);
  const lastRow = new Int32Array(4096).fill(-1);
  const sums = new Float64Array(4096 * 4);
  for (let row = 0; row < rows; row += 1) for (let t = 0; t < across; t += 1) {
    const offset = at[row * across + t]!;
    if (offset < 0) continue;
    const bin = (data[offset]! >> 4) << 8 | (data[offset + 1]! >> 4) << 4 | data[offset + 2]! >> 4;
    if (lastRow[bin] !== row) { lastRow[bin] = row; seenOn[bin]! += 1; }
    for (let c = 0; c < 3; c += 1) sums[bin * 4 + c]! += data[offset + c]!;
    sums[bin * 4 + 3]! += 1;
  }
  const colors: [number, number, number][] = [];
  const common = Array.from(seenOn.keys()).filter((bin) => seenOn[bin]! >= rows * LEAST_SEEN).sort((a, b) => seenOn[b]! - seenOn[a]!);
  for (const bin of common) {
    const count = sums[bin * 4 + 3]!;
    const color: [number, number, number] = [sums[bin * 4]! / count, sums[bin * 4 + 1]! / count, sums[bin * 4 + 2]! / count];
    if (colors.every((other) => Math.hypot(other[0] - color[0], other[1] - color[1], other[2] - color[2]) > APART)) colors.push(color);
    if (colors.length === MOST_COLORS) break;
  }

  let best: { score: number; line: Int16Array; wide: number; first: number; last: number } | null = null;
  const run = new Uint16Array(rows * across);
  const middle = new Float32Array(rows * across);
  const cost = new Float32Array(rows * across);
  const from = new Int8Array(rows * across);
  for (const color of colors) {
    // How wide this color lies across the way at each place, and where its middle is.
    run.fill(0);
    const widths = new Int32Array(across + 2);
    for (let row = 0; row < rows; row += 1) {
      let start = -1;
      for (let t = 0; t <= across; t += 1) {
        const offset = t < across ? at[row * across + t]! : -1;
        const near = offset >= 0 && Math.hypot(data[offset]! - color[0], data[offset + 1]! - color[1], data[offset + 2]! - color[2]) <= NEAR;
        if (near) { if (start < 0) start = t; continue; }
        if (start < 0) continue;
        run.fill(t - start, row * across + start, row * across + t);
        middle.fill((t + start - 1) / 2, row * across + start, row * across + t);
        widths[t - start]! += 1;
        start = -1;
      }
    }
    for (let wide = 2; wide <= across * WIDEST; wide += 1) {
      if (widths[wide]! < Math.max(widths[wide - 1]!, widths[wide + 1]!, rows * 0.06)) continue;
      const give = Math.max(1.5, wide * 0.22);
      const fits = (index: number) => run[index]! > 0 && Math.abs(run[index]! - wide) <= give;
      // The cheapest line from end to end that stays on runs of this width.
      for (let row = 0; row < rows; row += 1) for (let t = 0; t < across; t += 1) {
        const index = row * across + t;
        const own = !run[index] ? 1 : fits(index) ? Math.min(0.3, Math.abs(middle[index]! - t) * 0.1) : run[index]! > wide ? 0.6 : 0.8;
        let least = row ? Infinity : 0;
        if (row) for (let side = -1; side <= 1; side += 1) {
          if (t + side < 0 || t + side >= across) continue;
          const total = cost[index - across + side]! + Math.abs(side) * 0.15;
          if (total < least) { least = total; from[index] = side; }
        }
        cost[index] = least + own;
      }
      let end = 0;
      for (let t = 1; t < across; t += 1) if (cost[(rows - 1) * across + t]! < cost[(rows - 1) * across + end]!) end = t;
      const line = new Int16Array(rows);
      for (let row = rows - 1; row >= 0; row -= 1) { line[row] = end; end += from[row * across + end]!; }

      const onLine = (row: number) => fits(row * across + line[row]!);
      const begins = (row: number, step: 1 | -1) => {
        let on = 0;
        for (let k = 0; k < BEGIN; k += 1) if (onLine(row + step * k)) on += 1;
        return on >= BEGIN * 0.75;
      };
      let first = 0;
      while (first < rows - BEGIN && !begins(first, 1)) first += 1;
      let last = rows - 1;
      while (last > BEGIN && !begins(last, -1)) last -= 1;
      if (last <= first) continue;
      let on = 0;
      let missing = 0;
      for (let row = first; row <= last; row += 1) {
        if (onLine(row)) on += 1;
        else if (!run[row * across + line[row]!]) missing += 1;
      }
      const length = last - first + 1;
      const score = on / length * Math.min(1, length / (rows * 0.8)) - missing / length * 0.5;
      if (!best || score > best.score) best = { score, line, wide, first, last };
    }
  }
  if (!best || best.score < SURE) return null;

  const reach = best.wide / 2 + SOFT_EDGE;
  const spine: Point[] = [];
  for (let row = Math.max(0, best.first - ENDS); row <= Math.min(rows - 1, best.last + ENDS); row += 1) spine.push(placeAt(row, best.line[row]! - half));
  const x0 = Math.max(0, Math.floor(Math.min(...spine.map((p) => p.x)) - reach - 1));
  const y0 = Math.max(0, Math.floor(Math.min(...spine.map((p) => p.y)) - reach - 1));
  const w = Math.min(width, Math.ceil(Math.max(...spine.map((p) => p.x)) + reach + 1)) - x0;
  const h = Math.min(height, Math.ceil(Math.max(...spine.map((p) => p.y)) + reach + 1)) - y0;
  if (w <= 0 || h <= 0) return null;
  const cover = new Float32Array(w * h);
  for (const p of spine) {
    for (let y = Math.max(0, Math.floor(p.y - y0 - reach - 1)); y < Math.min(h, p.y - y0 + reach + 1); y += 1) {
      for (let x = Math.max(0, Math.floor(p.x - x0 - reach - 1)); x < Math.min(w, p.x - x0 + reach + 1); x += 1) {
        const strength = Math.min(1, reach + 0.5 - Math.hypot(x0 + x + 0.5 - p.x, y0 + y + 0.5 - p.y));
        if (strength > cover[y * w + x]!) cover[y * w + x] = strength;
      }
    }
  }
  return { rect: { x: x0, y: y0, w, h }, cover };
}
