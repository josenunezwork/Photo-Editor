import { afterEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from './editorStore';

const anchor = { shapeIndex: 0, subpathIndex: 0, anchorIndex: 1 };

afterEach(() => {
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setActiveTool('move');
});

describe('vector anchor selection across document sessions', () => {
  it('clears a positional selection when a replacement reuses the active layer id', () => {
    const source = createBlankDocument(8, 8, 'First');
    useEditorStore.getState().setDocument(source);
    useEditorStore.getState().setActiveTool('directSelect');
    useEditorStore.getState().setVectorSelection(anchor);
    const replacement = { ...source, id: 'other-document', name: 'Second' };

    useEditorStore.getState().setDocument(replacement);

    expect(useEditorStore.getState().activeLayerId).toBe(source.activeLayerId);
    expect(useEditorStore.getState().activeTool).toBe('directSelect');
    expect(useEditorStore.getState().vectorSelection).toBeNull();
  });

  it('clears the selection atomically when restoring another tab with matching layer ids', () => {
    const source = createBlankDocument(8, 8, 'First');
    useEditorStore.getState().setDocument(source);
    const session = useEditorStore.getState().captureDocumentSession();
    useEditorStore.getState().setDocument({ ...source, id: 'other-document' });
    useEditorStore.getState().setVectorSelection(anchor);
    const observed: unknown[] = [];
    const unsubscribe = useEditorStore.subscribe((state) => {
      if (state.document?.id === source.id) observed.push(state.vectorSelection);
    });

    useEditorStore.getState().restoreDocumentSession(session);
    unsubscribe();

    expect(observed).toEqual([null]);
  });

  it('clears the selection when creating or closing a document', () => {
    useEditorStore.getState().setVectorSelection(anchor);
    useEditorStore.getState().newDocument(8, 8, 'transparent');
    expect(useEditorStore.getState().vectorSelection).toBeNull();
    useEditorStore.getState().setVectorSelection(anchor);
    useEditorStore.getState().setDocument(null);
    expect(useEditorStore.getState().vectorSelection).toBeNull();
  });
});
