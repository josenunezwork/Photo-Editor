/**
 * What lies along the rim of a change, point by point, held against the photo at the same place. Each pixel across the rim is asked two
 * things: is it, in the photo, of what was changed or of what stays, each also in shade; and did it change? Of what was changed and still
 * the same is old color that was left; of what stays and changed is a color that ran over. A shadow beside a thing is ground in shade,
 * and a fold is the thing in shade: neither counts. Where the two cannot be told apart, nothing is said.
 */
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { ringsOf, type KnownSquares } from '@/lib/pixelOps/maskRings';

/** Read so far to each side of the rim; the color of a side is read in these pixels off it. */
const REACH = 14, SIDE = [5, 7] as const;
/** The change must be so large, of 255, and what stays must stay. */
const SHIFT = 18, STAYS = 8;
/** An old color that is nearer than this to the new one, in any shade, is no line that anybody sees. */
const SEEN = 16;
/** So near to a side a pixel is of it; farther from both it is a third thing, a strap or a print, of which nothing is said. */
const OWN = [10, 20] as const;
/** Two materials that are nearer to each other than this, in any shade, cannot be told apart: a black cord on black leather. */
const APART = 24;
/** Two colors that are both darker than this are one material as soon as one is the other in shade: the strands of a black cord on black leather. */
const DARK = 70;
/** The light of one ground does not differ by more than this within a few pixels. */
const SEAM = 24;
/** A material is met again so much darker and lighter. */
const SHADE = [0.25, 1.12] as const;
/** From one point of a ring to the next, in pixels. */
export const POINT = 2;

type Rgb = [number, number, number];
export interface RimPoint {
  readonly x: number; readonly y: number;
  /** Pixels of old color that were left, and how far that color stands out; null where nothing changed enough to tell. */
  readonly left: number | null; readonly seen: number;
  /** Pixels by which the change goes over the photo's edge. `drift`: both together for this point nearly alone, below 0 where old color was left. */
  readonly over: number | null; readonly drift: number | null;
  /** The new color is that of what stays beside it, in some shade: ground goes on there. */
  readonly isGround: boolean;
  /** Right where the change ends there is a step now, and the photo has none there. */
  readonly isBorn: boolean;
  /** The step of light over the rim in the result where one ground should lie on both sides, less what the light does there anyway; `usual`: such a step a little farther out, where nothing changed. */
  readonly seam: number | null; readonly usual: number | null;
  /** The colors here: of what was changed, before and now, and of what stays beside it; null where they cannot be told apart. */
  readonly tint: { readonly old: Readonly<Rgb>; readonly fresh: Readonly<Rgb>; readonly stays: Readonly<Rgb> } | null;
}

const WIDE = REACH * 2 + 1;
/** Each value as the mean of `by` points of the ring to both sides. */
function evened(of: Float32Array, isIn: Uint8Array, by: number): Float32Array {
  const n = isIn.length, each = WIDE * 3, out = new Float32Array(of.length), sum = new Float64Array(each);
  let all = 0;
  const add = (i: number, way: 1 | -1): void => { const j = ((i % n) + n) % n; if (!isIn[j]) return; all += way; for (let k = 0, at = j * each; k < each; k += 1, at += 1) sum[k]! += way * of[at]!; };
  for (let i = -by; i <= by; i += 1) add(i, 1);
  for (let i = 0; i < n; i += 1) {
    if (isIn[i]) for (let k = 0, at = i * each; k < each; k += 1, at += 1) out[at] = sum[k]! / all;
    add(i - by, -1); add(i + by + 1, 1);
  }
  return out;
}

const ramp = (value: number, from: number, to: number): number => Math.min(1, Math.max(0, (value - from) / (to - from)));
/** How far a color is from another one in any shade. */
export function offShade(r: number, g: number, b: number, of: Readonly<Rgb>): number {
  const by = Math.min(SHADE[1], Math.max(SHADE[0], (r * of[0] + g * of[1] + b * of[2]) / Math.max(1, of[0] * of[0] + of[1] * of[1] + of[2] * of[2])));
  return Math.hypot(r - by * of[0], g - by * of[1], b - by * of[2]);
}

/** One list for each outline of `cover`, 255 where the picture changed; `off`: where its first pixel lies in the pictures. */
export function rimDrift(before: Pixels, after: Pixels, cover: Uint8Array, size: { readonly width: number; readonly height: number }, off: Pick<Box, 'left' | 'top'>, squares: KnownSquares | null = null): RimPoint[][] {
  const { height, width } = before, a = before.data, b = after.data;
  return ringsOf(cover, size, squares).map((ring) => {
    const n = ring.length, was = new Float32Array(n * WIDE * 3), now = new Float32Array(n * WIDE * 3), isIn = new Uint8Array(n);
    for (let i = 0; i < n; i += 1) {
      const from = ring[(i + n - 5) % n]!, to = ring[(i + 5) % n]!, long = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (long < 6) continue;
      const nx = (to[1] - from[1]) / long, ny = (from[0] - to[0]) / long, x = ring[i]![0] + off.left - 0.5, y = ring[i]![1] + off.top - 0.5;
      if (Math.min(x - Math.abs(nx) * REACH, y - Math.abs(ny) * REACH) < 0 || x + Math.abs(nx) * REACH > width - 1 || y + Math.abs(ny) * REACH > height - 1) continue;
      isIn[i] = 1;
      for (let o = 0; o < WIDE; o += 1) {
        const by = o - REACH, p = (Math.round(y + ny * by) * width + Math.round(x + nx * by)) * 4, at = (i * WIDE + o) * 3;
        for (let c = 0; c < 3; c += 1) { was[at + c] = a[p + c]!; now[at + c] = b[p + c]!; }
      }
    }
    const wasWide = evened(was, isIn, 4), nowWide = evened(now, isIn, 4), wasNear = evened(was, isIn, 1), nowNear = evened(now, isIn, 1);
    const inner = (of: Float32Array, i: number, c: number): number => { let sum = 0; for (let o = REACH - SIDE[1]; o <= REACH - SIDE[0]; o += 1) sum += of[(i * WIDE + o) * 3 + c]!; return sum / 3; }, outer = (of: Float32Array, i: number, c: number): number => { let sum = 0; for (let o = REACH + SIDE[0]; o <= REACH + SIDE[1]; o += 1) sum += of[(i * WIDE + o) * 3 + c]!; return sum / 3; };
    const light = (i: number, first: number, last: number): number => { let sum = 0; for (let o = first; o <= last; o += 1) { const at = (i * WIDE + o) * 3; sum += now[at]! * 0.3 + now[at + 1]! * 0.59 + now[at + 2]! * 0.11; } return sum / (last - first + 1); };
    const old: Rgb = [0, 0, 0], stays: Rgb = [0, 0, 0], fresh: Rgb = [0, 0, 0], staysNow: Rgb = [0, 0, 0];
    /** Of a pixel across: its share of old color that was left, its share of color that ran over, and how far the old color there is from the new one. */
    const shares = (wasOf: Float32Array, nowOf: Float32Array, at: number, out: Rgb): void => {
      const r = wasOf[at]!, g = wasOf[at + 1]!, b0 = wasOf[at + 2]!, u = nowOf[at]!, v = nowOf[at + 1]!, w = nowOf[at + 2]!, offOld = offShade(r, g, b0, old), offStays = offShade(r, g, b0, stays), moved = Math.hypot(u - r, v - g, w - b0);
      // In the new color it is the old one in its own shade, or the new one in any.
      const should = Math.hypot(u - Math.min(255, r * (fresh[0] + 4) / (old[0] + 4)), v - Math.min(255, g * (fresh[1] + 4) / (old[1] + 4)), w - Math.min(255, b0 * (fresh[2] + 4) / (old[2] + 4))), offNew = Math.min(should, offShade(u, v, w, fresh)), isOld = (offStays - offOld) / (offStays + offOld + 8), done = moved / (moved + offNew + 4);
      out[2] = offShade(r, g, b0, fresh);
      out[0] = out[2] > SEEN ? ramp(isOld, 0.1, 0.6) * ramp(1 - done, 0.5, 0.8) * (1 - ramp(offOld, ...OWN)) : 0;
      out[1] = moved > SHIFT ? ramp(-isOld, 0.1, 0.6) * ramp(done, 0.5, 0.8) * (1 - ramp(offStays, ...OWN)) : 0;
    };
    const share: Rgb = [0, 0, 0], close: Rgb = [0, 0, 0], wide: Rgb = [0, 0, 0];
    /** One material lies from right beside the rim to a little farther out: else what is read farther out says nothing of what lies at the rim. */
    const isOne = (i: number, from: number, to: number): boolean => { for (let c = 0; c < 3; c += 1) { const a0 = i * WIDE * 3 + c; close[c] = (wasWide[a0 + from * 3]! + wasWide[a0 + (from + 1) * 3]!) / 2; wide[c] = (wasWide[a0 + to * 3]! + wasWide[a0 + (to + 1) * 3]!) / 2; } return Math.min(offShade(...close, wide), offShade(...wide, close)) < APART; };
    return ring.map(([x, y], i): RimPoint => {
      const at = { x: x + off.left, y: y + off.top }, none: RimPoint = { ...at, left: null, seen: 0, over: null, drift: null, isGround: false, isBorn: false, seam: null, usual: null, tint: null };
      if (!isIn[i]) return none;
      let step = 0, shift = 0, still = 0;
      for (let c = 0; c < 3; c += 1) {
        old[c] = inner(wasWide, i, c); stays[c] = outer(wasWide, i, c); fresh[c] = inner(nowWide, i, c); staysNow[c] = outer(nowWide, i, c);
        step += (staysNow[c]! - fresh[c]!) ** 2; shift += (fresh[c]! - old[c]!) ** 2; still = Math.max(still, Math.abs(staysNow[c]! - stays[c]!));
      }
      if (still > STAYS) return none;
      const isGround = offShade(...fresh, staysNow) < 16 && offShade(...staysNow, fresh) < 16;
      let seam: number | null = null, usual: number | null = null;
      if (step < 24 * 24) {
        const deep = light(i, 1, 4), near = light(i, REACH - 6, REACH - 3), by = light(i, REACH + 2, REACH + 5), far = light(i, WIDE - 5, WIDE - 2);
        usual = by - far;
        // With the edge of a thing right beside it, a step says nothing of the ground.
        if (Math.max(Math.abs(deep - near), Math.abs(by - far)) < SEAM) seam = near - by - (deep - near) * 0.4 - (by - far) * 0.4;
      }
      if (Math.sqrt(shift) < SHIFT || (Math.max(...old, ...stays) < DARK ? Math.min : Math.max)(offShade(...stays, old), offShade(...old, stays)) < APART) return { ...none, isGround, seam, usual };
      let left = 0, seen = 0, over: number | null = 0, drift = 0;
      for (let o = REACH - 4; o <= REACH + 4; o += 1) {
        const p = (i * WIDE + o) * 3;
        shares(wasWide, nowWide, p, share); left += share[0]; seen += share[0] * share[2]; over += share[1];
        shares(wasNear, nowNear, p, share); drift += share[1] - share[0];
      }
      const sum = left;
      // Stones as light as the cup they lie behind are no rest of its color: what is met farther off the rim as well says nothing.
      let same = 0, alike = 0;
      for (let o = 5; o <= REACH; o += 1) { shares(wasWide, nowWide, (i * WIDE + REACH + o) * 3, share); same += share[0]; shares(wasWide, nowWide, (i * WIDE + REACH - o) * 3, share); alike += share[1]; }
      left = Math.max(0, left - same); over = isOne(i, REACH + 3, REACH + 8) ? Math.max(0, over - alike) : null;
      const stepIn = (of: Float32Array): number => { let sum = 0; for (let c = 0; c < 3; c += 1) { const a0 = (i * WIDE + REACH) * 3 + c; sum += (of[a0 - 9]! + of[a0 - 6]! - of[a0 + 6]! - of[a0 + 9]!) ** 2 / 4; } return Math.sqrt(sum); }, born = stepIn(nowWide);
      return { ...at, left, seen: sum > 0 ? seen / sum : 0, over, drift, isGround, isBorn: born > SEEN && stepIn(wasWide) < 0.5 * born, seam, usual, tint: { old: [...old], fresh: [...fresh], stays: [...stays] } };
    });
  });
}
