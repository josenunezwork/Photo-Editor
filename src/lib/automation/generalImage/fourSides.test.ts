import { expect, it } from 'vitest';
import { withFourSides } from './fourSides';
import { outlineAfterTouch } from './shownOutline';
import { withoutFalseHoles } from './shownOutlineTidy';

const width = 320, height = 240;
/** A picture and a mask from one color and one yes or no for every place. */
const photoOf = (color: (x: number, y: number) => readonly number[]) => ({ width, height, rgba: Uint8Array.from({ length: width * height * 4 }, (_, k) => (k % 4 === 3 ? 255 : color((k >> 2) % width, Math.floor((k >> 2) / width))[k % 4]!)) });
const maskOf = (on: (x: number, y: number) => boolean) => Uint8Array.from({ length: width * height }, (_, i) => (on(i % width, Math.floor(i / width)) ? 255 : 0));
const amiss = (mask: Uint8Array, on: (x: number, y: number) => boolean) => mask.reduce((sum, v, i) => sum + Number(v >= 128 !== on(i % width, Math.floor(i / width))), 0);

// A leaning card, dark on its left and as pale as the ground on its right.
const card = (x: number, y: number) => x >= 80 + (y - 40) * 0.05 && x < 240 + (y - 40) * 0.05 && y >= 40 && y < 200;
const cardPhoto = photoOf((x, y) => (card(x, y) ? x < 170 ? [60, 40, 90] : [200, 196, 170] : [226, 226, 230]));

it('gives a flat thing the pale side that was missed, and a round thing no corners', () => {
  const region = { x0: 70, y0: 30, x1: 260, y1: 210 }, whole = withFourSides(cardPhoto, region, maskOf((x, y) => card(x, y) && x < 170))!;
  expect(amiss(whole, card)).toBeLessThan(160 * 160 * 0.02);
  const disc = (x: number, y: number) => Math.hypot(x - 160, y - 120) < 80;
  expect(withFourSides(photoOf((x, y) => (disc(x, y) ? [60, 40, 90] : [226, 226, 230])), region, maskOf(disc))).toBeNull();
});

it('finds a card laid askew on carpet, and keeps none of the carpet that fills the box', () => {
  const askew = (x: number, y: number) => { const u = (x - 160) * 0.94 + (y - 120) * 0.34, v = (y - 120) * 0.94 - (x - 160) * 0.34; return Math.abs(u) < 70 && Math.abs(v) < 50; };
  const grain = (x: number, y: number) => 90 + 32 * (Math.abs(Math.sin(x * 12.9898 + y * 78.233) * 43758.5453) % 1);
  const region = { x0: 60, y0: 35, x1: 260, y1: 205 }, within = (x: number, y: number) => x >= region.x0 && x < region.x1 && y >= region.y0 && y < region.y1;
  const whole = withFourSides(photoOf((x, y) => (askew(x, y) ? [244, 241, 235] : [grain(x, y), grain(x, y) - 10, grain(x, y) - 20])), region, maskOf(within))!;
  expect(amiss(whole, askew)).toBeLessThan(140 * 100 * 0.02);
});

it('shuts a hole in the colors of the product and leaves one that shows the ground', () => {
  const at = (x: number, y: number) => Math.hypot(x - 120, y - 120) < 12, handle = (x: number, y: number) => Math.hypot(x - 200, y - 120) < 12;
  const block = (x: number, y: number) => x >= 80 && x < 240 && y >= 60 && y < 180;
  const shut = withoutFalseHoles(photoOf((x, y) => (block(x, y) && !handle(x, y) ? [120, 130, 70] : [226, 226, 230])), maskOf((x, y) => block(x, y) && !at(x, y) && !handle(x, y)));
  expect(amiss(shut, (x, y) => block(x, y) && !handle(x, y))).toBe(0);
});

it('takes a scrap that touches the product, not the product', async () => {
  const product = (x: number, y: number) => x >= 60 && x < 200 && y >= 50 && y < 190, scrap = (x: number, y: number) => x >= 200 && x < 250 && y >= 120 && y < 170, neck = (x: number, y: number) => scrap(x, y) && (x >= 206 || y >= 140 && y < 150);
  const both = (x: number, y: number) => product(x, y) || neck(x, y), photo = photoOf((x, y) => (both(x, y) ? [90, 90, 96] : [226, 226, 230]));
  const left = (await outlineAfterTouch(photo, maskOf(both), 230 / width, 145 / height, null, null))!;
  expect(amiss(left, product)).toBeLessThan(200);
});
