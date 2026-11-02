import { expect, it } from 'vitest';
import { useEditorStore } from '@/state/editorStore';
import { fixture, publishFixture } from './generalImageNativeStageTestFixture';

it('quarantines failed native Redo and failed raw compensation while retaining exact recovery snapshots', () => {
  const h = fixture(true); publishFixture(h); useEditorStore.getState().undo();
  const predecessor = useEditorStore.getState().document, history = useEditorStore.getState().history;
  const bytes = h.stage.retainedBytes, restore = h.bridge.restoreDrawableTilesChecked!;
  let writes = 0;
  h.bridge.restoreDrawableTilesChecked = (id, kind, desired, expected) => {
    restore(id, kind, desired, expected);
    if (++writes >= 2) throw Object.assign(new Error('Injected restore and rollback failure'), { name: 'RasterTileRollbackError' });
  };
  expect(() => useEditorStore.getState().redo()).toThrow('recovery is required');
  expect(useEditorStore.getState().document).toBe(predecessor); expect(useEditorStore.getState().history).toBe(history);
  expect(useEditorStore.getState().automationIsolationQuarantine).toEqual({ documentId: h.before.id, reason: 'restore-integrity-failed' });
  expect(() => useEditorStore.getState().previewDocument({ ...h.before, name: 'Unrelated edit' })).toThrow('recovery is required');
  expect(h.stage.retainedBytes).toBe(bytes); expect(h.stage.releasePreview()).toBe(false);
  expect(() => h.stage.retire()).toThrow('uncertain');
});
