import { expect, it } from 'vitest';

import { findSubjectOpenings } from './subjectOpenings';

/** A dark product on a pale backdrop, with a pale disc in it that runs out into a long line one pixel high, `below` rows above the photo's lower border. */
function productWithPalePatch(below: number) {
  const width = 400, height = 200, low = height - 1 - below, x0 = 120, data = new Uint8Array(width * height * 4), mask = new Uint8Array(width * height);
  for (let i = 0; i < width * height; i += 1) {
    const x = i % width, y = (i - x) / width, away = Math.hypot(x - x0, y - (low - 12));
    const patch = away <= 12 || (y === low && x >= x0 && x <= x0 + 200);
    const product = away <= 18 || (y >= low - 6 && x >= x0 - 18 && x <= x0 + 206);
    data.fill(product && !patch ? 60 : 235, i * 4, i * 4 + 3);
    mask[i] = product ? 255 : 0;
  }
  return findSubjectOpenings(mask, { width, height, data });
}

it('judges a pale patch next to the photo’s border as it does one further in', () => {
  expect(productWithPalePatch(3)).toEqual([]);
  expect(productWithPalePatch(1)).toEqual([]);
});
