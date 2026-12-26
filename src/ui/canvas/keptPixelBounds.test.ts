import { expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';

import { keepPixelBounds, uploadMergedPixels } from './keptPixelBounds';

it('knows the box of a merged picture that fills its frame, and measures any other', () => {
  let revision = 0;
  const texture = { storageMutationGeneration: 1 }, measured = { x: 0, y: 0, w: 3, h: 2 };
  const measure = vi.fn(() => measured);
  const compositor = {
    getSourceRevision: () => revision,
    readLayerPixelBounds: measure,
    resources: { getTexture: () => texture, isLayerResourcePaged: () => false },
    uploadPixelsToLayer: () => { revision += 1; },
  } as unknown as Compositor;
  const boxOf = keepPixelBounds(compositor, () => false), layer = createRasterLayer({ name: 'Merged', width: 3, height: 3 });
  /** Three by three pixels, seen only at these places, and there barely. */
  const picture = (...seen: number[]) => {
    const data = new Uint8Array(36);
    for (const at of seen) data[at * 4 + 3] = 1;
    return { data, height: 3, width: 3 };
  };

  uploadMergedPixels(compositor, layer.id, picture(1, 3, 5, 7));
  expect(boxOf(layer)).toEqual({ x: 0, y: 0, w: 3, h: 3 });
  expect(measure).not.toHaveBeenCalled();

  uploadMergedPixels(compositor, layer.id, picture(1, 3, 5));
  expect(boxOf(layer)).toBe(measured);
  expect(measure).toHaveBeenCalledOnce();
});
