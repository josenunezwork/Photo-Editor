import { expect, it } from 'vitest';
import type { Picture } from './pictures';
import { traced } from './traced';

const SIDE = 240;
/** A wooden lid, a light gap beside it, and beyond that a dark steel bar. */
function lid(): Picture {
  const data = new Uint8ClampedArray(SIDE * SIDE * 4);
  for (let y = 0; y < SIDE; y += 1) for (let x = 0; x < SIDE; x += 1) {
    const color = x >= 40 && x < 180 && y >= 60 && y < 160 ? [205 + (x * 7 + y * 3) % 9, 160, 105] : x >= 187 && x < 197 && y < 200 ? [70, 66, 62] : [236, 236, 234];
    data.set([...color, 255], (y * SIDE + x) * 4);
  }
  return { data, height: SIDE, left: 0, top: 0, width: SIDE };
}

it('does not go over a light gap to the stronger edge of the thing beside it', () => {
  const made = traced(lid(), 'the lid', [[38, 63], [100, 57], [183, 58], [184, 110], [182, 163], [90, 162], [43, 157]]);
  const at = (x: number, y: number): number => (x < made.left || y < made.top || x >= made.left + made.width || y >= made.top + made.height ? 0 : made.data[((y - made.top) * made.width + x - made.left) * 4 + 3]!);
  for (const y of [75, 100, 125, 145]) { expect(at(176, y)).toBe(255); expect(at(183, y)).toBeLessThan(20); expect(at(44, y)).toBe(255); expect(at(36, y)).toBeLessThan(20); }
});
