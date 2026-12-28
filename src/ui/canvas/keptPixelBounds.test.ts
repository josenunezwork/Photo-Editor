import { expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createRasterLayer } from '@/model/Layer';

import { isJpegFile, keepPixelBounds, notePhotoFillsFrame, uploadMergedPixels } from './keptPixelBounds';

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

it('knows that an opened JPEG fills its frame until its pixels change, and a JPEG by its bytes', async () => {
  let revision = 0;
  const texture = { height: 2, storageMutationGeneration: 1, width: 3 }, measured = { x: 1, y: 0, w: 1, h: 1 }, measure = vi.fn(() => measured);
  const compositor = {
    getSourceRevision: () => revision, readLayerPixelBounds: measure,
    resources: { getTexture: () => texture, isLayerResourcePaged: () => false },
  } as unknown as Compositor;
  const boxOf = keepPixelBounds(compositor, () => false), layer = createRasterLayer({ name: 'Photo', width: 3, height: 2 });

  notePhotoFillsFrame(compositor, layer.id);
  expect(boxOf(layer)).toEqual({ x: 0, y: 0, w: 3, h: 2 });
  expect(measure).not.toHaveBeenCalled();
  revision += 1;
  expect(boxOf(layer)).toBe(measured);

  expect(await isJpegFile(new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0])], 'photo.png'))).toBe(true);
  expect(await isJpegFile(new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'photo.jpg', { type: 'image/jpeg' }))).toBe(false);
  expect(await isJpegFile(new Blob([]))).toBe(false);
});
