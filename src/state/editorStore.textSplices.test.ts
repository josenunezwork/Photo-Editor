import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createRasterLayer, createTextContent } from '@/model/Layer';

import { useEditorStore } from './editorStore';

function installTextDocument(content = 'Old') {
  const layer = createRasterLayer({ id: 'text-layer', name: 'Title', width: 80, height: 40 });
  layer.text = { ...createTextContent(80, 40), content };
  const document = createDocument({ name: 'Text', width: 80, height: 40, layers: [layer], activeLayerId: layer.id });
  useEditorStore.getState().setDocument(document);
  return { document, layer };
}

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
});

describe('editorStore.commitTextSplices', () => {
  it('replays ordered deltas into one reversible text command', () => {
    const { document, layer } = installTextDocument();

    expect(useEditorStore.getState().commitTextSplices(layer.id, {
      documentId: document.id,
      expectedDocument: document,
      baseRevision: document.revision,
      baseContent: 'Old',
      splices: [{ start: 0, end: 3, insert: 'N' }, { start: 1, end: 1, insert: 'ew' }],
      finalContent: 'New',
    })).toBe('committed');
    expect(useEditorStore.getState().document?.layers[0]?.text?.content).toBe('New');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers[0]?.text?.content).toBe('Old');
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.layers[0]?.text?.content).toBe('New');
  });

  it('refuses stale content and a mismatched final string without touching history', () => {
    const { document, layer } = installTextDocument();
    const state = useEditorStore.getState();

    expect(state.commitTextSplices(layer.id, {
      documentId: document.id,
      expectedDocument: document,
      baseRevision: document.revision,
      baseContent: 'Other',
      splices: [{ start: 0, end: 3, insert: 'New' }],
      finalContent: 'New',
    })).toBe('content-stale');
    expect(state.commitTextSplices(layer.id, {
      documentId: document.id,
      expectedDocument: document,
      baseRevision: document.revision,
      baseContent: 'Old',
      splices: [{ start: 0, end: 3, insert: 'New' }],
      finalContent: 'Different',
    })).toBe('final-content-mismatch');
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });
});
