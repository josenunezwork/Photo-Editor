import { afterEach, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { setLayerPixelBoundsReader } from '@/lib/layer/layerContentBounds';
import type { Document } from '@/model/Document';
import { createRasterLayer, type Layer } from '@/model/Layer';

import { shownFramePicture } from './shownFramePicture';
import { shownOutlines } from './shownOutlines';

afterEach(() => { setLayerPixelBoundsReader(null); });

const settled = () => new Promise<void>((resolve) => { setTimeout(resolve, 0); });

/** A renderer whose card is busy until `idle` is called, and which counts each time a box is measured. */
function busyRenderer(box: { x: number; y: number; w: number; h: number } | null) {
  let known = true, idle = () => {};
  const waiting = new Promise<void>((resolve) => { idle = resolve; });
  const readLayerPixelBounds = vi.fn((_layer: Layer) => { known = box !== null; return box; });
  setLayerPixelBoundsReader((layer) => readLayerPixelBounds(layer));
  const renderer = {
    getSourceRevision: () => 1, isContextLost: () => false, layerPixelBoundsAreKnown: () => known, readLayerPixelBounds,
    resources: { getTexture: () => null }, whenGpuIdle: () => waiting,
    captureCompositeSample: vi.fn(() => 'picture'), captureCompositeRectSample: vi.fn(() => 'part'), captureDraftPreviewSample: vi.fn(() => 'draft'),
  };
  return { renderer: renderer as unknown as Compositor, calls: renderer, readLayerPixelBounds, idle: () => { idle(); }, change: () => { known = false; } };
}

const layer = createRasterLayer({ id: 'cut', name: 'Cut-out', width: 40, height: 40 });
const document = { id: 'photo', width: 100, height: 100, layers: [layer] } as unknown as Document;

it('draws the outline it knew while a layer that changed is still to be measured, and the new one after', async () => {
  const { change, idle, readLayerPixelBounds, renderer } = busyRenderer({ x: 5, y: 5, w: 10, h: 10 }), redraw = vi.fn();
  const before = shownOutlines(renderer, document, ['cut'], redraw);
  expect(before).toHaveLength(1);

  change();
  readLayerPixelBounds.mockClear();
  expect(shownOutlines(renderer, document, ['cut'], redraw)).toEqual(before);
  expect(shownOutlines(renderer, document, ['cut'], redraw)).toEqual(before);
  await settled();
  expect(readLayerPixelBounds).not.toHaveBeenCalled();

  idle();
  await settled();
  expect(readLayerPixelBounds).toHaveBeenCalledOnce();
  expect(redraw).toHaveBeenCalledOnce();
});

it('does not draw again and again for a box the card refuses', async () => {
  const { change, idle, renderer } = busyRenderer(null), redraw = vi.fn();
  change();
  expect(shownOutlines(renderer, document, ['cut'], redraw)).toEqual([]);
  idle();
  await settled();
  expect(redraw).not.toHaveBeenCalled();
});

it('takes the picture of a shown draft once the card is idle, and none of a draft that has gone', async () => {
  const shown = busyRenderer(null);
  const picture = shownFramePicture(shown.renderer, document, false, 256, null, () => true);
  await settled();
  expect(shown.calls.captureCompositeSample).not.toHaveBeenCalled();
  shown.idle();
  expect(await picture).toBe('picture');
  expect(shown.calls.captureCompositeSample).toHaveBeenCalledWith(document, 256);

  const gone = busyRenderer(null);
  gone.idle();
  expect(await shownFramePicture(gone.renderer, document, false, 256, null, () => false)).toBeNull();
  expect(gone.calls.captureCompositeSample).not.toHaveBeenCalled();
});
