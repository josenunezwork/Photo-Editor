import { afterEach, describe, expect, it } from 'vitest';

import { createSelectionFromMask } from '@/model/Selection';
import { createBlankDocument, setDocumentSelection } from '@/model/Document';

import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();
function open() {
  store().setDocument(createBlankDocument(20, 20));
  return store().activeLayerId!;
}
afterEach(() => store().setDocument(null));

describe('editor saved History state', () => {
  it('clears the mark when Undo reaches the opened state and restores it on Redo', () => {
    const id = open(); store().setLayerName(id, 'Changed');
    expect(store().dirty).toBe(true);
    store().undo(); expect(store().dirty).toBe(false);
    store().redo(); expect(store().dirty).toBe(true);
  });

  it('matches a saved midpoint without mistaking a same-revision branch for it', () => {
    const id = open(); store().setLayerName(id, 'Saved'); store().markDocumentSaved();
    store().setLayerName(id, 'Later'); store().undo(); expect(store().dirty).toBe(false);
    store().undo(); expect(store().dirty).toBe(true);
    store().redo(); expect(store().dirty).toBe(false);
    store().undo(); store().setLayerName(id, 'Divergent'); expect(store().dirty).toBe(true);
  });

  it('does not move the clean endpoint after a requested browser download', () => {
    const id = open(); store().setLayerName(id, 'Downloaded edit');
    store().markDocumentSaved('copy.gimpshop', 'downloaded');
    expect(store().dirty).toBe(true);
    store().undo(); expect(store().dirty).toBe(false);
    store().redo(); expect(store().dirty).toBe(true);
  });

  it('keeps unsaved new documents and front-trimmed states dirty with zero undo entries', () => {
    store().newDocument(20, 20, 'transparent'); const id = store().activeLayerId!;
    store().setLayerName(id, 'Changed'); store().undo(); expect(store().dirty).toBe(true);
    const openedId = open();
    useEditorStore.setState({ history: { ...store().history, maxDepth: 1 } });
    store().setLayerName(openedId, 'First'); store().setLayerName(openedId, 'Second');
    store().undo(); expect(store().history.undoStack).toHaveLength(0); expect(store().dirty).toBe(true);
  });

  it('keeps saved markers independent across retained tab sessions', () => {
    const first = open(); store().setLayerName(first, 'First'); store().markDocumentSaved();
    const saved = store().captureDocumentSession();
    const second = open(); store().setLayerName(second, 'Second');
    const dirty = store().captureDocumentSession();
    store().restoreDocumentSession(saved); store().undo(); expect(store().dirty).toBe(true);
    store().redo(); expect(store().dirty).toBe(false);
    store().restoreDocumentSession(dirty); store().undo(); expect(store().dirty).toBe(false);
  });

  it('preserves dirty state through Clear History and invalidates direct dirty mutations', () => {
    const id = open(); store().markDocumentDirty(); store().setLayerName(id, 'Changed');
    store().undo(); expect(store().dirty).toBe(true);
    store().clearHistory(); store().setLayerName(id, 'Another'); store().undo(); expect(store().dirty).toBe(true);
    store().markDocumentSaved(); store().clearHistory(); store().setLayerName(id, 'Final');
    store().undo(); expect(store().dirty).toBe(false);
  });

  it('does not create History or dirty state for a cancelled effect preview', () => {
    open(); store().addEffectToActiveLayer('gaussian-blur'); store().markDocumentSaved();
    const id = store().activeLayerId!; const node = store().document!.layers[0]!.effects[0]!;
    const draft = store().beginEffectParamChange(id, node.id);
    if (draft.status !== 'started') throw new Error('Expected draft');
    const history = store().history;
    store().previewEffectParam(draft.token, 'stdDevX', 5);
    expect(store().history).toBe(history); expect(store().dirty).toBe(false);
    store().cancelEffectParamChange(draft.token);
    expect(store().dirty).toBe(false); expect(store().history).toBe(history);
  });

  it('tracks stored selection metadata through save, rename, and delete replay', () => {
    const document = createBlankDocument(2, 1);
    store().setDocument(setDocumentSelection(document, createSelectionFromMask(2, 1, new Float32Array([1, 0]))));
    expect(store().saveActiveSelection('Sky')).toBe('saved');
    expect(store().dirty).toBe(true); store().undo(); expect(store().dirty).toBe(false);
    store().redo(); store().markDocumentSaved();
    const id = store().savedSelectionsForDocument()[0]!.id;
    expect(store().renameSavedSelection(id, 'Cloud')).toBe('renamed');
    expect(store().dirty).toBe(true); store().undo(); expect(store().dirty).toBe(false);
    store().redo(); store().markDocumentSaved();
    store().deleteSavedSelection(id); expect(store().dirty).toBe(true);
    store().undo(); expect(store().dirty).toBe(false); store().redo(); expect(store().dirty).toBe(true);
  });

  it('marks an effect commit dirty while keeping its preview out of History', () => {
    open(); store().addEffectToActiveLayer('gaussian-blur'); store().markDocumentSaved();
    const id = store().activeLayerId!; const node = store().document!.layers[0]!.effects[0]!;
    const draft = store().beginEffectParamChange(id, node.id);
    if (draft.status !== 'started') throw new Error('Expected draft');
    store().previewEffectParam(draft.token, 'stdDevX', 5);
    expect(store().dirty).toBe(false);
    store().commitEffectParamChange(draft.token); expect(store().dirty).toBe(true);
    store().undo(); expect(store().dirty).toBe(false); store().redo(); expect(store().dirty).toBe(true);
  });

  it('recognizes a resource-only command endpoint despite its fresh document wrapper', () => {
    open(); store().commitCompletedResourceCommand('Raster edit', () => {}, () => {});
    expect(store().dirty).toBe(true);
    store().undo(); expect(store().dirty).toBe(false);
    store().redo(); expect(store().dirty).toBe(true);
  });
});
