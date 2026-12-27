import { expect, it } from 'vitest';
import { readNewSizeV1, saysSharpenBeforeSizeV1 } from './newSizeRequest';

const photo = { width: 4000, height: 3000 };
it('drafts a smaller photo, measured on what is left of it after a crop, and never a larger one', () => {
  expect(readNewSizeV1('resize it to 1200 wide', photo, null)).toMatchObject({ outputSquarePixels: 1200, outputHeightPixels: 900 });
  const square = { ...readNewSizeV1('resize it to 1200 wide', photo, null)!, leftPixels: 500, rightPixels: 500, aspectWidth: 1, aspectHeight: 1 };
  expect(readNewSizeV1('1080 wide', photo, square)).toMatchObject({ leftPixels: 500, outputSquarePixels: 1080, outputHeightPixels: 1080 });
  expect(readNewSizeV1('resize it to 9000 wide', photo, null)).toBeNull();
});
it('knows when sharpening was said before the size', () => {
  expect(saysSharpenBeforeSizeV1(['sharpen it', 'resize it to 1200 wide'])).toBe(true);
  expect(saysSharpenBeforeSizeV1(['resize it to 1200 wide', 'sharpen it'])).toBe(false);
});
