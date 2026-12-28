import { expect, it } from 'vitest';

import { softFade } from './softFade';

const W = 300, H = 200;
type Shade = (x: number, y: number) => number;
/** Warm paper with a gentle fall of light, darkened by `shade`, and the hard-edged clay cup from x = 200 on. */
function photo(shade: Shade, grain = 1): Uint8ClampedArray {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const rgb = x >= 200 && y > 40 ? [176, 96, 60] : [228, 218, 200], keep = (1 - shade(x, y)) * (1 - x / 3000), noise = ((x * 7919 + y * 104729) % 3 - 1) * grain;
    data.set([rgb[0]! * keep + noise, rgb[1]! * keep + noise, rgb[2]! * keep + noise, 255], (y * W + x) * 4);
  }
  return data;
}
/** A shadow round (120, 110): full as far as 50, gone at 62. */
const fades: Shade = (x, y) => 0.3 * Math.max(0, Math.min(1, (62 - Math.hypot(x - 120, y - 110)) / 12));
const mark = Uint8Array.from({ length: W * H }, (_, p) => (Math.hypot((p % W) - 120, Math.floor(p / W) - 110) < 50 ? 1 : 0));
const at = (fade: Uint8Array, x: number, y = 110) => fade[y * W + x];

it('takes the fade of a shadow along, as far as it can be seen and no farther', () => {
  const fade = softFade(photo(fades), W, H, mark)!;
  for (const x of [66, 62, 60]) expect(at(fade, x)).toBe(1);
  expect(at(fade, 52)).toBe(0);
  // The mark itself is not repeated.
  expect(at(fade, 120)).toBe(0);
});

it('stops at the hard edge of the thing beside it, and leaves that thing its own shadow', () => {
  const near = softFade(photo((x, y) => (x >= 200 ? 0 : 0.3 * Math.max(0, Math.min(1, (90 - Math.hypot(x - 120, y - 110)) / 40)))), W, H, mark)!;
  for (let y = 41; y < H; y += 1) for (let x = 200; x < W; x += 1) expect(near[y * W + x]).toBe(0);
  // Clean paper around the mark, and a shade that only begins farther out and grows toward the cup.
  const own = softFade(photo((x) => (x < 175 || x >= 200 ? 0 : (x - 175) * 0.012)), W, H, mark);
  expect(own === null || at(own, 190) === 0).toBe(true);
});

it('finds none around a thing with a clean outline, and none on busy ground', () => {
  expect(softFade(photo((x, y) => (Math.hypot(x - 120, y - 110) < 50 ? 0.3 : 0)), W, H, mark)).toBeNull();
  expect(softFade(photo(fades, 14), W, H, mark)).toBeNull();
});
