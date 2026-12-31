/** The outlines of a mask that holds whole things; null where it holds letters, lines or many small marks, that go to the pixel. */
import { ringsOf } from '@/lib/pixelOps/maskRings';
import { stepsTo } from '@/lib/pixelOps/stepsTo';
import type { Mask } from './maskOf';
import { HALF } from './maskPixels';

/** A thing is so thick from its middle to its rim, in shares of the photo's long side, and in pixels at least; and there are no more of them than that. */
const THICK = 0.012, LEAST = 8, MOST = 6;
/** So many points an outline has at most: more tell no more. */
const POINTS = 120;
/** A handle or a strap leaves holes of less than that share of the thing; a frame or a wreath is mostly hole, and what goes there is only its rim. */
const HOLES = 0.4;
/** Around the thing, in shares of its long side, lies the ground that is held against what shows through a hole; looked at in so many spots; its rim is mixed for so many pixels. */
const ROUND = 0.15, SPOTS = 6000, MIXED = 3;
/** Another thing shows through where so much of the hole has a tint that the ground has nowhere, or is lighter than all of it, by so much of 255. In the shadow of the handle the ground is darker, and still the ground. */
const OTHER = 0.1, OFF = 14;

/** Whether only the ground shows through the holes. */
function isGroundIn({ box, data, height, picture, width }: Mask, whole: Mask): boolean {
  const room = Math.max(MIXED * 3, Math.round(ROUND * Math.max(box.right - box.left, box.bottom - box.top))), left = Math.max(0, box.left - room), top = Math.max(0, box.top - room), right = Math.min(width, box.right + room), bottom = Math.min(height, box.bottom + room), wide = right - left, high = bottom - top, at = (p: number): number => (Math.floor(p / wide) + top) * width + p % wide + left;
  const far = stepsTo((p) => data[at(p)]! > 0, wide, high, MIXED + 1), hop = Math.max(1, Math.floor(far.length / SPOTS / 4)), tones = (q: number): readonly number[] => { const [r, g, b] = [0, 1, 2].map((c) => picture.data[q * 4 + c]!) as [number, number, number]; return [(r + 2 * g + b) / 4, r - g, b - g]; };
  const ground: number[][] = [[], [], []], seen: (readonly number[])[] = [];
  far.forEach((steps, p) => { const q = at(p); if (steps <= MIXED) return; if (whole.data[q]! >= HALF) seen.push(tones(q)); else if (p % hop === 0) tones(q).forEach((one, n) => { ground[n]!.push(one); }); });
  if (!seen.length) return true;
  if (ground[0]!.length < 50) return false;
  const ends = ground.map((all) => { all.sort((one, other) => one - other); return [all[Math.floor(all.length * 0.02)]! - OFF, all[Math.floor(all.length * 0.98)]! + OFF] as const; });
  return seen.filter((one) => one.some((tone, n) => tone > ends[n]![1] || (n > 0 && tone < ends[n]![0]))).length < seen.length * OTHER;
}

/** A thing with a handle goes by the outline round all of it: what shows through its hole is the ground, and is filled as well. `isExact`: not so, for it has to say to the pixel what is of the thing. */
export function outlinesOf(mask: Mask, isExact = false): number[][][] | null {
  const lines = plainOutlines(mask);
  if (lines || isExact || !mask.box.right) return lines;
  const whole = mask.fillHoles(Infinity), more = whole.size - mask.size;
  return more > 0 && more < HOLES * mask.size && isGroundIn(mask, whole) ? plainOutlines(whole) : null;
}
function plainOutlines({ box: { bottom, left, right, top }, data, height, width }: Mask): number[][][] | null {
  const wide = right - left + 2, high = bottom - top + 2, cover = new Uint8Array(wide * high);
  for (let y = top; y < bottom; y += 1) cover.set(data.subarray(y * width + left, y * width + right), (y - top + 1) * wide + 1);
  const least = Math.max(LEAST, THICK * Math.max(width, height)), deep = stepsTo((p) => cover[p]! < HALF, wide, high, Math.ceil(least) + 1);
  if (!deep.some((one) => one >= least)) return null;
  // The hole of a ring has an outline of its own, that runs the other way round.
  const around = (ring: readonly (readonly [number, number])[]): number => ring.reduce((sum, [x, y], n) => { const [u, v] = ring[(n + 1) % ring.length]!; return sum + x * v - u * y; }, 0), rings = ringsOf(cover, { width: wide, height: high }), outer = rings.filter((ring) => around(ring) > 0);
  if (!outer.length || outer.length > MOST || outer.length < rings.length) return null;
  return outer.map((ring) => { const by = Math.max(1, Math.ceil(ring.length / POINTS)); return ring.filter((_, n) => n % by === 0).map(([x, y]) => [x + left - 1, y + top - 1]); });
}
