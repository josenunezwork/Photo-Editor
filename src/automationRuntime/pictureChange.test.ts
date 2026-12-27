import { expect, it } from 'vitest';
import { pictureChange } from './pictureChange';

const plain = (value: number, width = 8) => ({ width, height: 8, data: new Uint8ClampedArray(width * 8 * 4).map((_, at) => (at % 4 === 3 ? 255 : value)) });

it('says that a very weak change is one, and gives a strong one without the sentence', () => {
  expect(pictureChange(plain(120), plain(121))).toMatchObject({ lightTimes: 1.008, note: expect.stringContaining('hardly changed') });
  expect(pictureChange(plain(120), plain(120))).toMatchObject({ changedShare: 0, note: expect.stringContaining('same as before') });
  const strong = pictureChange(plain(120), plain(150));
  expect(strong).toMatchObject({ changedShare: 1, lightTimes: 1.25, mostChanged: 0.118 });
  expect(strong?.note).toBeUndefined();
  // A pale wall a touch lighter: a twentieth of its color is gone, and still nobody sees it.
  const wall = (r: number, b: number) => ({ width: 8, height: 8, data: new Uint8ClampedArray(256).map((_, at) => [r, r, b, 255][at % 4]!) });
  expect(pictureChange(wall(200, 180), wall(201, 182))).toMatchObject({ colorTimes: 0.95, note: expect.stringContaining('hardly changed') });
  // A small part that changed a lot is no weak change, and pictures of two shapes cannot be compared.
  const spot = plain(120); spot.data.set([255, 255, 255], 0);
  expect(pictureChange(plain(120), spot)?.note).toBeUndefined();
  expect(pictureChange(plain(120), plain(120, 9))).toBeNull();
});
