import { expect, it } from 'vitest';

import { scaled, scaledAgain } from './picture';
import type { Pixels } from './types';

it('gives the same bytes as a picture scaled anew, wherever it changed', () => {
  const width = 611, height = 407, was: Pixels = { width, height, data: Uint8ClampedArray.from({ length: width * height * 4 }, (_, n) => (n % 4 === 3 ? 255 : (n * 7919) % 256)) };
  for (const [left, top, right, bottom] of [[0, 0, 3, 5], [200, 101, 377, 290], [600, 400, 611, 407]] as const) {
    const now: Pixels = { ...was, data: was.data.slice() };
    for (let y = top; y < bottom; y += 1) for (let x = left; x < right; x += 1) now.data[(y * width + x) * 4 + 1] = (x * y) % 251;
    expect(scaledAgain(now, was, scaled(was, 173), 173)).toEqual(scaled(now, 173));
  }
  expect(scaledAgain({ ...was, data: was.data.slice() }, was, scaled(was, 173), 173)).toEqual(scaled(was, 173));
});
