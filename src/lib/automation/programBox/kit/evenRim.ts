/**
 * What a cut from an even ground leaves along its rim: a white mug on white paper has next to no edge, so its outline fades out over
 * some pixels that are paper, and on a new ground those are a haze. What still has the color of the ground right beside it is ground.
 */
import { evened } from './maskEven';
import { nearestSet } from './maskPixels';
import { checkedPicture, type Picture } from './pictures';
import type { Named } from './setting';

/** In steps of 255: so far a pixel may lie from the ground beside it and still be ground; and so much an even ground varies over a few pixels. */
const SAME = 3, EVEN = 7;
/** Share of the places along the outline that must lie beside an even ground, or this is a photo with cloth or wood behind the thing. */
const MOSTLY = 0.6;
/** Only in the rim: so many pixels in from where the cut begins, and only so far into what the cut was sure of. */
const REACH = 24, SURE = 1;
/** A cut that is soft for so little is as it should be. And a small thing that would lose more than this share is left alone. */
const FAINT = 24, MOST = 0.35, NEAR = 7, AROUND = 6;

/** The thing without the ground in its rim; the very same one where there is none or the ground is not even. */
export function withoutHaze<T extends Named>(photo: Picture, thing: T): T {
  const { data: seen, height: high, left = 0, top = 0, width: wide } = checkedPicture(photo), { data, height: h, width: w } = checkedPicture(thing), x0 = Math.round(thing.left - left) - AROUND, y0 = Math.round(thing.top - top) - AROUND, size = { width: w + AROUND * 2, height: h + AROUND * 2 };
  const cover = new Uint8Array(size.width * size.height), at = (p: number): number => { const x = p % size.width + x0, y = Math.floor(p / size.width) + y0; return x < 0 || y < 0 || x >= wide || y >= high ? -1 : (y * wide + x) * 4; };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) cover[(y + AROUND) * size.width + x + AROUND] = data[(y * w + x) * 4 + 3]!;
  const beside = (p: number): number[] => { const x = p % size.width; return [...(x > 0 ? [p - 1] : []), ...(x < size.width - 1 ? [p + 1] : []), ...(p >= size.width ? [p - size.width] : []), ...(p < cover.length - size.width ? [p + size.width] : [])]; };
  const isEven = (p: number): boolean => {
    const x = p % size.width, y = Math.floor(p / size.width), low = [255, 255, 255], top3 = [0, 0, 0];
    for (let v = Math.max(0, y - 2); v <= Math.min(size.height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(size.width - 1, x + 2); u += 1) { const q = v * size.width + u, i = at(q); if (cover[q] || i < 0) continue; for (let c = 0; c < 3; c += 1) { low[c] = Math.min(low[c]!, seen[i + c]!); top3[c] = Math.max(top3[c]!, seen[i + c]!); } }
    return low.every((one, c) => top3[c]! - one <= EVEN);
  };
  // From the outline inward, each way with the color of the ground it came from.
  const from = new Int32Array(cover.length).fill(-1), steps = new Uint8Array(cover.length), sure = new Uint8Array(cover.length);
  let edge = 0, front: number[] = [];
  for (let p = 0; p < cover.length; p += 1) if (!cover[p] && at(p) >= 0 && beside(p).some((q) => cover[q])) { edge += 1; if (isEven(p)) { from[p] = p; front.push(p); } }
  if (front.length < edge * MOSTLY) return thing;
  let hazy = 0, all = 0;
  while (front.length) {
    const next: number[] = [];
    for (const p of front) for (const q of beside(p)) {
      if (from[q] !== -1 || !cover[q] || steps[p]! >= REACH) continue;
      const i = at(q), g = at(from[p]!), deep = sure[p]! + (cover[q] >= 250 ? 1 : 0);
      if (i < 0 || deep > SURE || Math.max(Math.abs(seen[i]! - seen[g]!), Math.abs(seen[i + 1]! - seen[g + 1]!), Math.abs(seen[i + 2]! - seen[g + 2]!)) > SAME) continue;
      from[q] = from[p]!; steps[q] = steps[p]! + 1; sure[q] = deep; next.push(q);
    }
    front = next;
  }
  const haze = new Uint8Array(cover.length), left3 = new Uint8Array(cover.length);
  for (let p = 0; p < cover.length; p += 1) { if (!cover[p]) continue; all += 1; if (from[p] === -1) left3[p] = 255; else if (cover[p] > FAINT) { haze[p] = 1; hazy += 1; } }
  if (!hazy || hazy > all * MOST) return thing;
  const clean = evened(left3, size, 8), near = nearestSet(haze, size, NEAR), out = data.slice();
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const p = (y + AROUND) * size.width + x + AROUND, far = near.far(p);
    if (!cover[p] || far > NEAR * NEAR) continue;
    // Farther from the haze the rim goes over into what the cut had there.
    const share = Math.min(1, Math.max(0, NEAR - Math.sqrt(far)) / 3), a = clean[p]! * share + cover[p] * (1 - share);
    out[(y * w + x) * 4 + 3] = Math.round(a);
  }
  return { ...thing, data: out };
}
