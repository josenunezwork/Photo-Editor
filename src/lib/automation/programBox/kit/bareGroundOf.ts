/**
 * A photo with an even ground, without the thing on it and without its shadow. The ground's light is a smooth field (like.ts); the shadow is where it is
 * darker than that, and there the ground gets its light back and keeps its own grain. Null where the ground is not even: then it has to be filled.
 */
import { SRGB8_TO_LINEAR as LINEAR } from '@/lib/marketplace/color';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

import { lightOf } from './evenField';
import { groundOf } from './like';
import { BELOW, FOLLOWED, liesFlat } from './ownShadow';
import type { Picture } from './pictures';
import { grainAt, shownOf } from './shownLight';

export interface BareGround extends Picture { /** Told by its field and not filled: all that is darker beside the thing is its shadow. */ readonly isEven?: true; /** Filled with the light of what lies around, without its boards and threads. */ readonly isSoft?: boolean }

/** So much of the rim has to be of one ground; and beside the thing so few cells may be anything else. */
const EVEN = 0.8, OTHER = 0.03;
/** Darker than the ground by this, as a logarithm, begins its shadow; a line of the floor or a wall behind is less. */
const SHADE = 0.035, TINT = 0.1;
/** A soft patch of light on the floor is no more than that; what is lighter is another thing. */
const LIT = 0.21;
/** Cells around the thing that show some of it. */
const BESIDE = 2;
/** So dark right at its foot there is hardly any ground left to give light to: the field takes its place. */
const FOOT = 0.3;
/** A shadow runs out within so many times the thing's long side; what is dark farther off, or does not touch it, is the ground's own. */
const REACH = 0.8;
/** Steps of 256 that the grain of a ground makes at most. */
const GRAIN = 5;
/** And so near to it, in shares of that way, another thing or a corner of the photo in another light counts. */
const CLOSE = 0.35;
/** So much of a row at each side tells what the ground is like there. */
const ENDS = 0.03;

export function bareGroundOf(photo: Picture, thing: Picture): BareGround | null {
  const { cells: { h, logs, w }, even, field } = groundOf(photo, thing);
  if (even < EVEN) return null;
  const count = w * h, isThing = new Uint8Array(count), l = thing.left - (photo.left || 0), t = thing.top - (photo.top || 0), off = new Float32Array(count * 3), isShade = new Uint8Array(count), known = new Uint8Array(count);
  for (let v = 0; v < thing.height; v += 2) for (let u = 0; u < thing.width; u += 2) if (thing.data[(v * thing.width + u) * 4 + 3]! > 8) { const x = Math.floor((u + l) * w / photo.width), y = Math.floor((v + t) * h / photo.height); for (let j = Math.max(0, y - BESIDE); j <= Math.min(h - 1, y + BESIDE); j += 1) for (let i = Math.max(0, x - BESIDE); i <= Math.min(w - 1, x + BESIDE); i += 1) isThing[j * w + i] = 1; }
  for (let p = 0; p < count; p += 1) {
    const u = (p % w + 0.5) / w, v = (Math.floor(p / w) + 0.5) / h, own = [0, 1, 2].map((c) => logs[p * 3 + c]! - field.log(u, v, c));
    for (let c = 0; c < 3; c += 1) off[p * 3 + c] = own[c]!;
  }
  // A wall that gets darker toward the floor is so from side to side, a shadow is not: what both ends of a row have belongs to the ground.
  const rows = new Float32Array(h * 3), ends = Math.max(2, Math.round(w * ENDS));
  for (let y = 0; y < h; y += 1) {
    const both = [0, w - ends].map((x) => (Array.from({ length: ends }, (_, n) => y * w + x + n).some((p) => isThing[p]) ? null : [0, 1, 2].map((c) => { let sum = 0; for (let n = 0; n < ends; n += 1) sum += off[(y * w + x + n) * 3 + c]!; return sum / ends; })));
    if (!both[0] || !both[1]) continue;
    const row = lightOf(both[0], 0) > lightOf(both[1], 0) ? both[0] : both[1];
    for (let c = 0; c < 3; c += 1) { rows[y * 3 + c] = row[c]!; for (let x = 0; x < w; x += 1) off[(y * w + x) * 3 + c]! -= row[c]!; }
  }
  for (let p = 0; p < count; p += 1) if (!isThing[p] && lightOf(off, p) < -SHADE) isShade[p] = 1;
  // Only what touches the thing is its shadow.
  const reach = Math.max(4, Math.round(REACH * Math.max(thing.width * w / photo.width, thing.height * h / photo.height))), steps = stepsTo((p) => isThing[p] === 1, w, h, reach + 1), queue: number[] = [], own = new Uint8Array(count);
  const take1 = (q: number): void => { if (isShade[q] && !own[q] && !isThing[q] && steps[q]! <= reach) { own[q] = 1; queue.push(q); } }, around = (p: number): void => { const x = p % w; if (x > 0) take1(p - 1); if (x < w - 1) take1(p + 1); if (p >= w) take1(p - w); if (p + w < count) take1(p + w); };
  for (let p = 0; p < count; p += 1) if (isThing[p]) around(p);
  while (queue.length) around(queue.pop()!);
  // A thing in the air has its shadow apart from it, below: it is no ground either.
  const at = { left: l * w / photo.width, top: t * h / photo.height, right: (l + thing.width) * w / photo.width, bottom: (t + thing.height) * h / photo.height }, seen = own.slice();
  for (let from = 0; from < count; from += 1) {
    if (!isShade[from] || seen[from] || steps[from]! > reach) continue;
    const all = [from], part = { left: w, top: h, right: 0, bottom: 0 }, goOn = (is: (q: number) => boolean): void => { for (const p of all) { const x = p % w; for (const q of [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]) if (q >= 0 && q < count && !seen[q] && !isThing[q] && steps[q]! <= reach && is(q)) { seen[q] = 1; all.push(q); } } };
    let below = 0;
    seen[from] = 1;
    goOn((q) => isShade[q] === 1);
    for (const p of all) { const x = p % w, y = (p - x) / w; part.left = Math.min(part.left, x); part.right = Math.max(part.right, x + 1); part.top = Math.min(part.top, y); part.bottom = Math.max(part.bottom, y + 1); if (x >= at.left && x < at.right) below += 1; }
    if (below < all.length * BELOW || !liesFlat(part, at)) continue;
    goOn((q) => lightOf(off, q) < -SHADE * FOLLOWED && Math.floor(q / w) >= (at.top + at.bottom) / 2);
    for (const p of all) own[p] = 1;
  }
  // What is neither ground nor shadow close to it is another thing, and then the field is not all that lies behind this one.
  let other = 0, open = 0;
  for (let p = 0; p < count; p += 1) if (!isThing[p] && steps[p]! <= reach * CLOSE) { const tint = Math.hypot(off[p * 3]! - off[p * 3 + 1]!, off[p * 3 + 2]! - off[p * 3 + 1]!); open += 1; if (tint > TINT * (own[p] ? 4 : 1.5) || lightOf(off, p) > LIT) other += 1; }
  if (other > open * OTHER) return null;
  const isHole = isThing.slice();
  for (let p = 0; p < count; p += 1) { if (own[p] && lightOf(off, p) < -FOOT) isHole[p] = 1; if (!isThing[p] && !own[p]) known[p] = 1; }
  // The soft end of a shadow is no ground to go by.
  const near = (is: Uint8Array, by: number): Uint8Array => { const out = is.slice(); for (let p = 0; p < count; p += 1) if (is[p]) { const x = p % w, y = (p - x) / w; for (let j = Math.max(0, y - by); j <= Math.min(h - 1, y + by); j += 1) for (let i = Math.max(0, x - by); i <= Math.min(w - 1, x + by); i += 1) out[j * w + i] = 1; } return out; };
  const taken = near(own, 3), hole = near(isHole, 0);
  // What the field misses of the ground, a floor line or a corner, runs on under the thing.
  const rest = new Float32Array(count * 3), is = Uint8Array.from(known, (one, p) => Number(one && !taken[p] && !hole[p]));
  for (let p = 0; p < count; p += 1) if (is[p]) for (let c = 0; c < 3; c += 1) rest[p * 3 + c] = off[p * 3 + c]!;
  for (let far = Math.max(w, h) >> 1; far >= 1; far = far > 1 ? Math.floor(far / 1.6) : 0) {
    const was = rest.slice(), line = new Float32Array(3);
    for (let p = 0; p < count; p += 1) { if (is[p]) continue; const x = p % w, y = (p - x) / w; line.fill(0); let many = 0; for (const [u, v] of [[-far, 0], [far, 0], [0, -far], [0, far]] as const) { const i = x + u, j = y + v; if (i < 0 || j < 0 || i >= w || j >= h) continue; const q = (j * w + i) * 3; many += 1; for (let c = 0; c < 3; c += 1) line[c]! += was[q + c]!; } if (many) for (let c = 0; c < 3; c += 1) rest[p * 3 + c] = line[c]! / many; }
  }
  for (let p = 0; p < count; p += 1) for (let c = 0; c < 3; c += 1) { const row = rows[Math.floor(p / w) * 3 + c]!; rest[p * 3 + c]! += row; off[p * 3 + c]! += row; }
  // How much light each place is missing; in the thing itself there is only the ground's own.
  const lack = new Float32Array(count * 3), soft = new Float32Array(count * 3), take = new Float32Array(count);
  for (let p = 0; p < count; p += 1) { const x = p % w, y = (p - x) / w; let sum = 0, many = 0; for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j += 1) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i += 1) { sum += hole[j * w + i]!; many += 1; } take[p] = isThing[p] ? 1 : sum / many; const fades = Math.min(1, Math.max(0, (1 - steps[p]! / reach) * 2.5)); for (let c = 0; c < 3; c += 1) lack[p * 3 + c] = taken[p] && !isThing[p] ? (rest[p * 3 + c]! - off[p * 3 + c]!) * fades : 0; }
  for (let p = 0; p < count; p += 1) { const x = p % w, y = (p - x) / w; let many = 0; for (let j = Math.max(0, y - 1); j <= Math.min(h - 1, y + 1); j += 1) for (let i = Math.max(0, x - 1); i <= Math.min(w - 1, x + 1); i += 1) { const q = j * w + i; if (isThing[q]) continue; many += 1; for (let c = 0; c < 3; c += 1) soft[p * 3 + c]! += lack[q * 3 + c]!; } if (many) for (let c = 0; c < 3; c += 1) soft[p * 3 + c]! /= many; }
  const out = new Uint8ClampedArray(photo.data), light = LINEAR, shown = shownOf;
  for (let y = 0; y < photo.height; y += 1) {
    const v = Math.min(h - 1, Math.max(0, (y + 0.5) * h / photo.height - 0.5)), j = Math.floor(v), dv = v - j, below = Math.min(h - 1, j + 1);
    for (let x = 0; x < photo.width; x += 1) {
      const u = Math.min(w - 1, Math.max(0, (x + 0.5) * w / photo.width - 0.5)), i = Math.floor(u), du = u - i, beside = Math.min(w - 1, i + 1), a = j * w + i, b = j * w + beside, c = below * w + i, d = below * w + beside;
      const at = (of: Float32Array, n: number, k: number): number => (of[a * n + k]! * (1 - du) + of[b * n + k]! * du) * (1 - dv) + (of[c * n + k]! * (1 - du) + of[d * n + k]! * du) * dv, full = at(take, 1, 0), p = (y * photo.width + x) * 4;
      if (full <= 0 && !taken[a] && !taken[b] && !taken[c] && !taken[d]) continue;
      for (let k = 0; k < 3; k += 1) {
        const more = full < 1 ? at(soft, 3, k) : 0, own = full < 1 ? shown(light[photo.data[p + k]!]! * Math.exp(more)) : 0;
        if (full <= 0 && more < 0.05) { out[p + k] = own; continue; }
        // Where much light came back, a thread of the thing or its dark line would stand there as a streak: no more than grain is left of it.
        const bare = shown(Math.exp(field.log((x + 0.5) / photo.width, (y + 0.5) / photo.height, k) + at(rest, 3, k)) - 0.003), sure = Math.min(1, Math.max(0, (more - 0.05) / 0.1, full * 4));
        out[p + k] = (bare + grainAt(p + k)) * full + (own + (Math.min(bare + GRAIN, Math.max(bare - GRAIN, own)) - own) * sure) * (1 - full);
      }
    }
  }
  return { ...photo, data: out, isEven: true };
}
