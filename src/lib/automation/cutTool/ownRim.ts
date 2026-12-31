/**
 * Gives a rim back its own color where nothing of the ground was in it. The finder is often not quite sure of a narrow part, a bare arm or a strap,
 * and the cleaning of colors then takes it for a mix with the ground, with the thing's color taken from whatever lies across.
 */
import type { Pixels } from '@/lib/automation/askChain/types';

/** Of 255: below this a pixel is more ground than thing. */
const HALF = 128;
/** So far straight in from the rim the color must stay the same, in steps of the finder's grid and in pixels at least; ground that a lens spreads over a rim fades within it. */
const IN = 3, IN_LEAST = 3;
/** Cleaning that moved a color by less than this, in levels, did no harm; and by so little a color may change on the way in. */
const MOVED = 16, SAME = 22;
/** Inward is where more is covered, read over so many pixels to each side. */
const AROUND = 3;

/** `clean` is the photo with its rim cleaned, and is mended in place. */
export function keepOwnRim({ data, height, width }: Pixels, clean: Pixels, cover: Uint8Array, grid: number): void {
  const deep = Math.max(IN_LEAST, Math.round(IN * Math.max(width, height) / grid));
  const apart = (one: Uint8ClampedArray, p: number, other: Uint8ClampedArray, q: number): number => Math.max(Math.abs(one[p * 4]! - other[q * 4]!), Math.abs(one[p * 4 + 1]! - other[q * 4 + 1]!), Math.abs(one[p * 4 + 2]! - other[q * 4 + 2]!));
  for (let p = 0; p < cover.length; p += 1) if (cover[p]! >= HALF && apart(data, p, clean.data, p) >= MOVED) {
    const x = p % width, y = (p - x) / width;
    let across = 0, down = 0;
    for (let v = -AROUND; v <= AROUND; v += 1) for (let u = -AROUND; u <= AROUND; u += 1) if (x + u >= 0 && x + u < width && y + v >= 0 && y + v < height) { const held = cover[p + v * width + u]!; across += u * held; down += v * held; }
    const long = Math.hypot(across, down);
    let isSame = long > 0;
    for (let k = 1; k <= deep && isSame; k += 1) { const u = Math.round(x + across / long * k), v = Math.round(y + down / long * k), q = v * width + u; isSame = u >= 0 && u < width && v >= 0 && v < height && cover[q]! >= HALF && apart(data, p, data, q) <= SAME; }
    if (isSame) clean.data.set(data.subarray(p * 4, p * 4 + 3), p * 4);
  }
}
