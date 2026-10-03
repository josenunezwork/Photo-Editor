import { describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import type { LayerResourceBridge } from './editorStore';

function resourceBridge(overrides: Partial<LayerResourceBridge>): LayerResourceBridge {
  return {
    applyCoverage: () => {}, applyCoverageRegion: () => {}, applyDisplacementWarp: () => {},
    applyImage: () => {}, applyMask: () => {}, captureCompositeSample: () => null,
    captureHistogram: () => null, clearLayer: () => {}, copyLayer: () => {}, copyMask: () => {},
    createLayer: () => {}, createMask: () => {}, deleteMask: () => {}, disposeBackup: () => {},
    disposeLayer: () => {}, duplicateLayer: () => {}, flipLayer: () => {}, getPerfStats: () => null,
    invalidateEffectCache: () => {}, invalidateEffectCaches: () => {}, replaceLayer: () => {},
    replaceMask: () => {}, resampleDrawable: () => {}, restoreLayer: () => {}, restoreMask: () => {},
    rotateLayer: () => {}, runBenchmark: () => null, uploadMask: () => {}, ...overrides,
  };
}

type RestorationFailure = 'before-allocation' | 'after-drawable' | 'after-mask' | 'replace-mask';

async function maskedUngroupFixture() {
  vi.resetModules();
  const { useEditorStore } = await import('./editorStore');
  const group = createGroupLayer({ id: 'group', name: 'Masked group', width: 10, height: 10, hasMask: true });
  const child = createRasterLayer({ id: 'child', name: 'Child', width: 10, height: 10, parentId: group.id });
  const before = createDocument({ name: 'Masked Ungroup', width: 10, height: 10, layers: [child, group], activeLayerId: group.id });
  const originalMask = Float32Array.from({ length: 100 }, (_, index) => index / 99);
  const drawables = new Set([group.id]);
  const masks = new Map([[group.id, originalMask.slice()]]);
  const restorationError = new Error('Mask restoration failed');
  const cleanupError = new Error('Partial group cleanup failed');
  const failures: { restoration: RestorationFailure | null; cleanup: 'before-release' | 'after-release' | null } = {
    restoration: null,
    cleanup: null,
  };
  const transferMask = (sourceId: string, targetId: string) => {
    const source = masks.get(sourceId);
    if (!source) throw new Error('Required mask backup is absent');
    masks.set(targetId, source.slice());
  };
  const copyMask = vi.fn(transferMask);
  const createMask = vi.fn<LayerResourceBridge['createMask']>((layer, fill) => {
    if (failures.restoration === 'before-allocation') throw restorationError;
    drawables.add(layer.id);
    if (failures.restoration === 'after-drawable') throw restorationError;
    masks.set(layer.id, new Float32Array(100).fill(fill));
    if (failures.restoration === 'after-mask') throw restorationError;
  });
  const replaceMask = vi.fn((sourceId: string, targetId: string) => {
    transferMask(sourceId, targetId);
    if (failures.restoration === 'replace-mask') throw restorationError;
  });
  const disposeLayer = vi.fn((id: string) => {
    if (failures.cleanup === 'before-release') throw cleanupError;
    drawables.delete(id);
    masks.delete(id);
    if (failures.cleanup === 'after-release') throw cleanupError;
  });
  const disposeBackup = vi.fn((id: string) => { masks.delete(id); });
  useEditorStore.getState().setResourceBridge(resourceBridge({
    copyMask, createMask, replaceMask, disposeLayer, disposeBackup,
  }));
  useEditorStore.getState().setDocument(before);
  useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: group.id });
  useEditorStore.getState().ungroupLayer(group.id);
  const backup = copyMask.mock.calls[0]?.[1];
  if (!backup) throw new Error('Expected a retained mask backup');
  const after = useEditorStore.getState().document;
  const history = useEditorStore.getState().history;
  const command = history.undoStack.at(-1);
  if (!command) throw new Error('Expected a retained Ungroup command');
  return {
    useEditorStore, before, after, history, command, group, backup, originalMask, drawables, masks,
    failures, restorationError, cleanupError, copyMask, createMask, replaceMask, disposeLayer, disposeBackup,
  };
}

describe('masked Ungroup Undo failure cleanup', () => {
  it.each<RestorationFailure>(['before-allocation', 'after-drawable', 'after-mask', 'replace-mask'])(
    'releases %s restoration resources and retains the exact retry checkpoint', async (failure) => {
      const fixture = await maskedUngroupFixture();
      const { useEditorStore, group, failures, drawables, masks, backup, originalMask } = fixture;
      failures.restoration = failure;

      for (let attempt = 0; attempt < 2; attempt++) {
        expect(() => useEditorStore.getState().undo()).toThrow(fixture.restorationError);
        expect(useEditorStore.getState().document).toBe(fixture.after);
        expect(useEditorStore.getState().history).toBe(fixture.history);
        expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(fixture.command);
        expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
        expect(useEditorStore.getState().automationIsolationQuarantine).toBeNull();
        expect(drawables.has(group.id)).toBe(false);
        expect(masks.has(group.id)).toBe(false);
        expect(masks.get(backup)).toEqual(originalMask);
        expect(fixture.disposeBackup).not.toHaveBeenCalled();
      }
      expect(fixture.disposeLayer).toHaveBeenCalledTimes(3);
      failures.restoration = null;
      useEditorStore.getState().undo();
      expect(useEditorStore.getState().document).toBe(fixture.before);
      expect(useEditorStore.getState().activeEditTarget).toEqual({ kind: 'mask', layerId: group.id });
      expect(drawables.has(group.id)).toBe(true);
      expect(masks.get(group.id)).toEqual(originalMask);
      useEditorStore.getState().redo();
      expect(useEditorStore.getState().document).toBe(fixture.after);
      expect(fixture.copyMask).toHaveBeenCalledOnce();
      expect(drawables.has(group.id)).toBe(false);
      expect(masks.has(group.id)).toBe(false);
      useEditorStore.getState().clearHistory();
      expect(fixture.disposeBackup).toHaveBeenCalledExactlyOnceWith(backup);
      expect(masks.has(backup)).toBe(false);
    },
  );

  describe.each(['before-release', 'after-release'] as const)('%s cleanup failure', (cleanupFailure) => {
    it.each([false, true])('quarantines the retained checkpoint when subscriberThrows=%s', async (subscriberThrows) => {
      const fixture = await maskedUngroupFixture();
      const { useEditorStore, failures, group, masks, backup, originalMask } = fixture;
      failures.restoration = 'after-mask';
      failures.cleanup = cleanupFailure;
      const subscriberError = new Error('Quarantine notification failed');
      const unsubscribe = useEditorStore.subscribe((state) => {
        if (subscriberThrows && state.automationIsolationQuarantine) throw subscriberError;
      });
      let replayError: unknown;
      try { useEditorStore.getState().undo(); }
      catch (error) { replayError = error; }
      finally { unsubscribe(); }

      expect(replayError).toMatchObject({
        name: 'AggregateError', message: 'Document resource replay failed and recovery is required.',
      });
      const errors = (replayError as { errors: readonly unknown[] }).errors;
      expect(errors).toContain(fixture.restorationError);
      expect(errors).toContain(fixture.cleanupError);
      if (subscriberThrows) expect(errors).toContain(subscriberError);
      expect(useEditorStore.getState().document).toBe(fixture.after);
      expect(useEditorStore.getState().history).toBe(fixture.history);
      expect(useEditorStore.getState().history.undoStack.at(-1)).toBe(fixture.command);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
      expect(useEditorStore.getState().automationDocumentIsolationActive).toBe(true);
      expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({
        documentId: fixture.before.id, reason: 'restore-integrity-failed',
      });
      expect(fixture.drawables.has(group.id)).toBe(cleanupFailure === 'before-release');
      expect(masks.has(group.id)).toBe(cleanupFailure === 'before-release');
      expect(masks.get(backup)).toEqual(originalMask);

      for (const action of [
        () => useEditorStore.getState().undo(),
        () => useEditorStore.getState().redo(),
        () => useEditorStore.getState().clearHistory(),
        () => useEditorStore.getState().setDocument(null),
        () => useEditorStore.getState().setLayerOpacity('child', 0.5),
      ]) expect(action).toThrow();
      expect(fixture.createMask).toHaveBeenCalledOnce();
      expect(fixture.replaceMask).not.toHaveBeenCalled();
      expect(fixture.disposeLayer).toHaveBeenCalledTimes(2);
      expect(fixture.copyMask).toHaveBeenCalledOnce();
      expect(fixture.disposeBackup).not.toHaveBeenCalled();
      expect(useEditorStore.getState().document).toBe(fixture.after);
      expect(useEditorStore.getState().history).toBe(fixture.history);
    });
  });
});
