import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';
import { decodeSource } from '../graphicsPack/decode';
import { markPhoto } from '../studioAssets/pixels/mark';
import { renderPresentationMark } from './presentationMarkProgram';
import { runPresentationFrame } from './presentationFrameProgram';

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
      const digest = '0'.repeat(64);
      const framed = await runPresentationFrame({
        source: image, sourceSha256: '1'.repeat(64), subject: new Uint8Array(image.width * image.height).fill(255),
        width: image.width, height: image.height, margin: 0, background: [255, 255, 255],
        shadow: 'remove', toneSync: 'preserve', mark: { sha256: digest, options, outputs: [{ name: 'shop', width: image.width, height: image.height }] },
        render(source) { return { raster: source, evidence: true }; },
      });
      expect(framed.continuation.program.post).toHaveLength(1);
      const actual = await renderPresentationMark(image, mark, options, digest, framed.continuation, 'shop');
      expect(actual).toEqual(expected);
      await expect(renderPresentationMark(image, mark, options, '2'.repeat(64), framed.continuation, 'shop')).rejects.toThrow('planned binding');
      await expect(renderPresentationMark(image, mark, options, digest, framed.continuation, 'other')).rejects.toThrow('planned binding');
    }
  }
});
