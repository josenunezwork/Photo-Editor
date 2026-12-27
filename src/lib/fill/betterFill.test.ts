import { expect, it } from 'vitest';
import { mulberry32 } from '@/lib/patchMatch';
import { isLargerBetter } from './betterFill';
import { FILL_HOLE, FILL_KNOWN } from './textureFill';

const SIZE = 400, box = { x0: 140, y0: 140, x1: 260, y1: 260 };
const inBox = (p: number): boolean => { const x = p % SIZE, y = (p - x) / SIZE; return x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1; };

/** A calm wall with grain, and what a fill put into the hole. */
function wall(put: (p: number) => readonly number[] | null): Uint8ClampedArray<ArrayBuffer> {
  const random = mulberry32(7), data = new Uint8ClampedArray(SIZE * SIZE * 4).fill(255);
  for (let p = 0; p < SIZE * SIZE; p += 1) { const grain = 8 * (random() - 0.5), color = put(p) ?? [150, 146, 138]; for (let c = 0; c < 3; c += 1) data[p * 4 + c] = color[c]! + grain; }
  return data;
}

it('keeps the large fill, unless it drew a thing in where today’s fill did not', () => {
  const roles = Uint8Array.from({ length: SIZE * SIZE }, (_, p) => (inBox(p) ? FILL_HOLE : FILL_KNOWN));
  const image = { width: SIZE, height: SIZE, data: wall((p) => (inBox(p) ? [30, 60, 160] : null)) };
  const calm = wall(() => null), drawn = wall((p) => (inBox(p) && p % SIZE > 150 ? [90, 50, 40] : null));
  expect(isLargerBetter(image, roles, box, calm, calm)).toBe(true);
  expect(isLargerBetter(image, roles, box, calm, drawn)).toBe(false);
  expect(isLargerBetter(image, roles, box, drawn, calm)).toBe(true);
  // Both alike: the large one stays.
  expect(isLargerBetter(image, roles, box, drawn, drawn)).toBe(true);
});
