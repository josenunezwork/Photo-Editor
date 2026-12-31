import { expect, it } from 'vitest';

import { evened } from './maskEven';
import { apartFrom } from './maskPixels';

const size = { width: 80, height: 60 }, cover = (isIn: (x: number, y: number) => boolean) => Uint8Array.from({ length: 80 * 60 }, (_, p) => (isIn(p % 80, Math.floor(p / 80)) ? 255 : 0));
it('takes steps out of a leaning rim, keeps where it runs, and leaves a wire alone', () => {
  // A side that leans, once with steps of three pixels, as a careless mask has them.
  const rim = (y: number) => 40 + y * 0.25, stepped = cover((x, y) => x < 40 + Math.floor(y / 12) * 3), smooth = evened(stepped, size, 5);
  const at = (from: Uint8Array, y: number) => { let sum = 0; for (let x = 0; x < 80; x += 1) sum += from[y * 80 + x]!; return sum / 255; };
  const off = (from: Uint8Array) => { let most = 0; for (let y = 12; y < 48; y += 1) most = Math.max(most, Math.abs(at(from, y) - at(from, y - 1))); return most; };
  expect(off(stepped)).toBe(3);
  expect(off(smooth)).toBeLessThan(0.7);
  for (let y = 12; y < 48; y += 1) expect(Math.abs(at(smooth, y) - rim(y))).toBeLessThan(3);
  const straight = cover((x) => x < 40), wire = cover((x) => x < 20 || (x >= 50 && x < 52));
  expect(at(evened(straight, size, 5), 30)).toBeCloseTo(40, 1);
  expect(evened(wire, size, 5)[30 * 80 + 50]).toBe(255);
});
it('knows how near a mask lies, whatever the width of the picture', () => {
  for (const [width, height, by] of [[13, 9, 2], [16, 11, 1], [7, 23, 5], [30, 5, 40]] as const) {
    const is = Uint8Array.from({ length: width * height }, (_, p) => Number((p * 7919) % 31 === 0)), near = (p: number): boolean => is.some((one, q) => one === 1 && Math.abs(q % width - p % width) <= by && Math.abs(Math.floor(q / width) - Math.floor(p / width)) <= by);
    expect([...apartFrom(is, { width, height }, by)]).toEqual(Array.from(is, (_, p) => Number(!near(p))));
  }
});
