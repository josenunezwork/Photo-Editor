import { expect, it } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';
import { withoutSquares } from './squares';

const WIDTH = 192, HEIGHT = 128;
/** The photo was cut after it was saved: its squares begin 3 pixels outside of it. */
const SHIFT = 3;

function painted(paint: (x: number, y: number) => readonly [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) data.set([...paint(x, y).map(Math.round), 255], (y * WIDTH + x) * 4);
  return { width: WIDTH, height: HEIGHT, data };
}
const isRed = (x: number, y: number): boolean => x >= 64 && x < 136 && y >= 40 && y < 88;
const ramp = (x: number, y: number): number => 30.5 + (x + y) / 2;
/** A soft slope of light with a red panel on it. */
const clean = (): Pixels => painted((x, y) => [ramp(x, y) + (isRed(x, y) ? 100 : 0), ramp(x, y), ramp(x, y)]);
/** The same as a poor JPEG keeps it: one light for each square of the slope, one color for each 2 × 2 pixels. */
const saved = (): Pixels => {
  const middle = (at: number): number => Math.floor((at + SHIFT) / 8) * 8 + 3.5 - SHIFT, pair = (at: number): number => Math.floor((at + SHIFT) / 2) * 2 - SHIFT;
  return painted((x, y) => {
    const u = pair(x), v = pair(y), red = [isRed(u, v), isRed(u + 1, v), isRed(u, v + 1), isRed(u + 1, v + 1)].filter(Boolean).length / 4;
    const light = ramp(middle(x), middle(y)) + (isRed(x, y) ? 29.9 : 0), cb = -16.8736 * red, cr = 50 * red;
    return [light + 1.402 * cr, light - 0.344136 * cb - 0.714136 * cr, light + 1.772 * cb];
  });
};

const lightAt = ({ data }: Pixels, x: number, y: number): number => { const at = (y * WIDTH + x) * 4; return data[at]! * 0.299 + data[at + 1]! * 0.587 + data[at + 2]! * 0.114; };
const rednessAt = ({ data }: Pixels, x: number, y: number): number => data[(y * WIDTH + x) * 4]! - data[(y * WIDTH + x) * 4 + 1]!;
/** Mean square of how far the light is from the true one. */
function offIn(photo: Pixels): number {
  let sum = 0;
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < WIDTH; x += 1) sum += (lightAt(photo, x, y) - ramp(x, y) - (isRed(x, y) ? 29.9 : 0)) ** 2;
  return sum / (WIDTH * HEIGHT);
}

it('brings the light back near to what it was before it was saved in squares', () => {
  const photo = saved();
  expect(offIn(photo)).toBeGreaterThan(2);
  expect(offIn(withoutSquares(photo))).toBeLessThan(offIn(photo) / 4);
});

it('takes the red that ran over the edge back, and leaves the edge as hard as it was', () => {
  const photo = saved(), now = withoutSquares(photo);
  expect(rednessAt(photo, 63, 64)).toBeGreaterThan(40);
  expect(rednessAt(now, 63, 64)).toBeLessThan(10);
  expect(lightAt(now, 64, 64) - lightAt(now, 63, 64)).toBeGreaterThan(27);
});

it('gives a clean photo back as the very same one', () => {
  const photo = clean(), before = photo.data.slice();
  expect(withoutSquares(photo)).toBe(photo);
  expect(photo.data).toEqual(before);
});

it('does not take real tiles of 8 pixels for squares', () => {
  const wall = painted((x, y) => { const v = 120 + ((x >> 3) + (y >> 3)) % 2 * 12; return [v, v, v]; });
  expect(withoutSquares(wall)).toBe(wall);
});

it('keeps the place of a picture, leaves its clear part alone, and does not write into what it was given', () => {
  const photo = { ...saved(), left: 7, top: 9 };
  for (let y = 0; y < HEIGHT; y += 1) for (let x = 0; x < 40; x += 1) photo.data[(y * WIDTH + x) * 4 + 3] = 0;
  const before = photo.data.slice(), now = withoutSquares(photo), clearPart = (data: Pixels['data']): number[] => [...data].filter((_, at) => (at >> 2) % WIDTH < 40);
  expect(now).toMatchObject({ width: WIDTH, height: HEIGHT, left: 7, top: 9 });
  expect(now).not.toBe(photo);
  expect(clearPart(now.data)).toEqual(clearPart(before));
  expect(photo.data).toEqual(before);
});
