import { beforeEach, describe, expect, it } from 'vitest';

import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { reselectableSelection, useEditorStore } from '@/state/editorStore';

const store = () => useEditorStore.getState();
const some = () => { const data = new Float32Array(64); data[9] = 1; data[10] = 0.4; return createSelectionFromMask(8, 8, data); };

describe('reselect', () => {
  beforeEach(() => { useDocumentTabsStore.setState({ tabs: [], activeTabId: null }); store().setDocument(null); store().setDocument(createBlankDocument(8, 8)); });

  it('brings back the last selection let go of, exactly, as one undoable step', () => {
    const selection = some();
    store().setSelectionDirect(selection);
    store().selectNone();
    expect(reselectableSelection(store())).toBe(selection);
    const steps = store().history.undoStack.length;
    store().reselect();
    expect(store().document?.selection?.data).toEqual(selection.data);
    expect(store().history.undoStack).toHaveLength(steps + 1);
    expect(store().history.undoStack.at(-1)?.label).toBe('Reselect');
    store().undo();
    expect(store().document?.selection).toBeNull();
  });

  it('offers nothing while a selection is active, before one was dropped, or in another document', () => {
    store().setSelectionDirect(some());
    expect(reselectableSelection(store())).toBeNull();
    store().selectNone();
    store().setDocument(createBlankDocument(8, 8));
    expect(reselectableSelection(store())).toBeNull();
    const steps = store().history.undoStack.length;
    store().reselect();
    expect(store().history.undoStack).toHaveLength(steps);
  });

  it('lets the kept mask go with its tab, and keeps it while the tab is only in the background', () => {
    const tab = (id: string) => ({ ...createEmptyDocumentTab(id), kind: 'document' as const, session: store().captureDocumentSession() });
    store().setSelectionDirect(some());
    store().selectNone();
    const kept = store().droppedSelection;
    expect(kept).not.toBeNull();
    const first = tab('first');
    useDocumentTabsStore.getState().publish([first, createEmptyDocumentTab('second')], 'first');
    store().setDocument(createBlankDocument(8, 8));
    const second = tab('second');
    useDocumentTabsStore.getState().publish([first, second], 'second');
    expect(store().droppedSelection).toBe(kept);
    useDocumentTabsStore.getState().publish([second], 'second');
    expect(store().droppedSelection).toBeNull();
  });

  it('lets the kept mask go when the active tab leaves the list before the editor moves on', () => {
    store().setSelectionDirect(some());
    store().selectNone();
    useDocumentTabsStore.getState().publish([createEmptyDocumentTab('next')], 'next');
    expect(store().droppedSelection).not.toBeNull();
    store().setDocument(null);
    expect(store().droppedSelection).toBeNull();
  });
});
