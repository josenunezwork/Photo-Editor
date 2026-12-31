/**
 * The shadow that a thing has in its own photo, taken off its old ground, for a new one. The ground's own light is a smooth field (like.ts); where it is
 * darker than that, softly, without another tint, and beside or below the thing, that is its shadow. Where the ground is not plain, it says why not.
 */
import { stepsTo } from '@/lib/pixelOps/stepsTo';

import type { Shadow } from './castShadow';
import { groundOf } from './like';
import { checkedPicture, type Picture } from './pictures';
import type { Named } from './setting';
import { wider } from './shadowOf';
import { shownOf } from './shownLight';
import { markShadow } from './whole';

/** Cells on the long side. A shadow is soft, and at the foot it has to come close. */
const CELLS = 400;
/** So much of the photo's rim has to be of one ground. */
const EVEN = 0.8;
/** So far beside the thing, in pixels for each 1000 of the long side, its own rim is still in the ground. */
const RIM = 1.5;
/** Darkness as a share of the light one sees: from here on it is a shadow, down to there its soft end is seen, and one that is nowhere deeper than this is none. */
const STARTS = 0.045, STOPS = 0.006, LEAST = 0.05, LEAST_CELLS = 12;
/** Its soft end goes on for so much of the long side past what is surely dark. */
const ENDS = 0.05;
/** So far from its thing, in shares of the long side, hardly any of a shadow is this deep; a leaf or a dark thing is. */
const APART = 0.03, DEEP = 0.6, FEW = 0.02;
/** So many cells to each side the dark line at its foot is evened. */
const ALONG = 3;
/** The grain of the ground, times this, is no shadow. */
const GRAINS = 4;
/** A shadow may have a little of another tint, and more of it the deeper it is. */
const TINT = 0.05, DEEP_TINT = 0.45;
/** It runs out within so many times the thing's long side. */
const REACH = 0.9;
/** One that does not touch its thing lies below it, for so much of it, and gets deeper by no more than this share of its depth from one cell to the next but one: a stain has an edge. */
export const BELOW = 0.7;
const STEEP = 0.3;
/** A faint one, less deep than this, is one only where it lies flat under its thing: over so much of the thing's width, and so many times as wide as it is high. */
const FAINT = 0.1, ACROSS = 0.3, FLAT = 2.5;
/** Such a one is followed out to this share of what surely is dark: most of it lies below that line. */
export const FOLLOWED = 0.4;
interface Ends { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
/** Whether something faint and dark apart from a thing lies as the shadow of a thing in the air does: flat, and below it. */
export const liesFlat = (part: Ends, thing: Ends): boolean => part.top >= (thing.top + thing.bottom) / 2 && part.right - part.left >= (thing.right - thing.left) * ACROSS && part.right - part.left >= (part.bottom - part.top) * FLAT;
/**
 * The shade of a wall or a room behind a person is none of theirs. A shadow on the floor lies low, at the foot, however far to the side it goes; one that runs up
 * along its thing, as from above or on a wall close behind, is deeper toward the thing or deep altogether. So it is the wall's where more than this share of
 * all lies higher than `HIGH` of the thing's height and apart from it, is there `ALIKE` as deep as close by, and nowhere near a real shadow (`WEAK`).
 */
const WALL = 0.1, HIGH = 0.3, ALIKE = 0.78, WEAK = 0.15;
/** So much of what is dark close to the thing may be something else. */
const OTHER = 0.12;
/** So near to the thing, as a share of the reach, another thing counts. */
const CLOSE = 0.3;

const BUSY = 'the ground of this photo is not plain, so its shadow cannot be told apart from it';
const NONE = 'no shadow of it is to be seen in this photo';
const ON_WALL = 'the shade beside it in this photo is that of the wall or the room, and on an even ground it would be a gray smudge';
const BESIDE = 'something else lies right beside it, so its shadow cannot be told apart';

/** All things as one, in the photo's own frame. */
function together({ height, left = 0, top = 0, width }: Picture, things: readonly Named[]): Picture {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const one of things) {
    const l = Math.round(one.left - left), t = Math.round(one.top - top);
    for (let y = Math.max(0, -t); y < Math.min(one.height, height - t); y += 1) for (let x = Math.max(0, -l), from = (y * one.width + x) * 4 + 3, to = ((y + t) * width + x + l) * 4 + 3; x < Math.min(one.width, width - l); x += 1, from += 4, to += 4) if (one.data[from]! > data[to]!) data[to] = one.data[from]!;
  }
  return { width, height, left, top, data };
}

/** The mean over so many cells to each side, each for as much as it counts. */
function meanOver(values: Float32Array, counts: ArrayLike<number>, w: number, h: number, by: number): Float32Array {
  const sums = new Float64Array((w + 1) * (h + 1)), many = new Uint32Array(sums.length), out = new Float32Array(values.length);
  for (let y = 0; y < h; y += 1) for (let x = 0, a = 0, n = 0; x < w; x += 1) { const p = y * w + x, to = (y + 1) * (w + 1) + x + 1; a += values[p]! * counts[p]!; n += counts[p]!; sums[to] = sums[to - w - 1]! + a; many[to] = many[to - w - 1]! + n; }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const l = Math.max(0, x - by), r = Math.min(w, x + by + 1), t = Math.max(0, y - by) * (w + 1), b = Math.min(h, y + by + 1) * (w + 1), n = many[b + r]! - many[b + l]! - many[t + r]! + many[t + l]!;
    out[y * w + x] = n ? (sums[b + r]! - sums[b + l]! - sums[t + r]! + sums[t + l]!) / n : 0;
  }
  return out;
}

export function ownShadow(photo: Picture, things: readonly Named[]): { readonly shadow: Shadow } | { readonly why: string } {
  const { data, height, left = 0, top = 0, width } = checkedPicture(photo), thing = together(photo, things), { even, field } = groundOf(photo, thing);
  if (even < EVEN) return { why: BUSY };
  const long = Math.max(width, height), by = Math.max(1, Math.round(long / CELLS)), w = Math.ceil(width / by), h = Math.ceil(height / by), count = w * h, sums = new Float32Array(count * 3), many = new Uint32Array(count), rim = Math.max(1, Math.round(RIM * long / 1000)), each = by > 4 ? 2 : 1, full = Math.ceil(by / each) ** 2, cover = new Uint8Array(width * height);
  // Of the thing and its rim nothing is read, or a dark edge of it would be the deepest shadow.
  for (let p = 0; p < cover.length; p += 1) if (thing.data[p * 4 + 3]! > 8) cover[p] = 1;
  const near = wider(cover, width, height, rim);
  for (let y = 0; y < height; y += each) { const row = Math.floor(y / by) * w; for (let x = 0, p = y * width; x < width; x += each, p += each) if (!near[p]) { const c = row + Math.floor(x / by); many[c]! += 1; for (let k = 0; k < 3; k += 1) sums[c * 3 + k]! += data[p * 4 + k]!; } }
  const isOpen = Uint8Array.from(many, (one) => Number(one >= Math.max(1, full * 0.3)));
  // As one sees it, not as light: so the layer that is laid over the new ground darkens it.
  const dark = new Float32Array(count), tint = new Float32Array(count);
  for (let c = 0; c < count; c += 1) {
    if (!isOpen[c]) continue;
    const u = (c % w + 0.5) / w, v = (Math.floor(c / w) + 0.5) / h, share = [0, 1, 2].map((k) => Math.max(0.5, sums[c * 3 + k]! / many[c]!) / Math.max(1, shownOf(field.at(u, v, k))));
    dark[c] = 1 - share[0]! * 0.2126 - share[1]! * 0.7152 - share[2]! * 0.0722; tint[c] = Math.hypot(share[0]! - share[1]!, share[2]! - share[1]!);
  }
  return shadowIn({ dark, tint, isOpen, many, by, w, h, thing, left, top });
}
interface Read { readonly dark: Float32Array; readonly tint: Float32Array; readonly isOpen: Uint8Array; /** So many pixels were read in each cell. */ readonly many: Uint32Array; readonly by: number; readonly w: number; readonly h: number; readonly thing: Picture; readonly left: number; readonly top: number }
function shadowIn({ by, dark: raw, h, isOpen, left, many, thing, tint, top, w }: Read): { readonly shadow: Shadow } | { readonly why: string } {
  const count = w * h, dark = raw.slice();
  // A wall that gets darker toward the floor is so from side to side, a shadow is not: what both ends of a row have is the ground's own.
  const ends = Math.max(2, Math.round(w * 0.03)), rows = new Float32Array(h);
  for (let y = 0; y < h; y += 1) { const both = [0, w - ends].map((x) => { let sum = 0; for (let n = 0; n < ends; n += 1) { if (!isOpen[y * w + x + n]) return null; sum += dark[y * w + x + n]!; } return sum / ends; }); rows[y] = both[0] === null || both[1] === null ? Number.NaN : Math.min(both[0]!, both[1]!); }
  for (let y = 0; y < h; y += 1) { let row = 0, n = 0; for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v += 1) if (!Number.isNaN(rows[v]!)) { row += rows[v]!; n += 1; } if (n) for (let x = 0; x < w; x += 1) dark[y * w + x]! -= row / n; }
  const smooth = meanOver(dark, many, w, h, 1), box = { left: w, top: h, right: 0, bottom: 0 }, grain: number[] = [];
  for (let c = 0; c < count; c += 1) if (!isOpen[c]) { const x = c % w, y = (c - x) / w; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); } else if (Math.abs(smooth[c]!) < STARTS) grain.push(Math.abs(dark[c]! - smooth[c]!));
  if (!box.right || !grain.length) return { why: BUSY };
  const rough = grain.sort((a, b) => a - b)[grain.length >> 1]! * 1.5, starts = Math.max(STARTS, rough * GRAINS), stops = Math.max(STOPS, rough / 2), reach = Math.max(6, Math.round(REACH * Math.max(box.right - box.left, box.bottom - box.top))), steps = stepsTo((c) => !isOpen[c], w, h, reach + 1);
  // Right at the foot each cell reads another part of a thin dark line: along the thing it is as deep as beside it.
  const uneven = smooth.slice();
  for (let c = 0; c < count; c += 1) if (isOpen[c] && steps[c]! <= 2) { const x = c % w, y = (c - x) / w; let sum = 0, n = 0; for (let v = Math.max(0, y - ALONG); v <= Math.min(h - 1, y + ALONG); v += 1) for (let u = Math.max(0, x - ALONG); u <= Math.min(w - 1, x + ALONG); u += 1) { const q = v * w + u; if (steps[q] === steps[c]) { sum += uneven[q]! * many[q]!; n += many[q]!; } } smooth[c] = sum / n; }
  const isShade = Uint8Array.from(smooth, (one, c) => Number(isOpen[c] === 1 && one > starts && steps[c]! <= reach && tint[c]! < TINT + rough * 2 + one * DEEP_TINT)), own = new Uint8Array(count), apart = Math.max(3, Math.round(APART * Math.max(w, h)));
  const low = Math.max(starts * FOLLOWED, rough * 2);
  let taken = 0, farDeep = 0, isFaint = false;
  for (let from = 0; from < count; from += 1) {
    if (isShade[from] !== 1) continue;
    const all = [from]; let most = 0, touches = 0, steep = 0, below = 0, l = w, r = 0, t = h, b = 0;
    isShade[from] = 2;
    for (const c of all) {
      const x = c % w, y = (c - x) / w;
      most = Math.max(most, smooth[c]!); if (steps[c]! <= 2) touches += 1;
      if (x >= box.left && x < box.right && y >= box.top) below += 1;
      l = Math.min(l, x); r = Math.max(r, x + 1); t = Math.min(t, y); b = Math.max(b, y + 1);
      if (x > 0 && x < w - 1 && y > 0 && y < h - 1) steep = Math.max(steep, Math.abs(smooth[c + 1]! - smooth[c - 1]!), Math.abs(smooth[c + w]! - smooth[c - w]!));
      for (const q of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (q >= 0 && q < count && isShade[q] === 1) { isShade[q] = 2; all.push(q); }
    }
    if (all.length < LEAST_CELLS || most < Math.max(LEAST, starts) || (!touches && ((most < FAINT && !liesFlat({ left: l, top: t, right: r, bottom: b }, box)) || below < all.length * BELOW || steep > most * STEEP))) continue;
    if (!touches && most < FAINT) {
      isFaint = true;
      for (const c of all) { const x = c % w; for (const q of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (q >= 0 && q < count && !isShade[q] && isOpen[q] && smooth[q]! > low && steps[q]! <= reach && Math.floor(q / w) >= box.top + (box.bottom - box.top) / 2) { isShade[q] = 2; all.push(q); } }
    }
    for (const c of all) { own[c] = 1; if (steps[c]! > apart && smooth[c]! > DEEP) farDeep += 1; }
    taken += all.length;
  }
  // What is no shadow close to it: another thing, a floor line, a print.
  let other = 0, open = 0;
  for (let c = 0; c < count; c += 1) if (isOpen[c] && steps[c]! > 1 && steps[c]! <= reach * CLOSE) { open += 1; if (!own[c] && (Math.abs(smooth[c]!) > starts * 2 || tint[c]! > TINT * 2 + rough * 2)) other += 1; }
  if (other > open * OTHER || farDeep > taken * FEW) return { why: BESIDE };
  if (!taken) return { why: NONE };
  const close = { sum: 0, many: 0 }, off = { sum: 0, many: 0 }, line = box.bottom - (box.bottom - box.top) * HIGH;
  for (let c = 0; c < Math.min(count, Math.floor(line) * w); c += 1) if (own[c] && steps[c]! > 2) { const to = steps[c]! > apart ? off : close; to.sum += smooth[c]!; to.many += 1; }
  if (off.many > taken * WALL && off.sum / off.many < WEAK && off.sum / off.many > close.sum / Math.max(1, close.many) * ALIKE) return { why: ON_WALL };
  // Its soft end goes on past what is surely dark; there the ground is what lies around it, for the field may miss a little of its light.
  const around = stepsTo((c) => own[c] === 1, w, h, Math.round(ENDS * Math.max(w, h)) + 1), end = Math.round(ENDS * Math.max(w, h)), base = smooth.slice(), isKnown = new Uint8Array(count);
  for (let c = 0; c < count; c += 1) { if (isOpen[c] && around[c]! > end && Math.abs(smooth[c]!) < starts * 2) isKnown[c] = 1; else base[c] = 0; }
  carriedOn(base, isKnown, w, h);
  // Away from what is dark it only gets lighter: what gets darker again is a stain, or the ground's own light.
  const much = new Float32Array(count), falls = own.slice(), edge: number[] = [];
  for (let c = 0; c < count; c += 1) if (own[c]) edge.push(c);
  for (const c of edge) { const x = c % w; for (const q of [x > 0 ? c - 1 : -1, x < w - 1 ? c + 1 : -1, c - w, c + w]) if (q >= 0 && q < count && !falls[q] && isOpen[q] && around[q]! <= end && smooth[q]! <= smooth[c]! + rough / 2 && smooth[q]! - base[q]! > stops) { falls[q] = 1; edge.push(q); } }
  for (let c = 0; c < count; c += 1) if (falls[c]) { const more = smooth[c]! - base[c]!, at = Math.min(1, Math.max(0, (more - stops) / ((isFaint ? low : starts) - stops))); much[c] = Math.max(0, more) * at * at * (3 - 2 * at) * Math.min(1, (end + 1 - around[c]!) / end * 2) * Math.min(1, (1 - steps[c]! / (reach + end)) * 3); }
  carriedOn(much, isOpen, w, h);
  return { shadow: laid(much, { by, w, h, thing, left, top }) };
}
/** Goes on from the known cells into all others, from far to near, so that a wide thing is filled in few turns. */
function carriedOn(values: Float32Array, isKnown: Uint8Array, w: number, h: number): void {
  const rest: number[] = [];
  for (let c = 0; c < values.length; c += 1) if (!isKnown[c]) { rest.push(c); values[c] = 0; }
  const has = isKnown.slice();
  for (let far = Math.max(w, h) >> 2; far >= 1; far = far > 1 ? Math.floor(far / 1.6) : 0) for (let turn = 0; turn < (far > 2 ? 1 : 4); turn += 1) {
    const was = values.slice(), had = has.slice();
    for (const c of rest) {
      const x = c % w, y = (c - x) / w; let sum = 0, n = 0;
      if (x >= far && had[c - far]) { sum += was[c - far]!; n += 1; }
      if (x + far < w && had[c + far]) { sum += was[c + far]!; n += 1; }
      if (y >= far && had[c - far * w]) { sum += was[c - far * w]!; n += 1; }
      if (y + far < h && had[c + far * w]) { sum += was[c + far * w]!; n += 1; }
      if (n) { values[c] = sum / n; has[c] = 1; }
    }
  }
}
interface Laid { readonly by: number; readonly w: number; readonly h: number; readonly thing: Picture; readonly left: number; readonly top: number }
function laid(much: Float32Array, { by, h, left, thing, top, w }: Laid): Shadow {
  const { height, width } = thing, count = w * h;
  const soft = meanOver(much, new Uint8Array(count).fill(1), w, h, 1), box = { left: w, top: h, right: 0, bottom: 0 };
  for (let c = 0; c < count; c += 1) if (soft[c]! > 0.002) { const x = c % w, y = (c - x) / w; box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1); }
  const l = Math.max(0, (box.left - 1) * by), t = Math.max(0, (box.top - 1) * by), across = Math.min(width, (box.right + 1) * by) - l, down = Math.min(height, (box.bottom + 1) * by) - t, out = new Uint8ClampedArray(across * down * 4);
  for (let y = 0, to = 3; y < down; y += 1) {
    const v = Math.min(h - 1, Math.max(0, (y + t + 0.5) / by - 0.5)), j = Math.floor(v), dv = v - j, above = j * w, below = Math.min(h - 1, j + 1) * w;
    for (let x = 0; x < across; x += 1, to += 4) { const u = Math.min(w - 1, Math.max(0, (x + l + 0.5) / by - 0.5)), i = Math.floor(u), du = u - i, r = Math.min(w - 1, i + 1); out[to] = 255 * ((soft[above + i]! * (1 - du) + soft[above + r]! * du) * (1 - dv) + (soft[below + i]! * (1 - du) + soft[below + r]! * du) * dv); }
  }
  return markShadow({ width: across, height: down, left: left + l, top: top + t, data: out, name: 'Its own shadow' });
}
