import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument, setDocumentSelection } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';

import { useEditorStore } from './editorStore';

beforeEach(() => {
  useEditorStore.setState({ savedSelections: {} });
  const layers = [
    createRasterLayer({ id: 'first', name: 'First', width: 2, height: 1 }),
    createRasterLayer({ id: 'second', name: 'Second', width: 2, height: 1 }),
  ];
  useEditorStore.getState().setDocument(setDocumentSelection(createDocument({
    name: 'Replay', width: 2, height: 1, layers, activeLayerId: 'first',
  }), createSelectionFromMask(2, 1, new Float32Array([1, 0]))));
});

describe('saved-selection native replay correspondence', () => {
  for (const focus of ['active', 'selection'] as const) {
    for (const operation of ['save', 'delete'] as const) {
      it(`replays ${operation} in both directions after ${focus} layer focus`, () => {
        const store = useEditorStore.getState();
        expect(store.saveActiveSelection('Sky')).toBe('saved');
        const record = store.savedSelectionsForDocument()[0]!;
        if (operation === 'delete') expect(store.deleteSavedSelection(record.id)).toBe('deleted');
        const focusLayer = () => focus === 'active'
          ? store.setActiveLayer('second') : store.setLayerSelection(['second'], 'second');
        focusLayer();
        const history = useEditorStore.getState().history;
        expect(() => store.undo()).not.toThrow();
        expect(store.savedSelectionsForDocument()).toHaveLength(operation === 'save' ? 0 : 1);
        expect(useEditorStore.getState().history.redoStack.at(-1)).toBe(history.undoStack.at(-1));
        focusLayer();
        expect(() => store.redo()).not.toThrow();
        expect(store.savedSelectionsForDocument()).toHaveLength(operation === 'save' ? 1 : 0);
      });
    }
  }

  it('replays selection metadata after an ordinary edit restores a focus wrapper', () => {
    const store = useEditorStore.getState();
    expect(store.saveActiveSelection('Sky')).toBe('saved');
    store.setActiveLayer('second');
    store.setLayerOpacity('second', 0.5);
    store.undo();
    expect(useEditorStore.getState().document?.layers[1]?.opacity).toBe(1);
    expect(() => store.undo()).not.toThrow();
    expect(store.savedSelectionsForDocument()).toHaveLength(0);
    store.redo();
    store.redo();
    expect(store.savedSelectionsForDocument()).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers[1]?.opacity).toBe(0.5);
  });

  it('replays resource and selection commands in both directions without repeating pixels', () => {
    const store = useEditorStore.getState();
    const redoPixels = vi.fn();
    const undoPixels = vi.fn();
    expect(store.saveActiveSelection('Sky')).toBe('saved');
    store.commitCompletedResourceCommand('Paint', redoPixels, undoPixels);
    store.setActiveLayer('second');
    store.undo();
    expect(undoPixels).toHaveBeenCalledOnce();
    expect(() => store.undo()).not.toThrow();
    expect(store.savedSelectionsForDocument()).toHaveLength(0);
    store.redo();
    store.redo();
    expect(redoPixels).toHaveBeenCalledOnce();
    expect(store.savedSelectionsForDocument()).toHaveLength(1);
    store.undo();
    store.undo();
    expect(undoPixels).toHaveBeenCalledTimes(2);
  });

  it('replays metadata after Redo restores the preceding resource checkpoint', () => {
    const store = useEditorStore.getState();
    const redoPixels = vi.fn();
    const undoPixels = vi.fn();
    store.commitCompletedResourceCommand('Paint', redoPixels, undoPixels);
    expect(store.saveActiveSelection('Sky')).toBe('saved');
    store.undo();
    store.setActiveLayer('second');
    store.undo();
    store.redo();
    expect(() => store.redo()).not.toThrow();
    expect(store.savedSelectionsForDocument()).toHaveLength(1);
    expect(redoPixels).toHaveBeenCalledOnce();
    expect(undoPixels).toHaveBeenCalledOnce();
  });

  it('does not give an arbitrary clone replay authority through a later native focus change', () => {
    const store = useEditorStore.getState();
    expect(store.saveActiveSelection('Sky')).toBe('saved');
    useEditorStore.setState({ document: { ...useEditorStore.getState().document! } });
    store.setActiveLayer('second');
    expect(() => store.undo()).toThrow('exact replay boundary');
    expect(store.savedSelectionsForDocument()).toHaveLength(1);
  });

  for (const direction of ['undo', 'redo'] as const) {
    for (const replacement of ['raw clone', 'preview'] as const) {
      it(`refuses ${direction} from a ${replacement} with the same document id and revision`, () => {
        const store = useEditorStore.getState();
        expect(store.saveActiveSelection('Sky')).toBe('saved');
        if (direction === 'redo') store.undo();
        const clone = { ...useEditorStore.getState().document! };
        if (replacement === 'raw clone') useEditorStore.setState({ document: clone });
        else store.previewDocument(clone);
        const before = useEditorStore.getState();
        expect(() => store[direction]()).toThrow('exact replay boundary');
        expect(useEditorStore.getState().document).toBe(clone);
        expect(useEditorStore.getState().history).toBe(before.history);
        expect(useEditorStore.getState().savedSelections).toBe(before.savedSelections);
      });
    }
  }
});


describe('saved-selection metadata rename', () => {
  it('preserves exact coverage, bounds and order across Rename, Undo and Redo', () => {
    const store = useEditorStore.getState();
    expect(store.saveActiveSelection('Sky')).toBe('saved');
    expect(store.saveActiveSelection('Ground')).toBe('saved');
    const before = store.savedSelectionsForDocument();
    const history = useEditorStore.getState().history;
    const document = useEditorStore.getState().document;
    expect(store.renameSavedSelection(before[0]!.id, '  Clouds  ')).toBe('renamed');
    const after = store.savedSelectionsForDocument();
    expect(after[0]).toEqual({ ...before[0], name: 'Clouds' });
    expect(after[0]!.data).toBe(before[0]!.data);
    expect(after[0]!.bounds).toBe(before[0]!.bounds);
    expect(after[1]).toBe(before[1]);
    expect(useEditorStore.getState().document!.selection).toBe(document!.selection);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(history.undoStack.length + 1);
    store.setActiveLayer('second');
    store.undo();
    expect(store.savedSelectionsForDocument()).toBe(before);
    store.redo();
    expect(store.savedSelectionsForDocument()).toBe(after);
  });

  it('refuses empty and colliding names and treats normalization as a no-op', () => {
    const store = useEditorStore.getState();
    store.saveActiveSelection('Sky');
    store.saveActiveSelection('Ground');
    const before = store.savedSelectionsForDocument();
    const state = useEditorStore.getState();
    expect(store.renameSavedSelection(before[0]!.id, ' ')).toBe('empty-name');
    expect(store.renameSavedSelection(before[0]!.id, 'Ground')).toBe('name-collision');
    expect(store.renameSavedSelection(before[0]!.id, ' Sky ')).toBe('unchanged');
    expect(store.savedSelectionsForDocument()).toBe(before);
    expect(useEditorStore.getState().history).toBe(state.history);
    expect(useEditorStore.getState().document).toBe(state.document);
  });

  it('refuses an obsolete management visit after a foreign metadata change', () => {
    const store = useEditorStore.getState();
    store.saveActiveSelection('Sky');
    store.openSavedSelectionDialog('manage');
    const request = useEditorStore.getState().savedSelectionDialogRequest;
    if (!request) throw new Error('Expected a management request.');
    const id = store.savedSelectionsForDocument()[0]!.id;
    store.saveActiveSelection('Ground');
    const history = useEditorStore.getState().history;
    expect(store.renameSavedSelection(id, 'Clouds', request)).toBe('stale');
    expect(store.savedSelectionsForDocument()[0]!.name).toBe('Sky');
    expect(useEditorStore.getState().history).toBe(history);
  });
});
