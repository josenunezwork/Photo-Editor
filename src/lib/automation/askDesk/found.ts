/**
 * What stands in a photo, found by code before anybody is asked: whole things by the finder, where this Mac has it, and their parts by the
 * photo's own edges and colors. Whoever leads gets them numbered on one picture and names a number. All of it runs here; nothing is sent.
 */
import { biggest, grown, HALF, shrunk, type Size } from '@/lib/automation/programBox/kit/maskPixels';
import { colorName, cut } from '@/lib/automation/programBox/kit/pictures';
import { evened } from '@/lib/automation/programBox/kit/maskEven';
import { coverInBox, edgeShare, meanCopy } from '@/lib/automation/programBox/kit/inBox';
import { blank, sized } from '@/lib/automation/askChain/picture';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { otherColors } from './foundColors';
import { isGleam } from './foundGleams';
import { AROUND, thinPartsOf, withStanding } from './foundThin';
import type { Front } from '@/lib/automation/programBox/programBox';
import { writeNumber } from './ruled';

export interface FoundThing { readonly cover: Uint8Array; readonly box: Box; /** Its number among the found, when it is a part of another one. */ readonly partOf: number | null; /** A wick, a stem, a strap: it stands out of the other. */ readonly isThin: boolean; readonly color: string; /** The colors of other stuffs in it, a cloth over it or wood in front of it. */ readonly others?: readonly string[] }

/** The copy on which pieces are told apart, and how strongly an edge must hold them apart: fine ones, and large ones over a pattern. */
const EDGE = 400, HOLDS = [150, 600] as const, LEAST_PIECE = 0.002, LEVELS = 4096;
/** In shares of the photo: larger is the ground, and a whole thing of the finder is at least so large. */
const LARGEST = 0.6, LEAST_WHOLE = 0.004;
/** In shares of the place where a part is looked for; and so much of it is left when its rim is taken off, or it is a sliver. */
const LEAST_PART = 0.03, LARGEST_PART = 0.85, SOLID = 0.5, SLIVER = 0.012;
/** So much is the same of two that are one, and so much of a part lies inside of its whole. */
const SAME = 0.72, INSIDE = 0.8;
/** Its rim, laid along the photo's edge in full size, mostly stays within so many pixels of the copy on which a part is looked at before. This is no bound: 68 of 4,236 parts went farther, mostly at a soft seam, and no verdict changed by it. */
const STRAY = 4;
/** So many are handed over, so many of them parts of one, and on so much of its rim the photo must have an edge. */
const MOST = 5, PARTS = 2, ON_EDGE = 0.55, HARD = HALF;

/** Pieces of a copy, merged while the edge between two is no stronger than what each has inside (Felzenszwalb and Huttenlocher, 2004): for each pixel its piece. */
function piecesOf({ data, height, width }: { readonly width: number; readonly height: number; readonly data: Uint8Array }): Int32Array[] {
  const many = width * height, tone = new Float32Array(many * 3), ways = [1, width, width + 1, width - 1] as const;
  for (let p = 0; p < many; p += 1) { const r = data[p * 4]!, g = data[p * 4 + 1]!, b = data[p * 4 + 2]!; tone[p * 3] = (r * 0.3 + g * 0.59 + b * 0.11) * 0.7; tone[p * 3 + 1] = r - g; tone[p * 3 + 2] = b - g; }
  for (let turn = 0; turn < 2; turn += 1) { const was = tone.slice(); for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) { const p = (y * width + x) * 3; for (let c = p; c < p + 3; c += 1) tone[c] = (was[c]! * 4 + was[c - 3]! + was[c + 3]! + was[c - width * 3]! + was[c + width * 3]!) / 8; } }
  // An edge is a pixel and a way; they are put in order by counting.
  const off = new Float32Array(many * 4).fill(-1), counts = new Uint32Array(LEVELS + 1), level = (e: number): number => Math.min(LEVELS - 1, Math.floor(off[e]! * 8));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) for (let w = 0; w < 4; w += 1) {
    if ((w !== 1 && w !== 3 && x === width - 1) || (w && y === height - 1) || (w === 3 && !x)) continue;
    const p = y * width + x, a = p * 3, b = (p + ways[w]!) * 3, e = p * 4 + w;
    off[e] = Math.hypot(tone[a]! - tone[b]!, tone[a + 1]! - tone[b + 1]!, tone[a + 2]! - tone[b + 2]!); counts[level(e) + 1]! += 1;
  }
  for (let n = 0; n < LEVELS; n += 1) counts[n + 1]! += counts[n]!;
  const order = new Uint32Array(counts[LEVELS]!);
  for (let e = 0; e < off.length; e += 1) if (off[e]! >= 0) { const at = level(e); order[counts[at]!] = e; counts[at]! += 1; }
  return HOLDS.map((holds) => {
    const up = Int32Array.from({ length: many }, (_, p) => p), size = new Int32Array(many).fill(1), inner = new Float32Array(many);
    const root = (p: number): number => { let at = p; while (up[at] !== at) { up[at] = up[up[at]!]!; at = up[at]!; } return at; };
    const join = (isJoined: (a: number, b: number, e: number) => boolean): void => { for (const e of order) { const p = e >> 2, a = root(p), b = root(p + ways[e & 3]!); if (a !== b && isJoined(a, b, e)) { up[b] = a; size[a]! += size[b]!; inner[a] = Math.max(inner[a]!, inner[b]!, off[e]!); } } };
    join((a, b, e) => off[e]! <= Math.min(inner[a]! + holds / size[a]!, inner[b]! + holds / size[b]!)); join((a, b) => Math.min(size[a]!, size[b]!) < many * LEAST_PIECE);
    return up.map((_, p) => root(p));
  });
}

function count(cover: Uint8Array): number { let many = 0; for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= HARD) many += 1; return many; }
const allOf = ({ height, width }: Size): Box => ({ left: 0, top: 0, right: width, bottom: height });
/** `within`: outside of it nothing is set. */
function boxOf(cover: Uint8Array, size: Size, within = allOf(size)): Box {
  const { height, width } = size;
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = within.top; y < within.bottom; y += 1) {
    const row = y * width, end = row + within.right;
    let first = row + within.left, last = end - 1;
    while (first < end && cover[first]! < HARD) first += 1;
    if (first === end) continue;
    while (cover[last]! < HARD) last -= 1;
    left = Math.min(left, first - row); right = Math.max(right, last + 1 - row); top = Math.min(top, y); bottom = y + 1;
  }
  return { left, top, right, bottom };
}
/** A box around all that is not 0, four pixels looked at in one. */
function boundsOf(cover: Uint8Array, { height, width }: Size): Box {
  const from = cover.byteOffset % 4 ? cover.slice() : cover, fours = new Uint32Array(from.buffer, from.byteOffset, from.length >> 2);
  let left = width, top = height, right = 0, bottom = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width, end = row + width;
    let first = row, last = end - 1;
    while (first < end && !from[first]) first += first % 4 === 0 && first + 4 <= end && fours[first >> 2] === 0 ? 4 : 1;
    if (first >= end) continue;
    while (!from[last]) last -= last % 4 === 3 && last - 4 >= first && fours[last >> 2] === 0 ? 4 : 1;
    left = Math.min(left, first - row); right = Math.max(right, last + 1 - row); top = Math.min(top, y); bottom = y + 1;
  }
  return right ? { left, top, right, bottom } : { left: 0, top: 0, right: 0, bottom: 0 };
}
const sidesOf = ({ bottom, left, right, top }: Box, { height, width }: Size): number => Number(left <= 1) + Number(top <= 1) + Number(right >= width - 1) + Number(bottom >= height - 1);
function shared(one: Uint8Array, other: Uint8Array): { readonly both: number; readonly any: number } { let both = 0, any = 0; for (let p = 0; p < one.length; p += 1) { const a = one[p]! >= HARD, b = other[p]! >= HARD; if (a && b) both += 1; if (a || b) any += 1; } return { both, any }; }
/** Without crumbs, spurs and slivers; null where nothing solid is left. */
function solid(cover: Uint8Array, size: Size): Uint8Array | null {
  const by = Math.max(2, Math.max(size.width, size.height) * SLIVER), core = biggest(shrunk(cover, size, by), size, 1);
  if (count(core) < count(cover) * SOLID / 2) return null;
  const body = grown(core, size, by + 1), kept = cover.map((one, p) => (body[p]! >= HARD ? one : 0)), many = count(kept);
  return many >= size.width * size.height * LEAST_PART && count(core) >= many * SOLID ? kept : null;
}
/** The share of its rim on which the photo changes, too: a line through an even place is no edge. */
function onEdge(data: Uint8Array, cover: Uint8Array, { height, width }: Size): number {
  let rim = 0, real = 0;
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    const p = y * width + x;
    if (cover[p]! < HARD) continue;
    for (const by of [1, -1, width, -width]) if (cover[p + by]! < HARD) { rim += 1; const a = (p - 2 * by) * 4, b = (p + 2 * by) * 4; real += Number([0, 1, 2].reduce((sum, c) => sum + Math.abs(data[a + c]! - data[b + c]!), 0) > 30); break; }
  }
  return rim ? real / rim : 0;
}
/** A cover on another size of the same photo, between its places. */
function laidOn(cover: ArrayLike<number>, from: Size, { height, width }: Size): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = Math.min(from.width - 1.001, Math.max(0, (x + 0.5) * from.width / width - 0.5)), v = Math.min(from.height - 1.001, Math.max(0, (y + 0.5) * from.height / height - 0.5)), l = Math.floor(u), t = Math.floor(v), p = t * from.width + l;
    out[y * width + x] = (cover[p]! * (1 - u + l) + cover[p + 1]! * (u - l)) * (1 - v + t) + (cover[p + from.width]! * (1 - u + l) + cover[p + from.width + 1]! * (u - l)) * (v - t);
  }
  return out;
}
/** The part `box` of `values`, which has the size `to`, where a cover of a small copy is set, each of its pixels taken as the square it stands for; elsewhere 0. Null for 255 in all places. */
function keptWhere(values: Uint8Array | null, cover: Uint8Array, from: Size, to: Size, box: Box): Uint8Array {
  const { height, width } = to, wide = box.right - box.left, out = new Uint8Array(wide * (box.bottom - box.top)), starts = new Int32Array(from.width + 1).fill(width);
  // Where the square of each column begins.
  for (let x = width - 1; x >= 0; x -= 1) starts[Math.min(from.width - 1, Math.floor((x + 0.5) * from.width / width))] = x;
  for (let s = from.width - 1; s >= 0; s -= 1) starts[s] = Math.min(starts[s]!, starts[s + 1]!);
  for (let y = box.top; y < box.bottom; y += 1) {
    const row = Math.min(from.height - 1, Math.floor((y + 0.5) * from.height / height)) * from.width, at = y * width, into = (y - box.top) * wide - box.left;
    for (let s = 0; s < from.width; s += 1) {
      if (!cover[row + s]) continue;
      const first = s;
      while (s + 1 < from.width && cover[row + s + 1]) s += 1;
      const begin = Math.max(box.left, starts[first]!), end = Math.min(box.right, starts[s + 1]!);
      if (end <= begin) continue;
      if (values) out.set(values.subarray(at + begin, at + end), into + begin); else out.fill(255, into + begin, into + end);
    }
  }
  return out;
}
/** Whether a part, seen without its rim on a `copy` of the place `near`, will be one of these again wherever its rim comes to lie: then nobody needs to draw it in full size. */
function isSureAgain(part: Uint8Array, copy: Size, near: Box, photo: Size, small: Size, others: readonly Uint8Array[]): boolean {
  if (!others.length) return false;
  const least = shrunk(part, copy, STRAY), most = grown(part, copy, STRAY), both = others.map(() => 0), any = others.map(() => 0);
  for (let y = 0; y < small.height; y += 1) for (let x = 0; x < small.width; x += 1) {
    const u = Math.floor(((x + 0.5) * photo.width / small.width - near.left) * copy.width / (near.right - near.left)), v = Math.floor(((y + 0.5) * photo.height / small.height - near.top) * copy.height / (near.bottom - near.top));
    const q = u >= 0 && v >= 0 && u < copy.width && v < copy.height ? v * copy.width + u : -1, isIn = q >= 0 && least[q]! >= HARD, mayBe = q >= 0 && most[q]! >= HARD;
    others.forEach((other, n) => { const is = other[y * small.width + x]! >= HARD; if (is && isIn) both[n]! += 1; if (is || mayBe) any[n]! += 1; });
  }
  return both.some((many, n) => many >= any[n]! * SAME);
}
/** Each piece that hangs together, the largest first. */
function apartFrom(cover: Uint8Array, { height, width }: Size, least: number): Uint8Array[] {
  const { components, labels } = labelComponents(cover.map((one) => (one >= HARD ? 1 : 0)), width, height, 8);
  return components.filter(({ pixels }) => pixels >= least).sort((a, b) => b.pixels - a.pixels).slice(0, MOST).map(({ id }) => cover.map((_, p) => (labels[p] === id ? 255 : 0)));
}
/** Two whole things that stand close both hold the pixels in between: each of these goes to the one it hangs on, and only then to the nearer one, or a change of the one would take a slice of the other along. */
function settled(all: readonly Pick<One, 'cover' | 'within'>[], { height, width }: Size): void {
  if (!all.some(({ within: a }, n) => all.some(({ within: b }, m) => m > n && a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom))) return;
  const covers = all.map(({ cover }) => cover);
  const owner = new Int8Array(width * height).fill(-1), open: number[] = [];
  all.forEach(({ cover, within: { bottom, left, right, top } }, n) => { for (let y = top; y < bottom; y += 1) for (let p = y * width + left, end = y * width + right; p < end; p += 1) if (cover[p]) { if (owner[p] === -1) owner[p] = n; else if (owner[p] !== -2) { owner[p] = -2; open.push(p); } } });
  if (!open.length) return;
  for (const least of [HARD, 1]) {
    let edge = open.filter((p) => owner[p] === -2 && covers.some((one) => one[p]! >= least));
    for (;;) {
      const now = edge.flatMap((p) => { const x = p % width, near = [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width].find((q) => q >= 0 && q < owner.length && owner[q]! >= 0 && covers[owner[q]!]![q]! >= least); return near === undefined ? [] : [[p, owner[near]!] as const]; });
      if (!now.length) break;
      for (const [p, own] of now) owner[p] = own;
      edge = edge.filter((p) => owner[p] === -2);
    }
  }
  for (const p of open) covers.forEach((one, n) => { if (owner[p] !== n) one[p] = 0; });
}
const scaledBox = ({ bottom, left, right, top }: Box, by: number, { height, width }: Size, room = 0): Box => ({ left: Math.max(0, Math.floor((left - room) * by)), top: Math.max(0, Math.floor((top - room) * by)), right: Math.min(width, Math.ceil((right + room) * by)), bottom: Math.min(height, Math.ceil((bottom + room) * by)) });

interface One { readonly small: Uint8Array; readonly cover: Uint8Array; /** Outside of this its cover is 0. */ readonly within: Box; /** The whole it is a part of, or -1. */ readonly of: number; readonly isThin?: boolean }
/** `lacksFinder`: a finder was asked and gave no answer, so these are by edges and colors alone. It goes with the list out of the worker and through whoever keeps it; whoever makes a new list of it takes it along. */
export type FoundThings = readonly FoundThing[] & { readonly lacksFinder?: true };
export type Finder = (photo: Pixels, signal: AbortSignal) => Promise<Uint8Array | null>;
/** A long search does not hold up the page. */
const breath = (signal: AbortSignal): Promise<void> => new Promise((done) => { setTimeout(done, 0); }).then(() => { signal.throwIfAborted(); });

/** `standsOut`: the finder, asked only where it is here already. */
export async function findThings(photo: Pixels, standsOut: Finder | undefined, signal: AbortSignal): Promise<FoundThings> {
  const from = { ...photo, left: 0, top: 0 }, copy = meanCopy(from, EDGE), small: Size = { width: copy.width, height: copy.height }, all = small.width * small.height, by = photo.width / small.width;
  const seen = standsOut ? await standsOut(photo, signal).catch((error: unknown) => { if (signal.aborted) throw error; return null; }) : null, seenSmall = seen && laidOn(seen, photo, small);
  await breath(signal);
  const wholes = seen && seenSmall && count(seenSmall) < all * LARGEST ? apartFrom(seenSmall, small, all * LEAST_WHOLE).map((one): One => { const cover = keptWhere(seen, grown(one, small, 3), small, photo, allOf(photo)); return { small: one, cover, within: boundsOf(cover, photo), of: -1 }; }) : [];
  settled(wholes, photo);
  // Parts are looked for inside of a whole thing, enlarged; without one the photo is looked through.
  const parts: One[] = [];
  for (const [of, box] of wholes.length ? wholes.slice(0, 3).map((one, n) => [n, scaledBox(boxOf(one.small, small), by, photo, 3)] as const) : [[-1, { left: 0, top: 0, right: photo.width, bottom: photo.height }] as const]) {
    await breath(signal);
    const whole = wholes[of], part = cut(from, box), near = meanCopy(part, EDGE), size: Size = { width: near.width, height: near.height }, many = size.width * size.height, step = part.width / near.width, inPart = whole && cut1(whole.cover, photo.width, box), inside = inPart && laidOn(inPart, part, size), body = inside ? count(inside) : many;
    const rough: Uint8Array[] = [];
    for (const labels of piecesOf(near)) {
      const sizes = new Map<number, number>();
      for (const own of labels) sizes.set(own, (sizes.get(own) ?? 0) + 1);
      for (const [own, amount] of sizes) {
        if (amount < many * LEAST_PART || amount > many * LARGEST_PART) continue;
        const piece = new Uint8Array(many); for (let p = 0; p < many; p += 1) if (labels[p] === own) piece[p] = 255;
        if (inside ? shared(piece, inside).both < amount * INSIDE || amount > body * LARGEST_PART : sidesOf(boxOf(piece, size), size) > 1) continue;
        const kept = solid(piece, size);
        if (kept && rough.every((other) => { const { any, both } = shared(kept, other); return both < any * SAME; })) rough.push(kept);
      }
    }
    // The largest stands for a part best; what the whole has besides it is a part, too, and its rim is there already.
    const found: One[] = [], known = (): Uint8Array[] => [...wholes, ...parts, ...found].map((one) => one.small), isNew = (one: Uint8Array): boolean => known().every((other) => { const { any, both } = shared(one, other); return both < any * SAME; });
    for (const piece of rough.filter((one) => !inside || !isGleam(near.data, one, inside, size)).sort((a, b) => count(b) - count(a)).slice(0, whole ? PARTS : MOST)) {
      await breath(signal);
      // Without a finder the thing it lies on was found just before it, on the same copy.
      if (!whole && found.some(({ small: on }) => shared(piece, on).both >= count(piece) * INSIDE && isGleam(near.data, piece, on, size))) continue;
      const at = scaledBox(boxOf(piece, size), step, part, 2), drawn = await coverInBox(from, { left: at.left + box.left, top: at.top + box.top, right: at.right + box.left, bottom: at.bottom + box.top }, (...unrimmed) => !isSureAgain(...unrimmed, photo, small, known()));
      if (!drawn) continue;
      const { cover, within } = whole ? endedWith(drawn, whole, small, photo) : { cover: drawn, within: boundsOf(drawn, photo) }, one = laidOn(cover, photo, small), amount = count(one);
      if (!amount || amount > all * LARGEST || onEdge(copy.data, one, small) < ON_EDGE || !isNew(one)) continue;
      found.push({ small: one, cover, within, of });
      if (!whole || found.length > 1) continue;
      const left = cut1(whole.cover, photo.width, box), taken = cut1(cover, photo.width, box);
      for (let p = 0; p < left.length; p += 1) left[p] = Math.min(left[p]!, 255 - taken[p]!);
      const other = inPart && solid(laidOn(left, part, size), size);
      if (!other) continue;
      const kept = keptWhere(left, grown(other, size, 1), size, part, allOf(part)), besides = new Uint8Array(photo.width * photo.height);
      for (let y = 0; y < part.height; y += 1) besides.set(kept.subarray(y * part.width, (y + 1) * part.width), (y + box.top) * photo.width + box.left);
      const rest = laidOn(besides, photo, small);
      if (isNew(rest)) found.push({ small: rest, cover: besides, within: box, of });
    }
    if (whole) found.push(...thinIn(photo, whole, of, small));
    else for (const [n, one] of found.slice(0, PARTS).entries()) found.push(...thinIn(photo, one, n, small, true));
    const solids = found.filter((one) => !one.isThin);
    parts.push(...solids.slice(0, whole ? PARTS : PARTS + 1), ...found.filter((one) => one.isThin));
  }
  const things = [...wholes, ...parts].slice(0, MOST).map(({ cover, isThin = false, of, within }): FoundThing => { const box = boxOf(cover, photo, within); return { cover, box, partOf: of >= 0 ? of + 1 : null, isThin, color: mostly(photo, cover), others: isThin || of >= 0 ? [] : otherColors(photo, cover, box) }; });
  return standsOut && !seen ? Object.assign(things, { lacksFinder: true as const }) : things;
}
/** What stands out of one of them, on an enlarged copy of its own place. `isFree`: no finder counted it to the thing, so it is looked for on the ground around it first. */
function thinIn(photo: Pixels, { cover: own, within }: One, of: number, small: Size, isFree = false): One[] {
  const { bottom, left, right, top } = boxOf(own, photo, within), box = scaledBox({ left, top, right, bottom }, 1, photo, isFree ? Math.round(Math.max(right - left, bottom - top) * AROUND) : 6), cover = isFree ? withStanding(photo, own, box) : own, part = { width: box.right - box.left, height: box.bottom - box.top }, by = Math.max(1, Math.max(part.width, part.height) / (isFree ? EDGE * (1 + 2 * AROUND) : EDGE)), size = { width: Math.max(1, Math.round(part.width / by)), height: Math.max(1, Math.round(part.height / by)) };
  return thinPartsOf(photo, cover, laidOn(cut1(cover, photo.width, box), part, size), size, part.width / size.width, [box.left, box.top], isFree ? laidOn(cut1(own, photo.width, box), part, size) : null).map((one): One => ({ small: laidOn(one.cover, photo, small), cover: one.cover, within: boundsOf(one.cover, photo), of, isThin: true }));
}
function cut1(cover: Uint8Array, width: number, { bottom, left, right, top }: Box): Uint8Array { const out = new Uint8Array((right - left) * (bottom - top)); for (let y = top; y < bottom; y += 1) out.set(cover.subarray(y * width + left, y * width + right), (y - top) * (right - left)); return out; }
/** Where a part ends with its whole, the finder's rim is the finer one; but only as far as the part's own line runs along it, or a piece of the neighbor hangs on where the two part. */
const ALONG = 1.2, STEP = 0.01, AS_WELL = 0.02;
function endedWith(cover: Uint8Array, whole: One, small: Size, photo: Pixels): Pick<One, 'cover' | 'within'> {
  const rim = whole.small.map((_, p) => (atRim(whole.small, p, small) ? 255 : 0)), { bottom, left, right, top } = boxOf(cover, photo, boundsOf(cover, photo)), box = { left: Math.max(0, left - 8), top: Math.max(0, top - 8), right: Math.min(photo.width, right + 8), bottom: Math.min(photo.height, bottom + 8) }, size = { width: box.right - box.left, height: box.bottom - box.top };
  const own = cut1(cover, photo.width, box), wide = grown(own, size, ALONG), narrow = shrunk(own, size, ALONG), out = new Uint8Array(cover.length), finer = keptWhere(whole.cover, rim, small, photo, box), isRim = keptWhere(null, rim, small, photo, box), made = own.slice();
  for (let q = 0; q < made.length; q += 1) if (isRim[q] && wide[q]! > 0 && narrow[q]! < 255) made[q] = finer[q]!;
  // The two lines meet with a step of a pixel or two: it is evened out over a hundredth of the thing. Where the part's own line lies on the edges of the photo just as well, it runs through without such steps.
  const by = Math.min(20, Math.max(3, Math.max(size.width, size.height) * STEP)), place = { ...cut({ ...photo, left: 0, top: 0 }, box), left: 0, top: 0 }, at = { left: 0, top: 0, right: size.width, bottom: size.height }, [both, alone] = [made, own].map((one) => evened(one, size, by)) as [Uint8Array, Uint8Array], even = edgeShare(place, alone, at) >= edgeShare(place, both, at) - AS_WELL ? alone : both;
  for (let y = 0; y < size.height; y += 1) out.set(even.subarray(y * size.width, (y + 1) * size.width), (y + box.top) * photo.width + box.left);
  return { cover: out, within: box };
}
/** Whether a place lies at the rim of a thing, inside or out, within two steps. */
function atRim(cover: Uint8Array, p: number, { height, width }: Size): boolean {
  const x = p % width, y = (p - x) / width, own = cover[p]! >= HARD;
  for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u += 1) if (cover[v * width + u]! >= HARD !== own) return true;
  return false;
}
function mostly({ data }: Pixels, cover: Uint8Array): string {
  const all: number[][] = [[], [], []], hop = Math.max(1, Math.floor(cover.length / 40_000));
  for (let p = 0; p < cover.length; p += hop) if (cover[p]! > 250) for (let c = 0; c < 3; c += 1) all[c]!.push(data[p * 4 + c]!);
  return `#${all.map((one) => (one.sort((a, b) => a - b)[one.length >> 1] ?? 0).toString(16).padStart(2, '0')).join('')}`;
}

/** Rows and columns from one place looked at to the next, and how much of the rim that had an edge must have it still. */
const ROWS = 3, STILL = 0.8;
/** Whether the outline of a thing still lies on edges of the photo after something was done to it: it was not taken away, moved or sized. */
export function stillStands(cover: Uint8Array, before: Pixels, now: Pixels): boolean {
  const { height, width } = before, isEdge = ({ data }: Pixels, a: number, b: number): boolean => [0, 1, 2].reduce((sum, c) => sum + Math.abs(data[a * 4 + c]! - data[b * 4 + c]!), 0) > 30;
  let had = 0, has = 0;
  for (let y = 2; y < height - 2; y += ROWS) for (let x = 2; x < width - 2; x += 1) {
    const p = y * width + x;
    if (cover[p]! < HARD) continue;
    for (const by of [1, -1, width, -width]) if (cover[p + by]! < HARD) { if (isEdge(before, p - 2 * by, p + 2 * by)) { had += 1; has += Number(isEdge(now, p - 2 * by, p + 2 * by)); } break; }
  }
  return has >= had * STILL;
}
/** The same things, each called by the color it has in the photo now. */
export const withColors = (things: readonly FoundThing[], photo: Pixels): readonly FoundThing[] => things.map((one) => ({ ...one, color: mostly(photo, one.cover) }));

/** Each thing in its colors, all else veiled, with its number: one picture for all of them. */
const TILE = 330, DIM = 0.22, GAP = 6, DARK = 90;
/** One line for each; `by`: how many of the photo's pixels are one of the picture that places are read off; `front`: whose word for the step is told. */
const named = (color: string): string => `${colorName([1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16)))} ${color}`;
export const toldThings = (things: readonly FoundThing[], by = 1, front: Front = 3): string => things.map(({ box: { bottom, left, right, top }, color, isThin, others = [], partOf }, n) => {
  const it = `found[${(n + 1).toString()}]`, is = partOf === null ? 'a thing by itself' : `${isThin ? 'a thin part that stands out' : 'a part'} of ${partOf.toString()}`;
  return `${it}: ${is}, ${named(color)}, inside [${[left, top, right, bottom].map((one) => Math.round(one / by)).join(', ')}]${others.length ? `. In it lies other stuff, ${others.map(named).join(' and ')}: ${it}.${front === 4 ? 'recolor' : 'color'}('#…', {keep: [${others.map((one) => `'${one}'`).join(', ')}]}) leaves that as it is` : ''}`;
}).join('\n');
export function sheetOf(photo: Pixels, things: readonly FoundThing[]): Pixels {
  const copy = meanCopy(photo, TILE), across = Math.min(3, things.length), down = Math.ceil(things.length / across), out = blank(across * (copy.width + GAP) - GAP, down * (copy.height + GAP) - GAP);
  for (let at = 0; at < out.data.length; at += 4) out.data.set([255, 255, 255, 255], at);
  // On a dark photo what is not meant goes pale instead: a black thing is not seen on black.
  const lights = Array.from({ length: copy.width * copy.height }, (_, p) => copy.data[p * 4 + 1]!).sort((a, b) => a - b), veil = lights[lights.length >> 1]! < DARK ? 255 : 0;
  things.forEach(({ cover }, n) => {
    const small = laidOn(cover, photo, copy), left = n % across * (copy.width + GAP), top = Math.floor(n / across) * (copy.height + GAP);
    for (let y = 0; y < copy.height; y += 1) for (let x = 0; x < copy.width; x += 1) { const p = y * copy.width + x, share = DIM + (1 - DIM) * small[p]! / 255, at = ((y + top) * out.width + x + left) * 4; for (let c = 0; c < 3; c += 1) out.data[at + c] = copy.data[p * 4 + c]! * share + veil * (1 - share); }
    const sign = blank(24, 21); for (let at = 0; at < sign.data.length; at += 4) sign.data.set([200, 0, 120, 255], at);
    writeNumber(sign, n + 1, 6, 3);
    const large = sized(sign, { width: 48, height: 42 });
    for (let y = 0; y < large.height; y += 1) out.data.set(large.data.subarray(y * large.width * 4, (y + 1) * large.width * 4), ((y + top) * out.width + left) * 4);
  });
  return out;
}
