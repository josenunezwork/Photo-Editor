import { describe, expect, it, vi } from 'vitest';

import { createRasterLayer } from '@/model/Layer';

import { Compositor } from './Compositor';

describe('readLayerPixelBounds', () => {
  const layer = createRasterLayer({ id: 'paint', name: 'Paint', width: 100, height: 60 });
  const host = (texture: object | null) => {
    const state = { revision: 1 };
    const readVisibleBounds = vi.fn((): readonly number[] | null => [10, 5, 40, 25]);
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      disposed: false, resources: { getTexture: () => texture }, pixelBounds: new WeakMap(), layerStyles: { readVisibleBounds },
      gl: { NO_ERROR: 0, getError: () => 0, isContextLost: () => false },
      isContextLost: () => false, getSourceRevision: () => state.revision,
      withGlState: (run: () => unknown) => run(), withScissorDisabled: (run: () => unknown) => run(),
    }) as unknown as Compositor;
    return { compositor, readVisibleBounds, state };
  };

  it('answers in top-left rows and measures once per pixel revision', () => {
    const { compositor, readVisibleBounds, state } = host({ width: 100, height: 60, storageMutationGeneration: 0 });
    expect(compositor.readLayerPixelBounds(layer)).toEqual({ x: 10, y: 35, w: 30, h: 20 });
    compositor.readLayerPixelBounds({ ...layer, offset: { x: 9, y: 9 } });
    expect(readVisibleBounds).toHaveBeenCalledTimes(1);
    state.revision = 2;
    readVisibleBounds.mockReturnValue(null);
    expect(compositor.readLayerPixelBounds(layer)).toBeNull();
    expect(compositor.readLayerPixelBounds(layer)).toBeNull();
    expect(readVisibleBounds).toHaveBeenCalledTimes(2);
  });

  it('refuses a layer whose pixels are not resident or are another size', () => {
    for (const texture of [null, { width: 50, height: 60, storageMutationGeneration: 0 }]) {
      const { compositor, readVisibleBounds } = host(texture);
      expect(compositor.readLayerPixelBounds(layer)).toBeNull();
      expect(readVisibleBounds).not.toHaveBeenCalled();
    }
  });
});
