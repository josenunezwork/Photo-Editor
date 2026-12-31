import { expect, it, vi } from 'vitest';

import type * as reading from '@/lib/project/photoshopColorModes';
import { readLayerPixels } from '@/lib/project/photoshopColorModes';

import { block, boxOf, photoshopFile } from './photoshopSaved.harness';

vi.mock('@/lib/project/photoshopColorModes', async (original) => { const real = await original<typeof reading>(); return { ...real, readLayerPixels: vi.fn(real.readLayerPixels) }; });

it('unpacks the stored pixels of a layer once, also when it was moved or hidden since, and hands each reader pixels of its own', async () => {
  const doc = await boxOf({ 'a.psd': photoshopFile([block('Ground', 1, 0, 0, 40, 30, '#336699'), block('Dot', 2, 25, 5, 10, 10, '#ff0000')]) }).open('a.psd'), unpacked = vi.mocked(readLayerPixels);
  unpacked.mockClear();
  const first = doc.draw();
  doc.draw();
  expect(unpacked).toHaveBeenCalledTimes(2);
  // A row of a list works on a copy of the file, and moves and hides what it does not paint anew.
  const row = doc.again(), dot = row.one('Dot').move({ left: 2 }), own = dot.picture();
  row.one('Ground').opacity = 0.5;
  own.data.fill(0);
  expect([[...row.draw().data.subarray((8 * 40 + 4) * 4, (8 * 40 + 4) * 4 + 4)], [...dot.picture().data.subarray(0, 4)], [...first.data.subarray((8 * 40 + 28) * 4, (8 * 40 + 28) * 4 + 4)]]).toEqual([[255, 0, 0, 255], [255, 0, 0, 255], [255, 0, 0, 255]]);
  expect(unpacked).toHaveBeenCalledTimes(2);
});
