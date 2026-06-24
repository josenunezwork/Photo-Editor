import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import { layerDeleteSummary, layerMaskApplySummary, layerMaskDeleteSummary } from './layerDelete';

describe('layerDeleteSummary', () => {
  it('returns null without a valid document and layer target', () => {
    const doc = createDocument({ name: 'Test', width: 10, height: 10 });

    expect(layerDeleteSummary(null, 'layer-1')).toBeNull();
    expect(layerDeleteSummary(doc, null)).toBeNull();
    expect(layerDeleteSummary(doc, 'missing')).toBeNull();
  });

  it('describes deleting a single layer by name', () => {
    const layer = createRasterLayer({ id: 'base', name: 'Retouch Base', width: 10, height: 10 });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [layer] });

    expect(layerDeleteSummary(doc, layer.id)).toEqual({
      body: 'Delete "Retouch Base"? This can be undone from History.',
      confirmLabel: 'Delete Layer',
      layerId: layer.id,
      layerName: layer.name,
      title: 'Delete Layer',
      totalLayerCount: 1,
    });
  });

  it('counts nested descendants when deleting a layer group', () => {
    const group = createGroupLayer({ id: 'group', name: 'Retouch Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Dodge', width: 10, height: 10, parentId: group.id });
    const grandchild = createRasterLayer({ id: 'grandchild', name: 'Burn', width: 10, height: 10, parentId: child.id });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [group, child, grandchild] });

    expect(layerDeleteSummary(doc, group.id)).toEqual({
      body: 'Delete "Retouch Group" and its 2 nested layers? This can be undone from History.',
      confirmLabel: 'Delete Layers',
      layerId: group.id,
      layerName: group.name,
      title: 'Delete Layer Group',
      totalLayerCount: 3,
    });
  });
});

describe('layerMaskDeleteSummary', () => {
  it('returns null without a valid masked layer target', () => {
    const layer = createRasterLayer({ id: 'base', name: 'Retouch Base', width: 10, height: 10 });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [layer] });

    expect(layerMaskDeleteSummary(null, layer.id)).toBeNull();
    expect(layerMaskDeleteSummary(doc, null)).toBeNull();
    expect(layerMaskDeleteSummary(doc, 'missing')).toBeNull();
    expect(layerMaskDeleteSummary(doc, layer.id)).toBeNull();
  });

  it('describes deleting a layer mask by layer name', () => {
    const layer = createRasterLayer({ id: 'base', name: 'Retouch Base', width: 10, height: 10, hasMask: true });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [layer] });

    expect(layerMaskDeleteSummary(doc, layer.id)).toEqual({
      body: 'Delete the layer mask on "Retouch Base"? Mask pixels can be restored with Undo from History.',
      confirmLabel: 'Delete Mask',
      layerId: layer.id,
      layerName: layer.name,
      title: 'Delete Layer Mask',
    });
  });
});

describe('layerMaskApplySummary', () => {
  it('returns null without a valid raster mask target', () => {
    const raster = createRasterLayer({ id: 'base', name: 'Retouch Base', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Group Mask', width: 10, height: 10, hasMask: true });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [raster, group] });

    expect(layerMaskApplySummary(null, raster.id)).toBeNull();
    expect(layerMaskApplySummary(doc, null)).toBeNull();
    expect(layerMaskApplySummary(doc, 'missing')).toBeNull();
    expect(layerMaskApplySummary(doc, raster.id)).toBeNull();
    expect(layerMaskApplySummary(doc, group.id)).toBeNull();
  });

  it('describes applying a raster layer mask by layer name', () => {
    const layer = createRasterLayer({ id: 'base', name: 'Retouch Base', width: 10, height: 10, hasMask: true });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [layer] });

    expect(layerMaskApplySummary(doc, layer.id)).toEqual({
      body: 'Apply the layer mask on "Retouch Base" to the layer pixels? This removes the editable mask, but can be undone from History.',
      confirmLabel: 'Apply Mask',
      layerId: layer.id,
      layerName: layer.name,
      title: 'Apply Layer Mask',
    });
  });
});
