/**
 * The rim of fur, hair, bristles and yarn. A finder ends there in one line, across the fibers. Before a smooth ground the photo itself tells how much of each
 * pixel is fiber and what color that has without the old ground. Whether a rim is one of fibers shows along it: at one distance from the line a hard edge, one
 * out of focus and a shadow are alike all the way, and fibers are not.
 */
import { hasClear } from './clearGround';
import { looseRim, type LooseRim } from './looseRim';
import type { Picture } from './pictures';
import type { Named } from './setting';

export interface FiberRim { /** As large as the photo. */ readonly cover: Uint8Array; /** Red, green, blue without the old ground, and how far they and the cover are new. */ readonly colors: Uint8ClampedArray<ArrayBuffer> }

/** In shares of the photo's long side: fibers stand out so far; so deep inside of the line they may still be open, and pixels at least. */
const OUT = 0.05, IN = 0.004, IN_LEAST = 3;
/** So long a side fibers are still seen as such. */
const COPY = 1200;
/** The ground is even, so it is told as well from a copy of about this long a side. */
const GROUND_READ = 700;
/** Colors of the thing are read so far around a place, in cells, and so many of them. */
const AROUND = 5, SAMPLES = 20;
/** Steps of 256: nearer to the ground than this a pixel is ground, and from the second on it is not. */
const GROUND = [5, 14] as const;
/** So far off the line between ground and thing a color may lie and still tell something, in steps of 256. */
const ASIDE = 22, FAR_ASIDE = 16 / ASIDE ** 2;
/** And so far off it is no color of the thing. */
const UNLIKE = [14, 28] as const;
/** So ragged, of 1, a rim begins to be one of fibers, and here it is. */
const RAGGED = [0.009, 0.018] as const;
/** So far apart thing and ground have to be, in steps of 256, for a pixel between them to tell how much of each is in it. */
const CONTRAST = [45, 80] as const;
/** Less of the whole rim than this is a buckle, a lace or a stand, and no thing of fibers; a copy shows only so much of that. */
const OF_ALL = [0.085, 0.1] as const, OF_COPY = 0.4;
/** So many times what the open ground has of them, fine changes and ragged ones, is taken from what the rim has. */
const WEAVE = 0.3, AWAY = 1.2;
/** Where so much of the ground just outside of the line is not as it is known, in light or shadow, the line is the better rim. */
const HAZE = [0.05, 0.25] as const;
/** Beside the photo's edge so many cells of open ground have to be seen farther out, or nobody knows what the ground is there. */
const SEEN = [2, 6] as const;
/** What is covered less than this is no fiber. */
const FAINT = 0.05;

/** So many pixels a side as one. */
function smaller(photo: Picture, own: Uint8Array, by: number): readonly [Picture, Uint8Array] {
  if (by === 1) return [photo, own];
  const { data, width: wide } = photo, width = Math.floor(wide / by), height = Math.floor(photo.height / by), out = new Uint8ClampedArray(width * height * 4), cover = new Uint8Array(width * height), many = by * by;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    let r = 0, g = 0, b = 0, is = 0;
    for (let v = y * by; v < (y + 1) * by; v += 1) for (let q = v * wide + x * by, end = q + by; q < end; q += 1) { r += data[q * 4]!; g += data[q * 4 + 1]!; b += data[q * 4 + 2]!; is += own[q]!; }
    out[p * 4] = r / many; out[p * 4 + 1] = g / many; out[p * 4 + 2] = b / many; out[p * 4 + 3] = 255; cover[p] = is / many;
  }
  return [{ width, height, left: 0, top: 0, data: out }, cover];
}
/** Thirds of a pixel to the nearest marked one. */
function apart(is: (p: number) => boolean, w: number, h: number): Uint16Array {
  const far = new Uint16Array(w * h);
  for (let y = 0, p = 0; y < h; y += 1) for (let x = 0; x < w; x += 1, p += 1) {
    if (is(p)) continue;
    let least = 65_000;
    if (x) least = Math.min(least, far[p - 1]! + 3);
    if (y) { least = Math.min(least, far[p - w]! + 3); if (x) least = Math.min(least, far[p - w - 1]! + 4); if (x < w - 1) least = Math.min(least, far[p - w + 1]! + 4); }
    far[p] = least;
  }
  for (let y = h - 1, p = w * h - 1; y >= 0; y -= 1) for (let x = w - 1; x >= 0; x -= 1, p -= 1) {
    let least = far[p]!;
    if (!least) continue;
    if (x < w - 1) least = Math.min(least, far[p + 1]! + 3);
    if (y < h - 1) { least = Math.min(least, far[p + w]! + 3); if (x < w - 1) least = Math.min(least, far[p + w + 1]! + 4); if (x) least = Math.min(least, far[p + w - 1]! + 4); }
    far[p] = least;
  }
  return far;
}
const ramp = (value: number, from: number, to: number): number => { const t = Math.min(1, Math.max(0, (value - from) / (to - from))); return t * t * (3 - 2 * t); };

/** Null where the rim is an even one all around, or the ground is too full of detail to tell. */
export function fiberRim(photo: Picture, own: Uint8Array, isCopy = false): FiberRim | null {
  const { data, height: high, width: wide } = photo, long = Math.max(wide, high), out = Math.ceil(OUT * long), deep = Math.max(IN_LEAST, Math.round(IN * long));
  let left = wide, top = high, right = 0, bottom = 0;
  for (let y = 0, p = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, p += 1) if (own[p]! > 127) { if (x < left) left = x; if (x >= right) right = x + 1; if (y < top) top = y; bottom = y + 1; }
  if (!right) return null;
  // On a very large photo a copy says first whether there are any.
  const less = Math.floor(long / COPY);
  if (less > 1 && !fiberRim(...smaller(photo, own, less), true)) return null;
  const by = Math.max(1, Math.floor(long / GROUND_READ)), rim = looseRim(...smaller(photo, own, by));
  if (!rim) return null;
  const box = { left: Math.max(0, left - out), top: Math.max(0, top - out), right: Math.min(wide, right + out), bottom: Math.min(high, bottom + out) }, w = box.right - box.left, h = box.bottom - box.top, count = w * h, at = (p: number): number => (Math.floor(p / w) + box.top) * wide + p % w + box.left;
  const isIn = (p: number): boolean => own[at(p)]! > 127, toThing = apart(isIn, w, h), toGround = apart((p) => !isIn(p), w, h), ground = groundAt(rim, by);
  // Colors of the thing from right behind its rim, a few for each cell.
  const cell = Math.max(4, Math.round(long / 160)), across = Math.ceil(w / cell), down = Math.ceil(h / cell), palette = new Map<number, number[]>();
  for (let v = 0; v < down; v += 1) for (let u = 0; u < across; u += 1) {
    const all: number[] = [];
    for (let y = v * cell; y < Math.min(h, (v + 1) * cell); y += Math.max(1, cell >> 1)) for (let x = u * cell; x < Math.min(w, (u + 1) * cell); x += Math.max(1, cell >> 1)) { const p = y * w + x, d = toGround[p]! / 3; if (d > deep && d < deep + cell * 1.5 && own[at(p)]! > 250) { const a = at(p) * 4; all.push(data[a]!, data[a + 1]!, data[a + 2]!); } }
    if (all.length) palette.set(v * across + u, all);
  }
  const near = new Map<number, Float32Array>(), around = (c: number): Float32Array => {
    const had = near.get(c);
    if (had) return had;
    const u = c % across, v = (c - u) / across, all: number[] = [];
    for (let far = 0; far <= AROUND && all.length < SAMPLES * 3; far += 1) for (let j = -far; j <= far; j += 1) for (let i = -far; i <= far; i += Math.abs(j) === far ? 1 : Math.max(1, far * 2)) { const one = u + i >= 0 && u + i < across ? palette.get((v + j) * across + u + i) : undefined; if (one) all.push(...one); }
    const made = Float32Array.from(all); near.set(c, made); return made;
  };
  const alpha = new Float32Array(count).fill(-1), color = new Float32Array(count * 3), shade = new Float32Array(count), plain = new Float32Array(count), like = new Float32Array(count), contrast = new Float32Array(count), clear = new Float32Array(count), bare = [0, 0, 0], open: number[] = [];
  for (let p = 0; p < count; p += 1) {
    const inside = toGround[p]! / 3, outside = toThing[p]! / 3, a = at(p), is = own[a]!;
    if (outside > out || (inside > deep && is >= 250) || inside > deep * 6) continue;
    const kept = ground(a % wide, Math.floor(a / wide), bare);
    if (kept <= 0) continue;
    let dr = data[a * 4]! - bare[0]!, dg = data[a * 4 + 1]! - bare[1]!, db = data[a * 4 + 2]! - bare[2]!;
    const off = Math.sqrt(dr * dr + dg * dg + db * db);
    if (off <= GROUND[0] && inside <= deep * 0.5) { alpha[p] = 0; clear[p] = 1; open.push(p); continue; }
    const all = around(Math.floor(Math.floor(p / w) / cell) * across + Math.floor(p % w / cell));
    if (!all.length) continue;
    let sum = 0, weight = 0, r = 0, g = 0, b = 0, differs = 0, unlike = 1e9;
    for (let n = 0; n < all.length; n += 3) {
      const sr = all[n]! - bare[0]!, sg = all[n + 1]! - bare[1]!, sb = all[n + 2]! - bare[2]!, size = sr * sr + sg * sg + sb * sb;
      if (size < 400) continue;
      const share = Math.min(1.15, Math.max(0, (dr * sr + dg * sg + db * sb) / size)), r1 = dr - share * sr, g1 = dg - share * sg, b1 = db - share * sb, miss = r1 * r1 + g1 * g1 + b1 * b1, aside = 1 + miss * FAR_ASIDE, solid = share < 1 ? share : 1, much = (0.1 + solid * solid) / (aside * aside);
      if (miss < unlike) unlike = miss;
      sum += share * much; weight += much; differs += Math.sqrt(size) * much; r += all[n]! * much; g += all[n + 1]! * much; b += all[n + 2]! * much;
    }
    if (weight < 1e-6) continue;
    let share = Math.min(1, sum / weight) * ramp(off, GROUND[0], GROUND[1]);
    // No color is darker than black or lighter than white: so much of the pixel is fiber at least.
    for (const [d, g0] of [[dr, bare[0]!], [dg, bare[1]!], [db, bare[2]!]] as const) if (off > GROUND[1] * 2) share = Math.max(share, d > 0 ? d / Math.max(60, 255 - g0) : -d / Math.max(60, g0));
    // What the thing has no color for is something of the ground.
    like[p] = outside > 1 ? 1 - ramp(Math.sqrt(unlike), UNLIKE[0], UNLIKE[1]) : 1;
    share = Math.max(Math.min(1, share), ramp(inside, deep * 0.5, deep));
    // A shadow is the ground itself, darker: that color says nothing of a fiber.
    const own2 = bare[0]! ** 2 + bare[1]! ** 2 + bare[2]! ** 2, k = 1 + (dr * bare[0]! + dg * bare[1]! + db * bare[2]!) / Math.max(1, own2);
    plain[p] = 1 - ramp(Math.sqrt((dr - (k - 1) * bare[0]!) ** 2 + (dg - (k - 1) * bare[1]!) ** 2 + (db - (k - 1) * bare[2]!) ** 2) / Math.max(8, off), 0.15, 0.4); shade[p] = k < 1 ? plain[p]! : 0;
    contrast[p] = differs / weight; clear[p] = ramp(contrast[p]!, CONTRAST[0], CONTRAST[1]); alpha[p] = share; open.push(p);
    const trust = ramp(share, 0.15, 0.6), one = Math.max(0.1, share);
    dr = bare[0]! + dr / one; dg = bare[1]! + dg / one; db = bare[2]! + db / one;
    color[p * 3] = dr * trust + r / weight * (1 - trust); color[p * 3 + 1] = dg * trust + g / weight * (1 - trust); color[p * 3 + 2] = db * trust + b / weight * (1 - trust);
  }
  if (!open.length) return null;
  // What is wider than a fiber: the thing itself, its shadow, and light that the ground was not known to have.
  const start = 1.5 + long / 1500, body = opened(Float32Array.from(alpha, (one, p) => (one >= 0 ? one : isIn(p) ? 1 : 0)), w, h, deep), much = fibersIn({ body, like, plain, contrast, deep, shade, clear, data, at, toGround, alpha, open, toThing, w, h, cell, from: start, to: start + deep * 0.6 + 1, least: isCopy ? OF_COPY : 1 }), cover = own.slice(), colors = new Uint8ClampedArray(own.length * 4);
  if (!much) return null;
  for (const p of open) { const d = toThing[p]! / 3, is = body[p]!, as = shade[p]!; if (d > 0) alpha[p] = like[p]! * Math.min(1, Math.max(0, alpha[p]! - is) * (1 - as * (1 - ramp(alpha[p]!, 0.08, 0.35))) + is * (as * ramp(is, 0.25, 0.6) * (1 - ramp(d, 1, deep)) + (1 - as) * ramp(is, 0.12, 0.4) * (1 - ramp(d, deep, deep * 2.5)))); }
  let changed = 0;
  const hangs = hanging(alpha, isIn, w, h);
  for (const p of open) {
    const a = at(p), c = between(much, across, down, ((p % w) + 0.5) / cell - 0.5, (Math.floor(p / w) + 0.5) / cell - 0.5) * clear[p]!;
    if (c <= 0) continue;
    const now = !hangs[p] || alpha[p]! < FAINT ? 0 : alpha[p]!, share = own[a]! / 255 * (1 - c) + now * c;
    cover[a] = Math.round(share * 255); colors[a * 4] = color[p * 3]!; colors[a * 4 + 1] = color[p * 3 + 1]!; colors[a * 4 + 2] = color[p * 3 + 2]!; colors[a * 4 + 3] = Math.round(c * 255); changed += 1;
  }
  return changed ? { cover, colors } : null;
}

/** The ground at a place of the photo, between the cells; the answer is how far it can be told there. */
function groundAt({ cell: each, ground, height, kept, width }: LooseRim, by: number): (x: number, y: number, into: number[]) => number {
  const cell = each * by;
  return (x, y, into) => {
    const u = Math.min(width - 1, Math.max(0, (x + 0.5) / cell - 0.5)), v = Math.min(height - 1, Math.max(0, (y + 0.5) / cell - 0.5)), i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j;
    let sum = 0, is = 0; into[0] = 0; into[1] = 0; into[2] = 0;
    for (const [q, much] of [[j * width + i, (1 - s) * (1 - t)], [j * width + Math.min(width - 1, i + 1), s * (1 - t)], [Math.min(height - 1, j + 1) * width + i, (1 - s) * t], [Math.min(height - 1, j + 1) * width + Math.min(width - 1, i + 1), s * t]] as const) { if (ground[q * 3]! < 0 || !much) continue; sum += much; is += kept[q]! * much; for (let c = 0; c < 3; c += 1) into[c]! += ground[q * 3 + c]! * much; }
    if (sum <= 0) return 0;
    for (let c = 0; c < 3; c += 1) into[c]! /= sum;
    return is;
  };
}
/** Without all that is narrower than twice `by`. */
function opened(of: Float32Array, w: number, h: number, by: number): Float32Array {
  let now = of;
  for (const isLeast of [true, false]) for (const isRow of [true, false]) {
    const next = new Float32Array(now.length), stride = isRow ? 1 : w, many = isRow ? w : h, lines = isRow ? h : w, line = new Float32Array(many + by * 2 * 2 + 2), run = by * 2 + 1, before = new Float32Array(line.length), after = new Float32Array(line.length), sign = isLeast ? 1 : -1;
    for (let n = 0; n < lines; n += 1) {
      const from = n * (isRow ? w : 1), long = many + by * 2;
      for (let i = 0; i < long; i += 1) line[i] = sign * now[from + Math.min(many - 1, Math.max(0, i - by)) * stride]!;
      for (let i = 0; i < long; i += 1) before[i] = i % run === 0 ? line[i]! : Math.min(before[i - 1]!, line[i]!);
      for (let i = long - 1; i >= 0; i -= 1) after[i] = i === long - 1 || i % run === run - 1 ? line[i]! : Math.min(after[i + 1]!, line[i]!);
      for (let i = 0; i < many; i += 1) next[from + i * stride] = sign * Math.min(after[i]!, before[i + by * 2]!);
    }
    now = next;
  }
  return now;
}
function between(of: Float32Array, across: number, down: number, u: number, v: number): number {
  const i = Math.max(0, Math.floor(u)), j = Math.max(0, Math.floor(v)), r = Math.min(across - 1, i + 1), b = Math.min(down - 1, j + 1), s = Math.max(0, u - i), t = Math.max(0, v - j);
  return (of[j * across + i]! * (1 - s) + of[j * across + r]! * s) * (1 - t) + (of[b * across + i]! * (1 - s) + of[b * across + r]! * s) * t;
}
/** For each cell, 0 to 1: how far its rim is one of fibers. */
function fibersIn({ alpha, at, body, like, plain, contrast, deep, shade, cell, clear, data, from, h, least, open, to, toGround, toThing, w }: { readonly body: Float32Array; readonly like: Float32Array; readonly plain: Float32Array; readonly contrast: Float32Array; readonly deep: number; readonly shade: Float32Array; readonly clear: Float32Array; readonly data: Uint8ClampedArray; readonly at: (p: number) => number; readonly toGround: Uint16Array; readonly alpha: Float32Array; readonly open: readonly number[]; readonly toThing: Uint16Array; readonly w: number; readonly h: number; readonly cell: number; readonly from: number; readonly to: number; readonly least: number }): Float32Array | null {
  const across = Math.ceil(w / cell), down = Math.ceil(h / cell), sums = new Float32Array(across * down), all = new Float32Array(across * down), outer = new Float32Array(across * down), outers = new Float32Array(across * down), haze = new Float32Array(across * down), hazes = new Float32Array(across * down);
  const wide = h > 1 ? at(w) - at(0) : 0;
  for (const p of open) { const d = toThing[p]! / 3; if (d >= deep && d <= deep * 2.5) { const c = Math.floor(Math.floor(p / w) / cell) * across + Math.floor(p % w / cell); hazes[c]! += 1; if (body[p]! > 0.08) haze[c]! += Math.max(plain[p]!, 1 - like[p]!); } const isFar = d > to + cell && d < to + cell * 4; if (!isFar && (d < from || d > to)) continue; const c = Math.floor(Math.floor(p / w) / cell) * across + Math.floor(p % w / cell); const x = p % w; if (!x || x === w - 1 || p < w || p + w >= alpha.length) continue;
    // Along the rim, not away from it.
    const get = (q: number): number => Math.max(0, alpha[q]! - body[q]! * shade[q]!), gx = get(p + 1) - get(p - 1), gy = get(p + w) - get(p - w), dx = toThing[p + 1]! - toThing[p - 1]!, dy = toThing[p + w]! - toThing[p - w]!, size = Math.sqrt(dx * dx + dy * dy) || 1; const a = at(p); let seen = 0;
    for (let k = 0; k < 3; k += 1) seen += Math.abs((data[a * 4 + 4 + k]! - data[a * 4 - 4 + k]!) * dy - (data[(a + wide) * 4 + k]! - data[(a - wide) * 4 + k]!) * dx);
    const much = Math.min(Math.abs(gx * dy - gy * dx), seen / Math.max(40, contrast[p]!)) / size / 2 * clear[p]!; if (isFar) { outers[c]! += 1; outer[c]! += much; } else { all[c]! += 1; sums[c]! += much; } }
  // What it is made of, right behind its rim: fibers there, too, as fine changes of light. What the ground has of them does not count.
  const inner = new Float32Array(sums.length), inners = new Float32Array(sums.length), grain = new Float32Array(sums.length), grains = new Float32Array(sums.length), light = (a: number): number => data[a * 4]! * 0.3 + data[a * 4 + 1]! * 0.59 + data[a * 4 + 2]! * 0.11;
  for (let p = w; p < toGround.length - w; p += 1) {
    const d = toGround[p]! / 3, away = toThing[p]! / 3, isGround = away > to + cell && away < to + cell * 4;
    if ((!isGround && (d < to || d > to + cell * 2)) || !(p % w) || p % w === w - 1) continue;
    const a = at(p), c = Math.floor(Math.floor(p / w) / cell) * across + Math.floor(p % w / cell), fine = Math.min(10, Math.abs(4 * light(a) - light(a - 1) - light(a + 1) - light(a - wide) - light(a + wide)) / 4);
    if (isGround) { grains[c]! += 1; grain[c]! += fine; } else { inners[c]! += 1; inner[c]! += fine; }
  }
  const made = new Float32Array(sums.length), sure = new Float32Array(sums.length), seenAt = new Float32Array(sums.length).fill(1), reach = 3, isAtEdge = (u: number, v: number): boolean => at(0) % wide + (u - reach) * cell < 0 || at(0) % wide + (u + reach + 1) * cell > wide || at(0) + (v - reach) * cell * wide < 0 || at(0) + (v + reach + 1) * cell * wide > data.length / 4;
  for (let c = 0; c < made.length; c += 1) {
    const u = c % across, v = (c - u) / across;
    let sum = 0, many = 0, fine = 0, fines = 0, off = 0, offs = 0, weave = 0, weaves = 0, dim = 0, dims = 0;
    for (let j = Math.max(0, v - reach); j <= Math.min(down - 1, v + reach); j += 1) for (let i = Math.max(0, u - reach); i <= Math.min(across - 1, u + reach); i += 1) { const q = j * across + i; sum += sums[q]!; many += all[q]!; fine += inner[q]!; fines += inners[q]!; off += outer[q]!; offs += outers[q]!; dim += haze[q]!; dims += hazes[q]!; weave += grain[q]!; weaves += grains[q]!; }
    if (many <= cell || !fines) continue;
    const ragged = Math.max(0, sum / many - (offs ? off / offs * AWAY : 0)), own = fine / fines, less = weaves ? weave / weaves * WEAVE : 0;
    if (isAtEdge(u, v)) seenAt[c] = ramp(offs / cell / cell, SEEN[0], SEEN[1]);
    made[c] = ramp(ragged * Math.min(1, own / 5), RAGGED[0], RAGGED[1]) * (1 - ramp(dims ? dim / dims : 0, HAZE[0], HAZE[1])); sure[c] = ramp(ragged * Math.min(1, Math.max(0, own - less) / 5), RAGGED[0], RAGGED[1]);
  }
  // A rim of fibers goes on; one spot is a buckle, a seam or a corner.
  const run = 8, running = (of: Float32Array): Float32Array => of.map((one, c) => {
    const u = c % across, v = (c - u) / across;
    let is = 0, many = 0;
    for (let j = Math.max(0, v - run); j <= Math.min(down - 1, v + run); j += 1) for (let i = Math.max(0, u - run); i <= Math.min(across - 1, u + run); i += 1) if (all[j * across + i]) { many += 1; is += of[j * across + i]!; }
    const mean = is / Math.max(1, many);
    return ramp(Math.max(one, mean) * ramp(mean, 0.15, 0.45), 0.2, 0.7);
  }), told = running(sure);
  let sum = 0, many = 0;
  for (let c = 0; c < told.length; c += 1) if (all[c]) { many += 1; sum += told[c]!; }
  const share = ramp(sum / Math.max(1, many), OF_ALL[0] * least, OF_ALL[1] * least);
  return share ? running(made).map((one, c) => one * share * seenAt[c]!) : null;
}
/** What hangs together with the thing. */
function hanging(alpha: Float32Array, isIn: (p: number) => boolean, w: number, h: number): Uint8Array {
  const is = new Uint8Array(alpha.length), queue: number[] = [];
  for (let p = 0; p < is.length; p += 1) if (isIn(p)) is[p] = 1;
  for (let p = 0; p < is.length; p += 1) if (is[p] && ((p % w && !is[p - 1]) || (p % w < w - 1 && !is[p + 1]) || (p >= w && !is[p - w]) || (p + w < is.length && !is[p + w]))) queue.push(p);
  for (let p = queue.pop(); p !== undefined; p = queue.pop()) { const x = p % w, y = (p - x) / w; for (let v = Math.max(0, y - 1); v <= Math.min(h - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(w - 1, x + 1); u += 1) { const q = v * w + u; if (!is[q] && alpha[q]! >= FAINT * 1.6) { is[q] = 2; queue.push(q); } } }
  return is;
}

/** What was made soft of a photo, by that photo's pixels: made soft a second time, a rim would creep outward. */
const madeSoft = new WeakMap<Uint8ClampedArray, readonly Picture[]>();
const REMEMBERED = 4, SAME = 0.9;
/** The thing already made soft that has for the most part the soft pixels of this cover. */
function softAlready(photo: Picture, own: Uint8Array): Picture | undefined {
  return madeSoft.get(photo.data)?.find(({ data, height, left, top, width }) => {
    let many = 0, same = 0;
    for (let p = 0; p < own.length; p += 1) {
      const is = own[p]!;
      if (is < 12 || is > 243) continue;
      const x = p % photo.width - left, y = Math.floor(p / photo.width) - top;
      many += 1; if (x >= 0 && y >= 0 && x < width && y < height && Math.abs(data[(y * width + x) * 4 + 3]! - is) < 3) same += 1;
    }
    return many > 0 && same > many * SAME;
  });
}

/** The thing with its fibers, in a frame that holds them; the same thing where its rim is an even one. `own`: its cover, as large as the photo. */
export function withFibers<Thing extends Named>(photo: Picture, thing: Thing, own: Uint8Array): Thing {
  if (hasClear(photo)) return thing;
  const had = softAlready(photo, own);
  if (had) {
    // Its colors were found with its hairs, and cannot be told as well from the cover alone.
    const data = thing.data.slice(), dx = thing.left - (photo.left || 0) - had.left, dy = thing.top - (photo.top || 0) - had.top;
    for (let y = Math.max(0, -dy); y < Math.min(thing.height, had.height - dy); y += 1) for (let x = Math.max(0, -dx); x < Math.min(thing.width, had.width - dx); x += 1) { const to = (y * thing.width + x) * 4, from = ((y + dy) * had.width + x + dx) * 4; if (data[to + 3] && Math.abs(data[to + 3]! - had.data[from + 3]!) < 3) for (let c = 0; c < 3; c += 1) data[to + c] = had.data[from + c]!; }
    return { ...thing, data };
  }
  const found = fiberRim(photo, own);
  if (!found) return thing;
  const { colors, cover } = found, { height: high, width: wide } = photo, x0 = Math.round(thing.left - (photo.left || 0)), y0 = Math.round(thing.top - (photo.top || 0));
  let left = Math.max(0, x0), top = Math.max(0, y0), right = Math.min(wide, x0 + thing.width), bottom = Math.min(high, y0 + thing.height);
  for (let y = 0, p = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, p += 1) if (cover[p]) { if (x < left) left = x; if (x >= right) right = x + 1; if (y < top) top = y; if (y >= bottom) bottom = y + 1; }
  const width = right - left, height = bottom - top, data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0, to = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, to += 4) {
    const p = (y + top) * wide + x + left, u = x + left - x0, v = y + top - y0, from = u >= 0 && v >= 0 && u < thing.width && v < thing.height ? (v * thing.width + u) * 4 : -1, much = from >= 0 && thing.data[from + 3] ? colors[p * 4 + 3]! / 255 : 1;
    for (let c = 0; c < 3; c += 1) data[to + c] = colors[p * 4 + c]! * much + (much < 1 ? thing.data[from + c]! * (1 - much) : 0);
    data[to + 3] = cover[p]!;
  }
  madeSoft.set(photo.data, [{ data, width, height, left, top }, ...madeSoft.get(photo.data) ?? []].slice(0, REMEMBERED));
  return { ...thing, width, height, left: left + (photo.left || 0), top: top + (photo.top || 0), data };
}
