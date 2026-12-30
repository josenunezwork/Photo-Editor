/** Where a new ground was laid: a flat patch that kept the color of the old one, as in a gap between two parts. Whoever looks over the set is told of it and sees whether it is ground or thing. */
import type { Pixels } from '@/lib/automation/askChain/types';

import { rimColor, rimMiddle } from './unlike';

const /** So far, 0 to 255, a color may be off and still be the ground; a kept pixel; a flat place. */ NEAR = 16, KEPT = 3, FLAT = 6, /** Of all pixels: smaller nobody sees. */ LEAST = 0.0004;

/** In percent from the left and from the top; null where there is none, or where the two do not lie on each other. */
export function oldGroundIn(photo: Pixels, result: Pixels): { readonly x: number; readonly y: number } | null {
  const { data: was, height, width } = photo, { data: now } = result, laid = rimColor(result), old = rimMiddle(photo);
  if (!laid || result.width !== width || result.height !== height || laid.every((v, c) => Math.abs(v - old[c]!) <= NEAR)) return null;
  const isOld = new Uint8Array(width * height), far = (p: number, q: number): boolean => [0, 1, 2].some((c) => Math.abs(was[p * 4 + c]! - was[q * 4 + c]!) > FLAT);
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    const p = y * width + x;
    if ([0, 1, 2].every((c) => Math.abs(was[p * 4 + c]! - now[p * 4 + c]!) <= KEPT && Math.abs(was[p * 4 + c]! - old[c]!) <= NEAR) && ![p - 2, p + 2, p - 2 * width, p + 2 * width].some((q) => far(p, q))) isOld[p] = 1;
  }
  let most: number[] = [];
  for (let from = 0; from < isOld.length; from += 1) {
    if (!isOld[from]) continue;
    const patch = [from];
    isOld[from] = 0;
    for (let n = 0; n < patch.length; n += 1) for (const q of [patch[n]! - 1, patch[n]! + 1, patch[n]! - width, patch[n]! + width]) if (isOld[q]) { isOld[q] = 0; patch.push(q); }
    if (patch.length > most.length) most = patch;
  }
  if (most.length < width * height * LEAST) return null;
  // The middle one of the patch lies in it, also where it is bent.
  const at = most.sort((a, b) => a - b)[most.length >> 1]!;
  return { x: Math.round((at % width) * 100 / width), y: Math.round(Math.floor(at / width) * 100 / height) };
}
