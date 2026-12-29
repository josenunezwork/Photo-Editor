/**
 * A hole is drawn in a small picture and is often too small: the image model takes the whole hand away, and a finger
 * comes back because the hole ended before it. What the model changed on from the hole belongs to the hole: another
 * color, or sharp wood where the photo is soft; else a hard line shows where the hole ended.
 */
import { stepsTo } from '@/lib/automation/askChain/maskReport';

/** Of 255, meant over a small window: past this it is another thing and not another grain. */
const LEAST = 16, MOST_LEAST = 28;
/** How much finer or coarser the grain has to be, and by how much at least, to be another surface. */
const FINER = 2.2, FINER_BY = 2.5;
/** From the hole to where the change goes on. */
const GAP = 4;
/** More than this many holes, or this share of the part: it drew another picture, and nothing says where to stop. */
const MOST_HOLES = 2.5, MOST_SHARE = 0.7;

export interface Reached { readonly hole: Uint8Array; /** Pixels beyond the hole that was asked for. */ readonly more: number }

/** The mean of `of` in a window of `by` pixels to every side. */
function meant(of: (p: number) => number, width: number, height: number, by: number): Float32Array {
  const out = new Float32Array(width * height), sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) { let row = 0; for (let x = 0; x < width; x += 1) { row += of(y * width + x); sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row; } }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const l = Math.max(0, x - by), r = Math.min(width, x + by + 1), top = Math.max(0, y - by), bottom = Math.min(height, y + by + 1);
    out[y * width + x] = (sums[bottom * (width + 1) + r]! - sums[bottom * (width + 1) + l]! - sums[top * (width + 1) + r]! + sums[top * (width + 1) + l]!) / ((r - l) * (bottom - top));
  }
  return out;
}
const light = (of: Uint8Array, p: number): number => of[p * 4]! * 0.3 + of[p * 4 + 1]! * 0.59 + of[p * 4 + 2]! * 0.11;
function grain(of: Uint8Array, width: number, height: number, by: number): Float32Array {
  return meant((p) => { const x = p % width; return x === 0 || x === width - 1 || p < width || p >= width * (height - 1) ? 0 : Math.abs(4 * light(of, p) - light(of, p - 1) - light(of, p + 1) - light(of, p - width) - light(of, p + width)); }, width, height, by);
}

/** The hole with what was changed on from it, never into `keep`. The hole as it was when the change has no end. */
export function reachOf(now: Uint8Array, was: Uint8Array, hole: Uint8Array, keep: Uint8Array | undefined, width: number, height: number): Reached {
  const by = Math.max(2, Math.round(Math.max(width, height) / 350)), all = Uint8Array.from(hole, (is) => (is ? 1 : 0)), asked = all.reduce((sum, is) => sum + is, 0), isKept = (p: number): boolean => keep?.[p] === 1;
  // Signed first: grain, and an edge half a pixel off, cancel out.
  const change = new Float32Array(hole.length);
  for (let c = 0; c < 3; c += 1) meant((p) => now[p * 4 + c]! - was[p * 4 + c]!, width, height, by).forEach((mean, p) => { change[p] = Math.max(change[p]!, Math.abs(mean)); });
  const fineNow = grain(now, width, height, by * 3), fineWas = grain(was, width, height, by * 3), isOther = (p: number): boolean => { const a = fineNow[p]!, b = fineWas[p]!; return Math.abs(a - b) > FINER_BY && (a > b * FINER || b > a * FINER); };
  // How much it changed what it was not asked for: a reply that is a little lighter all over has no edge to stop at.
  const far = stepsTo((p) => hole[p] === 1, width, height, 41), rest: number[] = [];
  for (let p = 0; p < hole.length; p += 7) if (!hole[p] && far[p]! > 40 && !isKept(p)) rest.push(change[p]!);
  rest.sort((one, other) => one - other);
  const least = Math.min(MOST_LEAST, Math.max(LEAST, (rest[rest.length >> 1] ?? 0) * 2)), isNew = (p: number): boolean => !isKept(p) && (change[p]! > least || isOther(p));
  const spread = (front: number[]): void => { while (front.length) { const p = front.pop()!, x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < all.length && !all[q] && isNew(q)) { all[q] = 1; front.push(q); } } };
  const first: number[] = [];
  for (let p = 0; p < hole.length; p += 1) if (!hole[p] && far[p]! <= GAP && isNew(p)) { all[p] = 1; first.push(p); }
  spread(first);
  // The soft edge of what went is a little further out.
  const edge = stepsTo((p) => all[p] === 1 && !hole[p], width, height, by + 3), out = all.map((is, p) => (is || (edge[p]! <= by + 2 && !isKept(p)) ? 1 : 0));
  enclosed(out, width, asked * 0.05, isKept);
  forgotten(out, hole, now, was, width, height, by, asked * 0.05, (p) => isNew(p) && change[p]! > least * 1.4);
  if (keep) keep.forEach((is, p) => { if (is && !hole[p]) out[p] = 0; });
  const more = out.reduce((sum, is) => sum + is, 0) - asked;
  return more > asked * MOST_HOLES || more + asked > Math.max(asked, hole.length * MOST_SHARE) || more < 40 ? { hole: Uint8Array.from(hole, (is) => (is ? 1 : 0)), more: 0 } : { hole: out, more };
}

/** What lies just outside of a place's box. */
function stepsAround(place: readonly number[], width: number, height: number, by: number): number[] {
  let left = width, right = 0, top = height, bottom = 0;
  for (const p of place) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); }
  const out: number[] = [];
  for (let y = Math.max(0, top - by); y <= Math.min(height - 1, bottom + by); y += 1) for (let x = Math.max(0, left - by); x <= Math.min(width - 1, right + by); x += 1) if (x < left || x > right || y < top || y > bottom) out.push(y * width + x);
  return out;
}

/** A crumb beside the outline: small, near, and it stood out before and does not now. What the model put there anew stands out more, and is not taken. */
function forgotten(all: Uint8Array, hole: Uint8Array, now: Uint8Array, was: Uint8Array, width: number, height: number, by: number, most: number, isNew: (p: number) => boolean): void {
  let left = width, right = 0, top = height, bottom = 0;
  hole.forEach((is, p) => { if (is) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); } });
  const aside = Math.max(24, Math.round((right - left) * 0.12)), above = Math.max(24, Math.round((bottom - top) * 0.12)), seen = new Uint8Array(all.length);
  for (let y = Math.max(0, top - above); y < Math.min(height, bottom + above); y += 1) for (let x = Math.max(0, left - aside); x < Math.min(width, right + aside); x += 1) {
    const start = y * width + x;
    if (all[start] || seen[start] || !isNew(start)) continue;
    const place = [start];
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) { const p = place[n]!, i = p % width; for (const q of [i > 0 ? p - 1 : -1, i < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < all.length && !all[q] && !seen[q] && isNew(q)) { seen[q] = 1; place.push(q); } }
    if (place.length < 20 || place.length > most) continue;
    // Against the ground around it: a crumb is as even in itself as the wood.
    const ring = stepsAround(place, width, height, by * 3), mean = (of: Uint8Array, list: readonly number[]): number => list.reduce((sum, p) => sum + light(of, p), 0) / Math.max(1, list.length), apart = (of: Uint8Array): number => Math.abs(mean(of, place) - mean(of, ring));
    if (apart(was) > apart(now) * 1.6) for (const p of place) for (let j = -by - 1; j <= by + 1; j += 1) for (let i = -by - 1; i <= by + 1; i += 1) { const q = p + j * width + i; if (q >= 0 && q < all.length && Math.abs(q % width - p % width) <= by + 1) all[q] = 1; }
  }
}

/** Small places left standing in the middle of what goes, where the old and the new happen to be alike, go too. */
function enclosed(all: Uint8Array, width: number, most: number, isKept: (p: number) => boolean): void {
  const seen = new Uint8Array(all.length);
  for (let start = 0; start < all.length; start += 1) {
    if (all[start] || seen[start] || isKept(start)) continue;
    const place = [start];
    let isOpen = false;
    seen[start] = 1;
    for (let n = 0; n < place.length; n += 1) {
      const p = place[n]!, x = p % width;
      if (x === 0 || x === width - 1 || p < width || p >= all.length - width) isOpen = true;
      for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < all.length && !all[q] && !seen[q] && !isKept(q)) { seen[q] = 1; place.push(q); }
    }
    if (!isOpen && place.length <= most) for (const p of place) all[p] = 1;
  }
}
