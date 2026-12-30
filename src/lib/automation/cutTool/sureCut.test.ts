import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { sureCut } from './sureCut';

const WIDE = 420, TALL = 340;
type Is = (x: number, y: number) => boolean;
type Color = readonly [number, number, number];
const BODY: Is = (x, y) => x >= 100 && x < 300 && y >= 80 && y < 260;
/** Its lower edge is gnawed. */
const chewed: Is = (x, y) => BODY(x, y) && !(y > 246 + 9 * Math.sin(x / 5));
const photoOf = (thing: Color, ground: (x: number, y: number) => Color): Pixels => ({ width: WIDE, height: TALL, data: Uint8ClampedArray.from({ length: WIDE * TALL * 4 }, (_, i) => { const p = i >> 2, x = p % WIDE, y = (p - x) / WIDE; return i % 4 === 3 ? 255 : (BODY(x, y) ? thing : ground(x, y))[i % 4]!; }) });
function cutBy(photo: Pixels, is: Is) {
  const box = { left: 90, top: 50, width: 220, height: 220 }, data = new Uint8ClampedArray(box.width * box.height * 4);
  for (let p = 0; p < box.width * box.height; p += 1) { const x = p % box.width + box.left, y = Math.floor(p / box.width) + box.top; data.set(photo.data.subarray((y * WIDE + x) * 4, (y * WIDE + x) * 4 + 3), p * 4); data[p * 4 + 3] = is(x, y) ? 255 : 0; }
  return { thing: 'the card', left: box.left, top: box.top, pixels: { width: box.width, height: box.height, data } };
}
const plain = photoOf([40, 60, 120], () => [255, 255, 255]);

it('names a chewed edge with its place, and has nothing to say of a clean one', () => {
  expect(sureCut({ photo: plain, one: cutBy(plain, chewed) })).toBe('the edge of the card is ragged at the bottom, and the photo shows no edge there');
  expect(sureCut({ photo: plain, one: cutBy(plain, BODY) })).toBe('');
});
it('says nothing of a line where the photo has no edge far and wide', () => {
  const photo = photoOf([150, 150, 150], (x, y) => [(x * 7 + y * 13) % 5 + 144, 146, 148]);
  expect(sureCut({ photo, one: cutBy(photo, chewed) })).toBe('');
});
