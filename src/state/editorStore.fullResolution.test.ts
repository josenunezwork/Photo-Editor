import { expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { registerPendingFullResolutionUpgrade, awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { useEditorStore } from './editorStore';

it('refuses document and resource commands until the full source is ready, while allowing pan and zoom', async () => {
  const document = createBlankDocument(8000, 6000, 'Full photo');
  const state = useEditorStore.getState();
  state.setDocument(document, { dirty: false });
  let finish!: () => void;
  registerPendingFullResolutionUpgrade(document.id, new Promise<void>((resolve) => { finish = resolve; }));
  const history = useEditorStore.getState().history;
  const resourceWrite = vi.fn();
  expect(() => state.setLayerOpacity(document.layers[0]!.id, 0.5)).toThrow(FULL_RESOLUTION_COPY.pending);
  expect(() => state.previewDocument({ ...document, name: 'Edited preview' })).toThrow(FULL_RESOLUTION_COPY.pending);
  expect(() => state.commitCompletedDocumentResourceCommand('Paint', document, { ...document, revision: 1 }, resourceWrite, vi.fn())).toThrow(FULL_RESOLUTION_COPY.pending);
  expect(resourceWrite).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(document);
  expect(useEditorStore.getState().history).toBe(history);
  expect(history.undoStack).toHaveLength(0);
  expect(() => state.setViewport({ zoom: 0.5, panX: 10, panY: 20 })).not.toThrow();
  finish();
  await awaitPendingFullResolutionUpgrade(document.id);
  state.setLayerOpacity(document.layers[0]!.id, 0.5);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  state.undo();
  expect(useEditorStore.getState().document?.layers[0]!.opacity).toBe(1);
});
