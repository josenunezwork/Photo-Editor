/** The places at which something changed, each on its own, so that one is taken and another left as it was. */
import { liesThere, sameDrawing } from '@/lib/automation/askChain/givenBack';
import { wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import type { Change } from './changed';
import { away } from './plane';

export interface Place {
  /** From 1, the largest first; its number in `at`. */
  readonly n: number; readonly box: Box; readonly size: number;
  /** The same thing at the same place, only drawn anew: nobody asked for that. */
  readonly isRedrawn: boolean;
}
export interface Places { readonly at: Uint8Array; readonly all: readonly Place[] }

/** A place needs something in it that is this much clearer than what just counts, or it must be this large (of the picture). */
const CLEAR = 1.4, LARGE = 0.0006, LEAST = 0.00002;
/** Closer than this, in shares of the long edge, a small place belongs to the next one. */
const NEAR = 0.02, SMALL = 0.0015, FAR = 3;
/** Above this it is another color and not the same thing drawn anew, however well its lines fit. */
const RECOLORED = 26, SPECK = 0.0004;
/** A pixel that is so much another one is no drift, and some of them together are a thing that is gone, however faint the rest of the place is. */
const STRONG = 45;
/** So much stronger is a small place on one side than on the other when a thing is only there: a crumb, however well the rim of the plate beside it fits. */
const GONE = 2, SEEN = 5;
/** So far apart, of 255, may red, green and blue drift while a thing stays the same; past that, in so much of a place, it has another color, however well its lines fit. And from the last on a pixel counts as strong. */
const TINTED = 14, MOST_TINTED = 0.2, STRONG_TINT = 30, GLARE = 245;

interface Bit { at: number[]; box: { left: number; top: number; right: number; bottom: number }; size: number; isRedrawn: boolean }

/** `was` and `now` in the size of `change`, laid over each other. At most `most` places: what is over goes to the nearest. */
export function placesIn(change: Change, was: Pixels, now: Pixels, most: number): Places {
  const { height, width } = change.much, much = change.much.of, count = much.length, at = new Uint8Array(count), seen = new Uint8Array(count), bits: Bit[] = [];
  for (let start = 0; start < count; start += 1) {
    if (seen[start] || much[start]! <= 1) continue;
    const place = [start], box = { left: width, top: height, right: 0, bottom: 0 };
    let clear = 0, near = 0, strong = 0, tinted = 0;
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) {
      const p = place[n]!, x = p % width, y = (p - x) / width;
      if (much[p]! > CLEAR) clear += 1;
      near += change.near.of[p]!;
      const tint = change.near.of[p]! > change.nearLimit ? tintAt(was.data, now.data, p * 4) : 0;
      if (change.near.of[p]! > STRONG || tint > STRONG_TINT) strong += 1;
      if (tint > TINTED) tinted += 1;
      box.left = Math.min(box.left, x); box.right = Math.max(box.right, x + 1); box.top = Math.min(box.top, y); box.bottom = Math.max(box.bottom, y + 1);
      for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < count && !seen[q] && much[q]! > 1) { seen[q] = 1; place.push(q); }
    }
    if (place.length < count * LEAST || clear < count * LEAST / 2 && place.length < count * LARGE) continue;
    const room = within(wider(box, Math.max(10, Math.round((box.right - box.left + box.bottom - box.top) * 0.2))), { width, height }), isFaint = near / place.length < RECOLORED && strong < Math.max(count * LEAST, place.length * 0.03) && tinted < place.length * MOST_TINTED && !(place.length < count * SPECK && isOnOneSide(was, now, place));
    bits.push({ at: place, box, size: place.length, isRedrawn: isFaint && (place.length < count * SPECK ? (sameDrawing(was, now, room) ?? 0) > 0.6 : sameDrawing(was, now, box) !== null && liesThere(was, now, box)) });
  }
  joined(bits, was, now);
  // How far apart by their pixels, in steps of half of what counts as near, and past three by their boxes: a place that runs around a thing is not near to what lies in the middle of it.
  const step = Math.max(2, Math.round((Math.max(width, height) * NEAR) / 2)), across = Math.ceil(width / step) + 2 * FAR, cellsOf = ({ at: mine }: Bit): Set<number> => new Set(mine.map((p) => (Math.floor(Math.floor(p / width) / step) + FAR) * across + Math.floor((p % width) / step) + FAR));
  const between = (one: Bit, other: Bit): number => Math.max(0, one.box.left - other.box.right, other.box.left - one.box.right, one.box.top - other.box.bottom, other.box.top - one.box.bottom);
  const gap = (one: Bit, cells: ReadonlySet<number>, other: Bit, mine: ReadonlySet<number>): number => { for (let by = 0; by <= FAR; by += 1) for (const c of mine) for (let v = -by; v <= by; v += 1) for (let u = -by; u <= by; u += 1) if (Math.max(Math.abs(u), Math.abs(v)) === by && cells.has(c + v * across + u)) return by; return FAR + 1 + between(one, other) / step; };
  // What was only drawn anew never drags a wanted place with it, and is never dragged.
  const groups = [false, true].flatMap((isRedrawn) => {
    const mine = bits.filter((one) => one.isRedrawn === isRedrawn).sort((one, other) => other.size - one.size), out: Bit[] = [], cells: Set<number>[] = [], limit = isRedrawn ? 1 : most;
    for (const bit of mine) {
      const own = cellsOf(bit), isFull = out.length >= limit;
      let next = -1, best = Infinity;
      if (isFull || bit.size < count * SMALL) out.forEach((one, n) => { const by = gap(one, cells[n]!, bit, own); if (by < best) { best = by; next = n; } });
      const to = out[next];
      if (!to || !isFull && best >= FAR) { out.push({ ...bit, at: [...bit.at] }); cells.push(own); continue; }
      for (const p of bit.at) to.at.push(p);
      for (const c of own) cells[next]!.add(c);
      to.size += bit.size; to.box = { left: Math.min(to.box.left, bit.box.left), top: Math.min(to.box.top, bit.box.top), right: Math.max(to.box.right, bit.box.right), bottom: Math.max(to.box.bottom, bit.box.bottom) };
    }
    return out;
  });
  groups.forEach(({ at: mine }, n) => { for (const p of mine) at[p] = n + 1; });
  return { at, all: groups.map(({ box, isRedrawn, size }, n) => ({ n: n + 1, box, size, isRedrawn })) };
}

/** Whether there is something on one side and nothing on the other. */
function isOnOneSide(was: Pixels, now: Pixels, place: readonly number[]): boolean {
  const [one, other] = [was, now].map(({ data }) => { let sum = 0, square = 0; for (const p of place) { const light = data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11; sum += light; square += light * light; } return Math.sqrt(Math.max(0, square / place.length - (sum / place.length) ** 2)); }) as [number, number];
  return Math.max(one, other) > SEEN && Math.max(one, other) > Math.min(one, other) * GONE;
}
/** How differently red, green and blue went: 0 when it only became brighter or darker, and in a glare, where the brightest of them can go no further. */
function tintAt(was: Uint8ClampedArray, now: Uint8ClampedArray, at: number): number {
  const r = now[at]! - was[at]!, g = now[at + 1]! - was[at + 1]!, b = now[at + 2]! - was[at + 2]!;
  return Math.max(was[at]!, was[at + 1]!, was[at + 2]!) > GLARE && Math.max(now[at]!, now[at + 1]!, now[at + 2]!) > GLARE ? 0 : Math.max(r, g, b) - Math.min(r, g, b);
}

/** An outline of the old thing that lies against the new one is a part of that change, however well its lines seem to fit. */
const AGAINST = 6, TOUCHES = 12, LIKE = 0.7;
function joined(bits: Bit[], was: Pixels, now: Pixels): void {
  const { height, width } = was;
  const isNew = new Uint8Array(width * height);
  for (const { at, isRedrawn } of bits) if (!isRedrawn) for (const p of at) isNew[p] = 1;
  if (!bits.some(({ isRedrawn }) => isRedrawn) || !isNew.includes(1)) return;
  const far = away((p) => isNew[p] === 1, width, height, AGAINST + 1);
  for (const bit of bits) if (bit.isRedrawn) { let by = 0; for (const p of bit.at) if (far[p]! <= AGAINST) by += 1; if (by > bit.size * 0.4 || bit.size < width * height * SMALL && by > TOUCHES && (sameDrawing(was, now, bit.box) ?? 1) < LIKE) bit.isRedrawn = false; }
}

/** `is` with what it encloses: small places in the middle of a change that happen to look as before go with it, unless `stays` says that a thing is there. */
export function closed(is: Uint8Array, width: number, most: number, stays: (place: readonly number[]) => boolean): Uint8Array {
  const out = is.slice(), seen = new Uint8Array(is.length);
  for (let start = 0; start < is.length; start += 1) {
    if (is[start] || seen[start]) continue;
    const place = [start];
    let isOpen = false;
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) { const p = place[n]!, x = p % width; if (!x || x === width - 1 || p < width || p >= is.length - width) isOpen = true; for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < is.length && !is[q] && !seen[q]) { seen[q] = 1; place.push(q); } }
    if (!isOpen && place.length <= most && !stays(place)) for (const p of place) out[p] = 1;
  }
  return out;
}
