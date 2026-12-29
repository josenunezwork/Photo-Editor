/**
 * Whether a thing that is to be given back out of a drawing still lies where it lay in the photo. An image model draws
 * what it keeps nearly the same, a hair off: then the photo's own pixels fit there. A thing that was moved, turned or
 * was never there does not, and its old place would show through the new picture.
 */
import { cut, isEmpty, scaled, within } from './picture';
import type { Box, Pixels } from './types';

/** Compared at this size: large enough for lettering, small enough that a hair does not count. */
const EDGE = 160, REACH = 3, NEAR = 1, FAR = 6;
/** On 28 things given back out of real drawings: 0.84 and more where the photo fitted, 0.62 and less where the thing lay elsewhere. */
export const LEAST_SAME = 0.75;
/** Weaker than this it is bare ground, which says nothing about where a thing lies. */
const PLAIN = 1.5;

/** How well the lines inside `box` lie on each other, 0 to 1; null when there are none to go by. */
export function sameDrawing(was: Pixels, now: Pixels, box: Box): number | null {
  const area = within(box, was);
  if (was.width !== now.width || was.height !== now.height || isEmpty(area)) return null;
  const [one, other] = [was, now].map((from) => lines(scaled(cut(from, area), EDGE))) as [Lines, Lines], { height, of: a, width } = one, b = other.of, reach = Math.min(REACH, Math.floor(Math.min(width, height) / 6));
  if (strength(a) < PLAIN && strength(b) < PLAIN) return null;
  let best = 0;
  for (let v = -reach; v <= reach; v += 1) for (let u = -reach; u <= reach; u += 1) {
    let n = 0, sa = 0, sb = 0, aa = 0, bb = 0, ab = 0;
    for (let y = Math.max(0, -v); y < Math.min(height, height - v); y += 1) for (let x = Math.max(0, -u); x < Math.min(width, width - u); x += 1) { const p = a[y * width + x]!, q = b[(y + v) * width + x + u]!; n += 1; sa += p; sb += q; aa += p * p; bb += q * q; ab += p * q; }
    const spread = Math.sqrt((aa - sa * sa / n) * (bb - sb * sb / n));
    if (spread > 0) best = Math.max(best, (ab - sa * sb / n) / spread);
  }
  return best;
}

/** The one rule: what lies elsewhere by now is not given back at its old place. */
export const liesThere = (was: Pixels, now: Pixels, box: Box): boolean => (sameDrawing(was, now, box) ?? 1) >= LEAST_SAME;

interface Lines { readonly width: number; readonly height: number; readonly of: Float32Array }
/** Light without its slow changes: another ground or another light around a thing does not count, its lines do. */
function lines({ data, height, width }: Pixels): Lines {
  const light = new Float32Array(width * height);
  for (let p = 0; p < light.length; p += 1) light[p] = data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11;
  const near = soft(light, width, height, NEAR), far = soft(light, width, height, FAR);
  return { width, height, of: near.map((value, p) => value - far[p]!) };
}
const strength = (of: Float32Array): number => Math.sqrt(of.reduce((sum, value) => sum + value * value, 0) / of.length);

/** The mean of all within `by` pixels, first along the rows, then along the columns. */
function soft(from: Float32Array, width: number, height: number, by: number): Float32Array {
  const along = (of: Float32Array, long: number, many: number, step: number, next: number): Float32Array => {
    const out = new Float32Array(of.length);
    for (let l = 0; l < many; l += 1) for (let i = 0; i < long; i += 1) { let sum = 0, n = 0; for (let k = Math.max(0, i - by); k <= Math.min(long - 1, i + by); k += 1) { sum += of[l * next + k * step]!; n += 1; } out[l * next + i * step] = sum / n; }
    return out;
  };
  return along(along(from, width, height, 1, width), height, width, width, 1);
}
