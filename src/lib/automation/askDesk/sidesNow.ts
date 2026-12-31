/**
 * Whether a thing is still as tall and as wide as in the photo. A program that sets it lower and then lays the photo's own upper part back over
 * it makes it longer, and nobody sees that who only looks for seams. Each of its four sides is a narrow band of the photo; where that band lies
 * in the finished picture tells where the side is now. A thing that is gone, or a side that cannot be found again, says nothing.
 */
import { cut, scaled } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

/** The longer side of the thing in the copy it is measured on; the band reaches so far to both sides of a rim, and is sought so far off, in shares of that. */
const LONG = 160, BAND = 0.06, FAR = 0.2, ROOM = FAR + BAND + 0.02, /** The corners of a round thing are left out. */ CORNER = 0.15;
/** So alike a band is found again, so much more than at its old place when it has moved, and so much another length one sees. */
const ALIKE = 0.65, MORE = 0.3, SEEN = 0.05, LEAST = 24;

interface Steps { readonly along: Float32Array; readonly wide: number; readonly high: number }
/** How strongly light changes from line to line, across the rims at the top and bottom; turned on its side for those at the left and right. */
function stepsOf({ data, height, width }: Pixels, isTurned: boolean): Steps {
  const wide = isTurned ? height : width, high = isTurned ? width : height, light = new Float32Array(wide * high), along = new Float32Array(wide * high);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const at = (y * width + x) * 4; light[isTurned ? x * wide + y : y * wide + x] = data[at]! * 0.3 + data[at + 1]! * 0.59 + data[at + 2]! * 0.11; }
  for (let p = wide; p < along.length - wide; p += 1) along[p] = Math.abs(light[p + wide]! - light[p - wide]!);
  return { along, wide, high };
}
/** How much two bands are alike, 1 for the same. */
function alike(one: Steps, other: Steps, { by, from, left, right, to }: { readonly left: number; readonly right: number; readonly from: number; readonly to: number; readonly by: number }): number {
  let a = 0, b = 0, ab = 0, aa = 0, bb = 0;
  const many = (right - left) * (to - from);
  for (let y = from; y < to; y += 1) for (let x = left; x < right; x += 1) { const u = one.along[y * one.wide + x]!, v = other.along[(y + by) * other.wide + x]!; a += u; b += v; ab += u * v; aa += u * u; bb += v * v; }
  const spread = Math.sqrt(Math.max(0, aa - a * a / many) * Math.max(0, bb - b * b / many));
  return spread < 1e-3 ? 0 : (ab - a * b / many) / spread;
}
/** How far a side has moved, in pixels of the copy; null when it is not found again or lies at the edge of the photo. */
function movedBy(was: Steps, now: Steps, rim: number, left: number, right: number): number | null {
  const reach = Math.round(LONG * BAND), far = Math.round(LONG * FAR), from = Math.round(rim) - reach, to = Math.round(rim) + reach;
  if (from < 1 || to > was.high - 1 || right - left < LEAST / 2) return null;
  let best = -1, at = 0;
  const here = alike(was, now, { left, right, from, to, by: 0 });
  for (let by = -far; by <= far; by += 1) { if (from + by < 1 || to + by > was.high - 1) continue; const same = by ? alike(was, now, { left, right, from, to, by }) : here; if (same > best) { best = same; at = by; } }
  return here >= best - MORE ? here >= ALIKE - MORE ? 0 : null : best >= ALIKE ? at : null;
}
/** How much taller or wider it is, in shares of what it was, where that is to be seen. */
export interface Longer { readonly side: 'height' | 'width'; readonly by: number }
export function longerNow(photo: Pixels, now: Pixels, box: Box): Longer | null {
  const long = Math.max(box.right - box.left, box.bottom - box.top), room = long * ROOM;
  if (photo.width !== now.width || photo.height !== now.height || Math.min(box.right - box.left, box.bottom - box.top) < LEAST) return null;
  const around = { left: Math.max(0, Math.floor(box.left - room)), top: Math.max(0, Math.floor(box.top - room)), right: Math.min(photo.width, Math.ceil(box.right + room)), bottom: Math.min(photo.height, Math.ceil(box.bottom + room)) };
  const edge = Math.round(Math.max(around.right - around.left, around.bottom - around.top) * LONG / long), [was, is] = [photo, now].map((one) => scaled(cut(one, around), edge)) as [Pixels, Pixels], by = was.width / (around.right - around.left);
  const at = { left: (box.left - around.left) * by, top: (box.top - around.top) * by, right: (box.right - around.left) * by, bottom: (box.bottom - around.top) * by };
  for (const side of ['height', 'width'] as const) {
    const isTurned = side === 'width', before = stepsOf(was, isTurned), after = stepsOf(is, isTurned), [start, end, left, right] = isTurned ? [at.left, at.right, at.top, at.bottom] : [at.top, at.bottom, at.left, at.right], corner = (right - left) * CORNER;
    const from = movedBy(before, after, start, Math.round(left + corner), Math.round(right - corner)), to = movedBy(before, after, end, Math.round(left + corner), Math.round(right - corner));
    if (from === null || to === null) continue;
    const longer = (to - from) / (end - start);
    if (Math.abs(longer) >= SEEN) return { side, by: longer };
  }
  return null;
}
/** A wish that says one of these may want another size. */
const NAMES_A_SIZE = /\d{3,}\s*(?:px|pixels|x|×|by)|\b(?:siz\w+|resiz\w*|large\w*|big\w*|small\w*|tall\w*|short\w*|wid(?:e|er|th)|narrow\w*|high\w*|height|long\w*|stretch\w*|fill\w*|crop\w*|trim\w*|zoom\w*|clos(?:er|eup)|nearer|format|shrink\w*|grow\w*|scale\w*)\b/iu;
export const namesASize = (wish: string): boolean => NAMES_A_SIZE.test(wish.replace(/#[\da-f]{6}\b/giu, ''));
export const toldLonger = (name: string, { by, side }: Longer): string => `${name} is ${Math.round(Math.abs(by) * 100).toString()} % ${side === 'height' ? by > 0 ? 'taller' : 'shorter' : by > 0 ? 'wider' : 'narrower'} than in the photo, though nobody asked for another size.`;
