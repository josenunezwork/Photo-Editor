import { describe, expect, it, vi } from 'vitest';

import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';

import { ensureSnapshotMaskLayerResource } from './snapshotLayerHydration';

describe('ensureSnapshotMaskLayerResource', () => {
  it('allocates a backing resource for group and adjustment masks only', () => {
    const ensureLayerSourceTexture = vi.fn();
    const resources = { ensureLayerSourceTexture };
    const group = createGroupLayer({ name: 'Group', width: 8, height: 6, hasMask: true });
    const adjustment = {
      ...createAdjustmentLayer({ name: 'Grade', width: 8, height: 6, effects: [] }),
      hasMask: true,
    };
    const raster = createRasterLayer({ name: 'Pixels', width: 8, height: 6, hasMask: true });

    expect(ensureSnapshotMaskLayerResource(resources, group)).toBe(true);
    expect(ensureSnapshotMaskLayerResource(resources, adjustment)).toBe(true);
    expect(ensureSnapshotMaskLayerResource(resources, raster)).toBe(false);
    expect(ensureLayerSourceTexture).toHaveBeenCalledTimes(2);
    expect(ensureLayerSourceTexture).toHaveBeenNthCalledWith(1, group);
    expect(ensureLayerSourceTexture).toHaveBeenNthCalledWith(2, adjustment);
  });
});
