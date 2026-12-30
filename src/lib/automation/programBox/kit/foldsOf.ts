/** The shade and the gleams of a white, gray or black part. Its color alone does not tell them from another gray, but the way there does: in a fold the light changes little by little, at another gray it jumps. */
import type { Tone } from './tones';

/** From pixel to pixel the light, over three by three of them, changes no more than this of 255; and the tint, against that of the part in that light, is off by no more than this. */
const STEP = 5, TINT = 9;
/** A fold leaves so much of the light; and a gleam on black is so much brighter at most. */
const DARKEST = 0.3, GLEAM = 110;
/** What comes to more than so many times what is plainly the part has run out of it, over a soft shadow into the ground. */
const MOST = 2;
/** In a stretch of the part so many of its pixels, as a share, have about its own light. */
const OWN = 0.12, ALIKE = 0.13, SAME = 8;

const lightOf = (r: number, g: number, b: number): number => r * 0.3 + g * 0.59 + b * 0.11;

/** 1 where the part goes on from the pixels that are plainly it (`sure`); null where that would run away, or adds nothing. */
export function foldsOf({ data, height, width }: { readonly data: Uint8ClampedArray; readonly width: number; readonly height: number }, sure: Uint8Array, own: Tone): Uint8Array | null {
  const count = width * height, soft = new Float32Array(count * 3), light = lightOf(...own), [red, blue] = [own[0] - own[1], own[2] - own[1]];
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x;
    if (data[p * 4 + 3]! < 128) continue;
    let many = 0, r = 0, g = 0, b = 0;
    for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u += 1) { const at = (v * width + u) * 4; if (data[at + 3]! >= 128) { many += 1; r += data[at]!; g += data[at + 1]!; b += data[at + 2]!; } }
    soft[p * 3] = r / many; soft[p * 3 + 1] = g / many; soft[p * 3 + 2] = b / many;
  }
  const lights = Float32Array.from({ length: count }, (_, p) => lightOf(soft[p * 3]!, soft[p * 3 + 1]!, soft[p * 3 + 2]!));
  const isLike = (p: number): boolean => { const by = lights[p]! / Math.max(1, light); return data[p * 4 + 3]! >= 128 && by >= DARKEST && lights[p]! <= light + GLEAM && Math.abs(soft[p * 3]! - soft[p * 3 + 1]! - red * Math.min(1.2, by)) <= TINT && Math.abs(soft[p * 3 + 2]! - soft[p * 3 + 1]! - blue * Math.min(1.2, by)) <= TINT; };
  // Each stretch of small steps by itself: one that nowhere has the light of the part is another gray, however near its brightest pixels come.
  const out = new Uint8Array(count), isSeen = new Uint8Array(count), isRim = (p: number): boolean => p % width === 0 || p % width === width - 1 || p < width || p >= count - width;
  let plain = 0, more = 0, rim = 0, moreRim = 0;
  for (let start = 0; start < count; start += 1) {
    if (!sure[start] || isSeen[start] || !isLike(start)) continue;
    const all = [start];
    isSeen[start] = 1;
    for (const p of all) { const x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < count && !isSeen[q] && Math.abs(lights[q]! - lights[p]!) <= STEP && isLike(q)) { isSeen[q] = 1; all.push(q); } }
    if (all.filter((p) => Math.abs(lights[p]! - light) <= Math.max(SAME, light * ALIKE)).length < all.length * OWN) continue;
    for (const p of all) { out[p] = 1; const is = Number(isRim(p)); if (sure[p]) { plain += 1; rim += is; } else { more += 1; moreRim += is; } }
  }
  // What lies plainly inside and yet runs out to the edge of the picture there is the ground.
  return !more || more > plain * MOST || (rim === 0 && moreRim > 0) ? null : out;
}
