import { expect, it } from 'vitest';

import { stayingIn, staysLaid } from './clearStays';
import type { Picture } from './pictures';

const WIDE = 240, HIGH = 200;
/** A red block from 90, 60 to 150, 130 on light paper with a little grain. */
const photo = (): Picture => {
  const data = new Uint8ClampedArray(WIDE * HIGH * 4);
  for (let p = 0; p < WIDE * HIGH; p += 1) { const x = p % WIDE, y = Math.floor(p / WIDE), grain = (x * 7 + y * 13) % 4; data.set([...(x >= 90 && x < 150 && y >= 60 && y < 130 ? [180, 40, 40] : [226, 222, 216]).map((one) => one + grain), 255], p * 4); }
  return { width: WIDE, height: HIGH, left: 0, top: 0, data };
};

it('keeps of a box the thing in it and not the ground, and lays that thing back to the pixel', async () => {
  const of = photo(), stays = await stayingIn(of, [70, 40, 170, 150]), xs = stays.place.filter((_, n) => n % 2 === 0), made = { ...of, data: new Uint8ClampedArray(of.data.length).fill(9) };
  expect([Math.min(...xs), Math.max(...xs)].map((x, n) => Math.abs(x - [90, 150][n]!) <= 3)).toEqual([true, true]);
  staysLaid(of, made, [stays]);
  const at = (x: number, y: number): number => made.data[(y * WIDE + x) * 4]!;
  expect([at(120, 95) > 170, at(76, 95)]).toEqual([true, 9]);
});
