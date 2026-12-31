/**
 * Out of focus, as a lens has it: every spot of light becomes a small disc. What stays sharp gives none of its color to what is soft beside it, so no
 * glow stands around it. Where a thing stands on a floor, the floor is sharp at its foot and gets softer behind it and in front of it.
 */
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';

import { looseRim, type LooseRim } from './looseRim';
import { Mask, maskOf } from './maskOf';
import { checkedPicture, inRange, type Picture } from './pictures';
import { wider } from './shadowOf';
import { grainAt, shownOf } from './shownLight';

export interface BlurHow {
  /** What stays sharp: a thing, a mask, a place or a list of them. */ readonly keep?: unknown;
  /** Only there. */ readonly on?: unknown;
  /** false: the same everywhere, as for things seen from above or in front of a wall; or how soon it is as soft as it gets, 1 as it is by itself, 2 twice as far. */ readonly depth?: boolean | number;
}

/** At 1 the disc is so large, as its radius in shares of the long side. */
const MOST = 0.05;
/** So far behind the foot, in shares of the height of what stays sharp, all is as soft as it gets. */
const REACH = 0.8;
/** A disc is drawn on a copy where its radius is about so many pixels; the next smaller one has half of it, down to the least. */
const DRAWN = 4, LEAST = 1.6;
/** Of the lens and the file: so far beside a sharp thing its color is still in the ground, for each so many pixels of the photo's long side. */
const RIM = 2, EACH = 1000;
/** Steps of 256: a file has no more grain than that. */
const MOST_GRAIN = 4;

/** A find holds a breath of cover far beside its thing; below this it is none. */
const BREATH = 12;

/** With so much loose rim before a ground that is full of detail, as a share of the whole rim, a head of hair does not come out as the photo has it. */
const LOST = 0.3;
export const HAIR_WAY = 'its fine rim, hair, fur or threads, lies before a ground full of detail: the two cannot be told apart there, so the rim may be soft or have a seam. A smooth ground of its own keeps each hair: .ground(\'#e9e6e1\'). Else `imagine`';

/** Red, green, blue in linear light, times how much of the ground is there, and that. */
interface Sums { readonly width: number; readonly height: number; readonly sums: Float32Array }
interface Level extends Sums { readonly radius: number; readonly by: number; /** Its first row lies there in the photo, in its own rows. */ readonly top: number }

/** What is soft, `by` pixels a side to one, from some rows of the photo; for a rough one every so many rows are enough. */
function smaller({ data, height: h, width: w }: Picture, away: Uint8Array | null, by: number, top: number, rows: number, each = 1): Sums {
  const light = LINEAR, width = Math.ceil(w / by), height = Math.min(rows, Math.ceil(h / by) - top), sums = new Float32Array(width * height * 4);
  for (let y = top * by; y < Math.min(h, (top + height) * by); y += each) {
    let to = (Math.floor(y / by) - top) * width * 4, left = by;
    for (let x = 0, p = y * w, at = p * 4; x < w; x += 1, p += 1, at += 4) {
      if ((!away || !away[p]) && data[at + 3]! >= 128) { sums[to]! += light[data[at]!]!; sums[to + 1]! += light[data[at + 1]!]!; sums[to + 2]! += light[data[at + 2]!]!; sums[to + 3]! += 1; }
      left -= 1; if (left === 0) { left = by; to += 4; }
    }
  }
  return { width, height, sums };
}
/** Every cell gets a color, a hidden one that of the ground around it: from the smallest copy up. */
function filled({ height, sums, width }: Sums): Sums {
  const out = new Float32Array(sums.length), isOne = width < 2 && height < 2, w = Math.ceil(width / 2), h = Math.ceil(height / 2), half = new Float32Array(w * h * 4);
  if (!isOne) for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let c = 0; c < 4; c += 1) half[((y >> 1) * w + (x >> 1)) * 4 + c]! += sums[(y * width + x) * 4 + c]! / 4;
  const less = isOne ? null : filled({ width: w, height: h, sums: half }).sums;
  for (let y = 0, at = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, at += 4) {
    const own = sums[at + 3]!, from = ((y >> 1) * w + (x >> 1)) * 4;
    for (let c = 0; c < 3; c += 1) out[at + c] = less ? (sums[at + c]! + less[from + c]! * 0.02) / (own + 0.02) : own ? sums[at + c]! / own : 0.5;
    out[at + 3] = 1;
  }
  return { width, height, sums: out };
}

/** Discs in place of points, for the rows of the photo from `first` to `last`. */
function levelOf(photo: Picture, away: Uint8Array | null, coarse: Sums | null, radius: number, first: number, last: number): Level {
  const by = Math.max(1, Math.round(radius / DRAWN)), q = radius / by, rows = Math.floor(q), top = Math.max(0, Math.floor(first / by) - rows - 1), small = smaller(photo, away, by, top, Math.ceil(last / by) + rows + 2 - top), { height, sums: from, width } = small, sums = new Float32Array(from.length), line = new Float64Array((width + 1) * 4), halves = Array.from({ length: rows * 2 + 1 }, (_, n) => Math.sqrt(Math.max(0, q * q - (n - rows) ** 2)));
  for (let y = 0; y < height; y += 1) {
    const own = y * width * 4;
    for (let n = 0; n < width * 4; n += 1) line[n + 4] = line[n]! + from[own + n]!;
    for (let n = 0; n <= rows * 2; n += 1) {
      const to = y + n - rows;
      if (to < 0 || to >= height) continue;
      const whole = Math.floor(halves[n]!), part = halves[n]! - whole;
      for (let x = 0, at = to * width * 4; x < width; x += 1, at += 4) {
        const l = Math.max(0, x - whole) * 4, r = Math.min(width, x + whole + 1) * 4, before = x > whole ? own + (x - whole - 1) * 4 : -1, after = x + whole + 1 < width ? own + (x + whole + 1) * 4 : -1;
        sums[at]! += line[r]! - line[l]!; sums[at + 1]! += line[r + 1]! - line[l + 1]!; sums[at + 2]! += line[r + 2]! - line[l + 2]!; sums[at + 3]! += line[r + 3]! - line[l + 3]!;
        if (before >= 0) { sums[at]! += part * from[before]!; sums[at + 1]! += part * from[before + 1]!; sums[at + 2]! += part * from[before + 2]!; sums[at + 3]! += part * from[before + 3]!; }
        if (after >= 0) { sums[at]! += part * from[after]!; sums[at + 1]! += part * from[after + 1]!; sums[at + 2]! += part * from[after + 2]!; sums[at + 3]! += part * from[after + 3]!; }
      }
    }
  }
  // Where hardly any ground is known, that of farther around.
  if (coarse) { const little = Math.PI * radius * radius * 0.02; for (let y = 0, at = 0; y < height; y += 1) { const v = Math.min(coarse.height - 1, Math.floor((y + top + 0.5) * by / photo.height * coarse.height)) * coarse.width; for (let x = 0; x < width; x += 1, at += 4) { if (sums[at + 3]! > little * 10) continue; const f = (v + Math.min(coarse.width - 1, Math.floor((x + 0.5) * by / photo.width * coarse.width))) * 4; for (let c = 0; c < 4; c += 1) sums[at + c]! += coarse.sums[f + c]! * little; } } }
  return { radius, by, top, width, height, sums };
}

/** One row of a level in the photo's own pixels: its colors in linear light. */
function rowOf({ by, height, sums, top: first, width }: Level, y: number, across: number, held: Float32Array, into: Float32Array): void {
  const v = Math.min(height - 1, Math.max(0, (y + 0.5) / by - 0.5 - first)), top = Math.floor(v), t = v - top, a = top * width * 4, b = Math.min(height - 1, top + 1) * width * 4;
  for (let x = 0, n = 0; x < width; x += 1, n += 4) { const one = 1 / Math.max(1e-6, sums[a + n + 3]! * (1 - t) + sums[b + n + 3]! * t); for (let c = 0; c < 3; c += 1) held[n + c] = (sums[a + n + c]! * (1 - t) + sums[b + n + c]! * t) * one; }
  for (let x = 0, to = 0, u = 0.5 / by - 0.5; x < across; x += 1, to += 3, u += 1 / by) {
    const v = u < 0 ? 0 : u, left = Math.min(width - 1, v | 0), s = v - left, l = left * 4, r = left + 1 < width ? l + 4 : l;
    into[to] = held[l]! + (held[r]! - held[l]!) * s; into[to + 1] = held[l + 1]! + (held[r + 1]! - held[l + 1]!) * s; into[to + 2] = held[l + 2]! + (held[r + 2]! - held[l + 2]!) * s;
  }
}

/** The grain of the photo in its calm places, in steps of 256: a lens takes the detail, the grain comes after it. */
function grainOf({ data, height, width }: Picture): number {
  const all: number[] = [], step = Math.max(9, Math.floor(Math.sqrt(width * height / 3000)));
  for (let y = 4; y < height - 8; y += step) for (let x = 4; x < width - 8; x += step) {
    let sum = 0;
    for (let v = 0; v < 6; v += 1) for (let u = 0; u < 6; u += 1) { const at = ((y + v) * width + x + u) * 4 + 1; sum += (data[at]! - (data[at - 4]! + data[at + 4]! + data[at - width * 4]! + data[at + width * 4]!) / 4) ** 2; }
    all.push(Math.sqrt(sum / 36 / 1.25));
  }
  return Math.min(MOST_GRAIN, all.sort((a, b) => a - b)[Math.floor(all.length * 0.3)] ?? 0);
}

const marked = (own: Uint8Array): Uint8Array => { const out = new Uint8Array(own.length); for (let p = 0; p < out.length; p += 1) if (own[p]! > BREATH) out[p] = 1; return out; };

/** What gives no color to the soft ground: the thing with its rim, and each of its loose hairs. */
function awayOf(own: Uint8Array, width: number, height: number, rim: number, loose: LooseRim | null): Uint8Array {
  if (!loose) return wider(marked(own), width, height, rim);
  const cellOf = (p: number): number => Math.floor(Math.floor(p / width) / loose.cell) * loose.width + Math.floor((p % width) / loose.cell), is = new Uint8Array(own.length);
  for (let p = 0; p < own.length; p += 1) if (own[p]! > BREATH && (own[p]! > 200 || loose.kept[cellOf(p)]! < 0.5)) is[p] = 1;
  const out = wider(is, width, height, rim);
  for (let p = 0; p < out.length; p += 1) if (loose.isHair[p]) out[p] = 1;
  return out;
}

/** `much`: 0 to 1; 0.2 is a touch, 0.4 a photo with an open lens, 0.8 only colors. */
export function blur<T extends Picture>(photo: T, much: number, how: BlurHow = {}): T & { readonly misfits: readonly string[] } {
  const odd = Object.keys(how).find((name) => !['keep', 'on', 'depth'].includes(name));
  if (odd) throw new Error(`blur(photo, 0.4, {keep, on, depth}) knows no ${odd}.`);
  inRange(much, 0.02, 1, 'blur', '0.2 is a touch, 0.4 a photo with an open lens, 0.8 leaves only colors.');
  const { depth = true, keep, on } = how;
  if (typeof depth !== 'boolean' && !(depth > 0 && depth <= 20)) throw new Error('blur(…, {depth}) takes false, or how far behind the thing it gets as soft as it can: 1 as it is by itself, 2 twice as far.');
  const of = checkedPicture(photo), { data, height, width } = of, long = Math.max(width, height), stays = keep === undefined || keep === null ? null : maskOf(of, keep), thing = stays?.box.right ? stays.cut('what stays', true) : null, own = thing ? stays!.data : null, rim = Math.max(1, RIM * long / EACH), loose = own ? looseRim(of, own) : null, away = thing ? awayOf(own!, width, height, Math.ceil(rim), loose) : null, cover = on === undefined || on === null ? null : on instanceof Mask ? on.data : maskOf(of, on).data;
  if (away && !away.includes(0)) throw new Error('blur(photo, 0.4, {keep}): what is to stay sharp is all of the photo.');
  const most = Math.max(LEAST, much * MOST * long), radii: number[] = [], levels: Level[] = [];
  for (let radius = most; radius >= LEAST; radius /= 2) radii.push(radius);
  // A thing whose foot is outside of the photo, and one that is only marked by a place, tells of no floor.
  const hasFloor = thing !== null && depth !== false && !thing.cutOff?.includes('bottom'), foot = hasFloor ? (thing as { readonly foot?: number }).foot! - (of.top || 0) : 0, reach = hasFloor ? Math.max(1, thing.height * REACH * (depth === true ? 1 : depth)) : 1, least = radii.at(-1)!, radiusAt = (y: number): number => (hasFloor ? most * Math.min(1, Math.abs(y + 0.5 - foot) / reach) : most);
  // Each size of disc only for the rows that have it.
  const cell = Math.max(1, Math.round(long / 160)), coarse = away && filled(smaller(of, away, cell, 0, Math.ceil(height / cell), Math.max(1, cell >> 2)));
  // Between hairs no open ground may be in reach; there it is that of right beside them, and not the mean of the whole wall.
  if (coarse && loose) for (let v = 0; v < coarse.height; v += 1) for (let u = 0; u < coarse.width; u += 1) { const from = (Math.min(loose.height - 1, Math.floor((v + 0.5) * cell / loose.cell)) * loose.width + Math.min(loose.width - 1, Math.floor((u + 0.5) * cell / loose.cell))), to = (v * coarse.width + u) * 4; if (loose.kept[from]! > 0 && loose.ground[from * 3]! >= 0) for (let c = 0; c < 3; c += 1) coarse.sums[to + c] = LINEAR[Math.round(loose.ground[from * 3 + c]!)]!; }
  radii.forEach((radius, n) => { let first = -1, last = 0; for (let y = 0; y < height; y += 1) { const one = radiusAt(y); if (one >= 0.3 && (one > radius || n === 0 || one > (radii[n + 1] ?? 0)) && (n === 0 || one < radii[n - 1]!)) { if (first < 0) first = y; last = y + 1; } } if (first >= 0) levels[n] = levelOf(of, away, coarse, radius, first, last); });
  const shown = shownOf, grained = grainAt, out = new Uint8ClampedArray(data), one = new Float32Array(width * 3), two = new Float32Array(width * 3), held = new Float32Array((width + 1) * 4), grain = Math.max(0.5, grainOf(of)) * 1.2, l = thing ? Math.round(thing.left - (of.left || 0)) : 0, t = thing ? Math.round(thing.top - (of.top || 0)) : 0;
  for (let y = 0; y < height; y += 1) {
    const radius = radiusAt(y);
    if (radius < 0.3) continue;
    // Between two discs, or for the smallest between the photo and that one.
    let n = 0;
    while (n < radii.length - 1 && radii[n + 1]! >= radius) n += 1;
    const next = levels[n + 1], part = radius >= radii[n]! || !next ? 1 : (radius - next.radius) / (radii[n]! - next.radius), much = Math.min(1, radius / least), /** Right beside the thing its own shadow is worth more than a clean ground, as long as there is hardly any softness. */ beside = Math.min(1, radius / (rim * 4));
    rowOf(levels[n]!, y, width, held, one);
    if (part < 1 && next) { rowOf(next, y, width, held, two); for (let x = 0; x < width * 3; x += 1) one[x] = one[x]! * part + two[x]! * (1 - part); }
    const v = loose ? Math.min(loose.height - 1, Math.max(0, (y + 0.5) / loose.cell - 0.5)) : 0, j = Math.floor(v), dv = v - j, below = loose ? Math.min(loose.height - 1, j + 1) * loose.width : 0, above = loose ? j * loose.width : 0;
    for (let x = 0, p = y * width; x < width; x += 1, p += 1) {
      const a = own && own[p]! > BREATH ? (own[p]! - BREATH) / (255 - BREATH) : 0, share = (cover ? cover[p]! / 255 : 1) * much * (away?.[p] ? beside : 1);
      if (a === 1 || share === 0) continue;
      const from = a > 0 ? ((y - t) * thing!.width + x - l) * 4 : 0, more = grained(p) * grain;
      let keeps = 0, i = 0, du = 0, beyond = 0;
      if (loose) { const u = Math.min(loose.width - 1, Math.max(0, (x + 0.5) / loose.cell - 0.5)); i = Math.floor(u); du = u - i; beyond = Math.min(loose.width - 1, i + 1); keeps = (loose.kept[above + i]! * (1 - du) + loose.kept[above + beyond]! * du) * (1 - dv) + (loose.kept[below + i]! * (1 - du) + loose.kept[below + beyond]! * du) * dv; }
      for (let c = 0; c < 3; c += 1) {
        const was = data[p * 4 + c]!, bare = shown(one[x * 3 + c]!), soft = bare + more;
        let now = a > 0 ? thing!.data[from + c]! * a + soft * (1 - a) : soft;
        // The hair stays as it is, and between the hairs the ground goes from its own light to the soft one.
        if (keeps > 0 && loose!.ground[(above + i) * 3]! >= 0 && loose!.ground[(above + beyond) * 3]! >= 0 && loose!.ground[(below + i) * 3]! >= 0 && loose!.ground[(below + beyond) * 3]! >= 0) { const g = loose!.ground, at = (n: number): number => g[n * 3 + c]!, ground = (at(above + i) * (1 - du) + at(above + beyond) * du) * (1 - dv) + (at(below + i) * (1 - du) + at(below + beyond) * du) * dv, /** Cover over a half is more than the haze that a mask lays between hairs. */ hair = Math.min(1, Math.max(0, a * 2 - 1, (Math.abs(was - ground) - 6) / Math.max(24, ground * 0.6))); now += (was + (bare - ground) * (1 - hair) - now) * keeps; }
        out[p * 4 + c] = was + (now - was) * share;
      }
    }
  }
  return { ...photo, data: out, misfits: loose && loose.lost > LOST ? [HAIR_WAY] : [] };
}
