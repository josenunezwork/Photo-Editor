import { afterEach, expect, it, vi } from 'vitest';

import { BACKGROUND_REPLACEMENT_COPY } from '@/lib/selection/backgroundReplacementCopy';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from './editorStore';

afterEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
});

function fixture() {
  useEditorStore.getState().setDocument(createBlankDocument(2, 2, 'Product'));
  const bridge = {
    createLayer: vi.fn<LayerResourceBridge['createLayer']>(),
    createMask: vi.fn<LayerResourceBridge['createMask']>(),
    uploadMask: vi.fn<LayerResourceBridge['uploadMask']>(),
    deleteMask: vi.fn<LayerResourceBridge['deleteMask']>(),
    disposeLayer: vi.fn<LayerResourceBridge['disposeLayer']>(),
  };
  const resource = bridge as unknown as LayerResourceBridge;
  useEditorStore.getState().setResourceBridge(resource);
  const before = useEditorStore.getState();
  const source = before.document!;
  const subject = createSelectionFromMask(2, 2, new Float32Array([1, 0, 0.5, 0]));
  return { before, source, subject, bridge, resource };
}

it('inserts a solid layer below the subject and keeps both resources in one undo step', () => {
  const { before, source, subject, bridge, resource } = fixture();
  expect(before.replaceLayerBackground({ ...source }, resource, subject, '#ffffff')).toBe(false);
  expect(bridge.createMask).not.toHaveBeenCalled();
  expect(bridge.createLayer).not.toHaveBeenCalled();
  expect(before.replaceLayerBackground(source, resource, subject, '#ffffff')).toBe(true);
  const state = useEditorStore.getState();
  const [backdrop, masked] = state.document!.layers;
  expect(state.document?.revision).toBe(source.revision + 1);
  expect(state.document?.selection).toBe(source.selection);
  expect(state.document?.activeLayerId).toBe(source.activeLayerId);
  expect(masked).toMatchObject({ id: source.activeLayerId, hasMask: true });
  expect(bridge.createLayer).toHaveBeenCalledWith(backdrop, [1, 1, 1, 1]);
  expect(bridge.uploadMask).toHaveBeenCalledWith(masked.id, 2, 2, subject.data);
  expect(state.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
  expect(state.history.undoStack.at(-1)?.label).toBe(BACKGROUND_REPLACEMENT_COPY.history);
  state.undo();
  expect(useEditorStore.getState().document).toBe(source);
  expect(bridge.deleteMask).toHaveBeenCalledWith(masked.id);
  expect(bridge.disposeLayer).toHaveBeenCalledWith(backdrop.id);
  state.redo();
  expect(useEditorStore.getState().document).toBe(state.document);
});

it('removes both provisional resources if the mask upload throws', () => {
  const { before, source, subject, bridge, resource } = fixture();
  bridge.uploadMask.mockImplementationOnce(() => { throw new Error('Mask upload failed'); });
  expect(() => before.replaceLayerBackground(source, resource, subject, '#ffffff')).toThrow('Mask upload failed');
  expect(bridge.deleteMask).toHaveBeenCalledWith(source.activeLayerId);
  expect(bridge.disposeLayer).toHaveBeenCalledWith(bridge.createLayer.mock.calls[0][0].id);
  expect(useEditorStore.getState().document).toBe(source);
  expect(useEditorStore.getState().history).toBe(before.history);
});
