/** Whether a shadow lies on the even ground at the foot of what stands there: measured, so that nobody who only looks says that a plain one is missing. */
import type { Pixels } from '@/lib/automation/askChain/types';
import { evenGround } from '@/lib/automation/askLook/faint';

/** Of 255: from so much darker than the ground on it is shade, and past the second it is a thing. */
const SHADE = 5, THING = 110;
/** A shadow is gray: its channels fall alike, within so much. Over two pixels it steps no more than this. */
const ALIKE = 14, STEP = 12;
/** So large a share of the picture is a shadow that one sees, and so much of it lies in the lower half of the thing or under it. */
const LEAST = 0.002, LOW = 0.7;

function shadeIn({ data, height, width }: Pixels, ground: readonly number[]): Uint8Array {
  const out = new Uint8Array(width * height), off = (p: number): number[] => ground.map((one, c) => one - data[p * 4 + c]!);
  for (let y = 1; y < height - 1; y += 1) for (let x = 1; x < width - 1; x += 1) {
    const p = y * width + x, by = off(p), most = Math.max(...by), least = Math.min(...by);
    if (least < SHADE || most > THING || most - least > ALIKE) continue;
    if (Math.abs(data[(p - 1) * 4 + 1]! - data[(p + 1) * 4 + 1]!) <= STEP && Math.abs(data[(p - width) * 4 + 1]! - data[(p + width) * 4 + 1]!) <= STEP) out[p] = most;
  }
  return out;
}

/** How much darker the ground is at the foot, of 255; null where there is no even ground or no shadow. One that the given picture shows at the same place is not counted. */
export function shadowThere(before: Pixels | null, now: Pixels): number | null {
  const ground = evenGround(now);
  if (!ground) return null;
  const { data, height, width } = now, shade = shadeIn(now, ground), was = before && before.width === width && before.height === height ? evenGround(before) : null, old = was ? shadeIn(before!, was) : null;
  let top = height, bottom = 0;
  for (let y = 0; y < height; y += 1) {
    let things = 0;
    for (let x = 0; x < width; x += 1) if (ground.some((one, c) => Math.abs(data[(y * width + x) * 4 + c]! - one) > THING)) things += 1;
    if (things > width * 0.01) { top = Math.min(top, y); bottom = y; }
  }
  if (bottom <= top) return null;
  const by = new Uint32Array(256);
  let all = 0, low = 0;
  for (let p = 0; p < shade.length; p += 1) {
    if (!shade[p] || (old && old[p]! > shade[p]! / 2)) continue;
    all += 1; by[shade[p]!]! += 1;
    if (Math.floor(p / width) > (top + bottom) / 2) low += 1;
  }
  if (all < shade.length * LEAST || low < all * LOW) return null;
  let dark = 255;
  for (let seen = by[dark]!; seen < all * 0.05; seen += by[dark]!) dark -= 1;
  return dark;
}
