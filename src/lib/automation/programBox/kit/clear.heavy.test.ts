import { expect, it } from 'vitest';

import { clear } from './clear';

it('keeps the ground of a photo of 50 megapixels where a large thing goes', () => {
  const width = 8192, height = 6144, data = new Uint8ClampedArray(width * height * 4);
  for (let p = 0; p < width * height; p += 1) { const x = p % width, y = (p - x) / width, isThing = x > 3100 && x < 5100 && y > 2200 && y < 4000, grain = p * 7919 % 5 - 2; data[p * 4] = isThing ? 60 : 230 + grain; data[p * 4 + 1] = isThing ? 90 : 225 + grain; data[p * 4 + 2] = isThing ? 160 : 215 + grain; data[p * 4 + 3] = 255; }
  const made = clear({ width, height, left: 0, top: 0, data }, [2100, 1200, 6100, 5000]), at = (3000 * width + 4000) * 4;
  expect(Math.abs(made.data[at]! - 230)).toBeLessThan(6);
}, 60_000);
