import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { layerUngroupLockedReason, projectLayerUngroup } from './layerUngroup';

function bridge(overrides: Partial<LayerResourceBridge>): LayerResourceBridge {
  return {
    applyCoverage: () => {}, applyCoverageRegion: () => {}, applyDisplacementWarp: () => {}, applyImage: () => {}, applyMask: () => {},
    captureCompositeSample: () => null, captureHistogram: () => null, clearLayer: () => {}, copyLayer: () => {}, copyMask: () => {},
    createLayer: () => {}, createMask: () => {}, deleteMask: () => {}, disposeBackup: () => {}, disposeLayer: () => {},
    duplicateLayer: () => {}, flipLayer: () => {}, getPerfStats: () => null, invalidateEffectCache: () => {}, invalidateEffectCaches: () => {},
    replaceLayer: () => {}, replaceMask: () => {}, resampleDrawable: () => {}, restoreLayer: () => {}, restoreMask: () => {},
    rotateLayer: () => {}, runBenchmark: () => null, uploadMask: () => {}, ...overrides,
  };
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null, automationIsolationQuarantine: null });
  useEditorStore.getState().setDocument(null);
});
afterEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});

describe('native Ungroup projection', () => {
  it('keeps the stored layer order of an unmoved group, nested subgroups included', () => {
    const layers = [
      createRasterLayer({ id: 'bg', name: 'Background', width: 4, height: 4 }),
      createGroupLayer({ id: 'g', name: 'Group', width: 4, height: 4 }),
      createGroupLayer({ id: 's', name: 'Subgroup', width: 4, height: 4, parentId: 'g' }),
      createRasterLayer({ id: 'x', name: 'Inner', width: 4, height: 4, parentId: 's' }),
      createRasterLayer({ id: 'c', name: 'Child', width: 4, height: 4, parentId: 'g' }),
      createRasterLayer({ id: 'top', name: 'Top', width: 4, height: 4 }),
    ];
    const next = projectLayerUngroup(createDocument({ name: 'Nested', width: 4, height: 4, layers }), 'g');
    expect(next.layers.map((layer) => `${layer.id}:${layer.parentId ?? '-'}`))
      .toEqual(['bg:-', 's:-', 'x:s', 'c:-', 'top:-']);
  });

  it('reparents only direct children and selects the parent for a nested group', () => {
    const parent = createGroupLayer({ id: 'parent', name: 'Parent', width: 10, height: 10 });
    const group = createGroupLayer({ id: 'group', name: 'Nested', width: 10, height: 10, parentId: parent.id });
    const child = createGroupLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const grandchild = createRasterLayer({ id: 'grandchild', name: 'Pixels', width: 10, height: 10, parentId: child.id });
    const document = createDocument({ name: 'Nested', width: 10, height: 10, layers: [grandchild, child, group, parent], activeLayerId: group.id });
    const after = projectLayerUngroup(document, group.id);
    expect(after.layers.map((layer) => [layer.id, layer.parentId])).toEqual([
      [grandchild.id, child.id], [child.id, parent.id], [parent.id, null],
    ]);
    expect(after.activeLayerId).toBe(parent.id);
    expect(after.revision).toBe(document.revision + 1);
    expect(document.layers.map((layer) => layer.id)).toEqual([grandchild.id, child.id, group.id, parent.id]);
  });

  it('repairs scoped adjustments and reanchors an outside clipping run to the surviving direct child', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    const child = createRasterLayer({ id: 'child', name: 'Pixels', width: 10, height: 10, parentId: group.id });
    const inner = createAdjustmentLayer({ id: 'inner', name: 'Inner', width: 10, height: 10, parentId: group.id, adjustmentScope: 'group', effects: [] });
    const outer = createRasterLayer({ id: 'outer', name: 'Clipped', width: 10, height: 10, clipToBelow: true });
    const document = createDocument({ name: 'Repair', width: 10, height: 10, layers: [inner, child, group, outer] });
    expect(clippingBaseForLayer(document.layers, outer.id)?.id).toBe(group.id);
    const after = projectLayerUngroup(document, group.id);
    expect(after.layers.find((layer) => layer.id === inner.id)).toMatchObject({ parentId: null, adjustmentScope: 'backdrop' });
    expect(clippingBaseForLayer(after.layers, outer.id)?.id).toBe(child.id);
    expect(after.layers.map((layer) => layer.id)).toEqual([inner.id, child.id, outer.id]);
  });

  it('prunes only LUT assets owned exclusively by the removed group', async () => {
    const cube = { title: null, size: 2, domainMin: [0, 0, 0] as const, domainMax: [1, 1, 1] as const, data: new Float32Array(24).fill(0.5) };
    const removed = await createLutAsset('removed', cube), retained = await createLutAsset('retained', { ...cube, data: new Float32Array(24).fill(0.25) });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: 'group' });
    child.effects = [{ id: 'child-lut', type: '3d-lut', params: { assetId: retained.id }, enabled: false }];
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 10, height: 10 });
    group.effects = [{ id: 'group-lut', type: '3d-lut', params: { assetId: removed.id }, enabled: true }];
    const document = createDocument({ name: 'LUT group', width: 10, height: 10, layers: [child, group], lutAssets: { [removed.id]: removed, [retained.id]: retained } });
    const after = projectLayerUngroup(document, group.id);
    expect(Object.keys(after.lutAssets)).toEqual([retained.id]);
    expect(after.lutAssets[retained.id]).toBe(document.lutAssets[retained.id]);
    expect(Object.keys(document.lutAssets)).toEqual([removed.id, retained.id]);
  });

  it('releases clipping whose empty base disappears and supports an empty document', () => {
    const group = createGroupLayer({ id: 'empty', name: 'Empty', width: 10, height: 10 });
    const outer = createAdjustmentLayer({ id: 'outer', name: 'Clipped', width: 10, height: 10, clipToBelow: true, effects: [] });
    const document = createDocument({ name: 'Empty base', width: 10, height: 10, layers: [group, outer] });
    expect(projectLayerUngroup(document, group.id).layers[0]).toMatchObject({ clipToBelow: false, adjustmentScope: 'backdrop' });
    const empty = projectLayerUngroup(createDocument({ name: 'Only group', width: 10, height: 10, layers: [group] }), group.id);
    expect(empty.layers).toEqual([]);
    expect(empty.activeLayerId).toBeNull();
    expect(projectLayerUngroup(document, 'missing')).toBe(document);
    expect(projectLayerUngroup(document, outer.id)).toBe(document);
  });
});

describe('native masked-group Ungroup resource lifecycle', () => {
  it('retains exact mask bytes, restores them on Undo and releases backups when History retires', () => {
    const group = createGroupLayer({ id: 'masked', name: 'Masked', width: 10, height: 10, hasMask: true });
    const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
    const before = createDocument({ name: 'Masked group', width: 10, height: 10, layers: [child, group], activeLayerId: group.id });
    const originalMask = Float32Array.from({ length: 100 }, (_, index) => index / 99);
    const masks = new Map<string, Float32Array>([[group.id, originalMask.slice()]]);
    const transfer = (sourceId: string, targetId: string) => {
      const source = masks.get(sourceId);
      if (!source) throw new Error('Required mask resource is absent');
      masks.set(targetId, source.slice());
    };
    const copyMask = vi.fn(transfer), replaceMask = vi.fn(transfer);
    const disposeLayer = vi.fn((id: string) => { masks.delete(id); });
    const createMask = vi.fn((layer: typeof group, fill: number) => { masks.set(layer.id, new Float32Array(layer.size.w * layer.size.h).fill(fill)); });
    const disposeBackup = vi.fn((id: string) => { masks.delete(id); });
    useEditorStore.getState().setResourceBridge(bridge({ copyMask, disposeLayer, createMask, replaceMask, disposeBackup }));
    useEditorStore.getState().setDocument(before);
    useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: group.id });
    useEditorStore.getState().ungroupLayer(group.id);
    expect(copyMask).toHaveBeenCalledOnce();
    const backup = copyMask.mock.calls[0]?.[1];
    expect(backup).toEqual(expect.any(String));
    expect(copyMask).toHaveBeenCalledWith(group.id, backup);
    expect(disposeLayer).toHaveBeenCalledWith(group.id);
    expect(masks.has(group.id)).toBe(false);
    expect(masks.get(backup!)).toEqual(originalMask);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.memoryBytes).toBeGreaterThanOrEqual(10 * 10 * 8);
    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: group.id });
    expect(createMask).toHaveBeenCalledWith(group, 1);
    expect(replaceMask).toHaveBeenCalledWith(backup, group.id);
    expect(masks.get(group.id)).toEqual(originalMask);
    useEditorStore.getState().redo();
    expect(copyMask).toHaveBeenCalledOnce();
    expect(disposeLayer.mock.calls.filter(([id]) => id === group.id)).toHaveLength(2);
    expect(disposeBackup).not.toHaveBeenCalled();
    const retiredSession = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument(null);
    useEditorStore.getState().disposeDocumentSession(retiredSession);
    expect(disposeBackup).toHaveBeenCalledWith(backup);
    expect(masks.has(backup!)).toBe(false);
  });
});

describe('Ungroup keeps the person on the layers that came out', () => {
  const stack = (locked = false) => createDocument({ name: 'Stack', width: 4, height: 4, activeLayerId: 'g', layers: [
    createRasterLayer({ id: 'bg', name: 'Background', width: 4, height: 4 }),
    createGroupLayer({ id: 'g', name: 'Group', width: 4, height: 4, locked }),
    createRasterLayer({ id: 'child1', name: 'Child 1', width: 4, height: 4, parentId: 'g' }),
    createRasterLayer({ id: 'child2', name: 'Child 2', width: 4, height: 4, parentId: 'g' }),
    createRasterLayer({ id: 'top', name: 'Top', width: 4, height: 4 }),
  ] });

  it('selects the promoted children of a top-level group, topmost active, and Undo restores the group in one step', () => {
    const store = useEditorStore.getState();
    store.setDocument(stack());
    useEditorStore.setState({ activeLayerId: 'g', selectedLayerIds: ['g'] });
    const depth = useEditorStore.getState().history.undoStack.length;

    useEditorStore.getState().ungroupLayer('g');
    expect(useEditorStore.getState().activeLayerId).toBe('child2');
    expect(useEditorStore.getState().document?.activeLayerId).toBe('child2');
    expect([...useEditorStore.getState().selectedLayerIds].sort()).toEqual(['child1', 'child2']);
    expect(useEditorStore.getState().history.undoStack.length).toBe(depth + 1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().activeLayerId).toBe('g');
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['g']);
  });

  it('refuses to ungroup a locked group, or a group inside a locked group', () => {
    const locked = stack(true);
    expect(projectLayerUngroup(locked, 'g')).toBe(locked);
    useEditorStore.getState().setDocument(locked);
    const depth = useEditorStore.getState().history.undoStack.length;
    useEditorStore.getState().ungroupLayer('g');
    expect(useEditorStore.getState().document).toBe(locked);
    expect(useEditorStore.getState().history.undoStack.length).toBe(depth);

    const outer = createGroupLayer({ id: 'outer', name: 'Outer', width: 4, height: 4, locked: true });
    const inner = createGroupLayer({ id: 'inner', name: 'Inner', width: 4, height: 4, parentId: 'outer' });
    const pixels = createRasterLayer({ id: 'px', name: 'Pixels', width: 4, height: 4, parentId: 'inner' });
    const nested = createDocument({ name: 'Nested lock', width: 4, height: 4, layers: [outer, inner, pixels] });
    expect(projectLayerUngroup(nested, 'inner')).toBe(nested);
    expect(layerUngroupLockedReason(nested, inner)).toBe('Unlock the group first');
    expect(layerUngroupLockedReason(locked, locked.layers[1]!)).toBe('Unlock the group first');
    expect(layerUngroupLockedReason(stack(), stack().layers[1]!)).toBeUndefined();
  });
});
