import { afterEach, describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { useEditorStore } from './editorStore';

afterEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().clearHistory();
});

function place() {
  const document = createDocument({ name: 'Photo', width: 6000, height: 4000, layers: [], activeLayerId: null });
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(document);
  useEditorStore.getState().addTextLayer({ content: 'New text', position: { x: 1000, y: 1000 } });
  const state = useEditorStore.getState();
  return { document, layerId: state.activeLayerId!, command: state.history.undoStack.at(-1)! };
}

describe('new text placement', () => {
  it('honors a regular text-tool choice instead of retaining the default bold weight', () => {
    place();
    useEditorStore.getState().addTextLayer({ content: 'Regular caption', bold: false });
    const state = useEditorStore.getState();
    const text = state.document!.layers.find(layer => layer.id === state.activeLayerId)!.text!;
    expect(text.bold).toBe(false);
    expect(text.fontWeight).toBe(400);
    useEditorStore.getState().addTextLayer({ content: 'Custom weight', bold: false, fontWeight: 550 });
    const custom = useEditorStore.getState();
    expect(custom.document!.layers.find(layer => layer.id === custom.activeLayerId)!.text!.fontWeight).toBe(550);
  });

  it('cancels only the new placeholder and removes its history and redo entry', () => {
    const { document, layerId, command } = place();
    expect(useEditorStore.getState().cancelTextLayerCreation(layerId, command)).toBe(true);
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('preserves preceding history when cancelling a second placement', () => {
    place();
    const before = useEditorStore.getState();
    before.addTextLayer({ content: 'Second' });
    const state = useEditorStore.getState();
    expect(state.cancelTextLayerCreation(state.activeLayerId!, state.history.undoStack.at(-1)!)).toBe(true);
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history.undoStack).toEqual(before.history.undoStack);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
  });

  it('refuses cancellation after a committed edit or document replacement', () => {
    const { layerId, command } = place();
    useEditorStore.getState().setTextContent(layerId, { content: 'Kept caption' });
    const kept = useEditorStore.getState();
    expect(kept.cancelTextLayerCreation(layerId, command)).toBe(false);
    expect(useEditorStore.getState().document).toBe(kept.document);
    expect(useEditorStore.getState().history).toBe(kept.history);
    useEditorStore.getState().setDocument(createDocument({ name: 'Other', width: 100, height: 100, layers: [], activeLayerId: null }));
    const other = useEditorStore.getState();
    expect(other.cancelTextLayerCreation(layerId, command)).toBe(false);
    expect(useEditorStore.getState().document).toBe(other.document);
    expect(useEditorStore.getState().history).toBe(other.history);
  });
});
