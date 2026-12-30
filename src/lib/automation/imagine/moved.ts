/**
 * A thing that stands elsewhere in the drawing: a jar set down once the hand is gone, a frame hung straight. Its corners
 * and letters are looked for in the drawing, and a view (turn, size, slant) that brings most of them over is where the
 * photo's own pixels go.
 */
import { extractAlignFeatures, matchFeaturePair, type FeatureSet, type GrayFloatImage } from '@/lib/align/featureMatch';
import { solveLinearSystem } from '@/lib/linearSystem';
import { lightOf, linesOf, made, sharply, type Plane, type Planes } from './plane';

/** From a place in the drawing to the place in the photo that shows the same; null when it lies outside of the photo. */
export type From = (x: number, y: number) => readonly [number, number] | null;
/** So many corners must agree, and it must have moved by at least so many pixels to count as moved. */
const AGREE = 12, FAR = 3;
/** Drawn larger than 1 / this of its size in the photo, the drawing is sharper than what the photo has. */
const LARGER = 0.8;
/** Turned further than this (as an angle in radians) it is no thing that was set straight, but a photo that was turned after the drawing was made. */
const MOST_TURN = 1;
const EDGE = 900;

const gray = (of: Planes): GrayFloatImage => { const light = lightOf(of), by = Math.min(1, EDGE / Math.max(light.width, light.height)), width = Math.round(light.width * by), height = Math.round(light.height * by); return { width, height, data: Float32Array.from({ length: width * height }, (_, p) => { const x = p % width, y = (p - x) / width; return sharply(light.of, light.width, light.height, 1, 0, (x + 0.5) / by - 0.5, (y + 0.5) / by - 0.5) / 255; }) }; };

/** `isNew`: where the picture changed and its lines do not lie as they lay; only there a thing can have moved from or to. */
export function movedIn(was: Planes, now: Planes, isNew: (p: number) => boolean): From | null {
  const { height, width } = was[0], one = gray(was), other = gray(now), only = (from: GrayFloatImage): FeatureSet => { const all = extractAlignFeatures(from, 2400); return { ...all, keypoints: all.keypoints.filter(({ x, y }) => isNew(Math.min(height - 1, Math.round(y / from.height * height)) * width + Math.min(width - 1, Math.round(x / from.width * width)))).slice(0, 1200) }; };
  const a = only(one), b = only(other);
  if (a.keypoints.length < AGREE || b.keypoints.length < AGREE) return null;
  const { hIJ, inliers } = matchFeaturePair(0, 1, a, b, one, other, { minOverlap: 0.01, enableOutlineFallback: false });
  if (!hIJ || inliers.length < AGREE) return null;
  const [cos, sin, dx, dy] = turned(inliers.map(({ x1, x2, y1, y2 }) => [x2 / other.width * width, y2 / other.height * height, x1 / one.width * width, y1 / one.height * height] as const));
  if (inliers.reduce((sum, { x1, x2, y1, y2 }) => sum + Math.hypot(x1 - x2, y1 - y2), 0) / inliers.length / one.width * width < FAR || Math.hypot(cos, sin) < LARGER || Math.hypot(cos, sin) > 2.5 || Math.abs(Math.atan2(sin, cos)) > MOST_TURN) return null;
  const rough = (x: number, y: number): readonly [number, number] => [cos * x - sin * y + dx, sin * x + cos * y + dy], light = lightOf(was), seen = made(light, (p) => { const x = p % width, [u, v] = rough(x, (p - x) / width); return sharply(light.of, width, height, 1, 0, u, v); });
  const off = followed(linesOf(seen, 10), linesOf(lightOf(now), 10), isNew);
  return (x, y) => { const by = off(x, y); if (!by) return null; const [u, v] = rough(x + by[0], y + by[1]); return u >= 0 && v >= 0 && u <= width - 1 && v <= height - 1 ? [u, v] : null; };
}
/** The turn, size and shift that bring the first place of each pair to the second with the least left over; twice, the second time without those that lie far off. */
function turned(pairs: readonly (readonly [number, number, number, number])[]): readonly [number, number, number, number] {
  let some = pairs, out: readonly [number, number, number, number] = [1, 0, 0, 0];
  for (let n = 0; n < 2; n += 1) {
    const mean = (at: 0 | 1 | 2 | 3): number => some.reduce((sum, one) => sum + one[at], 0) / some.length, mx = mean(0), my = mean(1), mu = mean(2), mv = mean(3);
    let a = 0, b = 0, all = 0;
    for (const [x, y, u, v] of some) { a += (x - mx) * (u - mu) + (y - my) * (v - mv); b += (x - mx) * (v - mv) - (y - my) * (u - mu); all += (x - mx) ** 2 + (y - my) ** 2; }
    const cos = a / Math.max(all, 1e-6), sin = b / Math.max(all, 1e-6);
    out = [cos, sin, mu - cos * mx + sin * my, mv - sin * mx - cos * my];
    const [c, s, dx, dy] = out, left = pairs.map(([x, y, u, v]) => Math.hypot(c * x - s * y + dx - u, s * x + c * y + dy - v)), limit = Math.max(3, [...left].sort((one, other) => one - other)[left.length >> 1]! * 2);
    some = pairs.filter((_, k) => left[k]! <= limit);
  }
  return out;
}

/** How far a cell is looked for at first, and beside one that was found; how large it is, and how well it must fit. */
const CELL = 14, HALF = 20, FIRST = 12, NEXT = 3, SURE = 0.8, FITS = 0.62, LINES = 1.6, BARE = 5, CARRY = 5;
/** A label is bent around its jar: no one view fits all of it. From the cells that fit surely the way goes on to those beside them, each looked for where its neighbors say. */
function followed(seen: Plane, now: Plane, is: (p: number) => boolean): (x: number, y: number) => readonly [number, number] | null {
  const { height, width } = now, cols = Math.floor(width / CELL), rows = Math.floor(height / CELL), us = new Float32Array(cols * rows), vs = new Float32Array(cols * rows), state = new Uint8Array(cols * rows);
  const look = (cell: number, u0: number, v0: number, reach: number, least: number): boolean => {
    const cx = Math.round((cell % cols + 0.5) * CELL), cy = Math.round((Math.floor(cell / cols) + 0.5) * CELL);
    if (cx < HALF || cy < HALF || cx + HALF >= width || cy + HALF >= height) return false;
    const fit = (u: number, v: number, by: number): number => {
      if (cx + u < HALF || cy + v < HALF || cx + u + HALF >= width || cy + v + HALF >= height) return -1;
      let n = 0, sa = 0, aa = 0, sb = 0, bb = 0, ab = 0;
      for (let y = -HALF; y <= HALF; y += by) { const p = (cy + y) * width + cx, q = (cy + v + y) * width + cx + u; for (let x = -HALF; x <= HALF; x += by) { const a = now.of[p + x]!, b = seen.of[q + x]!; n += 1; sa += a; aa += a * a; sb += b; bb += b * b; ab += a * b; } }
      const one = aa - sa * sa / n, other = bb - sb * sb / n;
      return one > n * LINES * LINES && other > n * LINES * LINES ? (ab - sa * sb / n) / Math.sqrt(one * other) : -1;
    };
    let best = -1, u1 = 0, v1 = 0;
    const uc = Math.round(u0), vc = Math.round(v0);
    for (let v = vc - reach; v <= vc + reach; v += 1) for (let u = uc - reach; u <= uc + reach; u += 1) { const f = fit(u, v, 4); if (f > best) { best = f; u1 = u; v1 = v; } }
    if (best < least - 0.15) return false;
    let top = -1, u2 = u1, v2 = v1;
    for (let v = v1 - 1; v <= v1 + 1; v += 1) for (let u = u1 - 1; u <= u1 + 1; u += 1) { const f = fit(u, v, 1); if (f > top) { top = f; u2 = u; v2 = v; } }
    if (top < least) return false;
    const peak = (a: number, c: number): number => { const bend = a - 2 * top + c; return bend < 0 && a > -1 && c > -1 ? Math.max(-0.5, Math.min(0.5, (a - c) / (2 * bend))) : 0; };
    us[cell] = u2 + peak(fit(u2 - 1, v2, 1), fit(u2 + 1, v2, 1)); vs[cell] = v2 + peak(fit(u2, v2 - 1, 1), fit(u2, v2 + 1, 1)); state[cell] = 1;
    return true;
  };
  const isIn = (cell: number): boolean => is(Math.round((Math.floor(cell / cols) + 0.5) * CELL) * width + Math.round((cell % cols + 0.5) * CELL));
  for (let r = 0; r < rows; r += 2) for (let c = 0; c < cols; c += 2) if (isIn(r * cols + c)) look(r * cols + c, 0, 0, FIRST, SURE);
  const isBare = (cell: number): boolean => { const cx = Math.round((cell % cols + 0.5) * CELL), cy = Math.round((Math.floor(cell / cols) + 0.5) * CELL); let sum = 0, n = 0; for (let y = Math.max(0, cy - HALF); y <= Math.min(height - 1, cy + HALF); y += 3) for (let x = Math.max(0, cx - HALF); x <= Math.min(width - 1, cx + HALF); x += 3) { sum += now.of[y * width + x]! ** 2; n += 1; } return sum / n < BARE * BARE; };
  const beside = (cell: number, by: number): number[] => { const c = cell % cols, r = (cell - c) / cols, out: number[] = []; for (let j = Math.max(0, r - by); j <= Math.min(rows - 1, r + by); j += 1) for (let i = Math.max(0, c - by); i <= Math.min(cols - 1, c + by); i += 1) if (j !== r || i !== c) out.push(j * cols + i); return out; };
  // A cell that found its place by chance says another thing than those around it.
  for (let cell = 0; cell < state.length; cell += 1) if (state[cell]) { const near = beside(cell, 4).filter((k) => state[k]); if (near.filter((k) => Math.hypot(us[k]! - us[cell]!, vs[k]! - vs[cell]!) < 3).length < 2) state[cell] = 2; }
  for (let cell = 0; cell < state.length; cell += 1) if (state[cell] === 2) state[cell] = 0;
  // Over a blank piece of the label the way goes on as it went before, a few cells far, and is looked for again behind it.
  const carried = new Uint8Array(cols * rows), known = (cell: number): boolean => state[cell] === 1 || carried[cell]! > 0;
  const told = (cell: number): readonly [number, number] => {
    const near = beside(cell, 3).filter(known), n = near.length, x0 = cell % cols, y0 = Math.floor(cell / cols), m = new Float64Array(9), a = new Float64Array(3), b = new Float64Array(3);
    for (const k of near) { const row = [1, k % cols - x0, Math.floor(k / cols) - y0]; for (let i = 0; i < 3; i += 1) { a[i]! += row[i]! * us[k]!; b[i]! += row[i]! * vs[k]!; for (let j = 0; j < 3; j += 1) m[i * 3 + j]! += row[i]! * row[j]!; } }
    // Held a little at "as beside", or two cells in a row would point anywhere.
    m[4]! += 3; m[8]! += 3;
    const one = n > 0 ? solveLinearSystem(m, a, 3) : null, other = n > 0 ? solveLinearSystem(m, b, 3) : null;
    return [one?.[0] ?? 0, other?.[0] ?? 0];
  };
  const tried = new Uint8Array(cols * rows);
  for (let round = 0; round < 80; round += 1) {
    let more = 0;
    for (let cell = 0; cell < state.length; cell += 1) {
      if (known(cell) || tried[cell]! > 2 || !isIn(cell)) continue;
      const near = beside(cell, 1).filter(known);
      if (!near.length) continue;
      const [u, v] = told(cell), steps = near.reduce((least, k) => Math.min(least, carried[k]!), CARRY);
      tried[cell]! += 1; more += 1;
      if (look(cell, u, v, NEXT, FITS)) { carried[cell] = 0; continue; }
      if (steps < CARRY && isBare(cell)) { us[cell] = u; vs[cell] = v; carried[cell] = steps + 1; }
    }
    if (!more) break;
  }
  const has = new Float32Array(cols * rows), u = new Float32Array(cols * rows), v = new Float32Array(cols * rows);
  for (let cell = 0; cell < state.length; cell += 1) { let n = 0; for (const k of [cell, ...beside(cell, 2)]) if (state[k] === 1) { const d = Math.hypot(k % cols - cell % cols, Math.floor(k / cols) - Math.floor(cell / cols)), w = Math.exp(-d * d / 1.2); n += w; u[cell]! += us[k]! * w; v[cell]! += vs[k]! * w; } if (n > 0) { u[cell]! /= n; v[cell]! /= n; has[cell] = 1; } }
  return (x, y) => {
    const g = Math.min(cols - 1, Math.max(0, x / CELL - 0.5)), h = Math.min(rows - 1, Math.max(0, y / CELL - 0.5)), c0 = Math.floor(g), r0 = Math.floor(h), c1 = Math.min(cols - 1, c0 + 1), r1 = Math.min(rows - 1, r0 + 1), fx = g - c0, fy = h - r0;
    let n = 0, a = 0, b = 0;
    for (const [k, w] of [[r0 * cols + c0, (1 - fx) * (1 - fy)], [r0 * cols + c1, fx * (1 - fy)], [r1 * cols + c0, (1 - fx) * fy], [r1 * cols + c1, fx * fy]] as const) { const m = w * has[k]!; n += m; a += u[k]! * m; b += v[k]! * m; }
    return n > 0.3 ? [a / n, b / n] : null;
  };
}
