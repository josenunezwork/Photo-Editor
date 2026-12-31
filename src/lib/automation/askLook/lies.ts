/**
 * Where the photo lies in a picture that was made from it. A thing on a new ground is mostly set elsewhere and made larger or smaller, also
 * when the picture keeps its size: held against the photo at the same numbers, a hem is compared with a sleeve, and a fault is seen that is
 * none. Only edges are held against each other, so a new ground, another light or a shadow do not matter, and a place may lie outside of the photo.
 */
import { blank, scaled, sized } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';
import { back, HERE, pointBy, type Way } from '@/lib/automation/programBox/kit/lineWays';

/** `way`: from the photo's pixels to those of the picture. `alike`: how many of the picture's edges are the photo's, there. */
export interface Lies { readonly way: Way; readonly alike: number }
/** Longer side of the copies in which it is searched, and then followed to the pixel. */
const SMALL = 80, COPIES = [160, 320, 640, 1280];
/** So many edge pixels are asked, and an edge is so much of 255 at least. */
const FIRST = 260, THEN = 900, EDGE = 9;
/** Sizes that are tried: each this much of the one before. */
const STEP = 0.94, LARGEST = 3.2, LEAST = 0.18;
/** From here on it is that photo; and so much of the best the same numbers have to reach, and it was not moved. */
const IS_IT = 0.4, STAYS = 0.75;

interface Slopes extends Size { readonly x: Float32Array; readonly y: Float32Array }
/** How light changes to the right and down. At the rim of something see-through there is no edge that the photo knows. */
function slopesOf({ data, height, width }: Pixels): Slopes {
  const light = new Float32Array(width * height), x = new Float32Array(light.length), y = new Float32Array(light.length);
  for (let p = 0; p < light.length; p += 1) light[p] = data[p * 4 + 3]! < 250 ? NaN : data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11;
  for (let v = 1; v < height - 1; v += 1) for (let u = 1; u < width - 1; u += 1) { const p = v * width + u, dx = light[p + 1]! - light[p - 1]!, dy = light[p + width]! - light[p - width]!; if (!Number.isNaN(dx + dy)) { x[p] = dx; y[p] = dy; } }
  return { width, height, x, y };
}
interface Point { readonly u: number; readonly v: number; readonly dx: number; readonly dy: number; readonly all: number }
/** Edge pixels from all over the picture, the same ones each time. */
function pointsOf({ height, width, x, y }: Slopes, most: number): Point[] {
  const all: Point[] = [];
  for (let p = 0; p < x.length; p += 1) { const many = x[p]! ** 2 + y[p]! ** 2; if (many >= EDGE * EDGE) all.push({ u: p % width, v: Math.floor(p / width), dx: x[p]!, dy: y[p]!, all: many }); }
  const every = Math.max(1, all.length / most);
  void height;
  return Array.from({ length: Math.min(most, all.length) }, (_, n) => all[Math.floor(n * every)]!);
}
/** 1 where both slope the same way and as much, 0 where they have nothing to do with each other. */
const alikeAt = ({ all, dx, dy }: Point, x: number, y: number): number => Math.max(0, dx * x + dy * y) / Math.max(all, x * x + y * y);

/** The copy of the picture, and the photo as large as it lies in it; then only a shift is left. */
interface Held { readonly points: readonly Point[]; readonly photo: Slopes }
function sum({ photo: { height, width, x, y }, points }: Held, left: number, top: number): number {
  let all = 0;
  for (const point of points) { const u = point.u - left, v = point.v - top; if (u > 0 && v > 0 && u < width - 1 && v < height - 1) { const p = v * width + u; all += alikeAt(point, x[p]!, y[p]!); } }
  return all / points.length;
}
interface Found { readonly by: number; readonly left: number; readonly top: number; readonly alike: number }
/** `by`: pixels of the picture for one of the photo; `left`, `top`: where the photo begins in it. */
function search(photo: Pixels, now: Pixels): Found | null {
  const small = scaled(now, SMALL), to = small.width / now.width, points = pointsOf(slopesOf(small), FIRST), long = Math.max(photo.width, photo.height);
  if (points.length < 24) return null;
  let best: Found | null = null;
  for (let edge = SMALL * LARGEST; edge >= SMALL * LEAST; edge *= STEP) {
    const part = scaled(photo, Math.round(edge), 4), held: Held = { points, photo: slopesOf(part) }, by = Math.round(edge) / long / to;
    // Two pixels at a time, then the ones between: an edge in so small a copy is three wide.
    let mine = { alike: 0, left: 0, top: 0 };
    const room = 0.2, x = [-part.width * (1 - room), small.width - part.width * room] as const, y = [-part.height * (1 - room), small.height - part.height * room] as const;
    for (let top = Math.ceil(y[0]); top <= y[1]; top += 2) for (let left = Math.ceil(x[0]); left <= x[1]; left += 2) { const alike = sum(held, left, top); if (alike > mine.alike) mine = { alike, left, top }; }
    const { left: l, top: t } = mine;
    for (let top = t - 1; top <= t + 1; top += 1) for (let left = l - 1; left <= l + 1; left += 1) { const alike = sum(held, left, top); if (alike > mine.alike) mine = { alike, left, top }; }
    if (!best || mine.alike > best.alike) best = { by, left: mine.left / to, top: mine.top / to, alike: mine.alike };
  }
  return best;
}

/** How much is alike along a way, at one copy of both. The photo is read between its pixels, and its slopes are turned with it. */
function follow(photo: Pixels, now: Pixels, edge: number, near: number): (way: Way) => number {
  const seen = scaled(now, edge), to = seen.width / now.width, points = pointsOf(slopesOf(seen), THEN), part = scaled(photo, Math.max(24, Math.round(Math.max(photo.width, photo.height) * near * to)), 4), { height, width, x, y } = slopesOf(part), px = part.width / photo.width, py = part.height / photo.height;
  return (way) => {
    const [a, b, c, d, e, f] = back(way), size = Math.hypot(a, d), cos = a / size, sin = d / size;
    let all = 0;
    for (const point of points) {
      const u = (point.u + 0.5) / to, v = (point.v + 0.5) / to, s = (a * u + b * v + c) * px - 0.5, t = (d * u + e * v + f) * py - 0.5, l = Math.floor(s), m = Math.floor(t);
      if (l < 0 || m < 0 || l >= width - 1 || m >= height - 1) continue;
      const i = s - l, j = t - m, p = m * width + l, mean = (of: Float32Array): number => (of[p]! * (1 - i) + of[p + 1]! * i) * (1 - j) + (of[p + width]! * (1 - i) + of[p + width + 1]! * i) * j, gx = mean(x), gy = mean(y);
      all += alikeAt(point, gx * cos + gy * sin, gy * cos - gx * sin);
    }
    return points.length ? all / points.length : 0;
  };
}
const sizeOf = ([a, , , d]: Way): number => Math.hypot(a, d);
/** To the pixel, copy by copy: shifted, larger or smaller, and turned a little about the middle. */
function nearer(photo: Pixels, now: Pixels, start: Way): Lies {
  let best: Lies = { way: start, alike: 0 };
  const long = Math.max(now.width, now.height), x = now.width / 2, y = now.height / 2;
  for (const edge of COPIES) {
    const score = follow(photo, now, Math.min(edge, long), sizeOf(best.way)), step = long / Math.min(edge, long);
    best = { way: best.way, alike: score(best.way) };
    const moved = ([a, b, c, d, e, f]: Way, [right, down, by, turn]: readonly number[]): Way => { const s = 1 + by! / long * 2, cos = Math.cos(turn! / long * 2) * s, sin = Math.sin(turn! / long * 2) * s, u = c - x, v = f - y; return [cos * a - sin * d, cos * b - sin * e, cos * u - sin * v + x + right!, sin * a + cos * d, sin * b + cos * e, sin * u + cos * v + y + down!]; };
    for (let far = step * 2; far >= step / 4; far /= 2) for (let tries = 0; tries < 10; tries += 1) {
      const next = [[far, 0, 0, 0], [-far, 0, 0, 0], [0, far, 0, 0], [0, -far, 0, 0], [0, 0, far, 0], [0, 0, -far, 0], [0, 0, 0, far], [0, 0, 0, -far]].map((by) => { const way = moved(best.way, by); return { way, alike: score(way) }; }).reduce((most, one) => (one.alike > most.alike ? one : most));
      if (next.alike <= best.alike + 1e-4) break;
      best = next;
    }
    if (edge >= long) break;
  }
  return best;
}
/** So few edges say nothing, and what is so near the photo's own size is it. */
const ENOUGH = 60, WHOLE = 0.004;
/** A way that is one for one but for what is rounded. */
function plain({ alike, way }: Lies, photo: Pixels, now: Pixels): Lies {
  const [a, , c, d, , f] = way, long = Math.max(now.width, now.height);
  if (Math.abs(d) * long > 1.5) return { alike, way };
  const size = Math.abs(a - 1) < WHOLE && Math.abs(a - 1) * long < 2 ? 1 : a, x = photo.width / 2, y = photo.height / 2, left = c + (a - size) * x, top = f + (a - size) * y;
  return { alike, way: size === 1 ? [1, 0, Math.round(left), 0, 1, Math.round(top)] : [size, 0, left, 0, size, top] };
}
/** Null when nothing says that this photo is in it. Of one that lies where it lay the way is HERE. */
export function liesIn(photo: Pixels, now: Pixels): Lies | null {
  const isSame = photo.width === now.width && photo.height === now.height, edge = Math.min(320, Math.max(now.width, now.height)), asIs = isSame ? follow(photo, now, edge, 1)(HERE) : 0;
  if (asIs >= STAYS) return { way: HERE, alike: asIs };
  if (pointsOf(slopesOf(scaled(now, 320)), THEN).length < ENOUGH) return null;
  const first = search(photo, now);
  if (!first) return asIs >= IS_IT ? { way: HERE, alike: asIs } : null;
  const best = plain(nearer(photo, now, [first.by, 0, first.left, 0, first.by, first.top]), photo, now), there = follow(photo, now, edge, sizeOf(best.way))(best.way);
  if (isSame && asIs >= IS_IT && asIs >= there * STAYS) return { way: HERE, alike: asIs };
  return there >= IS_IT ? { way: best.way, alike: there } : null;
}

/** Where the photo has nothing: a gray that nobody takes for something see-through. */
const NOTHING = 128;
/** The photo as it lies in the picture, and as large as that: the same numbers are the same place. */
export function asItLies(photo: Pixels, { way }: Pick<Lies, 'way'>, { height, width }: Size): Pixels {
  const by = sizeOf(way), near = by < 1 ? sized(photo, { width: Math.max(1, Math.round(photo.width * by)), height: Math.max(1, Math.round(photo.height * by)) }) : photo, px = near.width / photo.width, py = near.height / photo.height, [a, b, c, d, e, f] = back(way), out = blank(width, height), whole = [a, b, c, d, e, f].every(Number.isInteger) && near === photo;
  for (let at = 0; at < out.data.length; at += 4) { out.data[at] = NOTHING; out.data[at + 1] = NOTHING; out.data[at + 2] = NOTHING; out.data[at + 3] = 255; }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x + 0.5, v = y + 0.5, s = (a * u + b * v + c) * px - 0.5, t = (d * u + e * v + f) * py - 0.5, at = (y * width + x) * 4;
    if (s < -0.5 || t < -0.5 || s > near.width - 0.5 || t > near.height - 0.5) continue;
    if (whole) { const p = (Math.round(t) * photo.width + Math.round(s)) * 4; for (let n = 0; n < 4; n += 1) out.data[at + n] = photo.data[p + n]!; continue; }
    const l = Math.min(near.width - 1, Math.max(0, Math.floor(s))), m = Math.min(near.height - 1, Math.max(0, Math.floor(t))), r = Math.min(near.width - 1, l + 1), n = Math.min(near.height - 1, m + 1), i = Math.min(1, Math.max(0, s - l)), j = Math.min(1, Math.max(0, t - m));
    for (let k = 0; k < 4; k += 1) out.data[at + k] = (near.data[(m * near.width + l) * 4 + k]! * (1 - i) + near.data[(m * near.width + r) * 4 + k]! * i) * (1 - j) + (near.data[(n * near.width + l) * 4 + k]! * (1 - i) + near.data[(n * near.width + r) * 4 + k]! * i) * j;
  }
  return out;
}
/** The box in the photo that holds a place of the picture. */
export function inPhotoBy({ bottom, left, right, top }: Box, { way }: Pick<Lies, 'way'>): Box {
  const from = back(way), all = [[left, top], [right, top], [right, bottom], [left, bottom]].map((one) => pointBy(from, one)), x = all.map(([one]) => one), y = all.map(([, one]) => one);
  return { left: Math.min(...x), top: Math.min(...y), right: Math.max(...x), bottom: Math.max(...y) };
}
