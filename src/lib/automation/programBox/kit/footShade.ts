/** The dark strip where a thing stands on its ground: left there, it is an edge without a thing, and its dark runs up into the filled place. */
import { nearestSet } from './maskPixels';
import { stepsTo } from '@/lib/pixelOps/stepsTo';

import type { Box, Picture } from './pictures';

/** The strip reaches so far from the thing, in shares of its long side and in pixels at least; the ground is read just behind that, this wide. */
const REACH = 0.07, LEAST = 6, BEHIND = 0.6;
/** Darker than this share of the light of the ground nearest to it, a pixel is shadow. */
const DARK = 0.74;

/** `cover` with that strip; what `stays` holds is neither shadow nor ground. */
export function withFoot(photo: Picture, cover: Uint8Array, box: Box, stays: Uint8Array | null): Uint8Array {
  const reach = Math.max(LEAST, Math.round(REACH * Math.max(box.right - box.left, box.bottom - box.top))), far = Math.ceil(reach * (1 + BEHIND)), left = Math.max(0, box.left - far), top = Math.max(0, box.top - far), width = Math.min(photo.width, box.right + far) - left, height = Math.min(photo.height, box.bottom + far) - top;
  const at = (p: number): number => (Math.floor(p / width) + top) * photo.width + p % width + left, light = Float32Array.from({ length: width * height }, (_, p) => { const q = at(p) * 4; return photo.data[q]! * 0.3 + photo.data[q + 1]! * 0.59 + photo.data[q + 2]! * 0.11; });
  const goes = Uint8Array.from(light, (_, p) => Number(cover[at(p)]! > 0)), held = Uint8Array.from(light, (_, p) => Number(stays !== null && stays[at(p)]! > 0)), steps = stepsTo((p) => goes[p] === 1, width, height, far + 1);
  const ground = Uint8Array.from(light, (_, p) => Number(!held[p] && !goes[p] && steps[p]! > reach && steps[p]! <= far));
  if (!ground.includes(1)) return cover;
  // One speck of the ground says little: its light is the mean of a small place.
  const some = Math.max(1, Math.round(reach / 4)), nearest = nearestSet(ground, { width, height }), known = new Map<number, number>(), lightAt = (q: number): number => {
    const before = known.get(q);
    if (before !== undefined) return before;
    let sum = 0, many = 0;
    for (let v = -some; v <= some; v += 1) for (let u = -some; u <= some; u += 1) { const x = q % width + u, y = Math.floor(q / width) + v, p = y * width + x; if (x >= 0 && y >= 0 && x < width && y < height && ground[p]) { sum += light[p]!; many += 1; } }
    known.set(q, sum / many);
    return sum / many;
  };
  const out = cover.slice(), queue = [...goes.keys()].filter((p) => goes[p]);
  for (const p of queue) {
    const x = p % width;
    for (const q of [x ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < goes.length && !goes[q] && !held[q] && steps[q]! <= reach && light[q]! < DARK * lightAt(q + nearest.dx[q]! + nearest.dy[q]! * width)) { goes[q] = 1; out[at(q)] = 255; queue.push(q); }
  }
  return out;
}
