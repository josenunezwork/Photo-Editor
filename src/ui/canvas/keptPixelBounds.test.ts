import { expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';

import { fillsItsFrame, keepPixelBounds, noteFullFrame, uploadMergedPixels } from './keptPixelBounds';

it('knows the box of a merged picture that fills its frame, and measures any other', () => {
  let revision = 0;
  const texture = { height: 3, storageMutationGeneration: 1, width: 3 }, measured = { x: 0, y: 0, w: 3, h: 2 };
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

  // An opened photo that fills its frame is not measured either, until it is painted on.
  revision += 1;
  noteFullFrame(compositor, layer.id);
  expect(boxOf(layer)).toEqual({ x: 0, y: 0, w: 3, h: 3 });
  expect(measure).toHaveBeenCalledOnce();
  revision += 1;
  expect(boxOf(layer)).toBe(measured);
});

it('takes only a real JPEG for a photo without see-through pixels, whatever its name says', async () => {
  expect(await fillsItsFrame(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'photo.png'))).toBe(true);
  expect(await fillsItsFrame(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'photo.jpg'))).toBe(false);
  expect(await fillsItsFrame(new File([], 'photo.jpg'))).toBe(false);
});
