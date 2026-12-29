/**
 * A hole is drawn in a small picture and is often too small: the image model takes the whole hand away, and a finger
 * comes back because the hole ended before it. What the model changed on from the hole belongs to the hole.
 */
import { stepsTo } from '@/lib/automation/askChain/maskReport';

/** Of 255, meant over a small window: past this it is another thing and not another grain. */
const LEAST = 16;
/** From the hole to where the change goes on. */
const GAP = 4;
/** More than this many holes, or this share of the part: it drew another picture, and nothing says where to stop. */
const MOST_HOLES = 1.5, MOST_SHARE = 0.6;

export interface Reached { readonly hole: Uint8Array; /** Pixels beyond the hole that was asked for. */ readonly more: number }

/** Mean difference in a window about each pixel, signed first: grain and an edge half a pixel off cancel out. */
function changed(now: Uint8Array, was: Uint8Array, width: number, height: number, by: number): Uint8Array {
  const out = new Uint8Array(width * height), sums = new Float64Array((width + 1) * (height + 1));
  for (let c = 0; c < 3; c += 1) {
    for (let y = 0; y < height; y += 1) { let row = 0; for (let x = 0; x < width; x += 1) { const at = (y * width + x) * 4 + c; row += now[at]! - was[at]!; sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row; } }
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const l = Math.max(0, x - by), r = Math.min(width, x + by + 1), t = Math.max(0, y - by) * (width + 1), b = Math.min(height, y + by + 1) * (width + 1), mean = Math.abs(sums[b + r]! - sums[b + l]! - sums[t + r]! + sums[t + l]!) / ((r - l) * (b - t) / (width + 1));
      if (mean > out[y * width + x]!) out[y * width + x] = Math.min(255, mean);
    }
  }
  return out;
}

/** The hole with what was changed on from it, never into `keep`. The hole as it was when the change has no end. */
export function reachOf(now: Uint8Array, was: Uint8Array, hole: Uint8Array, keep: Uint8Array | undefined, width: number, height: number): Reached {
  const by = Math.max(2, Math.round(Math.max(width, height) / 350)), change = changed(now, was, width, height, by), isKept = (p: number): boolean => keep?.[p] === 1;
  // How much it changed what it was not asked for: a reply that is lighter all over has no edge to stop at.
  const far = stepsTo((p) => hole[p] === 1, width, height, 41), counts = new Uint32Array(256);
  let asked = 0, rest = 0;
  for (let p = 0; p < hole.length; p += 1) { if (hole[p]) asked += 1; else if (far[p]! > 40 && !isKept(p)) { counts[change[p]!]! += 1; rest += 1; } }
  let usual = 0;
  for (let below = counts[0]!; usual < 255 && below < rest * 0.8; below += counts[usual]!) usual += 1;
  const least = Math.max(LEAST, usual * 2), all = Uint8Array.from(hole, (is) => (is ? 1 : 0)), front: number[] = [];
  for (let p = 0; p < hole.length; p += 1) if (!hole[p] && far[p]! <= GAP && change[p]! > least && !isKept(p)) { all[p] = 1; front.push(p); }
  while (front.length) { const p = front.pop()!, x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < all.length && !all[q] && change[q]! > least && !isKept(q)) { all[q] = 1; front.push(q); } }
  // The soft edge of what went is a little further out.
  const edge = stepsTo((p) => all[p] === 1 && !hole[p], width, height, by + 3), out = all.map((is, p) => (is || (edge[p]! <= by + 2 && !isKept(p)) ? 1 : 0)), more = out.reduce((sum, is) => sum + is, 0) - asked;
  return more > asked * MOST_HOLES || more + asked > Math.max(asked, hole.length * MOST_SHARE) || more < 40 ? { hole: Uint8Array.from(hole, (is) => (is ? 1 : 0)), more: 0 } : { hole: out, more };
}
