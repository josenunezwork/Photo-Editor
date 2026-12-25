/**
 * Low poly art with its triangles where the photo needs them: small on a face or a shoe, large on a wall.
 *
 * `lowPoly.ts` lays one grid over the whole photo, so a face gets as few facets as the wall behind it. Here a copy of
 * the photo says how much goes on where, points are strewn that much closer there (error diffusion over a fine grid,
 * so they lie evenly), and those near an outline move onto it. A facet takes the mean color of its middle: its corners
 * reach over the outline it lies along.
 */

import { mulberry32 } from '@/lib/patchMatch';
import { boxBlurSeparable } from './dehaze';
import { delaunay, LOW_POLY_WORKING_EDGE, type Point } from './lowPoly';
import type { RgbaImage } from './rgbaImage';

export interface LowPolyDetailOptions {
  /** Middling distance between two points, in pixels of a photo reduced to `LOW_POLY_WORKING_EDGE`. */
  readonly cellSize: number;
  /** How far a point may lie off its place, from 0 to 1. */
  readonly jitter: number;
  /** How much closer the points lie where there is detail; 0 spreads them evenly. */
  readonly edgePoints: number;
  readonly seed: number;
}

/** Long edge of the copy the points and colors are read from. */
const COPY_EDGE = 1000;
/** Distance between points on a plain wall and in the busiest places (at 1 edge point), as shares of the cell size. */
const PLAIN = 1.5, BUSY = 0.42;
/** Fewer pixels of the copy than this between points, and the triangles are no longer seen while their number runs away. */
const CLOSEST = 4;
/** How much of a facet, from its middle out, gives its color. */
const MIDDLE = 0.65;

interface Copy {
  readonly w: number;
  readonly h: number;
  /** Mean color of each pixel, three values from 0 to 255; negative where nothing is seen. */
  readonly rgb: Float32Array;
}

function shrink({ width, height, data }: RgbaImage): Copy {
  const scale = Math.min(1, COPY_EDGE / Math.max(width, height));
  const w = Math.max(2, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  const rgb = new Float32Array(w * h * 3);
  const across = Math.max(1, Math.round(width / w)), down = Math.max(1, Math.round(height / h));
  for (let y = 0, c = 0; y < h; y += 1) {
    const top = Math.min(height - down, Math.floor((y * height) / h));
    for (let x = 0; x < w; x += 1, c += 3) {
      const from = Math.min(width - across, Math.floor((x * width) / w));
      let r = 0, g = 0, b = 0, n = 0;
      for (let v = 0; v < down; v += 1) {
        for (let i = ((top + v) * width + from) * 4, end = i + across * 4; i < end; i += 4) {
          if (data[i + 3] === 0) continue;
          r += data[i]!; g += data[i + 1]!; b += data[i + 2]!; n += 1;
        }
      }
      rgb[c] = n > 0 ? r / n : -1; rgb[c + 1] = n > 0 ? g / n : -1; rgb[c + 2] = n > 0 ? b / n : -1;
    }
  }
  return { w, h, rgb };
}

/** How steep the copy is at each pixel; the rim of what is seen counts as an outline. */
function steepness({ w, h, rgb }: Copy): Float32Array {
  const tone = new Float32Array(w * h), out = new Float32Array(w * h);
  // Red and blue weigh more than they do for the eye, so that a red shoe on a green sweep has an outline too.
  for (let c = 0, i = 0; c < tone.length; c += 1, i += 3) tone[c] = rgb[i]! < 0 ? -120 : rgb[i]! * 0.35 + rgb[i + 1]! * 0.5 + rgb[i + 2]! * 0.15;
  for (let y = 1; y < h - 1; y += 1) {
    for (let c = y * w + 1, end = (y + 1) * w - 1; c < end; c += 1) out[c] = Math.abs(tone[c + 1]! - tone[c - 1]!) + Math.abs(tone[c + w]! - tone[c - w]!);
  }
  return out;
}

/** Calls `row` with the first and the end offset of the pixels in each row whose centers lie in the triangle. */
function forEachRow(a: Point, b: Point, c: Point, width: number, height: number, row: (from: number, end: number) => void): void {
  const [p, q, r] = [a, b, c].sort((m, n) => m.y - n.y) as [Point, Point, Point];
  const end = Math.min(height, Math.ceil(r.y - 0.5));
  for (let y = Math.max(0, Math.ceil(p.y - 0.5)); y < end; y += 1) {
    const at = y + 0.5, long = p.x + ((r.x - p.x) * (at - p.y)) / (r.y - p.y);
    const short = at < q.y ? p.x + ((q.x - p.x) * (at - p.y)) / (q.y - p.y) : q.x + ((r.x - q.x) * (at - q.y)) / (r.y - q.y || 1);
    const from = Math.max(0, Math.ceil(Math.min(long, short) - 0.5)), to = Math.min(width, Math.ceil(Math.max(long, short) - 0.5));
    if (from < to) row(y * width + from, y * width + to);
  }
}

function strewPoints(copy: Copy, { cellSize, jitter, edgePoints, seed }: LowPolyDetailOptions): Point[] {
  const { w, h } = copy;
  const plain = Math.max(CLOSEST, cellSize * PLAIN), busy = Math.max(CLOSEST, plain * (BUSY / PLAIN) ** Math.min(1.5, edgePoints));
  // The frame, in pixel edges, so that the triangles cover all of it.
  const points: Point[] = [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: 0, y: h }, { x: w, y: h }];
  for (let x = plain; x < w - plain / 2; x += plain) points.push({ x, y: 0 }, { x, y: h });
  for (let y = plain; y < h - plain / 2; y += plain) points.push({ x: 0, y }, { x: w, y });

  // A grid as fine as the closest points lie; each place holds one or none.
  const steep = steepness(copy);
  const cols = Math.max(1, Math.round(w / busy)), rows = Math.max(1, Math.round(h / busy));
  const detail = new Float32Array(cols * rows);
  for (let y = 0, c = 0; y < h; y += 1) {
    const row = Math.min(rows - 1, Math.floor((y * rows) / h)) * cols;
    for (let x = 0; x < w; x += 1, c += 1) detail[row + Math.min(cols - 1, Math.floor((x * cols) / w))]! += Math.min(80, steep[c]!);
  }
  const area = (w / cols) * (h / rows);
  const spread = boxBlurSeparable(detail, cols, rows, Math.max(1, Math.round(cellSize / busy / 1.5)));
  const rand = mulberry32(seed), least = (busy / plain) ** 2, reach = edgePoints > 0 ? busy * 0.55 : 0;
  let line = new Float32Array(cols + 2), below = new Float32Array(cols + 2);
  for (let row = 0; row < rows; row += 1) {
    const by = row % 2 === 0 ? 1 : -1;
    for (let column = by > 0 ? 0 : cols - 1; column >= 0 && column < cols; column += by) {
      const much = Math.min(1, (spread[row * cols + column]! / area / 11) ** 2);
      const wanted = least + (1 - least) * much + line[column + 1]!, holds = wanted > 0.4 + rand() * 0.2;
      const rest = wanted - (holds ? 1 : 0);
      line[column + 1 + by]! += (rest * 7) / 16;
      below[column + 1 - by]! += (rest * 3) / 16;
      below[column + 1]! += (rest * 5) / 16;
      below[column + 1 + by]! += rest / 16;
      if (!holds) continue;
      const x = (column + 0.5 + by * 0.25 + (rand() - 0.5) * jitter) * (w / cols), y = (row + 0.5 + (rand() - 0.5) * jitter) * (h / rows);
      // Onto the steepest place near it, so that outlines run along the sides of triangles instead of through them.
      let best = 14, toX = x, toY = y;
      for (let v = Math.max(1, Math.round(y - reach)); reach > 0 && v <= Math.min(h - 2, y + reach); v += 1) {
        for (let u = Math.max(1, Math.round(x - reach)); u <= Math.min(w - 2, x + reach); u += 1) {
          if (steep[v * w + u]! > best) { best = steep[v * w + u]!; toX = u + 0.5; toY = v + 0.5; }
        }
      }
      points.push({ x: Math.min(w - 1, Math.max(1, toX)), y: Math.min(h - 1, Math.max(1, toY)) });
    }
    [line, below] = [below, line];
    below.fill(0);
  }
  return points;
}

/** Returns a new image; alpha, and the color hidden under clear pixels, stay as they are. */
export function lowPolyDetail(img: RgbaImage, options: LowPolyDetailOptions): RgbaImage {
  const { width, height, data } = img;
  const out: RgbaImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 4 || height < 4) return out;
  const copy = shrink(img), { w, h, rgb } = copy;
  const cellSize = (options.cellSize * Math.max(w, h)) / Math.min(LOW_POLY_WORKING_EDGE, Math.max(width, height));
  const points = strewPoints(copy, { ...options, cellSize });
  const large = points.map(({ x, y }) => ({ x: (x * width) / w, y: (y * height) / h }));
  const pixels = new Uint32Array(out.data.buffer);

  for (const [i, j, k] of delaunay(points)) {
    const a = points[i]!, b = points[j]!, c = points[k]!, x = (a.x + b.x + c.x) / 3, y = (a.y + b.y + c.y) / 3;
    let red = 0, green = 0, blue = 0, n = 0;
    const add = (from: number, end: number): void => {
      for (let at = from * 3; at < end * 3; at += 3) {
        if (rgb[at]! < 0) continue;
        red += rgb[at]!; green += rgb[at + 1]!; blue += rgb[at + 2]!; n += 1;
      }
    };
    const inner = ({ x: px, y: py }: Point): Point => ({ x: x + (px - x) * MIDDLE, y: y + (py - y) * MIDDLE });
    forEachRow(inner(a), inner(b), inner(c), w, h, add);
    if (n === 0) forEachRow(a, b, c, w, h, add);
    if (n === 0) { const at = Math.min(h - 1, Math.floor(y)) * w + Math.min(w - 1, Math.floor(x)); add(at, at + 1); }
    if (n === 0) continue;
    const color = Math.round(red / n) | (Math.round(green / n) << 8) | (Math.round(blue / n) << 16);
    forEachRow(large[i]!, large[j]!, large[k]!, width, height, (from, end) => {
      for (let at = from; at < end; at += 1) if (pixels[at]! >>> 24 !== 0) pixels[at] = (pixels[at]! & 0xff000000) | color;
    });
  }
  return out;
}
