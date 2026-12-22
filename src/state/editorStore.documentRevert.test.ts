import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { createBlankDocument, createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import type { SavedSelection } from '@/model/SavedSelection';
import { createSelectionFromMask } from '@/model/Selection';

import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();

/** Stands in for the GPU: the pixels each layer id holds, so "Undo brings the work back" is checked on bytes. */
const pixels = new Map<string, Uint8Array>();

/** The saved copy as the reload hands it over: the open photo's id, its own layer ids, its pixels already in place. */
function reloadedCopy(open: Document, width = 4, height = 2): Document {
  const layers = [createRasterLayer({ name: 'Saved base', width, height }), createRasterLayer({ name: 'Saved top', width, height })];
  for (const [index, layer] of layers.entries()) pixels.set(layer.id, new Uint8Array(width * height * 4).fill(10 + index));
  return { ...createDocument({ name: 'Saved', width, height, layers, activeLayerId: layers[0]!.id }), id: open.id };
}

function revert(reloaded: Document, options: { savedSelections?: readonly SavedSelection[]; memoryBytes?: number } = {}) {
  return store().commitDocumentRevert(store().document!, reloaded, {
    ...(options.savedSelections ? { savedSelections: options.savedSelections } : {}),
    memoryBytes: options.memoryBytes ?? 64,
    disposeBeforeLayer: (id) => { pixels.delete(id); },
    disposeReloaded: () => { for (const layer of reloaded.layers) pixels.delete(layer.id); },
  });
}

function openEditedPhoto() {
  store().setDocument(createBlankDocument(4, 2));
  const id = store().activeLayerId!;
  pixels.set(id, new Uint8Array(32).fill(200));
  store().setLayerName(id, 'First edit');
  store().setLayerName(id, 'Second edit');
  return id;
}

/** Everything a person can see or save, by value. */
const contents = () => JSON.stringify({
  document: store().document, savedSelections: store().savedSelections,
  pixels: store().document!.layers.map((layer) => [layer.id, [...pixels.get(layer.id) ?? []]]),
});

beforeEach(() => pixels.clear());
afterEach(() => store().setDocument(null));

describe('Revert to Saved as one History step', () => {
  it('brings back a byte-identical document and the whole earlier History on Undo', () => {
    openEditedPhoto();
    const document = store().document!;
    const history = store().history.undoStack;
    const before = contents();

    expect(revert(reloadedCopy(document)).status).toBe('committed');
    expect(store().document!.layers.map((layer) => layer.name)).toEqual(['Saved base', 'Saved top']);
    expect(store().document!.id).toBe(document.id);
    expect(store().history.undoStack).toHaveLength(history.length + 1);
    expect(store().history.undoStack.at(-1)).toMatchObject({ label: 'Revert to Saved', icon: 'file' });

    store().undo();
    expect(store().document).toBe(document);
    expect(contents()).toBe(before);
    expect(store().history.undoStack).toHaveLength(history.length);
    expect(store().history.undoStack.every((command, index) => command === history[index])).toBe(true);

    // The earlier steps still run: the revert did not strand them.
    store().undo();
    expect(store().document!.layers[0]!.name).toBe('First edit');
    store().redo();
    store().redo();
    expect(store().document!.layers.map((layer) => layer.name)).toEqual(['Saved base', 'Saved top']);
    expect([...pixels.get(store().document!.layers[1]!.id)!]).toEqual(new Array(32).fill(11));
  });

  it('is saved after the revert and Redo, unsaved after Undo, and leaves the opened state saved', () => {
    openEditedPhoto();
    revert(reloadedCopy(store().document!));
    expect(store().dirty).toBe(false);
    store().undo(); expect(store().dirty).toBe(true);
    store().undo(); store().undo(); expect(store().dirty).toBe(false);
    store().redo(); store().redo(); expect(store().dirty).toBe(true);
    store().redo(); expect(store().dirty).toBe(false);
    store().setLayerName(store().activeLayerId!, 'After'); expect(store().dirty).toBe(true);
    store().undo(); expect(store().dirty).toBe(false);
  });

  it('swaps the stored selections with the document and restores the exact ones on Undo', () => {
    openEditedPhoto();
    const { document } = store();
    useEditorStore.setState({ document: { ...document!, selection: createSelectionFromMask(4, 2, new Float32Array([1, 1, 0, 0, 0, 0, 0, 0])) } });
    expect(store().saveActiveSelection('Mine')).toBe('saved');
    const mine = store().savedSelectionsForDocument(document!.id);
    expect(mine).toHaveLength(1);

    revert(reloadedCopy(store().document!), { savedSelections: [] });
    expect(store().savedSelectionsForDocument(document!.id)).toHaveLength(0);
    store().undo();
    expect(store().savedSelectionsForDocument(document!.id)).toBe(mine);
    store().redo();
    // A copy whose format stores none leaves the current ones alone.
    store().undo();
    revert(reloadedCopy(store().document!));
    expect(store().savedSelectionsForDocument(document!.id)).toBe(mine);
  });

  it('restores the layers that were selected', () => {
    openEditedPhoto();
    store().addLayer();
    const selected = store().document!.layers.map((layer) => layer.id);
    useEditorStore.setState({ selectedLayerIds: selected });
    revert(reloadedCopy(store().document!));
    store().undo();
    expect(store().selectedLayerIds).toEqual(selected);
  });

  it('keeps the edited layers while Undo can reach them, and frees them when the step leaves History', () => {
    const edited = openEditedPhoto();
    const reloaded = reloadedCopy(store().document!);
    revert(reloaded);
    expect(pixels.has(edited)).toBe(true);
    store().undo(); store().redo();
    expect(pixels.has(edited)).toBe(true);
    store().clearHistory();
    expect(pixels.has(edited)).toBe(false);
    expect(reloaded.layers.every((layer) => pixels.has(layer.id))).toBe(true);
  });

  it('frees the reloaded layers when a new edit drops the undone revert, never the live ones', () => {
    const edited = openEditedPhoto();
    const reloaded = reloadedCopy(store().document!);
    revert(reloaded);
    store().undo();
    expect(reloaded.layers.every((layer) => pixels.has(layer.id))).toBe(true);
    store().setLayerName(edited, 'Another way');
    expect(reloaded.layers.some((layer) => pixels.has(layer.id))).toBe(false);
    expect(pixels.has(edited)).toBe(true);
  });

  it('refuses, before changing anything, when its selections would push an earlier step out of History', () => {
    openEditedPhoto();
    const { document, history } = store();
    const mask = createSelectionFromMask(4, 2, new Float32Array(8).fill(1));
    useEditorStore.setState({ history: { ...history, maxMemoryBytes: 16 } });
    const full = store().history;
    expect(revert({ ...reloadedCopy(document!), selection: mask }).status).toBe('too-large');
    expect(store().document).toBe(document);
    expect(store().history).toBe(full);
    // Its layers alone are billed only up to the room left, so they push nothing out.
    expect(revert(reloadedCopy(document!), { memoryBytes: 1_000 }).status).toBe('committed');
    expect(store().history.undoStack).toHaveLength(full.undoStack.length + 1);
    expect(store().history.estimatedMemoryBytes).toBe(16);
  });

  it('changes nothing when the photo is no longer the one that was reloaded', () => {
    const id = openEditedPhoto();
    const planned = store().document!;
    const reloaded = reloadedCopy(planned);
    store().setLayerName(id, 'Meanwhile');
    const { document, history } = store();
    const result = store().commitDocumentRevert(planned, reloaded, { memoryBytes: 0, disposeBeforeLayer: () => {}, disposeReloaded: () => {} });
    expect(result.status).toBe('stale');
    expect(store().document).toBe(document);
    expect(store().history).toBe(history);
  });
});
