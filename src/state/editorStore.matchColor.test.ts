import { afterEach, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createLutAsset } from '@/model/LutAsset';
import { MATCH_COLOR_COPY } from '@/ui/canvas/hooks/matchColorCopy';
import { useEditorStore } from './editorStore';

afterEach(() => useEditorStore.getState().setDocument(null));

it('keeps one editable adjustment at the chosen strength and undoes it to the exact source', async () => {
  useEditorStore.getState().setDocument(createBlankDocument(16, 16, 'Target photo'));
  const before = useEditorStore.getState();
  const source = before.document!;
  const expected = { documentId: source.id, revision: source.revision, layerId: source.activeLayerId! };
  const asset = await createLutAsset('reference-cube', { title: 'Reference', size: 2, domainMin: [0, 0, 0], domainMax: [1, 1, 1], data: new Float32Array(24).fill(0.25) });
  const review = { source, opacity: 0.42, label: MATCH_COLOR_COPY.history };

  expect(before.addLutEffect(asset, expected, { ...review, source: { ...source } })).toBe(false);
  expect(useEditorStore.getState().history).toBe(before.history);
  expect(useEditorStore.getState().document).toBe(source);

  expect(before.addLutEffect(asset, expected, review)).toBe(true);
  const after = useEditorStore.getState();
  expect(after.document?.revision).toBe(source.revision + 1);
  expect(after.document?.layers[0].effects).toMatchObject([{ type: '3d-lut', opacity: 0.42, params: { assetId: asset.id } }]);
  expect(after.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
  expect(after.history.undoStack.at(-1)?.label).toBe(MATCH_COLOR_COPY.history);
  after.undo();
  expect(useEditorStore.getState().document).toBe(source);
  after.redo();
  expect(useEditorStore.getState().document).toBe(after.document);
});
