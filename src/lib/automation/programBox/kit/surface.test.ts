import { expect, it } from 'vitest';

import { blankPicture, type Picture } from './pictures';
import { recolor } from './recolor';

const WIDE = 160, HIGH = 120;
/** A gray thing of this light, with the same noise of up to `noise` steps each time. */
function photo(light: (x: number, y: number) => number, noise: number): Picture {
  const all = blankPicture(WIDE, HIGH);
  let seed = 7;
  for (let at = 0; at < WIDE * HIGH; at += 1) {
    seed = (Math.imul(seed, 1_103_515_245) + 12_345) & 0x7fffffff;
    const v = Math.round(light(at % WIDE, Math.floor(at / WIDE)) + ((seed >>> 8) / 0x7fffff * 2 - 1) * noise);
    all.data.set([v, v, v, 255], at * 4);
  }
  return all;
}
/** How far the green of a pixel is from that of its neighbor, on the average of a place. */
function step({ data }: Picture, left: number, right: number): number {
  let sum = 0;
  for (let y = 20; y < 100; y += 1) for (let x = left; x < right; x += 1) sum += Math.abs(data[(y * WIDE + x) * 4 + 1]! - data[(y * WIDE + x) * 4 + 5]!);
  return sum / 80 / (right - left);
}

it('makes no gray grain of the noise on the lit side of a white thing', () => {
  const white = photo((x) => (x < 20 ? 247 : 247 - (x - 20) * 0.8), 3), red = recolor(white, '#7a1f2b');
  for (const [left, right] of [[2, 18], [110, 150]] as const) expect(step(red, left, right), `from ${left.toString()}`).toBeLessThan(step(white, left, right) * 1.1);
});

it('keeps the pores of lit black leather, and does not stretch the noise in its shade', () => {
  // Lit from the right; pores every five pixels, there alone.
  const black = photo((x, y) => (x < 80 ? 14 : 72 + (x % 5 === 0 || y % 5 === 0 ? -16 : 4)), 1.5), cream = recolor(black, '#f2ebdd');
  expect(step(cream, 100, 150)).toBeGreaterThan(step(black, 100, 150) * 0.4);
  expect(step(cream, 10, 60)).toBeLessThan(step(black, 10, 60) * 1.6);
});

it('leaves something drawn without any grain', () => {
  const made = recolor(photo((x) => (x < 80 ? 238 : 205), 0), '#1f4a6e');
  expect(step(made, 4, 60)).toBe(0); expect(step(made, 100, 150)).toBe(0);
});
