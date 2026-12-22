import { beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { reselectableSelection, useEditorStore } from '@/state/editorStore';

const store = () => useEditorStore.getState();
const some = () => { const data = new Float32Array(64); data[9] = 1; data[10] = 0.4; return createSelectionFromMask(8, 8, data); };

describe('reselect', () => {
  beforeEach(() => { store().setDocument(null); store().setDocument(createBlankDocument(8, 8)); });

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
});
