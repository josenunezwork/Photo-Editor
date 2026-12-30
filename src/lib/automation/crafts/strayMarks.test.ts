import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { changedIn } from '@/lib/automation/askLook/signs';

import { logoOn, moreLikeRemoved } from './strayMarks';

type Block = readonly [left: number, top: number, right: number, bottom: number, value: number];
function painted(width: number, height: number, ground: number, blocks: readonly Block[]): Pixels {
  const data = new Uint8ClampedArray(width * height * 4).fill(255);
  for (let p = 0; p < width * height; p += 1) data.fill(ground, p * 4, p * 4 + 3);
  for (const [left, top, right, bottom, value] of blocks) for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) data.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3);
  return { width, height, data };
}
/** Five letters, 64 pixels wide and 10 high. */
const stamp = (left: number, top: number, value = 60): Block[] => [0, 1, 2, 3, 4].map((n) => [left + n * 14, top, left + n * 14 + 8, top + 10, value]);

it('finds the second stamp when only the first one was taken away', () => {
  const before = painted(640, 400, 200, [...stamp(20, 20), ...stamp(540, 370)]), after = painted(640, 400, 200, stamp(540, 370));
  const found = moreLikeRemoved(before, after, changedIn(before, after));
  expect(found).toHaveLength(5);
  for (const { bottom, left, right, top } of found) expect(left >= 537 && top >= 367 && right <= 607 && bottom <= 383).toBe(true);
});

it('says nothing when all of it is gone, when one single thing went, and of marks on another ground', () => {
  const panel: Block[] = [[320, 120, 520, 320, 120], ...stamp(388, 215, 20)];
  const before = painted(640, 400, 200, [...stamp(20, 20), ...panel]), after = painted(640, 400, 200, panel);
  expect(moreLikeRemoved(before, after, changedIn(before, after))).toEqual([]);
  const one = painted(640, 400, 200, [[20, 20, 60, 60, 60], [500, 300, 540, 340, 60]]), gone = painted(640, 400, 200, [[500, 300, 540, 340, 60]]);
  expect(moreLikeRemoved(one, gone, changedIn(one, gone))).toEqual([]);
});

/** A product on a ground with a fall of light, and bars like lettering with their left end at `at`. */
function shop(at?: readonly [number, number], step = 14) {
  const width = 600, height = 600, data = new Uint8ClampedArray(width * height * 4).fill(255), cover = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x, isProduct = x >= 200 && x < 400 && y >= 180 && y < 480;
    const isBar = at !== undefined && x >= at[0] && x < at[0] + 120 && y >= at[1] && y < at[1] + 20 && (x - at[0]) % 12 < 5;
    data.fill((isProduct ? 96 : 205 + Math.round(y / 40)) + (isBar ? step : 0), p * 4, p * 4 + 3);
    if (isProduct) cover[p] = 255;
  }
  return logoOn({ width, height, data }, cover);
}

it('sees no logo in a clean photo, and says where pale lettering stands on the ground', () => {
  expect(shop()).toBeNull();
  const logo = shop([30, 40]);
  expect(logo?.where).toBe('ground');
  expect(logo!.box.left).toBeGreaterThanOrEqual(26);
  expect(logo!.box.right).toBeLessThanOrEqual(154);
  expect(logo!.box.top).toBeGreaterThanOrEqual(36);
  expect(logo!.box.bottom).toBeLessThanOrEqual(64);
});

it('tells lettering that runs over the edge of the product, which a cut-out would keep', () => {
  expect(shop([340, 300], 40)?.where).toBe('product');
});

it("takes a product's own stripes for the product, and a badge over its edge for a badge", () => {
  const striped = (hasBadge: boolean) => {
    const width = 600, height = 600, data = new Uint8ClampedArray(width * height * 4).fill(255), cover = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const p = y * width + x, isProduct = x >= 160 && x < 440 && y >= 120 && y < 480, isOver = hasBadge && x >= 380 && x < 490 && y >= 200 && y < 270;
      if (!isProduct && !isOver) continue;
      data.set(isOver ? [170, 40, 40, 255] : (y - 120) % 90 < 6 ? [56, 72, 88, 255] : [70, 90, 110, 255], p * 4);
      cover[p] = 255;
    }
    return logoOn({ width, height, data }, cover);
  };
  expect(striped(false)).toBeNull();
  expect(striped(true)?.where).toBe('product');
});
