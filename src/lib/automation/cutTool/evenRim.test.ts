import { expect, it } from 'vitest';

import { evenRim } from './evenRim';

const W = 400, MIDDLE = 200, RADIUS = 150;
/** A red lid on a gray ground, seen from above; `hasNotch`: the lid itself has a notch at its right side. */
function lid(hasNotch: boolean): { photo: { width: number; height: number; data: Uint8ClampedArray<ArrayBuffer> }; whole: Uint8Array; bitten: Uint8Array } {
  const data = new Uint8ClampedArray(W * W * 4), whole = new Uint8Array(W * W), bitten = new Uint8Array(W * W);
  for (let p = 0; p < W * W; p += 1) {
    const x = p % W + 0.5, y = Math.floor(p / W) + 0.5, off = Math.hypot(x - MIDDLE, y - MIDDLE) - RADIUS, inBite = Math.abs(y - MIDDLE) < 25 && off > -9 * Math.cos((y - MIDDLE) / 25 * Math.PI / 2), cover = Math.round(255 * Math.min(1, Math.max(0, 0.5 - off)));
    whole[p] = cover; bitten[p] = inBite ? 0 : cover;
    const share = (hasNotch ? bitten[p]! : cover) / 255;
    data.set([190, 40, 40].map((red) => red * share + 170 * (1 - share)), p * 4); data[p * 4 + 3] = 255;
  }
  return { photo: { width: W, height: W, data }, whole, bitten };
}
const apart = (a: Uint8Array, b: Uint8Array): number => a.reduce((sum, value, p) => sum + Number(Math.abs(value - b[p]!) > 100), 0);

it('gives a round rim back what was bitten off it, and takes a scrap of the ground from it', () => {
  const { bitten, photo, whole } = lid(false), scrap = whole.slice();
  expect(apart(bitten, whole)).toBeGreaterThan(200);
  // Nine pixels deep before, and at most a pixel and a half after: so near counts as on the rim.
  expect(apart(evenRim(photo, bitten, 200), whole)).toBeLessThan(apart(bitten, whole) / 2);
  for (let y = 180; y < 220; y += 1) for (let x = 340; x < 350 + 9 * Math.cos((y - MIDDLE) / 20 * Math.PI / 2); x += 1) scrap[y * W + x] = 255;
  expect(apart(evenRim(photo, scrap, 200), whole)).toBeLessThan(apart(scrap, whole) / 4);
});

it('leaves a notch that the photo shows, and a rim without a nick as it is', () => {
  const { bitten, photo, whole } = lid(true);
  expect(evenRim(photo, bitten, 200)).toBe(bitten);
  expect(evenRim(lid(false).photo, whole, 200)).toBe(whole);
});
