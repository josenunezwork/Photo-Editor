/**
 * What stands in a box, told from the ground around it by color and edges alone, and its rim laid along the photo's own edge. Whoever writes
 * gives a box, or a spot on the thing, and never an outline: one that is typed point by point takes a quarter of a minute and leaves waves.
 */
import { BOX_EDGE, cutOutInBox, OUTLINE_EDGE, sharpenCut } from '@/lib/selection/boxCutout';

import { onPlain } from './clearGround';
import { flooded } from './maskColors';
import { evened } from './maskEven';
import { biggest, HALF, holesFilled, shrunk, grown, type Size } from './maskPixels';
import { cut, type Box, type Picture } from './pictures';
import { alongEdge } from './rimPath';

/** So much of the ground around a box is looked at, in shares of its longer side. */
const ROOM = 0.35;
/** The line is laid anew this many steps of the copy to both sides. */
const REACH = 2.5;
/** The line of the strongest change lies inside of the thing's last lit pixel: without this a hair of the old color stays around a new one. */
const OUT = 0.7;
/** A piece that hangs on by less than this share of the thing is a spur, and a hole of less is a gleam. */
const CRUMB = 0.004;
/** The line came off a copy and waves by a pixel of it: over so much of the thing's longer side, and so many pixels at most, it is evened. */
const EVEN = 0.01, MOST_EVEN = 20;

/** Each pixel of the small one is the mean of what it covers. */
type Plain = Pick<Picture, 'data' | 'height' | 'width'>;
export function meanCopy({ data, height, width }: Plain, edge: number): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const by = Math.min(1, edge / Math.max(width, height)), w = Math.max(1, Math.round(width * by)), h = Math.max(1, Math.round(height * by)), out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const l = Math.floor(x * width / w), r = Math.max(l + 1, Math.floor((x + 1) * width / w)), t = Math.floor(y * height / h), b = Math.max(t + 1, Math.floor((y + 1) * height / h)), hop = Math.max(1, Math.floor((r - l) / 3));
    let red = 0, green = 0, blue = 0, many = 0;
    for (let v = t; v < b; v += hop) for (let u = l; u < r; u += hop) { const p = (v * width + u) * 4; red += data[p]!; green += data[p + 1]!; blue += data[p + 2]!; many += 1; }
    const at = (y * w + x) * 4;
    out[at] = red / many; out[at + 1] = green / many; out[at + 2] = blue / many; out[at + 3] = 255;
  }
  return { width: w, height: h, data: out };
}

/** Crumbs and spurs of the ground that hang on by a thread go; what is thin and long, a wick or a strap, comes back whole. */
function withoutCrumbs(rough: Uint8Array, size: Size, slim: number): Uint8Array {
  const main = biggest(rough, size, 1), body = grown(biggest(shrunk(main, size, slim), size, 1), size, slim + 1);
  return holesFilled(main.map((one, p) => (body[p]! >= HALF ? one : 0)), size, size.width * size.height * CRUMB);
}
/**
 * Its cover in the whole photo, 0 to 255, or null when nothing in the box differs from what is around it, or too little to be drawn: a cover that comes back is never empty. `isWanted` is asked before its
 * rim is laid, which takes longest, with the thing as a copy of the place `near` shows it; where it says no, null comes back.
 */
export async function coverInBox(photo: Picture, box: Box, isWanted?: (thing: Uint8Array, copy: Size, near: Box) => boolean): Promise<Uint8Array | null> {
  const { picture } = onPlain(photo), long = Math.max(box.right - box.left, box.bottom - box.top), room = Math.max(12, Math.round(long * ROOM));
  const near = { left: Math.max(0, Math.floor(box.left) - room), top: Math.max(0, Math.floor(box.top) - room), right: Math.min(photo.width, Math.ceil(box.right) + room), bottom: Math.min(photo.height, Math.ceil(box.bottom) + room) }, part = cut(picture, near), size = { width: part.width, height: part.height };
  const small = meanCopy(part, BOX_EDGE), middle = meanCopy(part, OUTLINE_EDGE), by = small.width / part.width;
  const first = await cutOutInBox(small, { x: Math.floor((box.left - near.left) * by), y: Math.floor((box.top - near.top) * by), width: Math.ceil((box.right - box.left) * by), height: Math.ceil((box.bottom - box.top) * by) });
  if (!first) return null;
  const sharp = sharpenCut(middle, first, small.width, small.height);
  // Of a thin thing all is outline, and the second look along it can leave nothing.
  if (!sharp.includes(1)) return null;
  const rough = new Uint8Array(size.width * size.height), step = part.width / middle.width;
  for (let y = 0; y < size.height; y += 1) for (let x = 0; x < size.width; x += 1) rough[y * size.width + x] = sharp[Math.min(middle.height - 1, Math.floor(y / step)) * middle.width + Math.min(middle.width - 1, Math.floor(x / step))] ? 255 : 0;
  const clean = withoutCrumbs(rough, size, Math.max(1, step));
  // A piece on a thin neck is there or gone only now: on the copy the neck may hold that breaks here.
  if (isWanted && !isWanted(Uint8Array.from({ length: middle.width * middle.height }, (_, p) => clean[Math.min(size.height - 1, Math.floor((Math.floor(p / middle.width) + 0.5) * step)) * size.width + Math.min(size.width - 1, Math.floor((p % middle.width + 0.5) * step))]!), middle, near)) return null;
  const line = grown(evened(alongEdge(picture, clean, size, Math.max(2, Math.ceil(step * REACH)), near, step), size, Math.min(MOST_EVEN, Math.max(2, long * EVEN))), size, OUT), out = new Uint8Array(photo.width * photo.height);
  if (!line.some((one) => one >= HALF)) return null;
  for (let y = 0; y < size.height; y += 1) out.set(line.subarray(y * size.width, (y + 1) * size.width), (y + near.top) * photo.width + near.left);
  return out;
}

/** The box of the even place around a spot, for whoever only points at the thing. */
export function boxAt(photo: Picture, spot: readonly [number, number]): Box {
  const place = flooded(onPlain(photo).picture, spot, null, { left: 0, top: 0, right: photo.width, bottom: photo.height }), { height, width } = photo;
  let left = width, top = height, right = 0, bottom = 0;
  for (let p = 0; p < place.length; p += 1) if (place[p]! >= HALF) { const x = p % width, y = (p - x) / width; left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
  if (right - left > width * 0.9 && bottom - top > height * 0.9) throw new Error('find: from that spot it runs on into the ground. Give a box around the thing: find(photo, [left, top, right, bottom]).');
  const room = Math.max(right - left, bottom - top) * 0.06;
  return { left: Math.max(0, left - room), top: Math.max(0, top - room), right: Math.min(width, right + room), bottom: Math.min(height, bottom + room) };
}

/** The share of a rim on which the photo changes, too: a line through an even place is no edge. Reckoned on a copy, so that grain is none. */
const LOOKED = 400, CHANGES = 30;
export function edgeShare(photo: Plain, cover: Uint8Array, box: Box): number {
  const room = Math.round(Math.max(box.right - box.left, box.bottom - box.top) * 0.06) + 6, near = { left: Math.max(0, box.left - room), top: Math.max(0, box.top - room), right: Math.min(photo.width, box.right + room), bottom: Math.min(photo.height, box.bottom + room) }, part = meanCopy(cut({ ...photo, left: 0, top: 0 }, near), LOOKED), { data, height, width } = part, by = (near.right - near.left) / width, inside = (x: number, y: number): boolean => cover[Math.min(photo.height - 1, near.top + Math.floor((y + 0.5) * by)) * photo.width + Math.min(photo.width - 1, near.left + Math.floor((x + 0.5) * by))]! >= HALF;
  let rim = 0, real = 0;
  for (let y = 2; y < height - 2; y += 1) for (let x = 2; x < width - 2; x += 1) {
    if (!inside(x, y)) continue;
    for (const [u, v] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) if (!inside(x + u, y + v)) { const a = ((y - 2 * v) * width + x - 2 * u) * 4, b = ((y + 2 * v) * width + x + 2 * u) * 4; rim += 1; if (Math.abs(data[a]! - data[b]!) + Math.abs(data[a + 1]! - data[b + 1]!) + Math.abs(data[a + 2]! - data[b + 2]!) > CHANGES) real += 1; break; }
  }
  return rim ? real / rim : 0;
}
