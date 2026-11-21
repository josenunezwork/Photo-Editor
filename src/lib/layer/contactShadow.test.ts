import { expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { measureContactShadow } from './contactShadow';

it('grounds the shadow under the bottom of the main subject and ignores a detached mark', () => {
  const layer = createRasterLayer({ name: 'Cutout', width: 20, height: 20, offset: { x: 30, y: 45 } });
  const width = 20, height = 20;
  const pixels = { width, height, data: new Uint8Array(20 * 20 * 4).fill(255) };
  const mask = { width, height, data: new Uint8Array(20 * 20 * 4) };
  for (let y = 2; y < 14; y++) {
    for (let x = 5; x < 15; x++) mask.data[(y * width + x) * 4] = 255;
  }
  mask.data[(18 * width + 18) * 4] = 255;
  expect(measureContactShadow(layer, pixels, null, { width: 100, height: 100 })).toBeNull();
  const shadow = measureContactShadow(layer, pixels, mask, { width: 100, height: 100 });
  expect(shadow?.rect.y).toBeCloseTo(57.8);
  expect(shadow!.rect.x + shadow!.rect.w / 2).toBeCloseTo(40);
  expect(shadow!.rect.h).toBeLessThan(shadow!.rect.w);
});
