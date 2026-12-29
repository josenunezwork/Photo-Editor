/** Small things lying about on a ground, inside an area that somebody pointed at: a model sees where, only a program sees which pixels. */
import { grown } from './maskReport';
import { boxOf } from './picture';
import type { Pixels } from './types';

const TILE = 24, LEAST = 6, GROW = 5, PLAIN = 14, MOST = 0.45;
const mid = (list: number[]): number => { list.sort((a, b) => a - b); return list.length ? list[list.length >> 1]! : 0; };

/** `cover` with what it surrounds: the middle of a larger bit looks like its own ground. */
function filledIn(cover: Uint8Array, width: number): Uint8Array {
  const box = boxOf(cover, width, 1);
  if (!box) return cover;
  const { bottom, left, right, top } = { left: box.left - 1, top: box.top - 1, right: box.right + 1, bottom: box.bottom + 1 }, wide = right - left, high = bottom - top, isOut = new Uint8Array(wide * high), front = [0], out = cover.slice();
  const isFree = (q: number): boolean => { const x = q % wide + left, y = Math.floor(q / wide) + top; return x < box.left || y < box.top || x >= box.right || y >= box.bottom || !cover[y * width + x]; };
  isOut[0] = 1;
  while (front.length) { const q = front.pop()!, x = q % wide; for (const next of [x > 0 ? q - 1 : -1, x < wide - 1 ? q + 1 : -1, q - wide, q + wide]) if (next >= 0 && next < isOut.length && !isOut[next] && isFree(next)) { isOut[next] = 1; front.push(next); } }
  for (let y = box.top; y < box.bottom; y += 1) for (let x = box.left; x < box.right; x += 1) if (!isOut[(y - top) * wide + x - left]) out[y * width + x] = 255;
  return out;
}

/**
 * What differs from the ground around it, with a rim. The ground is the middle of all colors near by, and how far it
 * wanders by itself (grain, cloth) is measured there, too. Null when nothing stands out, or so much that the area itself is what is meant.
 */
export function bitsIn({ data, width }: Pixels, area: Uint8Array): Uint8Array | null {
  const box = boxOf(area, width, 1);
  if (!box) return null;
  const wide = box.right - box.left, high = box.bottom - box.top, across = Math.max(1, Math.ceil(wide / TILE)), down = Math.max(1, Math.ceil(high / TILE)), value = new Float32Array(wide * high * 3);
  // Three by three means, so that the noise of single pixels says nothing.
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) for (let c = 0; c < 3; c += 1) {
    let sum = 0, n = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(high - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(wide - 1, x + 1); u += 1) { sum += data[((v + box.top) * width + u + box.left) * 4 + c]!; n += 1; }
    value[(y * wide + x) * 3 + c] = sum / n;
  }
  /** Middle color and its usual wandering in the tiles up to two away. */
  const ground = Array.from({ length: across * down }, (_, t) => {
    const tx = t % across, ty = (t - tx) / across, colors: number[][] = [[], [], []];
    for (let y = Math.max(0, (ty - 2) * TILE); y < Math.min(high, (ty + 3) * TILE); y += 3) for (let x = Math.max(0, (tx - 2) * TILE); x < Math.min(wide, (tx + 3) * TILE); x += 3) for (let c = 0; c < 3; c += 1) colors[c]!.push(value[(y * wide + x) * 3 + c]!);
    const middle = colors.map((list) => mid(list));
    return { middle, wander: Math.max(...colors.map((list, c) => mid(list.map((one) => Math.abs(one - middle[c]!))))) };
  });
  let inside = 0, count = 0;
  const bits = new Uint8Array(area.length);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const p = (y + box.top) * width + x + box.left;
    if (!area[p]) continue;
    const { middle, wander } = ground[Math.min(down - 1, Math.floor(y / TILE)) * across + Math.min(across - 1, Math.floor(x / TILE))]!;
    inside += 1;
    let by = 0;
    for (let c = 0; c < 3; c += 1) by = Math.max(by, Math.abs(value[(y * wide + x) * 3 + c]! - middle[c]!));
    if (by > Math.max(PLAIN, wander * 4)) { bits[p] = 255; count += 1; }
  }
  if (count < LEAST) return null;
  const out = filledIn(grown(bits, width, GROW), width).map((is, p) => (is && area[p] ? 1 : 0));
  return out.reduce((sum, is) => sum + is, 0) > inside * MOST ? null : out;
}
