import { afterEach, expect, it } from 'vitest';
import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();
afterEach(() => store().setDocument(null));

it.each([false, true])('selects a new adjustment and preserves deliberate multi-selection: %s', (multiple) => {
  store().newDocument(40, 30, 'white');
  store().addLayer();
  const before = store().document!;
  const ids = multiple ? before.layers.map(layer => layer.id) : [before.activeLayerId!];
  store().setLayerSelection(ids, before.activeLayerId!);
  store().clearHistory();
  store().addAdjustmentLayer('levels');
  const added = store().activeLayerId!;
  expect(added).not.toBe(before.activeLayerId);
  expect(store().selectedLayerIds).toEqual(multiple ? [...ids, added] : [added]);
  expect(store().history.undoStack).toHaveLength(1);
  store().undo();
  expect(store().document!.layers).toEqual(before.layers);
  expect(store().selectedLayerIds).toEqual(ids);
  store().redo();
  expect(store().selectedLayerIds).toEqual(multiple ? [...ids, added] : [added]);
});
