import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { cutAlong, lockedTo, strayed } from './lock';

const W = 300, H = 200;
type Is = (x: number, y: number) => boolean;
const box = (left: number, top: number, right: number, bottom: number): Is => (x, y) => x >= left && x < right && y >= top && y < bottom;
/** A gray ground of 120, and another gray where `is` says so. */
function picture(is: Is = () => false, value = 170): Pixels {
  const data = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) { const v = is(x, y) ? value : 120; data.set([v, v, v, 255], (y * W + x) * 4); }
  return { width: W, height: H, data };
}
const maskOf = (is: Is): Uint8Array => Uint8Array.from({ length: W * H }, (_, p) => Number(is(p % W, Math.floor(p / W))));
const at = (of: Pixels, x: number, y: number): number => of.data[(y * W + x) * 4]!;

const open = box(100, 60, 200, 140), stays = maskOf((x, y) => !open(x, y));

it('finds one pixel that strayed by one step, and puts it back', () => {
  const was = picture(), made = picture(box(120, 80, 160, 120));
  expect(strayed(was, made, stays)).toEqual({ pixels: 0, most: 0 });
  made.data[(10 * W + 10) * 4 + 1]! += 1;
  expect(strayed(was, made, stays)).toEqual({ pixels: 1, most: 1 });
  expect(strayed(was, lockedTo(was, made, stays), stays)).toEqual({ pixels: 0, most: 0 });
});

it('makes the edge soft on the side of the drawing only, in linear light', () => {
  const was = picture(() => true, 100), got = lockedTo(was, picture(() => true, 200), stays);
  // A quarter of the way as stored would be 125.
  expect([99, 100, 102, 150].map((x) => at(got, x, 100))).toEqual([100, 134, 200, 200]);
});

it('tells where a drawing that went on over the edge is cut off, also behind the soft edge', () => {
  const was = picture(), spill = box(150, 70, 250, 130), drew = picture(spill), made = picture((x, y) => spill(x, y) && open(x, y)), cut = { left: 199, top: 70, right: 200, bottom: 130 };
  expect(cutAlong(was, made, stays, drew)).toEqual(cut);
  expect(cutAlong(was, lockedTo(was, made, stays), stays, drew)).toEqual(cut);
});

it('leaves good drawings alone: one far from the edge, and one that ends at the edge by itself', () => {
  const was = picture(), far = picture(box(120, 80, 160, 120));
  expect(lockedTo(was, far, stays).data).toEqual(far.data);
  expect(cutAlong(was, far, stays)).toBeNull();
  // Its soft rim lies one pixel over the edge, as after every change of size.
  expect(cutAlong(was, picture(box(150, 70, 200, 130)), stays, picture(box(150, 70, 201, 130)))).toBeNull();
});

it('judges a small thing by its own outline, though a large one that is not cut stays, too', () => {
  const large = box(20, 20, 120, 180), little = box(200, 80, 240, 120), over = box(190, 70, 220, 130), both = maskOf((x, y) => large(x, y) || little(x, y));
  // 80 of 680 pixels of all outlines: under the old limit of 15 % for all together.
  expect(cutAlong(picture(), picture((x, y) => over(x, y) && !little(x, y)), both, picture(over))).toEqual({ left: 199, top: 79, right: 220, bottom: 121 });
});
