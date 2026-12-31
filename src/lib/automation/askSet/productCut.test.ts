import { expect, it } from 'vitest';

import { lifted } from '@/lib/automation/askChain/lifted';
import type { Pixels } from '@/lib/automation/askChain/types';

import { evenLightOf, knowPhoto, type KnownPhoto } from './photoFacts';
import { cutProduct } from './productCut';

type Rgba = readonly [number, number, number, number];
const painted = (width: number, height: number, at: (x: number, y: number) => Rgba): Pixels => {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) data.set(at(x, y), (y * width + x) * 4);
  return { width, height, data };
};
const know = (photo: Pixels, raw: Uint8Array): Promise<KnownPhoto> => Promise.resolve(knowPhoto('a.png', 'a', photo, raw));

it('takes the old ground out of the whole rim of a large photo, whose soft edge is as wide as the photo is large', () => {
  const width = 4096, height = 40, share = (x: number): number => Math.min(1, Math.max(0, (x - 2000) / 12)), photo = painted(width, height, (x) => { const v = Math.round(230 - 200 * share(x)); return [v, v, v, 255]; });
  const cover = Uint8Array.from({ length: width * height }, (_, p) => Math.round(share(p % width) * 255)), { data } = lifted(photo, { left: 1980, top: 0, right: 2100, bottom: height }, cover), row = Array.from({ length: 120 }, (_, x) => data.subarray((20 * 120 + x) * 4, (20 * 120 + x) * 4 + 4));
  expect(Math.max(...row.filter((one) => one[3]! > 0).map((one) => one[0]!))).toBeLessThan(45);
});

it('leaves a picture that came cut out as clear and as colored as it was', async () => {
  // A bottle: a solid neck, glass that shows the page through it, and a breath of a shadow.
  const bottle = painted(200, 200, (x, y) => (x < 60 || x >= 140 || y < 20 || y >= 190 ? [0, 0, 0, 0] : y < 60 ? [30, 60, 40, 255] : y < 180 ? [40, 120, 80, 120] : [0, 0, 0, 40]));
  const { product } = await know(bottle, new Uint8Array(200 * 200)), at = (x: number, y: number): number[] => { const p = ((y - product!.top) * product!.width + x - product!.left) * 4; return [...product!.data.subarray(p, p + 4)]; };
  expect([at(100, 30), at(100, 120), at(100, 185)]).toEqual([[30, 60, 40, 255], [40, 120, 80, 120], [0, 0, 0, 40]]);
});

it('keeps all of a pale part that the model took for ground, also where it goes on beyond what the model saw', async () => {
  // Dark on the left and along the top as far as 150; the cream part goes on to 170.
  const isDark = (x: number, y: number): boolean => x >= 40 && y >= 30 && ((x < 90 && y < 130) || (x < 150 && y < 36)), photo = painted(260, 160, (x, y) => (isDark(x, y) ? [90, 60, 40, 255] : x >= 90 && x < 170 && y >= 36 && y < 130 ? [245, 225, 180, 255] : [250, 250, 250, 255]));
  const { cover, facts, product } = await know(photo, Uint8Array.from({ length: 260 * 160 }, (_, p) => (isDark(p % 260, Math.floor(p / 260)) ? 255 : 0)));
  expect(cover[80 * 260 + 165]).toBe(255);
  expect(facts.product!.width).toBeGreaterThanOrEqual(128);
  expect(product!.left + product!.width).toBeGreaterThanOrEqual(170);
});

it('makes a gray ground lighter by more and more, not all at once', () => {
  const gain = (level: number): number => evenLightOf([level, level, level], true, [120, 120, 120])[0]!;
  for (let level = 80; level < 238; level += 1) expect(Math.abs(gain(level + 1) - gain(level))).toBeLessThan(0.02);
  expect([gain(94), gain(238)]).toEqual([1, 1]);
  expect(gain(177)).toBeGreaterThan(1.34);
});

it('goes by an even ground where the cut was found by its colors alone, so that a cloth keeps its fringe', async () => {
  const isCloth = (x: number, y: number): boolean => x >= 60 && x < 200 && y >= 30 && y < 130, isFringe = (x: number, y: number): boolean => x >= 200 && x < 212 && y >= 30 && y < 130 && y % 8 < 4;
  const photo = painted(260, 160, (x, y) => (isCloth(x, y) || isFringe(x, y) ? [20, 20, 24, 255] : [250, 250, 250, 255])), cover = Uint8Array.from({ length: 260 * 160 }, (_, p) => (isCloth(p % 260, Math.floor(p / 260)) ? 255 : 0));
  const made = { left: 60, top: 30, pixels: painted(140, 100, () => [20, 20, 24, 255]) }, fringeOf = async (isByColors: boolean): Promise<number[]> => { const known = await knowPhoto('a.png', 'a', photo, cover, {}, { made, doubt: 'It was found by its colors alone.', ...(isByColors ? { isByColors: true as const } : {}) }); return [known.cover[81 * 260 + 206]!, known.cover[85 * 260 + 206]!]; };
  expect(await fringeOf(false)).toEqual([0, 0]);
  const [thread, gap] = await fringeOf(true);
  expect(thread).toBeGreaterThan(200);
  expect(gap).toBeLessThan(60);
});

it('refuses a cut of which only a part may have been found: nobody has looked at it, and the ground may tell more', async () => {
  const photo = painted(40, 40, () => [90, 60, 40, 255]), by = async (share: number, agrees = 1): Promise<boolean> => (await cutProduct(photo, 'a', { left: 0, top: 0, right: 40, bottom: 40 }, { cover: () => Promise.resolve(new Uint8Array(1600)), cut: () => Promise.resolve({ ok: true, use: 'look', say: ['x'], left: 0, top: 0, pixels: photo, report: { by: 'finder', agrees, empty: { side: 'top', share } } } as never) }, new AbortController().signal)).isRefused;
  expect([await by(0.4), await by(0.1), await by(0.1, 0.4)]).toEqual([true, false, true]);
});
