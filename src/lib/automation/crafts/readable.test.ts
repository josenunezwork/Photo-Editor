import { expect, it } from 'vitest';

import { blank } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

import { readable, readableInWords } from './readable';

function page(width: number, height: number, light: (x: number, y: number) => number): Pixels {
  const out = blank(width, height);
  for (let p = 0; p < width * height; p += 1) { const v = light(p % width, Math.floor(p / width)); out.data.set([v, v, v, 255], p * 4); }
  return out;
}
/** Upright strokes stand for letters. */
function strokes(width: number, height: number, stroke: number, pitch: number): Pixels {
  const out = blank(width, height);
  for (let p = 0; p < width * height; p += 1) if (p % width % pitch < stroke) out.data[p * 4 + 3] = 255;
  return out;
}
function laid(on: Pixels, letters: Pixels, left: number, top: number, light: number): Pixels {
  const out = { ...on, data: on.data.slice() };
  for (let y = 0; y < letters.height; y += 1) for (let x = 0; x < letters.width; x += 1) if (letters.data[(y * letters.width + x) * 4 + 3]) out.data.set([light, light, light, 255], ((y + top) * on.width + x + left) * 4);
  return out;
}
const checks = (x: number, y: number): number => (((x >> 3) + (y >> 3)) % 2 ? 255 : 120);

it('finds light gray words on a restless ground, and none on a dark plate', () => {
  const letters = strokes(200, 14, 2, 7), at = { letters, left: 40, top: 40, size: 14 };
  const bad = readable(laid(page(360, 120, checks), letters, 40, 40, 200), at)!;
  expect(bad.faults).toEqual(['faint', 'busy']);
  expect(bad.contrast).toBeLessThan(2);
  expect(readableInWords('Sale', bad)).toContain('even plate');

  const plate = page(360, 120, (x, y) => (x >= 30 && x < 250 && y >= 28 && y < 66 ? 20 : checks(x, y)));
  const good = readable(laid(plate, letters, 40, 40, 255), at)!;
  expect(good.faults).toEqual([]);
  expect(readableInWords('Sale', good)).toBeNull();
});

it('sees the few letters that run over a bright place, where a mean of the ground passes', () => {
  const letters = strokes(180, 40, 6, 18), ground = page(360, 120, (x) => (x < 150 ? 40 : 245));
  const mean = 0.72 * 0.0212 + 0.28 * 0.913;
  expect(1.05 / (mean + 0.05)).toBeGreaterThan(3);
  const found = readable(laid(ground, letters, 20, 40, 255), { letters, left: 20, top: 40, size: 40 })!;
  expect(found.need).toBe(3);
  expect(found.contrast).toBeLessThan(1.2);
  expect(found.faults).toContain('faint');
});

it('finds hairlines that are black on white and yet gone on a phone', () => {
  const letters = strokes(280, 14, 2, 7), found = readable(laid(page(2880, 60, () => 255), letters, 100, 20, 0), { letters, left: 100, top: 20, size: 14 })!;
  expect(found.contrast).toBeCloseTo(21, 1);
  expect(found.faults).toEqual(['small']);
});

it('leaves large plain words alone, and gives the published APCA numbers both ways round', () => {
  const letters = strokes(600, 160, 24, 60), at = { letters, left: 100, top: 40, size: 160 };
  const dark = readable(laid(page(2880, 240, () => 255), letters, 100, 40, 0), at)!, light = readable(laid(page(2880, 240, () => 0), letters, 100, 40, 255), at)!;
  expect([dark.faults, light.faults]).toEqual([[], []]);
  expect(dark.light).toBeCloseTo(106.04, 1);
  expect(light.light).toBeCloseTo(107.88, 1);
});

it('calls words faint that something covers, and says nothing of words that are not on the picture', () => {
  const letters = strokes(100, 20, 3, 9), plain = page(360, 120, () => 90);
  expect(readable(plain, { letters, left: 50, top: 50, size: 20 })!.faults).toEqual(['faint']);
  expect(readable(plain, { letters, left: 900, top: 50, size: 20 })).toBeNull();
  expect(readable(plain, { letters: blank(100, 20), left: 50, top: 50, size: 20 })).toBeNull();
});
