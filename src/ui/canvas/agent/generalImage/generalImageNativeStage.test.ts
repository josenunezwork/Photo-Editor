import { afterEach, describe, expect, it } from 'vitest';
import { rawTextureTilesEqual } from '@/engine/gl/rawTextureTileSnapshot';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createNativeStagePlan, planNativeStageAllocation } from './generalImageNativeStagePlan';
import { createPreparedNativeStage, isPreparedNativeStage } from './generalImageNativeStage';

import { fixture, copy, publishFixture } from './generalImageNativeStageTestFixture';
afterEach(() => { useEditorStore.getState().setDocument(null); useEditorStore.setState({ resourceBridge: null }); });

describe('shared private native stage', () => {
  it.each(['undo', 'redo'] as const)('restores and verifies the full predecessor after a partially written %s', direction => {
    const h = fixture(true); publishFixture(h);
    if (direction === 'redo') useEditorStore.getState().undo();
    const predecessor = useEditorStore.getState().document, history = useEditorStore.getState().history;
    const restore = h.bridge.restoreDrawableTilesChecked!;
    let writes = 0;
    h.bridge.restoreDrawableTilesChecked = (id, kind, desired, expected) => {
      restore(id, kind, desired, expected);
      if (++writes === 2) throw Object.assign(new Error('Injected partial restore'), { name: 'RasterTileRollbackError' });
    };
    expect(() => useEditorStore.getState()[direction]()).toThrow();
    expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
    expect(useEditorStore.getState().document).toBe(predecessor); expect(useEditorStore.getState().history).toBe(history);
    if (direction === 'undo') h.stage.verifyHistoryAfter(); else h.stage.verifyHistoryBefore();
    expect(h.stage.retainedBytes).toBeGreaterThan(0);
    useEditorStore.getState()[direction]();
    if (direction === 'undo') h.stage.verifyHistoryBefore(); else h.stage.verifyHistoryAfter();
  });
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
      { disposeRetainedSnapshots: () => h.stage.retire(), resourceReplayRecovery: {
        compensateRedo: () => h.stage.recoverBefore(), compensateUndo: () => h.stage.recoverAfter(),
        verifyPublishedRedo: () => h.stage.verifyHistoryAfter(), verifyPublishedUndo: () => h.stage.verifyHistoryBefore(),
      } });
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
