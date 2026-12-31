/**
 * How far the rim of a change lies from the photo's own edge, pixel by pixel along it. The photo tells how much of the old color each
 * pixel across the rim holds, the result how much of the change it got: more old color than change is a line that was left, more change
 * than old color ran over the edge, and where the two take turns the outline is bumpy. A fold or a shade counts in both and cancels out.
 */
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { ringsOf } from '@/lib/pixelOps/maskRings';

/** Read so far to each side of the rim; from the second on lie the plain colors of the two sides. */
const REACH = 14, PLAIN = 9;
/** The two sides, and the old and the new color, must be so far apart, of 255, for anything to be told. */
const SIDES = 30, SHIFT = 22;
/** Less than this and more than that of its change is missing: between the two it counts in part. */
const LACKS = [0.4, 0.75] as const;
/** From one point of a ring to the next, in pixels. */
export const POINT = 2;

export interface RimPoint {
  readonly x: number; readonly y: number;
  /** Whether both sides could be told apart here. */
  readonly isTold: boolean;
  /** Pixels of old color beyond the change, and of change beyond the old color. */
  readonly left: number; readonly over: number;
  /** How far the old color is from the new one. */
  readonly shift: number;
  /** The step of light over the rim in the result, less what the light does there anyway; null where the two sides are not one ground. */
  readonly seam: number | null;
}

const ramp = (value: number, [from, to]: readonly [number, number]): number => Math.min(1, Math.max(0, (value - from) / (to - from)));

/** One list for each outline of `cover`, 255 where the picture changed; `off`: where its first pixel lies in the pictures. */
export function rimDrift(before: Pixels, after: Pixels, cover: Uint8Array, size: { readonly width: number; readonly height: number }, off: Pick<Box, 'left' | 'top'>): RimPoint[][] {
  const { height, width } = before, wide = REACH * 2 + 1, a = before.data, b = after.data;
  return ringsOf(cover, size).map((ring) => {
    const n = ring.length, was = new Float32Array(n * wide * 3), now = new Float32Array(n * wide * 3), isIn = new Uint8Array(n), out: RimPoint[] = [];
    for (let i = 0; i < n; i += 1) {
      const from = ring[(i + n - 5) % n]!, to = ring[(i + 5) % n]!, long = Math.hypot(to[0] - from[0], to[1] - from[1]);
      if (long < 4) continue;
      const nx = (to[1] - from[1]) / long, ny = (from[0] - to[0]) / long, x = ring[i]![0] + off.left - 0.5, y = ring[i]![1] + off.top - 0.5;
      if (Math.min(x - Math.abs(nx) * REACH, y - Math.abs(ny) * REACH) < 0 || x + Math.abs(nx) * REACH > width - 1 || y + Math.abs(ny) * REACH > height - 1) continue;
      isIn[i] = 1;
      for (let o = 0; o < wide; o += 1) {
        // Half a pixel out: the first one beyond the rim, and not the rim itself.
        const by = o - REACH + (o >= REACH ? 0.5 : -0.5), p = (Math.round(y + ny * by) * width + Math.round(x + nx * by)) * 4, at = (i * wide + o) * 3;
        for (let c = 0; c < 3; c += 1) { was[at + c] = a[p + c]!; now[at + c] = b[p + c]!; }
      }
    }
    /** The mean color of some of the pixels across, over a few points of the ring. */
    const plain = (of: Float32Array, first: number, last: number): Float32Array => {
      const own = new Float32Array(n * 4), sum = new Float32Array(n * 3);
      for (let i = 0; i < n; i += 1) if (isIn[i]) { for (let o = first; o <= last; o += 1) for (let c = 0; c < 3; c += 1) own[i * 4 + c]! += of[(i * wide + o) * 3 + c]! / (last - first + 1); own[i * 4 + 3] = 1; }
      for (let i = 0; i < n; i += 1) { let all = 0; for (let k = -4; k <= 4; k += 1) { const j = (i + k + n) % n; if (!own[j * 4 + 3]) continue; all += 1; for (let c = 0; c < 3; c += 1) sum[i * 3 + c]! += own[j * 4 + c]!; } for (let c = 0; c < 3; c += 1) sum[i * 3 + c]! /= Math.max(1, all); }
      return sum;
    };
    const last = wide - 1, old = plain(was, 0, REACH - PLAIN), fresh = plain(now, 0, REACH - PLAIN), beside = plain(was, REACH + PLAIN, last), besideNow = plain(now, REACH + PLAIN, last);
    const light = (i: number, first: number, end: number): number => { let sum = 0; for (let o = first; o <= end; o += 1) { const at = (i * wide + o) * 3; sum += now[at]! * 0.3 + now[at + 1]! * 0.59 + now[at + 2]! * 0.11; } return sum / (end - first + 1); };
    for (let i = 0; i < n; i += 1) {
      const [x, y] = [ring[i]![0] + off.left, ring[i]![1] + off.top], r = i * 3, none: RimPoint = { x, y, isTold: false, left: 0, over: 0, shift: 0, seam: null };
      if (!isIn[i]) { out.push(none); continue; }
      let sides = 0, shift = 0, still = 0, one = 0;
      for (let c = 0; c < 3; c += 1) { sides += (old[r + c]! - beside[r + c]!) ** 2; shift += (fresh[r + c]! - old[r + c]!) ** 2; still = Math.max(still, Math.abs(besideNow[r + c]! - beside[r + c]!)); one = Math.max(one, Math.abs(fresh[r + c]! - besideNow[r + c]!)); }
      let seam: number | null = null;
      if (one < 25 && still < 6) {
        const near = light(i, REACH - 6, REACH - 3), deep = light(i, 0, 3), by = light(i, REACH + 3, REACH + 6), far = light(i, last - 3, last);
        seam = near - by - ((deep - near) + (by - far)) * 0.7;
      }
      if (Math.sqrt(sides) < SIDES || Math.sqrt(shift) < SHIFT || still > 10) { out.push({ ...none, seam }); continue; }
      /** Of a pixel across: its share of the old color, below 0 where it is of a third one, and its share of the change. */
      const shares = (o: number): readonly [number, number] => {
        const at = (i * wide + o) * 3;
        let own = 0, moved = 0, aside = 0;
        for (let c = 0; c < 3; c += 1) { own += (was[at + c]! - beside[r + c]!) * (old[r + c]! - beside[r + c]!); moved += (now[at + c]! - was[at + c]!) * (fresh[r + c]! - old[r + c]!); }
        own /= sides; moved /= shift;
        for (let c = 0; c < 3; c += 1) aside += (was[at + c]! - beside[r + c]! - own * (old[r + c]! - beside[r + c]!)) ** 2;
        return [aside > Math.max(900, sides * 0.16) ? -1 : own, moved];
      };
      let left = 0, over = 0;
      for (let o = REACH - 3; o < REACH + PLAIN; o += 1) { const [own, moved] = shares(o); if (own < 0.2) { if (o >= REACH) break; continue; } left += Math.min(1, own) * ramp(1 - moved / Math.min(1, own), LACKS); }
      for (let o = REACH - 1; o > REACH - PLAIN; o -= 1) { const [own, moved] = shares(o); if (own > 0.4 || own <= -1) { if (o < REACH - 2) break; continue; } over += Math.min(1, Math.max(0, moved - Math.max(0, own) - 0.15) / 0.6); }
      out.push({ x, y, isTold: true, left, over, shift: Math.sqrt(shift), seam });
    }
    return out;
  });
}
