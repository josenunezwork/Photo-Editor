import { expect, it } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';

import { onPhoto, readTaken, type DeskPixels } from './deskPicture';

const WIDE = 7, HIGH = 5;
/** Each pixel another one; every third can be seen through, and some of those are wholly clear and still have a color. */
const photo = (): DeskPixels => ({ width: WIDE, height: HIGH, data: Uint8Array.from({ length: WIDE * HIGH * 4 }, (_, n) => (n % 4 === 3 ? [255, 255, (n * 5) % 256][((n - 3) / 4) % 3]! : (n * 37) % 256)) });
const alpha = (one: DeskPixels, at: number): number => one.data[at * 4 + 3]!;
const withPixel = (one: DeskPixels, at: number, rgba: readonly number[]): DeskPixels => { const data = one.data.slice(); data.set(rgba, at * 4); return { ...one, data }; };

it('a picture comes back byte for byte as the desk wrote it, also where it is half clear or wholly clear', async () => {
  const made = withPixel(photo(), 4, [9, 8, 7, 0]), bytes = encodeRgba8Png({ width: WIDE, height: HIGH, data: made.data }), at = new Uint8Array(bytes.length + 3);
  at.set(bytes, 3);
  expect([await readTaken({ bytes }), await readTaken({ bytes: at.subarray(3) })]).toEqual([made, made]);
});

it('the same picture is the same, whatever color its clear pixels have', () => {
  const was = withPixel(photo(), 4, [9, 8, 7, 0]);
  expect(onPhoto(withPixel(was, 4, [1, 2, 3, 0]), was)).toEqual({ is: 'same' });
});

it('only what is new lies on the photo, as large as it has to be, and with it the photo is the new picture', () => {
  const was = photo(), solid = [8, 9, 15, 16].filter((at) => alpha(was, at) === 255), made = solid.reduce((one, at) => withPixel(one, at, [200, at, 3, 255]), was), laid = onPhoto(made, was);
  if (laid.is !== 'over') throw new Error(laid.is);
  const { left, picture, top } = laid, all = was.data.slice();
  expect([left + picture.width <= WIDE, top, picture.height]).toEqual([true, 1, 2]);
  for (let y = 0; y < picture.height; y += 1) for (let x = 0; x < picture.width; x += 1) {
    const from = (y * picture.width + x) * 4, at = ((top + y) * WIDE + left + x) * 4;
    if (picture.data[from + 3] !== 0) all.set(picture.data.subarray(from, from + 4), at);
    else expect([...picture.data.subarray(from, from + 3)]).toEqual([...was.data.subarray(at, at + 3)]);
  }
  expect([all, picture.data.filter((_, n) => n % 4 === 3 && picture.data[n] !== 0).length]).toEqual([made.data, solid.length]);
});

it('a picture that is clearer somewhere, or has another size, comes whole', () => {
  const was = photo(), at = 1, clearer = withPixel(was, at, [10, 20, 30, 128]);
  expect(alpha(was, at)).toBe(255);
  expect(onPhoto(clearer, was)).toEqual({ is: 'whole', picture: clearer });
  const other = { width: HIGH, height: WIDE, data: was.data };
  expect([onPhoto(other, was).is, onPhoto(was, null).is]).toEqual(['whole', 'whole']);
});
