/** What of a mask the photo's own colors decide: a color near a spot, an even place up to its edge, the edge next to a rough line, and a rim without its old ground. */
import { CLEAR } from './clearGround';
import { apartFrom, HALF, holesFilled, nearestSet, type Nearest, type Size } from './maskPixels';
import type { Box, Picture } from './pictures';

type Cover = Uint8Array;
/** Light counts half: a thing has its shadows. As `toneOf` (tones.ts) has it, in whole numbers. */
const SCALE = 16;
const light = (d: Uint8ClampedArray, at: number): number => (d[at]! * 0.3 + d[at + 1]! * 0.59 + d[at + 2]! * 0.11) * 0.5 * SCALE;
const red = (d: Uint8ClampedArray, at: number): number => (d[at]! - d[at + 1]!) * 0.8 * SCALE;
const blue = (d: Uint8ClampedArray, at: number): number => (d[at + 2]! - d[at + 1]!) * 0.8 * SCALE;

/** The middle one of 25 pixels round a spot, in each channel, as a tone. */
function toneAt({ data, height, width }: Picture, [x, y]: readonly [number, number]): readonly [number, number, number] {
  const all: number[][] = [[], [], []];
  for (let v = y - 2; v <= y + 2; v += 1) for (let u = x - 2; u <= x + 2; u += 1) if (u >= 0 && v >= 0 && u < width && v < height) { const at = (v * width + u) * 4; all[0]!.push(light(data, at)); all[1]!.push(red(data, at)); all[2]!.push(blue(data, at)); }
  const [a, b, c] = all.map((one) => one.sort((p, q) => p - q)[one.length >> 1]!);
  return [a!, b!, c!];
}
/** From `apart` to this many times as far a color is there in part. */
const FADES = 1.5;
export function ofColor(photo: Picture, spot: readonly [number, number], apart: number, where: Box): Cover {
  const { data, height, width } = photo, [a, b, c] = toneAt(photo, spot), out = new Uint8Array(width * height), near = apart * SCALE;
  for (let y = where.top; y < where.bottom; y += 1) for (let x = where.left, at = (y * width + x) * 4; x < where.right; x += 1, at += 4) {
    const u = light(data, at) - a, v = red(data, at) - b, w = blue(data, at) - c, off = Math.sqrt(u * u + v * v + w * w) / near;
    if (off < FADES) out[at >> 2] = off <= 1 ? 255 : (FADES - off) / (FADES - 1) * 255;
  }
  return out;
}
/** The long side of the copy on which a flood finds its way: grain is gone there, and an edge that is soft in the photo is steep. */
const WAY = 1000;
/** So far, in tones, an even place may drift from where the flood began: a wall gets darker into its corner. */
const DRIFTS = 32;
/** Without a number an edge is what is so many times steeper than nine in ten steps right round the spot, between these two. */
const ROUGHER = 1.6, LEAST_STEP = 4, MOST_APART = 12, BESIDE = 8;
/** From a spot up to the next edge. It goes through no gap that is not three steps of the copy wide, and then lies down on the edge in the photo itself. */
export function flooded(photo: Picture, spot: readonly [number, number], given: number | null, where: Box): Cover {
  const { data, height, width } = photo, by = Math.max(1, Math.max(width, height) / WAY), w = Math.floor((width - 1) / by) + 1, h = Math.floor((height - 1) / by) + 1, small = new Float32Array(w * h * 3), many = new Uint32Array(w * h), out = new Uint8Array(width * height);
  // Of a large photo every second or third pixel is enough for a mean, and each step of the copy still gets two by two of them.
  const each = Math.max(1, Math.floor(by / 2));
  const column = Uint16Array.from({ length: width }, (_, x) => Math.min(w - 1, Math.floor(x / by)));
  for (let y = 0; y < height; y += each) for (let x = 0, at = y * width * 4, row = Math.min(h - 1, Math.floor(y / by)) * w; x < width; x += each, at += 4 * each) { const q = row + column[x]!; small[q * 3]! += light(data, at); small[q * 3 + 1]! += red(data, at); small[q * 3 + 2]! += blue(data, at); many[q]! += 1; }
  // A last row or column that got no pixel is as the one before it.
  for (let q = 0; q < many.length; q += 1) { const from = many[q] ? q : q % w && many[q - 1] ? q - 1 : q - w; for (let c = 0; c < 3; c += 1) small[q * 3 + c] = from === q ? small[q * 3 + c]! / (many[q]! * SCALE) : small[from * 3 + c]!; if (from !== q) many[q] = 1; }
  const off = (p: number, q: number): number => Math.hypot(small[p * 3]! - small[q * 3]!, small[p * 3 + 1]! - small[q * 3 + 1]!, small[p * 3 + 2]! - small[q * 3 + 2]!), edge = new Uint8Array(w * h), start = Math.min(h - 1, Math.floor(spot[1] / by)) * w + column[spot[0]]!;
  const stepAt = (x: number, y: number): number => { const p = y * w + x; return Math.max(off(x ? p - 1 : p, x < w - 1 ? p + 1 : p), off(y ? p - w : p, y < h - 1 ? p + w : p)); };
  const usual = (): number => { const all: number[] = [], u = start % w, v = (start - u) / w; for (let y = Math.max(0, v - BESIDE); y <= Math.min(h - 1, v + BESIDE); y += 1) for (let x = Math.max(0, u - BESIDE); x <= Math.min(w - 1, u + BESIDE); x += 1) all.push(stepAt(x, y)); return all.sort((one, other) => one - other)[Math.floor(all.length * 0.9)]!; };
  const apart = given ?? Math.min(MOST_APART, Math.max(LEAST_STEP, usual() * ROUGHER));
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) if (stepAt(x, y) > apart) edge[y * w + x] = 1;
  const isFree = apartFrom(edge, { width: w, height: h }, 1), l = Math.floor(where.left / by), t = Math.floor(where.top / by), r = Math.min(w, Math.ceil(where.right / by)), b = Math.min(h, Math.ceil(where.bottom / by)), found = new Uint8Array(w * h), queue = [start];
  found[start] = 1;
  const to = (q: number): void => { if (!found[q] && isFree[q] && off(q, start) <= DRIFTS) { found[q] = 1; queue.push(q); } };
  // A spot beside an edge or on a grain begins all the same.
  for (let v = -1; v <= 1; v += 1) for (let u = -1; u <= 1; u += 1) { const x = start % w + u, y = Math.floor(start / w) + v; if (x >= l && x < r && y >= t && y < b) to(y * w + x); }
  for (let n = 0; n < queue.length; n += 1) { const p = queue[n]!, x = p % w, y = (p - x) / w; if (x > l) to(p - 1); if (x < r - 1) to(p + 1); if (y > t) to(p - w); if (y < b - 1) to(p + w); }
  if (queue.length < LEAST_PLACE) throw new Error('flood([x, y]): there is no even place there, but a pattern, a rough stuff or an edge. Begin at a smoother spot, or take an outline, or a rough cutOut of what lies there.');
  // One step on, and closed where grain left holes: on the copy that costs nothing.
  const wide = holesFilled(apartFrom(found, { width: w, height: h }, 1).map((is) => (is ? 0 : 255)), { width: w, height: h }, GRAIN);
  let left = w, top = h, right = 0, bottom = 0;
  for (const p of queue) { const x = p % w, y = (p - x) / w; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  // The way kept two steps off every edge: so far it goes on now, on the photo itself.
  const reach = Math.ceil(by * 2.5) + 1, box = { left: Math.max(where.left, Math.floor(left * by) - reach * 2), top: Math.max(where.top, Math.floor(top * by) - reach * 2), right: Math.min(where.right, Math.ceil(right * by) + reach * 2), bottom: Math.min(where.bottom, Math.ceil(bottom * by) + reach * 2) }, size = { width: box.right - box.left, height: box.bottom - box.top }, part = new Uint8Array(size.width * size.height);
  for (let y = 0; y < size.height; y += 1) for (let x = 0, row = Math.min(h - 1, Math.floor((y + box.top) / by)) * w; x < size.width; x += 1) if (wide[row + column[x + box.left]!]) part[y * size.width + x] = 255;
  const made = toEdge(photo, part, size, reach, box);
  for (let y = 0; y < size.height; y += 1) out.set(made.subarray(y * size.width, (y + 1) * size.width), (y + box.top) * width + box.left);
  return out;
}
/** Of the copy: grain leaves holes no larger than this. */
const GRAIN = 12;
/** Fewer steps than this are no place. */
const LEAST_PLACE = 40;

/** From this difference to what lies across its rim on, a thin strip is a thing: a cord, and no ground that came along. */
const STRIP = 10;
/** The levels at which water rises: a step of color in the photo, of 255. */
const LEVELS = 256;
/**
 * Water rises from what is surely inside and surely outside, and the two meet on the strongest step of color between them. A strip
 * thinner than the way it may go keeps its middle line, or it would be drowned. `mayBeRight`: the line was no rough one, and stays
 * where the step of color at the new place is not clearly larger.
 */
export function toEdge(photo: Picture, cover: Cover, size: Size, by: number, from: Box, mayBeRight = false): Cover {
  const { height, width } = size, body = new Uint8Array(cover.length), clear = new Uint8Array(cover.length);
  for (let p = 0; p < cover.length; p += 1) { body[p] = cover[p]! >= HALF ? 1 : 0; clear[p] = 1 - body[p]!; }
  const out = nearestSet(body, size, by, apartFrom(body, size, by)), into = nearestSet(clear, size, by, apartFrom(clear, size, by)), side = new Uint8Array(cover.length), at = (p: number): number => ((Math.floor(p / width) + from.top) * photo.width + p % width + from.left) * 4, { data } = photo;
  /** What lies across the nearest rim, two pixels on, has another color. */
  const isOther = ({ dx, dy, far }: Nearest, p: number): boolean => { const on = 1 + 2 / Math.sqrt(far(p)), x = Math.min(width - 1, Math.max(0, Math.round(p % width + dx[p]! * on))), y = Math.min(height - 1, Math.max(0, Math.round(Math.floor(p / width) + dy[p]! * on))), a = at(p), b = at(y * width + x); return Math.hypot(light(data, a) - light(data, b), red(data, a) - red(data, b), blue(data, a) - blue(data, b)) > STRIP * SCALE; };
  const isRidge = (of: Nearest, p: number): boolean => { const x = p % width, d = of.far(p); return d > 1 && x > 0 && x < width - 1 && p >= width && p < cover.length - width && [p - 1, p + 1, p - width, p + width, p - width - 1, p - width + 1, p + width - 1, p + width + 1].every((q) => of.far(q) <= d) && isOther(of, p); };
  const waits: number[][] = Array.from({ length: LEVELS }, () => []);
  for (let p = 0; p < side.length; p += 1) { const of = body[p] ? into : out; if (of.far(p) > by * by || isRidge(of, p)) side[p] = 2 - body[p]!; }
  const step = (p: number): number => {
    const x = p % width, y = (p - x) / width, l = at(x > 0 ? p - 1 : p), r = at(x < width - 1 ? p + 1 : p), t = at(y > 0 ? p - width : p), b = at(y < height - 1 ? p + width : p);
    return Math.min(LEVELS - 1, Math.round(Math.max(Math.hypot(light(data, l) - light(data, r), red(data, l) - red(data, r), blue(data, l) - blue(data, r)), Math.hypot(light(data, t) - light(data, b), red(data, t) - red(data, b), blue(data, t) - blue(data, b))) / SCALE));
  };
  let level = 0;
  const flow = (p: number, q: number): void => { if (side[q]) return; side[q] = side[p]!; waits[Math.max(level, step(q))]!.push(q); };
  const round = (p: number): void => { const x = p % width; if (x > 0) flow(p, p - 1); if (x < width - 1) flow(p, p + 1); if (p >= width) flow(p, p - width); if (p < side.length - width) flow(p, p + width); };
  // Each open pixel beside a sure one; which are open is settled before the first of them is filled.
  const seeds: number[] = [];
  for (let p = 0; p < side.length; p += 1) if (!side[p]) { const x = p % width; if (x > 0 && side[p - 1]) seeds.push(p - 1); if (x < width - 1 && side[p + 1]) seeds.push(p + 1); if (p >= width && side[p - width]) seeds.push(p - width); if (p < side.length - width && side[p + width]) seeds.push(p + width); }
  seeds.forEach(round);
  for (; level < LEVELS; level += 1) { const here = waits[level]!; for (let n = 0; n < here.length; n += 1) round(here[n]!); }
  if (mayBeRight) stayWhereRight(side, body, size, step, (p) => Math.sqrt((body[p] ? into : out).far(p)), by);
  return rimByColor(data, side, size, at, cover);
}
/** The steps of so many pixels round a place are looked at together: grain is alone, an edge is not. */
const TOGETHER = 7;
/** With a step so many times as large as the old one the line begins to move, and may go all the way; and so much larger it is at least, in tones. */
const BETTER = [1.15, 1.6] as const, AT_LEAST = 4;
/** Takes back what the line went for no clearly larger step. Between the two it goes a part of the way, so no notch comes where one ends. */
function stayWhereRight(side: Uint8Array, body: Uint8Array, { height, width }: Size, step: (p: number) => number, far: (p: number) => number, by: number): void {
  const isIn = (of: Uint8Array, p: number): boolean => of[p] === 1, moved: number[] = [];
  for (let p = 0; p < side.length; p += 1) if (isIn(side, p) !== isIn(body, p)) moved.push(p);
  const isRim = (of: Uint8Array, p: number, x: number): boolean => { const own = isIn(of, p); return (x > 0 && isIn(of, p - 1) !== own) || (x < width - 1 && isIn(of, p + 1) !== own) || (p >= width && isIn(of, p - width) !== own) || (p < side.length - width && isIn(of, p + width) !== own); };
  // 1 on the old rim and 2 on the new one, with the step of color there; looked at only near a place that moved.
  const rims = new Uint8Array(side.length), steps = new Uint8Array(side.length), isKnown = new Uint8Array(side.length), back: number[] = [];
  const look = (q: number, u: number): void => { isKnown[q] = 1; const is = Number(isRim(body, q, u)) + Number(isRim(side, q, u)) * 2; if (is) { rims[q] = is; steps[q] = step(q); } };
  for (const p of moved) {
    const x = p % width, y = (p - x) / width, l = Math.max(0, x - TOGETHER), t = Math.max(0, y - TOGETHER), r = Math.min(width, x + TOGETHER + 1), b = Math.min(height, y + TOGETHER + 1);
    let old = 0, olds = 0, now = 0, nows = 0;
    for (let v = t; v < b; v += 1) for (let u = l, q = v * width + l; u < r; u += 1, q += 1) {
      if (!isKnown[q]) look(q, u);
      const is = rims[q]!;
      if (is === 0) continue;
      const much = steps[q]!;
      if (is & 1) { old += much; olds += 1; }
      if (is & 2) { now += much; nows += 1; }
    }
    if (!olds || !nows) continue;
    const was = old / olds, is = now / nows, share = is - was < AT_LEAST ? 0 : (is / Math.max(1, was) - BETTER[0]) / (BETTER[1] - BETTER[0]);
    if (share < 1 && far(p) > share * by) back.push(p);
  }
  for (const p of back) side[p] = 2 - body[p]!;
}
/** So far from the line a pixel is sure, and so far those are looked for. */
const SURE = 2, LOOKS = 5;
/** Below this difference of the two sides their colors say nothing. */
const LEAST_APART = 20;
function rimByColor(data: Uint8ClampedArray, side: Uint8Array, { height, width }: Size, at: (p: number) => number, was: Cover): Cover {
  const out = new Uint8Array(side.length), isLine = (p: number, by: number): boolean => { const x = p % width, y = (p - x) / width; for (let v = Math.max(0, y - by); v <= Math.min(height - 1, y + by); v += 1) for (let u = Math.max(0, x - by); u <= Math.min(width - 1, x + by); u += 1) if (side[v * width + u] !== side[p]) return true; return false; };
  const rim = new Uint8Array(side.length), soft: number[] = [];
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    if (side[p] === 1) out[p] = 255;
    if (was[p] !== 0 && was[p] !== 255 && (was[p]! >= HALF) === (side[p] === 1)) soft.push(p);
    if (x < width - 1 && side[p + 1] !== side[p]) { rim[p] = 1; rim[p + 1] = 1; }
    if (y < height - 1 && side[p + width] !== side[p]) { rim[p] = 1; rim[p + width] = 1; }
  }
  /** The line is where it was, a few pixels round this one. */
  const stood = (p: number): boolean => { const x = p % width, y = (p - x) / width; for (let v = Math.max(0, y - SURE); v <= Math.min(height - 1, y + SURE); v += 1) for (let u = Math.max(0, x - SURE); u <= Math.min(width - 1, x + SURE); u += 1) { const q = v * width + u; if ((was[q]! >= HALF) !== (side[q] === 1)) return false; } return true; };
  for (const p of soft) if (!rim[p] && stood(p)) out[p] = was[p]!;
  for (let p = 0; p < side.length; p += 1) {
    if (!rim[p]) continue;
    const x = p % width, y = (p - x) / width, sum = [[0, 0, 0, 0], [0, 0, 0, 0]];
    let own = 0, all = 0, isMoved = false;
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) { const q = v * width + u; if ((was[q]! >= HALF) !== (side[q] === 1)) isMoved = true; }
    // Where the line did not move, its rim was right, and as soft as it was.
    if (!isMoved) { out[p] = was[p]!; continue; }
    for (let v = Math.max(0, y - LOOKS); v <= Math.min(height - 1, y + LOOKS); v += 1) for (let u = Math.max(0, x - LOOKS); u <= Math.min(width - 1, x + LOOKS); u += 1) {
      const q = v * width + u;
      if (Math.abs(u - x) <= 1 && Math.abs(v - y) <= 1) { all += 1; own += side[q] === 1 ? 1 : 0; }
      if (rim[q] || isLine(q, SURE - 1)) continue;
      const into = sum[side[q] === 1 ? 0 : 1]!, from = at(q);
      into[0]! += data[from]!; into[1]! += data[from + 1]!; into[2]! += data[from + 2]!; into[3]! += 1;
    }
    const share = within(shareAlong(data, at(p), sum));
    out[p] = Math.round(255 * (share ?? own / all));
  }
  return out;
}
/** How much of the first color is in a pixel that lies between two, as it is reckoned: below 0 it lies beyond the second. Null when they are too alike. */
function shareAlong(data: Uint8ClampedArray, at: number, [one, two]: readonly (readonly number[])[]): number | null {
  if (!one![3] || !two![3]) return null;
  let dot = 0, long = 0;
  for (let c = 0; c < 3; c += 1) { const b = two![c]! / two![3], d = one![c]! / one![3] - b; dot += (data[at + c]! - b) * d; long += d * d; }
  return long < LEAST_APART * LEAST_APART ? null : dot / long;
}
const within = (share: number | null): number | null => (share === null ? null : Math.min(1, Math.max(0, share)));
/** Beyond the ground by this share, or so far off the line between the two, a color is neither of them nor a mixture: a border, a cord, a printed line at the rim. */
const BEYOND = -0.1, ASIDE = 40;
/** With less of a pixel covered than this, its own color cannot be reckoned from it. */
const LEAST_COVER = 0.3;

/** So deep inside the rim nothing of the old ground is left in a color; and past this the nearest such pixel says nothing of this one. */
const DEEP = 2, FAR = 24;
/** So far round the nearest one the thing's own color is looked for, and so much worse each step farther off has to be better by, in steps of 256. */
const NEAR = 3, EACH_STEP = 4;
/** Pixels around it that far from it in all three colors together are of another part. */
const ALIKE = 60;
/** From this cover on a pixel is all thing. */
const SOLID = 250 / 255;
/** A ground with so much of a tint, of 255, tells how much of it can be in a pixel at the most; a photo's grain is so large. */
const TINTED = 12, GRAIN_OF_TINT = 3;
/** So much of the ground a pixel of the rim holds at the most: with more taken out it would get the opposite of the ground's tint, and the pale rim of a shade before a pink wall came out green. */
function mostGround(pixel: readonly number[], thing: readonly number[], ground: readonly number[]): number {
  const way = [ground[0]! - ground[1]!, ground[2]! - ground[1]!] as const, long = Math.hypot(...way), tint = (of: readonly number[]): number => ((of[0]! - of[1]!) * way[0] + (of[2]! - of[1]!) * way[1]) / Math.max(1, long), its = tint(pixel), own = tint(thing);
  return long < TINTED || long - own < TINTED ? 1 : Math.min(1, Math.max(0, (its - Math.min(its, own) + GRAIN_OF_TINT) / (long - own)));
}
/** The thing by itself, as large as the mask's window: where its rim still holds some of the ground behind it, that is taken out. */
export function withoutGround(photo: Picture, cover: Cover, size: Size, from: Box): Uint8ClampedArray<ArrayBuffer> {
  const { height, width } = size, { data } = photo, out = new Uint8ClampedArray(cover.length * 4), at = (p: number): number => ((Math.floor(p / width) + from.top) * photo.width + p % width + from.left) * 4;
  const soft = new Uint8Array(cover.length), some = new Uint8Array(cover.length);
  for (let p = 0; p < cover.length; p += 1) { soft[p] = cover[p]! < 250 ? 1 : 0; some[p] = cover[p]! > 5 ? 1 : 0; }
  const inside = apartFrom(soft, size, DEEP), outside = apartFrom(some, size, DEEP), toInside = nearestSet(inside, size, FAR, outside), toOutside = nearestSet(outside, size, FAR, inside);
  const mean = (of: Uint8Array, q: number, alike = Infinity): number[] => { const o = at(q), x = q % width, y = (q - x) / width, sum = [0, 0, 0, 0]; for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) { const r = v * width + u; const a = at(r); if (!of[r] || data[a + 3]! < CLEAR || Math.abs(data[a]! - data[o]!) + Math.abs(data[a + 1]! - data[o + 1]!) + Math.abs(data[a + 2]! - data[o + 2]!) > alike) continue; sum[0]! += data[a]!; sum[1]! += data[a + 1]!; sum[2]! += data[a + 2]!; sum[3]! += 1; } return sum; };
  const step = ({ dx, dy }: Nearest, p: number): number => p + dy[p]! * width + dx[p]!;
  // Two pixels inside of a rim there may be a dark hole or another part: of the thing's own near pixels it is the one that, over the ground, gives this one.
  const ownNear = (p: number, a: number, ground: readonly number[]): number => {
    const q = step(toInside, p), x = q % width, y = (q - x) / width, share = cover[p]! / 255;
    let best = q, least = Infinity;
    for (let v = Math.max(0, y - NEAR); v <= Math.min(height - 1, y + NEAR); v += 1) for (let u = Math.max(0, x - NEAR); u <= Math.min(width - 1, x + NEAR); u += 1) {
      const r = v * width + u;
      if (!inside[r]) continue;
      const from = at(r); let off = Math.hypot(u - x, v - y) * EACH_STEP;
      for (let c = 0; c < 3; c += 1) { const b = ground[c]! / ground[3]!; off += Math.abs(data[a + c]! - b - share * (data[from + c]! - b)); }
      if (off < least) { least = off; best = r; }
    }
    return best;
  };
  for (let p = 0; p < cover.length; p += 1) {
    if (!cover[p]) continue;
    const x = p % width, a = (((p - x) / width + from.top) * photo.width + x + from.left) * 4, to = p * 4;
    out[to] = data[a]!; out[to + 1] = data[a + 1]!; out[to + 2] = data[a + 2]!; out[to + 3] = cover[p]!;
    if (inside[p] || toOutside.far(p) > FAR * FAR) continue;
    const ground = mean(outside, step(toOutside, p));
    // On clear ground there is no old color in the rim.
    if (!ground[3]) continue;
    const isNear = toInside.far(p) <= FAR * FAR, thing = isNear ? mean(inside, ownNear(p, a, ground), ALIKE) : null, along = thing ? shareAlong(data, a, [thing, ground]) : cover[p]! / 255, share = within(along);
    if (thing && along !== null && (along < BEYOND || Math.hypot(...[0, 1, 2].map((c) => { const b = ground[c]! / ground[3]!; return data[a + c]! - b - along * (thing[c]! / thing[3]! - b); })) > ASIDE)) {
      // It stays as it is; only where it is covered in part, that part of the ground goes.
      const own = Math.max(LEAST_COVER, cover[p]! / 255);
      if (own < SOLID) for (let c = 0; c < 3; c += 1) out[to + c] = (data[a + c]! - (1 - own) * (ground[c]! / ground[3]!)) / own;
      continue;
    }
    if (share === null || share >= 1) continue;
    const less = Math.min(1 - share, thing ? mostGround([data[a]!, data[a + 1]!, data[a + 2]!], thing.map((sum) => sum / thing[3]!), ground.map((sum) => sum / ground[3]!)) : 1);
    // With a color to go to, the share of the ground is replaced by it; in a hair or a thread there is none, and the ground is reckoned out.
    for (let c = 0; c < 3; c += 1) { const b = ground[c]! / ground[3]!; out[to + c] = thing ? data[a + c]! + less * (thing[c]! / thing[3]! - b) : (data[a + c]! - (1 - share) * b) / Math.max(0.2, share); }
  }
  return out;
}
