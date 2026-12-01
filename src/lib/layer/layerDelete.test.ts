import { describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { removeLayerForest } from '@/state/layerStateHelpers';
import { makeGroupLayer, makeRasterLayer } from '@/test/factories';

import { clippedDependentsOfRemoval } from '@/model/LayerClipping';

import { layerDeleteSummary, layerMaskApplySummary, layerMaskDeleteSummary } from './layerDelete';

describe('layerDeleteSummary', () => {
  it('returns null without a valid document and layer target', () => {
    const doc = createDocument({ name: 'Test', width: 10, height: 10 });

    expect(layerDeleteSummary(null, 'layer-1')).toBeNull();
    expect(layerDeleteSummary(doc, null)).toBeNull();
    expect(layerDeleteSummary(doc, 'missing')).toBeNull();
  });

  it('describes deleting a single layer by name', () => {
    const layer = makeRasterLayer({ id: 'base', name: 'Retouch Base' });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [layer] });

    expect(layerDeleteSummary(doc, layer.id)).toEqual({
      body: 'Delete “Retouch Base”? This can be undone from History.',
      clippingReleaseNote: null,
      confirmLabel: 'Delete Layer',
      layerId: layer.id,
      layerName: layer.name,
      title: 'Delete Layer',
      totalLayerCount: 1,
    });
  });

  it('counts nested descendants when deleting a layer group', () => {
    const group = makeGroupLayer({ id: 'group', name: 'Retouch Group' });
    const child = makeGroupLayer({ id: 'child', name: 'Dodge', parentId: group.id });
    const grandchild = makeRasterLayer({ id: 'grandchild', name: 'Burn', parentId: child.id });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [group, child, grandchild] });

    expect(layerDeleteSummary(doc, group.id)).toEqual({
      body: 'Delete “Retouch Group” and its 2 nested layers? This can be undone from History.',
      clippingReleaseNote: null,
      confirmLabel: 'Delete Layers',
      layerId: group.id,
      layerName: group.name,
      title: 'Delete Layer Group',
      totalLayerCount: 3,
    });
  });

  it('releases the lowest dependent and re-anchors the rest, which is why the note exists', () => {
    // The premise, run against the production path rather than asserted. Delete
    // a base under a two-layer clipping run and `normalizeLayerClipping` clears
    // the lowest one's flag — its pixels now composite across the whole
    // backdrop — while the one above it re-anchors to the layer just released.
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const clipA = makeRasterLayer({ id: 'clip-a', name: 'Grade A', clipToBelow: true });
    const clipB = makeRasterLayer({ id: 'clip-b', name: 'Grade B', clipToBelow: true });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, clipA, clipB] });

    const after = removeLayerForest(doc, [base.id]);

    expect(after.layers.find((layer) => layer.id === 'clip-a')?.clipToBelow).toBe(false);
    expect(after.layers.find((layer) => layer.id === 'clip-b')?.clipToBelow).toBe(true);
  });

  it('names the layers that lose their clipping base when the base is deleted', () => {
    const base = makeRasterLayer({ id: 'base', name: 'Base' });
    const clipA = makeRasterLayer({ id: 'clip-a', name: 'Grade A', clipToBelow: true });
    const single = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, clipA] });

    const oneSummary = layerDeleteSummary(single, base.id);
    expect(oneSummary?.clippingReleaseNote).toBe('The layer clipped to it, “Grade A”, will lose its clipping base.');
    expect(oneSummary?.body).toBe(
      'Delete “Base”? The layer clipped to it, “Grade A”, will lose its clipping base. This can be undone from History.',
    );

    const clipB = makeRasterLayer({ id: 'clip-b', name: 'Grade B', clipToBelow: true });
    const clipC = makeRasterLayer({ id: 'clip-c', name: 'Grade C', clipToBelow: true });
    const many = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, clipA, clipB, clipC] });

    const manySummary = layerDeleteSummary(many, base.id);
    expect(manySummary?.clippingReleaseNote).toBe('The 3 layers clipped to it will lose their clipping base.');
    // The reassurance stays the sentence the dialog closes on.
    expect(manySummary?.body.endsWith('This can be undone from History.')).toBe(true);
  });

  it('says nothing about clipping when nothing is clipped to the deleted layer', () => {
    // The guard against a clause that fires on every delete: this body is
    // byte-identical to the one that shipped before the clause existed.
    const base = makeRasterLayer({ id: 'base', name: 'Retouch Base' });
    const other = makeRasterLayer({ id: 'other', name: 'Unrelated' });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [base, other] });

    const summary = layerDeleteSummary(doc, other.id);
    expect(summary?.clippingReleaseNote).toBeNull();
    expect(summary?.body).toBe('Delete “Unrelated”? This can be undone from History.');
  });

  it('counts a dependent whose base is deleted as part of a group', () => {
    // The base sits inside the group being deleted and the dependent does not.
    // An implementation that resolved dependents from the top-level id alone
    // would miss this one.
    const group = makeGroupLayer({ id: 'group', name: 'Plates' });
    const base = makeRasterLayer({ id: 'base', name: 'Base', parentId: 'group' });
    const clipped = makeRasterLayer({ id: 'clip-a', name: 'Grade A', parentId: 'group', clipToBelow: true });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [group, base, clipped] });

    expect(clippedDependentsOfRemoval(doc.layers, new Set(['base']))).toHaveLength(1);
    expect(layerDeleteSummary(doc, base.id)?.clippingReleaseNote)
      .toBe('The layer clipped to it, “Grade A”, will lose its clipping base.');
  });
});

describe('layerMaskDeleteSummary', () => {
  it('returns null without a valid masked layer target', () => {
    const layer = makeRasterLayer({ id: 'base', name: 'Retouch Base' });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [layer] });

    expect(layerMaskDeleteSummary(null, layer.id)).toBeNull();
    expect(layerMaskDeleteSummary(doc, null)).toBeNull();
    expect(layerMaskDeleteSummary(doc, 'missing')).toBeNull();
    expect(layerMaskDeleteSummary(doc, layer.id)).toBeNull();
  });

  it('describes deleting a layer mask by layer name', () => {
    const layer = makeRasterLayer({ id: 'base', name: 'Retouch Base', hasMask: true });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [layer] });

    expect(layerMaskDeleteSummary(doc, layer.id)).toEqual({
      body: 'Delete the layer mask on “Retouch Base”? Mask pixels can be restored with Undo from History.',
      confirmLabel: 'Delete Mask',
      layerId: layer.id,
      layerName: layer.name,
      title: 'Delete Layer Mask',
    });
  });
});

describe('layerMaskApplySummary', () => {
  it('returns null without a valid raster mask target', () => {
    const raster = makeRasterLayer({ id: 'base', name: 'Retouch Base' });
    const group = makeGroupLayer({ id: 'group', name: 'Group Mask', hasMask: true });
    const locked = makeRasterLayer({ id: 'locked', name: 'Locked Mask', hasMask: true, locked: true });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [raster, group, locked] });

    expect(layerMaskApplySummary(null, raster.id)).toBeNull();
    expect(layerMaskApplySummary(doc, null)).toBeNull();
    expect(layerMaskApplySummary(doc, 'missing')).toBeNull();
    expect(layerMaskApplySummary(doc, raster.id)).toBeNull();
    expect(layerMaskApplySummary(doc, group.id)).toBeNull();
    expect(layerMaskApplySummary(doc, locked.id)).toBeNull();
  });

  it('describes applying a raster layer mask by layer name', () => {
    const layer = makeRasterLayer({ id: 'base', name: 'Retouch Base', hasMask: true });
    const doc = createDocument({ name: 'Test', width: 10, height: 10, layers: [layer] });

    expect(layerMaskApplySummary(doc, layer.id)).toEqual({
      body: 'Apply the layer mask on “Retouch Base” to the layer pixels? This removes the editable mask, but can be undone from History.',
      confirmLabel: 'Apply Mask',
      layerId: layer.id,
      layerName: layer.name,
      title: 'Apply Layer Mask',
    });
  });
});
