/** Code measures what makes a set: where the product lies and how large, the ground, the shadow, the color of the light. The same for a given photo and for a finished one, so that before and after can be compared. */
import { luma, tintOf } from '@/lib/automation/programBox/kit/evenLight';
import { middleOf } from '@/lib/automation/programBox/kit/setFacts';
import { boxOf, scaled } from '@/lib/automation/askChain/picture';
import { stepsTo } from '@/lib/automation/askChain/stepsTo';

import type { Pixels, Rgb, SetFacts, Size } from './types';

export { luma, tintOf };
export { howEven, isOddSize, offIn, SEEN, standsOut, TRAITS, usualOf, type Evenness, type Trait, type Usual } from '@/lib/automation/programBox/kit/setFacts';

/** Measured this large: enough for all of it, and quick. */
const EDGE = 480;
/** The edge of a mask is off by this many of its pixels, and light from the product lies there. */
const BESIDE = 3;
/** Within so much of the usual color, of 255, it is the ground. */
const SAME = 9;
/** A shadow keeps the tint of its ground; what differs more in it is something else. */
const TINT = 0.06;

/** The usual color: the fullest of the coarse steps of light among what is given, and the middle of what lies near it. A shadow or a wall beside it does not pull it. */
function usual(all: readonly Rgb[]): Rgb {
  const counts = new Uint32Array(33);
  for (const one of all) counts[Math.round(luma(one) / 8)]! += 1;
  let best = 0, most = -1;
  for (let n = 0; n < 33; n += 1) { const sum = (counts[n - 1] ?? 0) + counts[n]! + (counts[n + 1] ?? 0); if (sum > most) { most = sum; best = n; } }
  const near = all.filter((one) => Math.abs(luma(one) / 8 - best) <= 1.5);
  return [0, 1, 2].map((c) => middleOf(near.map((one) => one[c]!))) as unknown as Rgb;
}

/** A small copy of a cover, each place as its nearest pixel; `by`: how much smaller. */
export const fewer = (cover: Uint8Array, width: number, wide: number, high: number, by: number): Uint8Array => Uint8Array.from({ length: wide * high }, (_, p) => cover[Math.min(cover.length / width - 1, Math.floor((Math.floor(p / wide) + 0.5) / by)) * width + Math.min(width - 1, Math.floor((p % wide + 0.5) / by))]!);
/** The most that one channel of a pixel is off a color. */
export const offBy = (data: Pixels['data'], p: number, [r, g, b]: ArrayLike<number> & Iterable<number>): number => Math.max(Math.abs(data[p * 4]! - r!), Math.abs(data[p * 4 + 1]! - g!), Math.abs(data[p * 4 + 2]! - b!));

const smallCover = (cover: Uint8Array, from: Size, to: Size): Uint8Array => {
  const out = new Uint8Array(to.width * to.height), kx = from.width / to.width, ky = from.height / to.height;
  for (let y = 0; y < to.height; y += 1) for (let x = 0; x < to.width; x += 1) {
    const x0 = Math.floor(x * kx), x1 = Math.max(x0 + 1, Math.floor((x + 1) * kx)), y0 = Math.floor(y * ky), y1 = Math.max(y0 + 1, Math.floor((y + 1) * ky));
    let sum = 0, n = 0;
    for (let v = y0; v < y1 && v < from.height; v += 1) for (let u = x0; u < x1 && u < from.width; u += 1) { sum += cover[v * from.width + u]!; n += 1; }
    out[y * to.width + x] = n ? sum / n : 0;
  }
  return out;
};

/** `cover`: where the product is, 0 to 255, in the size of `picture`. `place`: what the set keeps free for a product; without one it is the whole picture. `smaller`: the same picture made small already. */
export function measureSetPhoto(picture: Pixels, cover: Uint8Array, place: Size | null = null, smaller: Pixels = picture): SetFacts | null {
  const exact = boxOf(cover, picture.width, 128);
  if (!exact) return null;
  const small = scaled(smaller, EDGE), { data, height, width } = small, mask = smallCover(cover, picture, small), far = stepsTo((p) => mask[p]! >= 40, width, height, BESIDE + 1);
  const around: Rgb[] = [], at: number[] = [];
  for (let p = 0; p < mask.length; p += 1) if (far[p]! > BESIDE) { around.push([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!]); at.push(p); }
  // A product that fills its picture leaves no ground to be read.
  if (around.length < width * height * 0.02) return null;
  const ground = usual(around), light = Math.max(1, luma(ground)), own = tintOf(ground), box = { left: exact.left / picture.width, top: exact.top / picture.height, right: exact.right / picture.width, bottom: exact.bottom / picture.height };
  const middle = (box.left + box.right) / 2, wide = box.right - box.left, tall = box.bottom - box.top, reach = Math.max(wide * width, tall * height) * 0.5;
  let same = 0, dark = 0, lean = 0;
  const darker: number[] = [];
  for (const [n, one] of around.entries()) {
    const p = at[n]!, x = p % width, y = (p - x) / width, by = 1 - luma(one) / light, tint = tintOf(one), isTint = Math.abs(tint.warm - own.warm) + Math.abs(tint.green - own.green) <= TINT;
    if (Math.max(...one.map((v, c) => Math.abs(v - ground[c]!))) <= SAME) same += 1;
    const dx = Math.max(box.left * width - x, x - box.right * width, 0), dy = Math.max(box.top * height - y, y - box.bottom * height, 0);
    if (Math.hypot(dx, dy) > reach) continue;
    // Clean ground beside the product counts as no shadow, or one dark speck would be a strong one.
    darker.push(isTint ? Math.max(0, by) : 0);
    if (isTint && by > 0.02) { dark += by; lean += by * Math.max(-1, Math.min(1, (x / width - middle) / Math.max(0.05, wide / 2))); }
  }
  darker.sort((a, b) => b - a);
  // As dark as the darkest spot of a thirtieth of the product's size: a thin product throws a small shadow, and it is as strong.
  let size = 0;
  for (const value of mask) if (value >= 128) size += 1;
  const strength = darker[Math.min(darker.length - 1, Math.round(size / 30))] ?? 0;
  const isEven = same >= around.length * 0.6, isGray = Math.hypot(own.warm, own.green * 2) < 0.16 && light > 70;
  return {
    box, foot: box.bottom, middle, size: Math.max(wide / (place ? place.width / picture.width : 1), tall / (place ? place.height / picture.height : 1)),
    ground, isEven, shadow: { strength, side: dark > darker.length * 0.002 ? lean / dark : 0 },
    tint: isGray && isEven ? own : null,
  };
}
