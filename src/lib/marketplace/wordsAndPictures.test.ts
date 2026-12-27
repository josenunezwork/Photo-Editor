import { expect, it } from 'vitest';
import { isWordsAndPictures } from './wordsAndPictures';

/** Eight rows of letters on a white frame, with or without a dark pack behind them. */
function frame(pack: boolean) {
  const width = 400, height = 400, data = new Uint8Array(width * height * 4).fill(255);
  const fill = (x0: number, y0: number, x1: number, y1: number, value: number) => {
    for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) data.fill(value, (y * width + x) * 4, (y * width + x) * 4 + 3);
  };
  if (pack) fill(60, 30, 340, 370, 90);
  for (let row = 0; row < 8; row += 1) for (let letter = 0; letter < 20; letter += 1) fill(90 + letter * 11, 60 + row * 36, 96 + letter * 11, 72 + row * 36, pack ? 240 : 20);
  return { width, height, data };
}

it('reads words laid out on the ground as a poster, and the same words printed on a pack as a product', () => {
  expect(isWordsAndPictures(frame(false))).toBe(true);
  expect(isWordsAndPictures(frame(true))).toBe(false);
});
