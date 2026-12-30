/**
 * What lies across a door seam, a rail or a shelf's edge is taken away, and the lines under it run on ruler-straight: the
 * cross-section just before it and just behind it, laid from one to the other. Only where both sides and all that lies
 * around the hole agree; else null.
 */
import { blank, boxOf, wider, within } from '@/lib/automation/askChain/picture';
import type { Pixels, Size } from '@/lib/automation/askChain/types';
import { away } from '@/lib/automation/imagine/plane';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

import { grainOf } from './grain';

/** All lengths were found on pictures with a long side of about this many pixels, and grow with the photo. */
const EDGE = 1024;
export const unitOf = ({ height, width }: Size): number => Math.max(1, Math.max(width, height) / EDGE);

/** In units: the longest way that is bridged; how far from the hole the middle of a flank lies, and how far the flank reaches from there; how far the lines may be off behind the hole; how far around it the direction is read. */
const MOST_SPAN = 144, FLANK = 5, HALF = 3, REACH = 3, AROUND = 9;
/** Of the light across the lines: the worst step along them, as a share of an amplitude (so squared), and what the rows of a flank may differ from their median. One corner in one row must fail, so the first is no mean. */
const ALONG = 0.35 ** 2, UNSTABLE = 0.45;
/** How alike both cross-sections must be: their light, its slopes, and what is left over. */
const LIKE = 0.88, LIKE_SLOPES = 0.72, LEFT_OVER = 0.55;
/** Stripes closer than twice the reach could be joined to the wrong neighbor: so little left over at a lag is a repeat, unless half the lag fits, too: that is a slow slope. */
const REPEATS = 0.08, NO_REPEAT = 0.5;
/** In steps of 255: a flank without lines, how far two of those may differ, and what beside the hole is another thing. */
const FLAT = 10, SAME_TONE = 16, OTHER = 24;
/** More than this beside the hole, in square units, that the lines do not foretell: another line ends in it, or it was cut too close. */
const MOST_OTHER = 1.5;

interface Flank { readonly profile: Float64Array; readonly isLined: boolean; readonly isFlat: boolean }
interface Line { readonly tx: number; readonly ty: number; readonly first: number; readonly count: number }
/** To be laid over the photo; clear where the photo stays, not premultiplied. */
export interface Patch { readonly left: number; readonly top: number; readonly pixels: Pixels }

/** Linear light between four pixels; false where one of them is in the hole, clear or outside. */
function sample({ data, height, width }: Pixels, hole: Uint8Array, x: number, y: number, out: Float64Array, at: number): boolean {
  const left = Math.floor(x), top = Math.floor(y), fx = x - left, fy = y - top;
  if (left < 0 || top < 0 || left + 1 >= width || top + 1 >= height) return false;
  const p = top * width + left, q = p + width;
  if (hole[p] || hole[p + 1] || hole[q] || hole[q + 1] || data[p * 4 + 3] !== 255 || data[p * 4 + 7] !== 255 || data[q * 4 + 3] !== 255 || data[q * 4 + 7] !== 255) return false;
  for (let c = 0; c < 3; c += 1) {
    const high = SRGB8_TO_LINEAR[data[p * 4 + c]!]! * (1 - fx) + SRGB8_TO_LINEAR[data[p * 4 + 4 + c]!]! * fx, low = SRGB8_TO_LINEAR[data[q * 4 + c]!]! * (1 - fx) + SRGB8_TO_LINEAR[data[q * 4 + 4 + c]!]! * fx;
    out[at + c] = high * (1 - fy) + low * fy;
  }
  return true;
}

function flankAt(photo: Pixels, hole: Uint8Array, { count, first, tx, ty }: Line, middle: number, unit: number, grain: number): Flank | null {
  const half = Math.round(HALF * unit), rows = half * 2 + 1, lag = Math.round(unit), stride = count * 3, all = new Float64Array(stride * rows), profile = new Float64Array(stride), values = new Float64Array(rows), along = new Float64Array(rows - lag);
  for (let row = 0; row < rows; row += 1) for (let n = 0; n < count; n += 1) {
    const u = middle + row - half, v = first + n;
    if (!sample(photo, hole, tx * u - ty * v, ty * u + tx * v, all, row * stride + n * 3)) return null;
  }
  let across = 0, apart = 0, contrast = 0;
  const low = [1, 1, 1], high = [0, 0, 0];
  for (let i = 0; i < stride; i += 1) {
    for (let row = 0; row < rows; row += 1) values[row] = all[row * stride + i]!;
    values.sort();
    const middleOne = values[half]!, c = i % 3;
    profile[i] = middleOne;
    low[c] = Math.min(low[c]!, middleOne);
    high[c] = Math.max(high[c]!, middleOne);
    for (let row = 0; row < rows; row += 1) {
      const at = row * stride + i;
      apart += (all[at]! - middleOne) ** 2;
      if (row >= lag) along[row - lag]! += (all[at]! - all[at - lag * stride]!) ** 2;
      if (i >= lag * 3) across += (all[at]! - all[at - lag * 3]!) ** 2;
    }
    if (i >= lag * 3) contrast += (middleOne - profile[i - lag * 3]!) ** 2;
  }
  return {
    profile, isFlat: low.every((value, c) => encodeLinear(high[c]!) - encodeLinear(value) <= FLAT + grain * 2),
    isLined: contrast > 0 && Math.max(...along) * rows <= across * ALONG && apart <= UNSTABLE * rows * contrast,
  };
}

function valueAt(profile: Float64Array, index: number, c: number): number {
  const n = Math.max(0, Math.min(profile.length / 3 - 2, Math.floor(index))), by = Math.max(0, Math.min(1, index - n));
  return profile[n * 3 + c]! * (1 - by) + profile[n * 3 + 3 + c]! * by;
}

function isRepeating(profile: Float64Array, unit: number): boolean {
  const unlike = (lag: number): number => {
    let off = 0, all = 0;
    for (let i = 3; i + lag * 3 < profile.length; i += 1) { const a = profile[i]! - profile[i - 3]!, b = profile[i + lag * 3]! - profile[i + lag * 3 - 3]!; off += (a - b) ** 2; all += a * a + b * b; }
    return all > 0 ? off / all : 1;
  };
  for (let lag = Math.round(unit * 2); lag <= unit * REACH * 2; lag += 1) if (unlike(lag) <= REPEATS && unlike(Math.round(lag / 2)) > NO_REPEAT) return true;
  return false;
}

/** How well `right`, moved by `shift`, is `left`; null when it is another thing. */
function fitOf(left: Float64Array, right: Float64Array, shift: number, room: number): number | null {
  const last = left.length / 3 - room, count = last - room;
  let both = 0, one = 0, other = 0, slopes = 0, slopesA = 0, slopesB = 0, off = 0;
  for (let c = 0; c < 3; c += 1) {
    let sa = 0, sb = 0, aa = 0, bb = 0, ab = 0, a0 = left[(room - 1) * 3 + c]!, b0 = valueAt(right, room - 1 + shift, c);
    for (let n = room; n < last; n += 1) {
      const a = left[n * 3 + c]!, b = valueAt(right, n + shift, c), da = a - a0, db = b - b0;
      sa += a; sb += b; aa += a * a; bb += b * b; ab += a * b;
      slopes += da * db; slopesA += da * da; slopesB += db * db; off += (a - b) ** 2;
      a0 = a; b0 = b;
    }
    both += ab - sa * sb / count; one += aa - sa * sa / count; other += bb - sb * sb / count;
  }
  const like = both / Math.sqrt(one * other), likeSlopes = slopes / Math.sqrt(slopesA * slopesB), rest = off / Math.max(one, other);
  return like >= LIKE && likeSlopes >= LIKE_SLOPES && rest <= LEFT_OVER ? like + likeSlopes - rest : null;
}

/** By how many pixels the lines lie elsewhere behind the hole; null when they are not the same lines. */
function shiftOf(left: Flank, right: Flank, unit: number, grain: number): number | null {
  if (left.isLined && right.isLined && !isRepeating(left.profile, unit) && !isRepeating(right.profile, unit)) {
    const reach = REACH * unit, step = Math.min(unit / 4, 0.5);
    let best = -Infinity, at: number | null = null;
    for (let n = -Math.floor(reach / step); n * step <= reach; n += 1) { const fit = fitOf(left.profile, right.profile, n * step, Math.ceil(reach)); if (fit !== null && fit > best) { best = fit; at = n * step; } }
    if (at !== null) return at;
  }
  const isAlike = left.isFlat && right.isFlat && left.profile.every((value, i) => Math.abs(encodeLinear(value) - encodeLinear(right.profile[i]!)) <= SAME_TONE + grain * 2);
  return isAlike ? 0 : null;
}

/** The same from the same place each time: a bell of three dice, one sigma wide. */
function bell(p: number): number {
  let sum = -1.5;
  for (let n = 0; n < 3; n += 1) { let h = Math.imul((p * 3 + n) ^ 0x9e3779b9, 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); sum += ((h ^ (h >>> 16)) >>> 0) / 2 ** 32; }
  return sum * 2;
}

/** `hole`, as large as the photo: not 0 where something goes, with its soft rim and its shadow. */
export function runOn(photo: Pixels, hole: Uint8Array): Patch | null {
  const box = boxOf(hole, photo.width, 1), unit = unitOf(photo), { data, width } = photo;
  if (!box || Math.max(box.right - box.left, box.bottom - box.top) > MOST_SPAN * unit) return null;
  const area = within(wider(box, Math.ceil((AROUND + 1) * unit)), photo), wide = area.right - area.left, high = area.bottom - area.top, inPhoto = (p: number): number => (Math.floor(p / wide) + area.top) * width + p % wide + area.left;
  const far = away((p) => hole[inPhoto(p)]! > 0, wide, high, (AROUND + 1) * unit);

  let xx = 0, yy = 0, xy = 0;
  for (let y = 1; y < high - 1; y += 1) for (let x = 1; x < wide - 1; x += 1) {
    const p = y * wide + x;
    if (far[p]! <= unit || far[p]! > AROUND * unit) continue;
    const at = inPhoto(p) * 4, row = width * 4;
    if ([at, at - 4, at + 4, at - row, at + row].some((q) => data[q + 3] !== 255)) continue;
    for (let c = at; c < at + 3; c += 1) { const dx = data[c + 4]! - data[c - 4]!, dy = data[c + row]! - data[c - row]!; xx += dx * dx; yy += dy * dy; xy += dx * dy; }
  }
  const angle = Math.atan2(2 * xy, xx - yy) / 2 + Math.PI / 2, tx = Math.cos(angle), ty = Math.sin(angle);
  let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
  far.forEach((by, p) => {
    if (by) return;
    const x = p % wide + area.left, y = Math.floor(p / wide) + area.top, u = tx * x + ty * y, v = tx * y - ty * x;
    minU = Math.min(minU, u); maxU = Math.max(maxU, u); minV = Math.min(minV, v); maxV = Math.max(maxV, v);
  });
  if (Math.max(maxU - minU, maxV - minV) > MOST_SPAN * unit) return null;

  const room = Math.ceil((REACH + 1) * unit), first = Math.floor(minV) - room, line: Line = { tx, ty, first, count: Math.ceil(maxV) + room - first + 1 }, from = minU - FLANK * unit, to = maxU + FLANK * unit, grain = grainOf(photo, wider(box, Math.round(16 * unit))) ?? 0;
  const left = flankAt(photo, hole, line, from, unit, grain), right = left && flankAt(photo, hole, line, to, unit, grain), shift = left && right && shiftOf(left, right, unit, grain);
  if (!left || !right || shift === null) return null;
  const colorAt = (u: number, v: number, c: number): number => { const t = Math.max(0, Math.min(1, (u - from) / (to - from))), at = v - first - t * shift; return encodeLinear(valueAt(left.profile, at, c) * (1 - t) + valueAt(right.profile, at + shift, c) * t); };

  // What lies right beside the hole must be what the lines foretell, a unit up or down: it shows a post that meets the rail, a crossing, a curve.
  const near = Math.round(unit), allowed = Math.max(OTHER, grain * 4), out = blank(wide, high);
  let other = 0;
  for (let p = 0; p < far.length; p += 1) {
    const by = far[p]!, at = inPhoto(p), x = p % wide + area.left, y = Math.floor(p / wide) + area.top, u = tx * x + ty * y, v = tx * y - ty * x;
    if (by > unit && by <= 3 * unit) {
      let isOther = data[at * 4 + 3] !== 255;
      for (let c = 0; c < 3 && !isOther; c += 1) {
        let least = 255, most = 0;
        for (let n = -near; n <= near; n += 1) { const one = colorAt(u, v + n, c); least = Math.min(least, one); most = Math.max(most, one); }
        isOther = data[at * 4 + c]! < least - allowed || data[at * 4 + c]! > most + allowed;
      }
      if (isOther) other += 1;
      if (other > MOST_OTHER * unit * unit) return null;
    }
    if (by >= 2 * unit || data[at * 4 + 3] !== 255) continue;
    const speck = grain * bell(at);
    for (let c = 0; c < 3; c += 1) out.data[p * 4 + c] = colorAt(u, v, c) + speck;
    out.data[p * 4 + 3] = 255 * (1 - by / (2 * unit));
  }
  return { left: area.left, top: area.top, pixels: out };
}

/** What counts as a slope, in steps over two pixels; so many of them say something; so much of them may be missing, and so far may the color be off. */
const SLOPE = 10, ENOUGH = 24, MISSING = 0.5, COLOR = 6;
/** Whether somebody else's filling of the same hole bent or broke the lines. `made` is as large as the photo. */
export function isLineLost(made: Pixels, { left, pixels: { data, height, width }, top }: Patch): boolean {
  let all = 0, missing = 0, off = 0, count = 0;
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) for (const [own, theirs] of [[4, 4], [width * 4, made.width * 4]] as const) {
    const at = (y * width + x) * 4, to = ((y + top) * made.width + x + left) * 4;
    if (data[at + 3] !== 255 || data[at - own + 3] !== 255 || data[at + own + 3] !== 255) continue;
    for (let c = 0; c < 3; c += 1) {
      const wanted = data[at + own + c]! - data[at - own + c]!;
      if (Math.abs(wanted) < SLOPE) continue;
      all += Math.abs(wanted); missing += Math.abs(made.data[to + theirs + c]! - made.data[to - theirs + c]! - wanted); off += Math.abs(made.data[to + c]! - data[at + c]!); count += 1;
    }
  }
  return count >= ENOUGH && missing > MISSING * all && off > COLOR * count;
}
