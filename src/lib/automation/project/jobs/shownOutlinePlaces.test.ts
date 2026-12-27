import { expect, it } from 'vitest';
import { outlineAfterTouch } from '@/lib/automation/generalImage/shownOutline';
import { mendOutline } from '@/lib/marketplace/outlineFromPhoto';
import { lookCloser } from './shownOutlinePlaces';

// A red block on gray ground. The outline takes a plain patch of the ground in with it, and a crumb that hangs on by a thread.
const width = 480, height = 360, rgba = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
const block = (x: number, y: number) => x >= 140 && x < 300 && y >= 80 && y < 280;
const patch = (x: number, y: number) => x >= 300 && x < 316 && y >= 150 && y < 210;
const crumb = (x: number, y: number) => y >= 298 && y < 310 && x >= 200 && x < 212 || y >= 280 && y < 298 && x >= 205 && x < 207;
for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
  const i = y * width + x, grain = (x * 7 + y * 13) % 5;
  rgba.set(block(x, y) ? [180 + grain, 40, 40, 255] : [120 + grain, 122 + grain, 124 + grain, 255], i * 4);
  if (block(x, y) || patch(x, y) || crumb(x, y)) alpha[i] = 255;
}
const photo = { width, height, rgba }, white = [255, 255, 255] as const;
const at = (mask: Uint8Array, x: number, y: number) => mask[y * width + x];

it('asks the person about a crumb that hangs on by a thread, and one click takes it away whole', async () => {
  const { places } = lookCloser(photo, photo, { width, height, alpha }, white);
  expect(places.some(({ left, top, right, bottom }) => left < 206 / width && right > 206 / width && top < 304 / height && bottom > 304 / height)).toBe(true);
  const after = (await outlineAfterTouch(photo, alpha, 206 / width, 304 / height, null, null))!;
  expect(at(after, 206, 304)).toBe(0);
  expect(at(after, 220, 200)).toBe(255);
});

it('counts a doubtful place as answered only where the person was asked', () => {
  const place = (x: number, y: number) => [{ left: (x - 20) / width, top: (y - 45) / height, right: (x + 20) / width, bottom: (y + 45) / height }];
  const patched = alpha.map((v, i) => crumb(i % width, Math.floor(i / width)) ? 0 : v), held = (places: ReturnType<typeof place>) => mendOutline(photo, patched, white, true, places)!.held;
  expect(held([])).toBe('background-residual');
  expect(held(place(140, 180))).toBe('background-residual');
  expect(held(place(308, 180))).toBeNull();
});
