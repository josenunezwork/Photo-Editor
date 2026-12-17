import { expect, it } from 'vitest';
import { productCropRectV1, readProductCropIntentV1, readProductFramingIntentV1, stepProductFramingV1 } from './productFramingIntent';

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

it.each([
  ['crop to the product', 'fit'], ['Crop it to the product.', 'fit'], ['crop around the bottle', 'fit'], ['crop in close to the item', 'fit'],
  ['tighten on the product', 'tighter'], ['tighten the crop around the shoe', 'tighter'], ['tighten the product', 'tighter'],
  ['square crop around the product', 'square'], ['square the product', 'square'], ['crop the bag square', 'square'],
] as const)('reads %s as a %s product crop', (words, shape) => {
  expect(readProductCropIntentV1(words)).toEqual({ kind: 'product-crop', shape });
});

it.each(['crop out the product', 'crop to square', 'crop', 'tighter', 'remove the product', 'centre the product'])('leaves %s to the other readers', words => {
  expect(readProductCropIntentV1(words)).toBeNull();
});

it('places a product crop on the product with the framing margin, inside the photo', () => {
  const source = { width: 1200, height: 900 }, product = { x: 400, y: 200, width: 300, height: 400 };
  expect(productCropRectV1({ kind: 'product-crop', shape: 'fit' }, source, product)).toEqual({ x: 370, y: 170, w: 360, h: 460, square: false });
  expect(productCropRectV1({ kind: 'product-crop', shape: 'square' }, source, product)).toEqual({ x: 320, y: 170, w: 460, h: 460, square: true });
  const tighter = productCropRectV1({ kind: 'product-crop', shape: 'tighter' }, source, product)!;
  expect(tighter.w).toBeLessThan(source.width);
  expect(tighter.x).toBeLessThanOrEqual(370);
  expect(tighter.x + tighter.w).toBeGreaterThanOrEqual(730);
  // A product near the edge keeps its crop inside the photo; a square never outgrows the short side.
  expect(productCropRectV1({ kind: 'product-crop', shape: 'square' }, source, { x: 0, y: 0, width: 1100, height: 880 }))
    .toEqual({ x: 100, y: 0, w: 900, h: 900, square: true });
  expect(productCropRectV1({ kind: 'product-crop', shape: 'fit' }, source, null)).toBeNull();
});
