import { expect, it } from 'vitest';
import { estimateStudioSweepField } from '@/lib/marketplace/plainBackgroundCutout';
import { findProductCuts } from './editorRuntime';

it('says a photo cuts its product off, but not for a lit piece of the backdrop that Prepare took for product', () => {
  const size = 320;
  const sides = (cut: 'product' | 'light') => {
    const rgba = new Uint8Array(size * size * 4), outline = new Uint8Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const i = y * size + x, box = x >= (cut === 'product' ? 0 : 90) && x < 280 && y >= 90 && y < 240;
      // Warm light on the table: it runs out of the photo at the left and fades out up and down.
      const light = cut === 'light' && x < 90 ? Math.max(0, Math.min(1, (y - 50) / 80, (290 - y) / 80)) : 0;
      rgba.set(box ? [96, 44, 30, 255] : [240 - Math.round(4 * light), 238 - Math.round(38 * light), 234 - Math.round(94 * light), 255], i * 4);
      if (box || light > 0.5) outline[i] = 255;
    }
    return findProductCuts({ width: size, height: size, rgba }, outline, estimateStudioSweepField({ width: size, height: size, data: rgba }))?.map(found => found.side);
  };
  expect(sides('product')).toEqual(['left']);
  expect(sides('light')).toEqual([]);
});
