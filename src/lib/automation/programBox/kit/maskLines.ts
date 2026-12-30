/** The outlines of a mask that holds whole things; null where it holds letters, lines or many small marks, that go to the pixel. */
import { stepsTo } from '@/lib/automation/askChain/stepsTo';
import { ringsOf } from '@/lib/automation/cutTool/evenRim';
import type { Mask } from './maskOf';
import { HALF } from './maskPixels';

/** A thing is so thick from its middle to its rim, in shares of the photo's long side, and in pixels at least; and there are no more of them than that. */
const THICK = 0.012, LEAST = 8, MOST = 6;
/** So many points an outline has at most: more tell no more. */
const POINTS = 120;

export function outlinesOf({ box: { bottom, left, right, top }, data, height, width }: Mask): number[][][] | null {
  const wide = right - left + 2, high = bottom - top + 2, cover = new Uint8Array(wide * high);
  for (let y = top; y < bottom; y += 1) cover.set(data.subarray(y * width + left, y * width + right), (y - top + 1) * wide + 1);
  const least = Math.max(LEAST, THICK * Math.max(width, height)), deep = stepsTo((p) => cover[p]! < HALF, wide, high, Math.ceil(least) + 1);
  if (!deep.some((one) => one >= least)) return null;
  // The hole of a ring has an outline of its own, that runs the other way round.
  const around = (ring: readonly (readonly [number, number])[]): number => ring.reduce((sum, [x, y], n) => { const [u, v] = ring[(n + 1) % ring.length]!; return sum + x * v - u * y; }, 0), rings = ringsOf(cover, { width: wide, height: high }), outer = rings.filter((ring) => around(ring) > 0);
  if (!outer.length || outer.length > MOST || outer.length < rings.length) return null;
  return outer.map((ring) => { const by = Math.max(1, Math.ceil(ring.length / POINTS)); return ring.filter((_, n) => n % by === 0).map(([x, y]) => [x + left - 1, y + top - 1]); });
}
