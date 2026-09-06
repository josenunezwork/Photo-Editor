import { beforeEach, describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from './editorStore';

beforeEach(() => useEditorStore.getState().setDocument(null));
function source() {
  return createDocument({ id: 'replay-document', name: 'Before', width: 2, height: 2,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 })], activeLayerId: 'base' });
}

describe('completed document resource command replay publication proof', () => {
  it('does not move Undo after a compensated resource failure before model publication', () => {
    const before = source(); useEditorStore.getState().setDocument(before);
    let fail = true;
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Resource edit', before, { ...before, name: 'After' },
      () => undefined, () => { if (fail) throw new Error('resource rollback compensated'); });
    const after = useEditorStore.getState().document; const history = useEditorStore.getState().history;
    expect(() => useEditorStore.getState().undo()).toThrow('resource rollback compensated');
    expect(useEditorStore.getState().document).toBe(after); expect(useEditorStore.getState().history).toBe(history);
    fail = false; useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before); expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
  });

  it('does not move Redo after a compensated resource failure before model publication', () => {
    const before = source(); useEditorStore.getState().setDocument(before);
    let fail = true;
    useEditorStore.getState().commitCompletedDocumentResourceCommand('Resource edit', before, { ...before, name: 'After' },
      () => { if (fail) throw new Error('resource install compensated'); }, () => undefined);
    useEditorStore.getState().undo(); const history = useEditorStore.getState().history;
    expect(() => useEditorStore.getState().redo()).toThrow('resource install compensated');
    expect(useEditorStore.getState().document).toBe(before); expect(useEditorStore.getState().history).toBe(history);
    fail = false; useEditorStore.getState().redo();
    expect(useEditorStore.getState().document?.name).toBe('After'); expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it.each(['document-resource', 'resource-only'] as const)('still reconciles %s replay whose model published before a subscriber threw', kind => {
    const before = source(); useEditorStore.getState().setDocument(before);
    let redos = 0; let undos = 0;
    if (kind === 'document-resource') {
      useEditorStore.getState().commitCompletedDocumentResourceCommand('Resource edit', before, { ...before, name: 'After' },
        () => { redos++; }, () => { undos++; });
    } else useEditorStore.getState().commitCompletedResourceCommand('Resource edit', () => { redos++; }, () => { undos++; });
    const unsubscribe = useEditorStore.subscribe((state, previous) => { if (state.document !== previous.document) throw new Error('subscriber after publication'); });
    try {
      expect(() => useEditorStore.getState().undo()).not.toThrow();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0); expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
      expect(() => useEditorStore.getState().redo()).not.toThrow();
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1); expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
      expect(undos).toBe(1); expect(redos).toBe(1);
    } finally { unsubscribe(); }
  });
});
