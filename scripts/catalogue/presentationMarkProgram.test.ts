import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { decodeSource } from '../graphicsPack/decode';
import { markPhoto } from '../studioAssets/pixels/mark';
import { renderPresentationMark } from './presentationMarkProgram';

it('renders a native mark with the existing linear-light placement for every corner and opacity', async () => {
  const photo = await decodeSource(await readFile('scripts/catalogue/fixtures/inputs/SKU-005__01.png'));
  const image = { width: 256, height: 256, data: new Uint8Array(256 * 256 * 4) };
  for (let y = 0; y < image.height; y++) {
    image.data.set(photo.data.subarray(y * photo.width * 4, (y * photo.width + image.width) * 4), y * image.width * 4);
  }
  const mark = await decodeSource(await readFile('scripts/catalogue/fixtures/shop-mark.png'));
  for (const anchor of ['top-left', 'top-right', 'bottom-left', 'bottom-right'] as const) {
    for (const opacity of [25, 75, 100]) {
      const options = { anchor, inset: 12, opacity };
      const expected = markPhoto(image, mark, options);
      const actual = await renderPresentationMark(image, mark, options, '0'.repeat(64));
      expect(actual).toEqual(expected);
    }
  }
});
