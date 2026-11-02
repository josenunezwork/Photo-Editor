import { afterEach, describe, expect, it } from 'vitest';
import { rawTextureTilesEqual, type RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer, createTextContent } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createNativeStagePlan, planNativeStageAllocation } from './generalImageNativeStagePlan';
import { createPreparedNativeStage, isPreparedNativeStage } from './generalImageNativeStage';
import type { NativeStageAddedLayer, NativeStageRasterReplacement } from './generalImageNativeStageTypes';

function raw(values: number[]): RawTextureTileSnapshot[] {
  return [{ role: 'resource-color', storage: 'rgba16f-float32', x: 0, y: 0, width: 1, height: 1, glY: 0, data: new Float32Array(values) }];
}
const copy = (tiles: readonly RawTextureTileSnapshot[]) => tiles.map(tile => ({ ...tile, data: tile.data.slice() }));
function fixture() {
  const source = { ...createRasterLayer({ id: 'cached-text-raster', name: 'Imported raster', width: 1, height: 1 }), hasMask: true, text: createTextContent(1, 1) };
  const before = createDocument({ name: 'Cached source', width: 1, height: 1, layers: [source], activeLayerId: source.id });
  const adjustment = { ...createAdjustmentLayer({ name: 'Masked adjustment', width: 1, height: 1, effects: [] }), hasMask: true };
  const after = { ...before, layers: [source, adjustment], activeLayerId: adjustment.id };
  // Transparent RGB and half-float payloads must come from the cached raster, never a sidecar rerender.
  const original = raw([0.333251953125, -0.0001220703125, 0.99951171875, 0]), changed = raw([0.007816314697265625, 0.79150390625, 0.1251220703125, 0]);
  const mask = [{ ...raw([1, 2, 3, 4])[0]!, role: 'resource-mask' as const }];
  const resources = new Map<string, RawTextureTileSnapshot[]>([[source.id, copy(original)]]);
  const masks = new Map<string, RawTextureTileSnapshot[]>([[source.id, copy(mask)]]);
  let current = true, failDispose = false, reservation = 0;
  const writes: string[] = [];
  const bridge = {
    duplicateLayer: (id: string, layer: { id: string }) => { resources.set(layer.id, copy(resources.get(id)!)); masks.set(layer.id, copy(masks.get(id)!)); },
    captureDrawableTiles: (id: string, kind: 'layer' | 'mask') => copy((kind === 'layer' ? resources : masks).get(id)!),
    restoreDrawableTilesChecked: (id: string, _kind: 'layer', desired: readonly RawTextureTileSnapshot[], expected: readonly RawTextureTileSnapshot[]) => {
      if (!rawTextureTilesEqual(resources.get(id)!, expected)) throw new Error('Changed predecessor');
      writes.push(id); resources.set(id, copy(desired));
    },
    disposeLayer: (id: string) => { if (failDispose && id === 'private-shadow') throw new Error('Cleanup blocked'); resources.delete(id); masks.delete(id); },
  } as unknown as LayerResourceBridge;
  const replacement: NativeStageRasterReplacement = { kind: 'replace-raster', beforeLayer: source, afterLayer: source, afterRaw: changed, previewLayer: { ...source, id: 'private-shadow' } };
  const addition: NativeStageAddedLayer = { kind: 'added', layer: adjustment, pixels: null, mask: new Float32Array([0.75]) };
  const plan = createNativeStagePlan(before, after, [replacement, addition]);
  if (!plan) throw new Error('Fixture plan refused');
  const stage = createPreparedNativeStage(plan, bridge, {
    isCurrent: () => current, isPreviewIdAvailable: id => !resources.has(id) && !masks.has(id),
    reserve: bytes => { reservation += bytes; return true; }, refund: () => { reservation = 0; },
    installAdded: layers => { for (const item of layers) masks.set(item.layer.id, copy(mask)); return true; },
  });
  return { before, after, source, original, changed, resources, masks, mask, bridge, stage, plan, replacement, addition, writes,
    reservation: () => reservation, stale: () => { current = false; }, failDispose: (value: boolean) => { failDispose = value; } };
}
afterEach(() => { useEditorStore.getState().setDocument(null); useEditorStore.setState({ resourceBridge: null }); });

describe('shared private native stage', () => {
  it('previews a shadow replacement plus added adjustment, then Keeps and replays exact cached half-float resources once', () => {
    const h = fixture(); useEditorStore.getState().setDocument(h.before); useEditorStore.setState({ resourceBridge: h.bridge });
    expect(isPreparedNativeStage({ ...h.stage })).toBe(false);
    expect(h.stage.prepare()).toBe(true); expect(isPreparedNativeStage(h.stage)).toBe(true);
    expect(h.stage.renderDocument.layers.map(layer => layer.id)).toEqual(['private-shadow', h.addition.layer.id]);
    expect(h.writes).toEqual(['private-shadow']);
    expect(rawTextureTilesEqual(h.resources.get(h.source.id)!, h.original)).toBe(true);
    expect(rawTextureTilesEqual(h.resources.get('private-shadow')!, h.changed)).toBe(true);
    expect(useEditorStore.getState().document).toBe(h.before); expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    h.stage.publishResources();
    const witness = useEditorStore.getState().commitCompletedDocumentResourceCommand('Keep native composition', h.before, h.after,
      () => h.stage.redoResources(), () => h.stage.undoResources(), undefined, h.stage.retainedBytes,
      { disposeRetainedSnapshots: () => h.stage.retire() });
    expect(witness).not.toBeNull(); expect(h.stage.transferToHistory()).toBe(true);
    expect(h.stage.releasePreview()).toBe(true); expect(h.resources.has('private-shadow')).toBe(false);
    expect(rawTextureTilesEqual(h.resources.get(h.source.id)!, h.changed)).toBe(true);
    expect(rawTextureTilesEqual(h.masks.get(h.source.id)!, h.mask)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    h.stale();
    useEditorStore.getState().undo();
    expect(rawTextureTilesEqual(h.resources.get(h.source.id)!, h.original)).toBe(true);
    expect(useEditorStore.getState().document?.layers).toEqual(h.before.layers); expect(h.masks.has(h.addition.layer.id)).toBe(false);
    useEditorStore.getState().redo();
    expect(rawTextureTilesEqual(h.resources.get(h.source.id)!, h.changed)).toBe(true);
    expect(useEditorStore.getState().document?.layers).toEqual(h.after.layers);
    expect(h.masks.has(h.addition.layer.id)).toBe(true); expect(h.resources.has('private-shadow')).toBe(false);
    const historyBytes = h.stage.retainedBytes; expect(historyBytes).toBeGreaterThan(0);
    useEditorStore.getState().clearHistory(); expect(h.stage.retainedBytes).toBeLessThan(historyBytes);
    expect(rawTextureTilesEqual(h.resources.get(h.source.id)!, h.changed)).toBe(true);
  });
  it('rejects changed metadata, colliding shadow IDs, child-bearing rasters and forged plans', () => {
    const h = fixture();
    expect(createNativeStagePlan(h.before, h.after, [{ ...h.replacement, afterLayer: { ...h.source, opacity: 0.5 } }, h.addition])).toBeNull();
    expect(createNativeStagePlan(h.before, h.after, [{ ...h.replacement, previewLayer: { ...h.source, id: h.addition.layer.id } }, h.addition])).toBeNull();
    const child = { ...createRasterLayer({ name: 'Child', width: 1, height: 1 }), parentId: h.source.id };
    expect(createNativeStagePlan({ ...h.before, layers: [h.source, child] }, { ...h.after, layers: [h.source, child, h.addition.layer] }, [h.replacement, h.addition])).toBeNull();
    const forged = createPreparedNativeStage({ ...h.plan }, h.bridge, { isCurrent: () => true, isPreviewIdAvailable: () => true, reserve: () => true, refund: () => undefined, installAdded: () => true });
    expect(forged.prepare()).toBe(false); expect(h.writes).toEqual([]);
  });
  it('keeps reservation after cleanup failure and refuses stale publication without a live write', () => {
    const h = fixture(); expect(h.stage.prepare()).toBe(true); expect(h.reservation()).toBeGreaterThan(0);
    h.stale(); expect(() => h.stage.publishResources()).toThrow('stale');
    expect(h.writes).toEqual(['private-shadow']); expect(h.stage.verifyBefore()).toBe(true);
    h.failDispose(true); expect(h.stage.releasePreview()).toBe(false); expect(() => h.stage.retire()).toThrow();
    expect(h.reservation()).toBeGreaterThan(0);
    h.failDispose(false); expect(h.stage.releasePreview()).toBe(true); h.stage.retire(); expect(h.reservation()).toBe(0);
  });
  it('plans unique CPU buffers, full replacement snapshots and separate shadow GPU resources before preparation', () => {
    const h = fixture(), allocation = planNativeStageAllocation(h.plan);
    expect(allocation.retainedBytes).toBe(h.changed[0]!.data.byteLength + h.addition.mask!.byteLength);
    expect(allocation.replacementSnapshotBytes).toBe(32 + h.changed[0]!.data.byteLength);
    expect(allocation.gpuBytes).toBeGreaterThanOrEqual(16); expect(allocation.temporaryBytes).toBe(64 + h.addition.mask!.byteLength);
    expect(h.writes).toEqual([]); expect(h.reservation()).toBe(0);
  });
  it('refuses a hidden resource-ID collision or denied reservation before allocating the shadow', () => {
    const h = fixture(); h.resources.set('private-shadow', copy(h.original));
    expect(h.stage.prepare()).toBe(false); expect(h.writes).toEqual([]); expect(h.reservation()).toBe(0);
    expect(rawTextureTilesEqual(h.resources.get('private-shadow')!, h.original)).toBe(true);
    const denied = createPreparedNativeStage(h.plan, h.bridge, { isCurrent: () => true, isPreviewIdAvailable: () => true,
      reserve: () => false, refund: () => { throw new Error('No reservation'); }, installAdded: () => true });
    expect(denied.prepare()).toBe(false); expect(h.writes).toEqual([]);
  });
  it('keeps uncertain live writes and snapshots quarantined rather than reporting clean release', () => {
    const h = fixture(); expect(h.stage.prepare()).toBe(true);
    const restore = h.bridge.restoreDrawableTilesChecked!;
    h.bridge.restoreDrawableTilesChecked = (id, kind, desired, expected) => {
      restore(id, kind, desired, expected);
      if (id === h.source.id) throw new Error('RasterTileRollbackError');
    };
    expect(() => h.stage.publishResources()).toThrow('RasterTileRollbackError');
    expect(h.stage.verifyBefore()).toBe(false); expect(h.stage.transferToHistory()).toBe(false);
    expect(h.stage.releasePreview()).toBe(false); expect(() => h.stage.retire()).toThrow('uncertain');
    expect(h.resources.has(h.source.id)).toBe(true); expect(h.masks.has(h.addition.layer.id)).toBe(true);
    expect(h.reservation()).toBeGreaterThan(0); expect(h.stage.retainedBytes).toBeGreaterThan(0);
  });
});
