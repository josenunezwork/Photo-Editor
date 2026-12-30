import { expect, it } from 'vitest';
import { maskOf } from './maskOf';
import type { Picture } from './pictures';
import { withoutHaze } from './withoutHaze';

const SIDE = 120, EDGE = 60;
/** A light thing left of x = 60 on a ground `apart` lighter, below the photo's top and above its foot. */
function photoOf(apart: number): Picture {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) { const isIn = x >= 20 && x < EDGE && y >= 20 && y < 100, p = (y * SIDE + x) * 4; data.fill(isIn ? 240 - apart : 240, p, p + 3); data[p + 3] = 255; }
  return { data, height: SIDE, left: 0, top: 0, width: SIDE };
}
/** Its cut, whose right rim fades out over `wide` pixels into the ground. */
function cutOf(photo: Picture, wide: number) {
  const cover = new Uint8Array(SIDE * SIDE);
  for (let y = 20; y < 100; y += 1) for (let x = 20; x < SIDE; x += 1) cover[y * SIDE + x] = Math.round(255 * Math.min(1, Math.max(0, (EDGE + wide - x) / Math.max(1, wide))));
  return maskOf(photo, { data: cover, height: SIDE, width: SIDE }).cut('the cup');
}
const alphaAt = (of: Picture, x: number, y: number): number => of.data[((y - of.top) * of.width + x - of.left) * 4 + 3] ?? 0;

it('takes the haze off a rim that hardly stands out from its ground', () => {
  const photo = photoOf(8), rough = cutOf(photo, 10), clean = withoutHaze(photo, rough);
  expect(alphaAt(rough, EDGE + 3, 60)).toBeGreaterThan(100);
  expect(EDGE + 3 >= clean.left + clean.width ? 0 : alphaAt(clean, EDGE + 3, 60)).toBeLessThan(20);
  expect(alphaAt(clean, EDGE - 4, 60)).toBe(255);
});
it('leaves a narrow rim, and one with a clear edge, as they are', () => {
  const faint = photoOf(8), clear = photoOf(120), narrow = cutOf(faint, 1), wide = cutOf(clear, 10);
  expect(withoutHaze(faint, narrow)).toBe(narrow);
  expect(withoutHaze(clear, wide)).toBe(wide);
});
