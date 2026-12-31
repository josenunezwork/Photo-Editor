/**
 * The true edge of a thing as one line, near a rough one: along the whole outline the photo's own step of color is read across it, and of all ways
 * round the one is taken that follows the strongest step without jumping. Drawn anew from that line, a rim has no steps, bites or haze.
 */
import { HALF, type Size } from './maskPixels';
import type { Box, Picture } from './pictures';

type Cover = Uint8Array;
interface Line { readonly x: Float64Array; readonly y: Float64Array }

/** Across the line it is read in such steps, in pixels. */
const STEP = 0.5;
/** The rough line is first evened along itself, so that a step in it is not taken for the form; and the way found a little. */
const EVEN = 3, WAY = 1.6;
/** Where the edge is faint the way found is evened so far along the rim, for there a gleam or the weave of the cloth pulls it to and fro. */
const FAINT_WAY = 10;
/** Glass and gauze are no rim: right inside of one the cut is at least the first, right outside at most the second. */
const FULL = 235, NONE = 20;
/** A rim that is this many pixels wide from full to nothing is as a photo has it, one of the second is haze. */
const HAZE = [5, 8] as const;
/** Haze is taken off up to clearer edges too. But where the photo's own step is less than this share of the whole change of color from in to out, the thing is out of focus and its soft rim is true. */
const CLEAR_OF_HAZE = [40, 60] as const, SHARP = [0.3, 0.5] as const;
/** Haze shows on an even ground, one that varies by no more than the first over two pixels; beside cloth or wood nothing is drawn anew unasked. */
const GROUND = [2, 5] as const;
/** The colors on both sides are read so far from the line, twice. */
const SIDES = [1, 2] as const;
/** A step from place to place across costs so much, and so does each pixel away from the rough line; both against a step of color of 1 to 60. */
const JUMP = 9, AWAY = 0.35, STRONGEST = 60;
/** Where the strongest step along a stretch is less than this, nothing can be seen there and the rough line stays. */
const FAINT = 2.5;
/** The rim is drawn this far inside of the line, for the pixel on it still holds the ground. */
const INSIDE = 1;
/** A step of color of at least that much, of 255, is a clear edge, which is followed pixel by pixel; less than the first is a faint one, where grain and gleam pull at each pixel and only the whole line can be trusted. */
const CLEAR = [16, 30] as const;
/** So far along the rim its strength is judged. */
const STRETCH = 14;
/** An outline shorter than this is a crumb or a pinhole. */
const SHORTEST = 24;

/** Each closed way round between in and out, in turn; what is in lies on its left or right all along. */
function outlines(cover: Cover, { height, width }: Size): Line[] {
  const is = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && cover[y * width + x]! >= HALF;
  // Along the edges between pixels: 0 right, 1 down, 2 left, 3 up, the thing on the right of the way.
  const done = new Uint8Array((width + 1) * (height + 1)), out: Line[] = [], go = [[1, 0], [0, 1], [-1, 0], [0, -1]] as const;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    if (!is(x, y) || is(x, y - 1) || done[y * (width + 1) + x]! & 1) continue;
    const xs: number[] = [], ys: number[] = [];
    let u = x, v = y, way = 0;
    do {
      done[v * (width + 1) + u]! |= 1 << way;
      const [a, b] = go[way]!;
      xs.push(u + a / 2); ys.push(v + b / 2);
      u += a; v += b;
      // Turn right where the thing ends ahead on the right, left where it goes on ahead on the left.
      const right = way === 0 ? is(u, v) : way === 1 ? is(u - 1, v) : way === 2 ? is(u - 1, v - 1) : is(u, v - 1), left = way === 0 ? is(u, v - 1) : way === 1 ? is(u, v) : way === 2 ? is(u - 1, v) : is(u - 1, v - 1);
      way = !right ? (way + 1) % 4 : left ? (way + 3) % 4 : way;
    } while (u !== x || v !== y || way !== 0);
    out.push({ x: Float64Array.from(xs), y: Float64Array.from(ys) });
  }
  return out;
}
/** A mean along a closed line. */
function evenAlong(of: Float64Array, sigma: number): Float64Array {
  const by = Math.min(Math.ceil(sigma * 3), (of.length - 1) >> 1), weights = Array.from({ length: by * 2 + 1 }, (_, n) => Math.exp(-((n - by) ** 2) / (2 * sigma * sigma))), all = weights.reduce((sum, one) => sum + one, 0), long = of.length;
  return Float64Array.from({ length: long }, (_, i) => { let sum = 0; for (let n = -by; n <= by; n += 1) sum += of[(i + n + long) % long]! * weights[n + by]!; return sum / all; });
}

/** `of` evened along a closed line, more where it is faint, and each place counting as much as is seen of the edge there. */
function evenBySight(of: Float64Array, seen: Float64Array, faint: Float64Array): Float64Array {
  const long = of.length;
  return of.map((_, i) => {
    const sigma = WAY + (FAINT_WAY - WAY) * faint[i]!, by = Math.min(Math.ceil(sigma * 2.5), (long - 1) >> 1);
    let sum = 0, all = 0;
    for (let n = -by; n <= by; n += 1) { const j = (i + n + long) % long, w = Math.exp(-n * n / (2 * sigma * sigma)) * (0.5 + seen[j]!); sum += w * of[j]!; all += w; }
    return sum / all;
  });
}

/** The cheapest way round through `cost`, `many` places across at each of `long` points, and back to where it began. */
function wayThrough(cost: Float32Array, long: number, many: number): Int16Array {
  const best = new Float32Array(cost.length), from = new Int8Array(cost.length), way = new Int16Array(long);
  const walk = (start: number | null): number => {
    for (let k = 0; k < many; k += 1) best[k] = start === null || k === start ? cost[k]! : Infinity;
    for (let i = 1; i < long; i += 1) for (let k = 0; k < many; k += 1) {
      let least = Infinity, by = 0;
      for (let d = -2; d <= 2; d += 1) { const q = k + d; if (q < 0 || q >= many) continue; const one = best[(i - 1) * many + q]! + d * d * JUMP * STEP; if (one < least) { least = one; by = d; } }
      best[i * many + k] = least + cost[i * many + k]!; from[i * many + k] = by;
    }
    let end = start ?? 0;
    if (start === null) for (let k = 1; k < many; k += 1) if (best[(long - 1) * many + k]! < best[(long - 1) * many + end]!) end = k;
    return end;
  };
  const back = (end: number): void => { let k = end; for (let i = long - 1; i >= 0; i -= 1) { way[i] = k; k += from[i * many + k]!; } };
  back(walk(null));
  // Once more, beginning and ending in the place that the first way had half way round to its end.
  const start = way[0]!;
  if (Math.abs(way[long - 1]! - start) > 2) back(walk(way[long - 1]!));
  return way;
}

/** How much of each pixel lies inside of these lines, by eight rows a pixel; only where `counts` is not 0. */
function drawn(lines: readonly Line[], { height, width }: Size, counts: Float32Array | null = null): Cover {
  const ROWS = 8, sum = new Float32Array(width * height), crossings: number[][] = Array.from({ length: height * ROWS }, () => []);
  for (const { x, y } of lines) for (let i = 0; i < x.length; i += 1) {
    const j = (i + 1) % x.length, [xa, ya, xb, yb] = y[i]! < y[j]! ? [x[i]!, y[i]!, x[j]!, y[j]!] : [x[j]!, y[j]!, x[i]!, y[i]!];
    for (let row = Math.max(0, Math.ceil(ya * ROWS - 0.5)); row < Math.min(height * ROWS, yb * ROWS - 0.5); row += 1) crossings[row]!.push(xa + (xb - xa) * ((row + 0.5) / ROWS - ya) / (yb - ya));
  }
  crossings.forEach((all, row) => {
    all.sort((a, b) => a - b);
    const start = Math.floor(row / ROWS) * width;
    for (let n = 0; n + 1 < all.length; n += 2) {
      const from = Math.max(0, all[n]!), to = Math.min(width, all[n + 1]!);
      for (let x = Math.floor(from); x < to; x += 1) if (counts?.[start + x] !== 0) sum[start + x]! += (Math.min(to, x + 1) - Math.max(from, x)) / ROWS;
    }
  });
  const out = new Uint8Array(sum.length);
  for (let p = 0; p < out.length; p += 1) if (counts?.[p] !== 0) out[p] = Math.round(255 * Math.min(1, sum[p]!));
  return out;
}

/** The whole rim anew, one even line along the photo's own edge, at most `by` pixels from the rough one; `coarse`: so many pixels wide are the steps of the rough line. */
export function alongEdge(photo: Picture, cover: Cover, size: Size, by: number, from: Box, coarse = 1): Cover {
  return evenWhereFaint(photo, cover, cover, size, by, from, false, Math.max(EVEN, coarse * 3));
}

/** `exact`, but where the photo's edge is faint the rim runs along one even line there, at most `by` pixels from where it was in `cover`; `from`: where the window lies in the photo; `onlyHaze`: a rim that is narrow already stays. */
export function evenWhereFaint(photo: Picture, cover: Cover, exact: Cover, size: Size, by: number, from: Box, onlyHaze = false, /** All of it, and the rough line is evened so far first. */ all = 0): Cover {
  const { height, width } = size, even = all || EVEN, inside = all ? 0 : INSIDE, { data } = photo, reach = Math.round(by / STEP), many = reach * 2 + 1;
  const color = (x: number, y: number, c: number): number => {
    const u = Math.min(photo.width - 1.001, Math.max(0, x + from.left - 0.5)), v = Math.min(photo.height - 1.001, Math.max(0, y + from.top - 0.5)), l = Math.floor(u), t = Math.floor(v), a = u - l, b = v - t, p = (t * photo.width + l) * 4 + c, q = p + photo.width * 4;
    return (data[p]! * (1 - a) + data[p + 4]! * a) * (1 - b) + (data[q]! * (1 - a) + data[q + 4]! * a) * b;
  };
  /** How faint the edge is, around each place of the rim. */
  const faint = new Float32Array(cover.length);
  let isAny = false;
  const lines = outlines(cover, size).filter(({ x }) => x.length >= SHORTEST).map((rough): Line => {
    const long = rough.x.length, x = evenAlong(rough.x, even), y = evenAlong(rough.y, even), sx = evenAlong(rough.x, even * 1.5), sy = evenAlong(rough.y, even * 1.5), u = new Float64Array(long), v = new Float64Array(long), isFree = new Uint8Array(long);
    for (let i = 0; i < long; i += 1) {
      const a = sx[(i + 1) % long]! - sx[(i + long - 1) % long]!, b = sy[(i + 1) % long]! - sy[(i + long - 1) % long]!, far = Math.hypot(a, b) || 1;
      // Outward: the thing lies on the right of the way.
      u[i] = b / far; v[i] = -a / far;
      // Where the photo itself ends the thing there is no edge.
      isFree[i] = x[i]! + from.left > 1.5 && y[i]! + from.top > 1.5 && x[i]! + from.left < photo.width - 1.5 && y[i]! + from.top < photo.height - 1.5 ? 1 : 0;
    }
    const step = new Float32Array(long * many);
    for (let i = 0; i < long; i += 1) for (let k = 0; k < many; k += 1) {
      const d = (k - reach) * STEP;
      let most = 0;
      for (const side of SIDES) { let sum = 0; for (let c = 0; c < 3; c += 1) sum += (color(x[i]! + u[i]! * (d - side), y[i]! + v[i]! * (d - side), c) - color(x[i]! + u[i]! * (d + side), y[i]! + v[i]! * (d + side), c)) ** 2; most = Math.max(most, Math.sqrt(sum)); }
      step[i * many + k] = most;
    }
    // The steps of neighbors count along: grain is alone, an edge is not.
    const cost = new Float32Array(long * many), seen = new Float64Array(long);
    for (let i = 0; i < long; i += 1) {
      for (let k = 0; k < many; k += 1) { let sum = 0, all = 0; for (let n = -3; n <= 3; n += 1) { const w = 4 - Math.abs(n); sum += w * step[((i + n + long) % long) * many + k]!; all += w; } const mean = sum / all; seen[i] = Math.max(seen[i]!, mean); cost[i * many + k] = mean; }
      const strong = Math.max(seen[i]!, FAINT);
      for (let k = 0; k < many; k += 1) cost[i * many + k] = isFree[i] && seen[i]! >= FAINT ? STRONGEST * 0.5 * (1 - cost[i * many + k]! / strong) + Math.abs(k - reach) * STEP * AWAY * 2 : Math.abs(k - reach) * STEP * 4;
    }
    const strength = evenAlong(seen, STRETCH), wide = by + 4, howFaint = new Float64Array(long);
    const at = (a: number, b: number): number => { const s = Math.floor(b), q = Math.floor(a); return s < 0 || q < 0 || s >= height || q >= width ? 0 : cover[s * width + q]!; };
    const isRim = Float64Array.from(x, (one, i) => ([1, 4, 8].some((d) => at(one - u[i]! * (by + d), y[i]! - v[i]! * (by + d)) >= FULL) && [1, 4, 8].some((d) => at(one + u[i]! * (by + d), y[i]! + v[i]! * (by + d)) <= NONE) ? 1 : 0)), mostlyRim = evenAlong(isRim, STRETCH / 2);
    const clear = onlyHaze ? CLEAR_OF_HAZE : CLEAR, wideRim = onlyHaze ? evenAlong(Float64Array.from(x, (one, i) => { let sum = 0; for (let d = -by - 4; d <= by + 4; d += 1) { const c = at(one + u[i]! * d, y[i]! + v[i]! * d); sum += Number(c > NONE && c < FULL); } return sum; }), STRETCH / 2) : null;
    const change = onlyHaze ? evenAlong(Float64Array.from(x, (one, i) => { let sum = 0; for (let c = 0; c < 3; c += 1) sum += (color(one - u[i]! * (by + 2), y[i]! - v[i]! * (by + 2), c) - color(one + u[i]! * (by + 2), y[i]! + v[i]! * (by + 2), c)) ** 2; return Math.sqrt(sum); }), STRETCH / 2) : null;
    const unrest = onlyHaze ? evenAlong(Float64Array.from(x, (one, i) => { let most = 0; for (const d of [by + 5, by + 8]) { let sum = 0; for (let c = 0; c < 3; c += 1) sum += Math.abs(color(one + u[i]! * d, y[i]! + v[i]! * d, c) - color(one + u[i]! * (d + 2), y[i]! + v[i]! * (d + 2), c)); most = Math.max(most, sum / 3); } return most; }), STRETCH) : null;
    for (let i = 0; i < long; i += 1) howFaint[i] = isFree[i] ? Math.min(1, Math.max(0, (clear[1] - strength[i]!) / (clear[1] - clear[0]))) * Math.min(1, Math.max(0, mostlyRim[i]! * 2 - 1)) * (wideRim ? Math.min(1, Math.max(0, (wideRim[i]! - HAZE[0]) / (HAZE[1] - HAZE[0]))) : 1) * (change && change[i]! > 20 ? Math.min(1, Math.max(0, (strength[i]! / change[i]! - SHARP[0]) / (SHARP[1] - SHARP[0]))) : 1) * (unrest ? Math.min(1, Math.max(0, (GROUND[1] - unrest[i]!) / (GROUND[1] - GROUND[0]))) : 1) : 0;
    for (let i = 0; i < long; i += 2) {
      const share = howFaint[i]!;
      if (share < 0.02) continue;
      isAny = true;
      for (let b = Math.max(0, Math.floor(y[i]! - wide)); b < Math.min(height, y[i]! + wide); b += 1) for (let a = Math.max(0, Math.floor(x[i]! - wide)); a < Math.min(width, x[i]! + wide); a += 1) faint[b * width + a] = Math.max(faint[b * width + a]!, share);
    }
    const way = wayThrough(cost, long, many), off = evenBySight(Float64Array.from(way, (k) => (k - reach) * STEP), seen, howFaint);
    return { x: Float64Array.from(x, (one, i) => (isFree[i] || all ? one + u[i]! * (off[i]! - inside) : rough.x[i]!)), y: Float64Array.from(y, (one, i) => (isFree[i] || all ? one + v[i]! * (off[i]! - inside) : rough.y[i]!)) };
  });
  if (all) return drawn(lines, size);
  if (!isAny) return exact;
  const line = drawn(lines, size, faint), out = exact.slice();
  for (let p = 0; p < out.length; p += 1) if (faint[p] !== 0) out[p] = Math.round(exact[p]! * (1 - faint[p]!) + line[p]! * faint[p]!);
  return out;
}
