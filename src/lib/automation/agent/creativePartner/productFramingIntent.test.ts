import { expect, it } from 'vitest';
import { readProductFramingIntentV1, stepProductFramingV1 } from './productFramingIntent';

it.each([
  ['Center this locker on pure white at 1000 × 1000 with 6% margin', 1000, 60],
  ['frame as a 1000×1000 product photo', 1000, 75],
  ['square 1200×1200 on white', 1200, 75],
  ['Can you centre the subject at 1600 x 1600 px on pure white with a 6.5% margin?', 1600, 65],
])('reads %s', (words, squarePixels, marginPermille) => {
  expect(readProductFramingIntentV1(words)).toEqual({ kind: 'frame-subject', square: 1, squarePixels, marginPermille });
});

it('does not claim ordinary crops, unsupported formats or unintended margin values', () => {
  expect(readProductFramingIntentV1('crop to square')).toBeNull();
  expect(readProductFramingIntentV1('square 1000 × 1200 on white')).toEqual({ kind: 'invalid-product-frame' });
  expect(readProductFramingIntentV1('square 1000 × 1000 on white with 40% margin')).toEqual({ kind: 'invalid-product-frame' });
});

it('steers margin without changing size', () => {
  const frame = { kind: 'frame-subject', square: 1, squarePixels: 1000, marginPermille: 60 } as const;
  expect(stepProductFramingV1('more margin', frame)).toEqual({ ...frame, marginPermille: 100 });
  expect(stepProductFramingV1('less margin', frame)).toEqual({ ...frame, marginPermille: 20 });
  expect(stepProductFramingV1('tighter', frame)).toEqual({ ...frame, marginPermille: 20 });
});
