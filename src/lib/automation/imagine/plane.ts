/** Pictures as planes of numbers, one value a pixel, for the arithmetic of `takeOver.ts`. */
import type { Pixels, Size } from '@/lib/automation/askChain/types';

export interface Plane extends Size { readonly of: Float32Array }
/** Red, green, blue in 0 to 255, as they are stored. */
export type Planes = readonly [Plane, Plane, Plane];

export const plane = (width: number, height: number): Plane => ({ width, height, of: new Float32Array(width * height) });
export const made = ({ height, width }: Size, value: (p: number) => number): Plane => { const out = plane(width, height); for (let p = 0; p < out.of.length; p += 1) out.of[p] = value(p); return out; };

/** The picture at another size: the mean of what each pixel covers, or soft between the pixels when it grows. */
export function planesOf(from: Pixels, to: Size): Planes {
  const out: Planes = [plane(to.width, to.height), plane(to.width, to.height), plane(to.width, to.height)], kx = from.width / to.width, ky = from.height / to.height;
  if (kx <= 1 || ky <= 1) {
    for (let y = 0; y < to.height; y += 1) for (let x = 0; x < to.width; x += 1) for (let c = 0; c < 3; c += 1) out[c]!.of[y * to.width + x] = between(from.data, from.width, from.height, 4, c, (x + 0.5) * kx - 0.5, (y + 0.5) * ky - 0.5);
    return out;
  }
  // Each pixel counts by how much of it lies under the new one, so that nothing moves by part of a pixel.
  const across = shares(from.width, to.width), down = shares(from.height, to.height), rows = from.height, mid = new Float32Array(to.width * rows * 3), { data } = from;
  for (let y = 0; y < rows; y += 1) for (let x = 0; x < to.width; x += 1) {
    let r = 0, g = 0, b = 0, at = (y * from.width + across.first[x]!) * 4;
    for (let i = across.start[x]!; i < across.start[x + 1]!; i += 1, at += 4) { const much = across.much[i]!; r += data[at]! * much; g += data[at + 1]! * much; b += data[at + 2]! * much; }
    const to3 = (y * to.width + x) * 3;
    mid[to3] = r; mid[to3 + 1] = g; mid[to3 + 2] = b;
  }
  for (let y = 0; y < to.height; y += 1) for (let i = down.start[y]!; i < down.start[y + 1]!; i += 1) {
    const much = down.much[i]!, row = (down.first[y]! + i - down.start[y]!) * to.width * 3;
    for (let c = 0; c < 3; c += 1) { const line = out[c]!.of, start = y * to.width; for (let x = 0; x < to.width; x += 1) line[start + x]! += mid[row + x * 3 + c]! * much; }
  }
  return out;
}
/** For each new pixel the first old one under it, and how much each counts; all of one add up to 1. */
function shares(from: number, to: number): { readonly first: Int32Array; readonly start: Int32Array; readonly much: Float64Array } {
  const by = from / to, first = new Int32Array(to), start = new Int32Array(to + 1), much: number[] = [];
  for (let n = 0; n < to; n += 1) { const left = n * by, right = left + by; first[n] = Math.floor(left); for (let i = first[n]!; i < Math.min(from, Math.ceil(right - 1e-9)); i += 1) much.push((Math.min(right, i + 1) - Math.max(left, i)) / by); start[n + 1] = much.length; }
  return { first, start, much: Float64Array.from(much) };
}

/** A value between four pixels; past the edge the edge goes on. */
export function between(of: ArrayLike<number>, width: number, height: number, step: number, c: number, x: number, y: number): number {
  const u = Math.min(width - 1, Math.max(0, x)), v = Math.min(height - 1, Math.max(0, y)), x0 = Math.floor(u), y0 = Math.floor(v), x1 = Math.min(width - 1, x0 + 1), y1 = Math.min(height - 1, y0 + 1), fx = u - x0, fy = v - y0;
  return (of[(y0 * width + x0) * step + c]! * (1 - fx) + of[(y0 * width + x1) * step + c]! * fx) * (1 - fy) + (of[(y1 * width + x0) * step + c]! * (1 - fx) + of[(y1 * width + x1) * step + c]! * fx) * fy;
}
/** The same over sixteen pixels (Catmull-Rom), which keeps fine lines as sharp as they were. */
export function sharply(of: ArrayLike<number>, width: number, height: number, step: number, c: number, x: number, y: number): number {
  const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, part = (t: number): readonly [number, number, number, number] => [((-0.5 * t + 1) * t - 0.5) * t, (1.5 * t - 2.5) * t * t + 1, ((-1.5 * t + 2) * t + 0.5) * t, (0.5 * t - 0.5) * t * t], wx = part(fx), wy = part(fy);
  let sum = 0;
  for (let j = 0; j < 4; j += 1) { const v = Math.min(height - 1, Math.max(0, y0 + j - 1)) * width; let row = 0; for (let i = 0; i < 4; i += 1) row += of[(v + Math.min(width - 1, Math.max(0, x0 + i - 1))) * step + c]! * wx[i]!; sum += row * wy[j]!; }
  return sum;
}

/** The mean of all within `by` pixels to every side. At the edge, of those that are there. */
export function soft({ height, of, width }: Plane, by: number): Plane {
  if (by < 1) return { width, height, of };
  const mid = new Float32Array(of.length), out = new Float32Array(of.length), all = by * 2 + 1;
  for (let y = 0; y < height; y += 1) {
    const at = y * width, end = at + width;
    let sum = 0, n = 0, p = at;
    for (let q = at; q < Math.min(end, at + by); q += 1) { sum += of[q]!; n += 1; }
    for (; p < end && p - at <= by; p += 1) { if (p + by < end) { sum += of[p + by]!; n += 1; } mid[p] = sum / n; }
    // In the middle as many come as go.
    for (; p + by < end; p += 1) { sum += of[p + by]! - of[p - by - 1]!; mid[p] = sum / all; }
    for (n = end - p + by; p < end; p += 1) { sum -= of[p - by - 1]!; mid[p] = sum / n; n -= 1; }
  }
  const sums = new Float64Array(width);
  let n = 0;
  for (let y = 0; y < Math.min(height, by); y += 1) { n += 1; for (let x = 0; x < width; x += 1) sums[x]! += mid[y * width + x]!; }
  for (let y = 0; y < height; y += 1) {
    if (y + by < height) { n += 1; const at = (y + by) * width; for (let x = 0; x < width; x += 1) sums[x]! += mid[at + x]!; }
    if (y - by - 1 >= 0) { n -= 1; const at = (y - by - 1) * width; for (let x = 0; x < width; x += 1) sums[x]! -= mid[at + x]!; }
    for (let x = 0; x < width; x += 1) out[y * width + x] = sums[x]! / n;
  }
  return { width, height, of: out };
}
/** Two times the mean is close to a bell and leaves no corners. */
export const softer = (of: Plane, by: number): Plane => soft(soft(of, Math.ceil(by / 2)), Math.max(1, Math.floor(by / 2)));

export const lightOf = ([r, g, b]: Planes): Plane => made(r, (p) => r.of[p]! * 0.3 + g.of[p]! * 0.59 + b.of[p]! * 0.11);
/** Light without its slow changes: what is left are lines and grain. */
export const linesOf = (light: Plane, by: number): Plane => { const far = softer(light, by); return made(light, (p) => light.of[p]! - far.of[p]!); };

/** The value that `share` of them stay under; of a sample when there are many. */
export function under(of: ArrayLike<number>, share: number, is?: (p: number) => boolean): number {
  const step = Math.max(1, Math.floor(of.length / 40_000)), some = new Float32Array(Math.ceil(of.length / step));
  let n = 0;
  for (let p = 0; p < of.length; p += step) if (!is || is(p)) some[n++] = of[p]!;
  const all = some.subarray(0, n).sort();
  return all[Math.min(n - 1, Math.floor(n * share))] ?? 0;
}

/** How far each pixel is from the nearest one that `is`, in pixels (chamfer 3-4), at most `most`. */
export function away(is: (p: number) => boolean, width: number, height: number, most: number): Float32Array {
  const far = new Float32Array(width * height).fill(most), D = Math.SQRT2;
  for (let p = 0; p < far.length; p += 1) if (is(p)) far[p] = 0;
  const near = (p: number, q: number, by: number): void => { const to = far[q]! + by; if (to < far[p]!) far[p] = to; };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const p = y * width + x; if (x) near(p, p - 1, 1); if (y) { near(p, p - width, 1); if (x) near(p, p - width - 1, D); if (x < width - 1) near(p, p - width + 1, D); } }
  for (let y = height - 1; y >= 0; y -= 1) for (let x = width - 1; x >= 0; x -= 1) { const p = y * width + x; if (x < width - 1) near(p, p + 1, 1); if (y < height - 1) { near(p, p + width, 1); if (x < width - 1) near(p, p + width + 1, D); if (x) near(p, p + width - 1, D); } }
  return far;
}

/** A quarter of the size, each pixel the mean of sixteen: enough for what changes slowly, and sixteen times as fast. */
export function shrunk({ height, of, width }: Plane): Plane {
  const out = plane(Math.ceil(width / 4), Math.ceil(height / 4));
  for (let y = 0; y < out.height; y += 1) for (let x = 0; x < out.width; x += 1) { let sum = 0, n = 0; for (let v = y * 4; v < Math.min(height, y * 4 + 4); v += 1) for (let u = x * 4; u < Math.min(width, x * 4 + 4); u += 1) { sum += of[v * width + u]!; n += 1; } out.of[y * out.width + x] = sum / n; }
  return out;
}
/** Back to `to`, soft between the pixels. */
export function grown({ height, of, width }: Plane, to: Size): Plane {
  const out = plane(to.width, to.height);
  for (let y = 0; y < to.height; y += 1) {
    const v = Math.min(height - 1, Math.max(0, (y - 1.5) / 4)), y0 = Math.floor(v), y1 = Math.min(height - 1, y0 + 1), fy = v - y0;
    for (let x = 0; x < to.width; x += 1) { const u = Math.min(width - 1, Math.max(0, (x - 1.5) / 4)), x0 = Math.floor(u), x1 = Math.min(width - 1, x0 + 1), fx = u - x0; out.of[y * to.width + x] = (of[y0 * width + x0]! * (1 - fx) + of[y0 * width + x1]! * fx) * (1 - fy) + (of[y1 * width + x0]! * (1 - fx) + of[y1 * width + x1]! * fx) * fy; }
  }
  return out;
}
