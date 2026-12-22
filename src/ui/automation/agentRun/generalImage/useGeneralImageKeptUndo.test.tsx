// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCanvasDraftHistoryStore } from '@/lib/shell/canvasDraftHistory';
import { createBlankDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { commandPublishedForDocument, registerPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { useGeneralImageKeptUndo } from './useGeneralImageKeptUndo';

/** A Keep stands in as one ordinary History command that adds a layer: what the canvas host's Keep does. */
function keep(): string {
  act(() => useEditorStore.getState().addLayer({ name: 'Kept result' }));
  const state = useEditorStore.getState();
  return state.activeLayerId!;
}

beforeEach(() => { act(() => { useEditorStore.setState({ document: createBlankDocument(8, 8, 'Photo') }); useEditorStore.getState().clearHistory?.(); }); });
afterEach(() => { cleanup(); act(() => useEditorStore.setState({ document: null })); });

describe('useGeneralImageKeptUndo (MAGIC1 E4)', () => {
  it('offers the editor’s own Undo of the one command the Keep added, and Undo restores the photo', () => {
    const { result } = renderHook(() => useGeneralImageKeptUndo());
    const layersBefore = useEditorStore.getState().document!.layers.length;
    const before = result.current.before();
    const layerId = keep();
    act(() => { expect(result.current.admit(before, layerId)).toBe(true); });
    expect(result.current.available).toBe(true);
    act(() => { expect(result.current.undo()).toBe(true); });
    expect(useEditorStore.getState().document!.layers.length).toBe(layersBefore);
    expect(result.current.available).toBe(false);
    // Redo brings the layer back, but never the offer: it retired with the Undo.
    act(() => useEditorStore.getState().redo());
    expect(useEditorStore.getState().document!.layers.length).toBe(layersBefore + 1);
    expect(result.current.available).toBe(false);
    act(() => { expect(result.current.undo()).toBe(false); });
    expect(useEditorStore.getState().document!.layers.length).toBe(layersBefore + 1);
  });

  it('waits, still offered, while text is being edited on the photo', () => {
    const { result } = renderHook(() => useGeneralImageKeptUndo());
    const before = result.current.before(), layerId = keep(), refuseDocumentUndo = vi.fn();
    act(() => { result.current.admit(before, layerId); });
    const document = useEditorStore.getState().document;
    useCanvasDraftHistoryStore.setState({ draft: { stepLabel: 'Text edit', canUndo: false, canRedo: false, step: vi.fn(), refuseDocumentUndo } });
    act(() => { expect(result.current.undo()).toBe(false); });
    expect(refuseDocumentUndo).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document).toBe(document);
    useCanvasDraftHistoryStore.setState({ draft: null });
    expect(result.current.available).toBe(true);
    act(() => { expect(result.current.undo()).toBe(true); });
  });

  it('retires once the person edits further, so it can never undo their later work', () => {
    const { result } = renderHook(() => useGeneralImageKeptUndo());
    const before = result.current.before();
    const layerId = keep();
    act(() => { result.current.admit(before, layerId); });
    expect(result.current.available).toBe(true);
    act(() => useEditorStore.getState().setLayerName(layerId, 'Renamed'));
    expect(result.current.available).toBe(false);
    act(() => { expect(result.current.undo()).toBe(false); });
    expect(useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)?.name).toBe('Renamed');
  });

  it.each([false, true])('stays while the person only shows or hides layers, and keeps them as left (after Redo: %s)', redone => {
    const { result } = renderHook(() => useGeneralImageKeptUndo());
    const other = useEditorStore.getState().document!.activeLayerId!;
    const before = result.current.before();
    const layerId = keep();
    act(() => { result.current.admit(before, layerId); });
    if (redone) {
      const command = useEditorStore.getState().history.undoStack.at(-1)!;
      act(() => { result.current.undo(); });
      act(() => useEditorStore.getState().redo());
      act(() => { expect(result.current.admitCommand(command, layerId, undefined, true)).toBe(true); });
    }
    act(() => useEditorStore.getState().setLayerVisibility(other, false, false));
    expect(result.current.available).toBe(true);
    act(() => { expect(result.current.undo()).toBe(true); });
    expect(useEditorStore.getState().document!.layers.map(layer => [layer.id, layer.visible])).toEqual([[other, false]]);
  });

  it('retires when History is undone from elsewhere', () => {
    const { result } = renderHook(() => useGeneralImageKeptUndo());
    const before = result.current.before();
    const layerId = keep();
    act(() => { result.current.admit(before, layerId); });
    act(() => useEditorStore.getState().undo());
    expect(result.current.available).toBe(false);
  });

  it('offers nothing when the Keep did not add exactly one command naming the kept layer', () => {
    const { result } = renderHook(() => useGeneralImageKeptUndo());
    // Nothing new on History.
    const unchanged = result.current.before();
    act(() => { expect(result.current.admit(unchanged, 'missing-layer')).toBe(false); });
    // Two new commands: the newest is not certainly the Keep's.
    const before = result.current.before();
    const layerId = keep();
    act(() => useEditorStore.getState().addLayer({ name: 'Another edit' }));
    act(() => { expect(result.current.admit(before, layerId)).toBe(false); });
    // One new command, but the named layer is not in the photo.
    const again = result.current.before();
    keep();
    act(() => { expect(result.current.admit(again, 'not-the-kept-layer')).toBe(false); });
    expect(result.current.available).toBe(false);
  });
});

it('retains a photo’s own Undo across paging and a keyed Ask host remount', () => {
  const memory: import('./useGeneralImageKeptUndo').GeneralImageKeptUndoMemory = { offer: null };
  const first = renderHook(() => useGeneralImageKeptUndo(memory), { wrapper: StrictMode });
  const before = first.result.current.before();
  const layerId = keep();
  act(() => { first.result.current.admit(before, layerId); });
  const photo = useEditorStore.getState().captureDocumentSession();
  act(() => useEditorStore.setState({ document: createBlankDocument(8, 8, 'Other photo') }));
  expect(first.result.current.available).toBe(false);
  first.unmount();
  act(() => useEditorStore.getState().restoreDocumentSession(photo));
  const returning = renderHook(() => useGeneralImageKeptUndo(memory), { wrapper: StrictMode });
  expect(returning.result.current.available).toBe(true);
  act(() => { expect(returning.result.current.undo()).toBe(true); });
  expect(useEditorStore.getState().document!.layers.some(layer => layer.id === layerId)).toBe(false);
});

it('tracks Undo and Redo of a kept change that retains the existing layer', () => {
  const { result } = renderHook(() => useGeneralImageKeptUndo());
  const layerId = useEditorStore.getState().document!.activeLayerId!;
  const before = result.current.before();
  act(() => useEditorStore.getState().setLayerName(layerId, 'Kept change'));
  act(() => { expect(result.current.admit(before, layerId)).toBe(true); });
  expect(result.current.undone).toBe(false);
  act(() => useEditorStore.getState().undo());
  expect(useEditorStore.getState().document!.layers.some(layer => layer.id === layerId)).toBe(true);
  expect(result.current.undone).toBe(true);
  act(() => useEditorStore.getState().redo());
  expect(result.current.undone).toBe(false);
  expect(result.current.available).toBe(false);
});

it('flushes a pending raster stroke first and refuses rather than undoing that stroke', () => {
  const { result } = renderHook(() => useGeneralImageKeptUndo());
  const before = result.current.before();
  const layerId = keep();
  act(() => { expect(result.current.admit(before, layerId)).toBe(true); });
  expect(result.current.available).toBe(true);
  // A pending PBO stroke has not entered History yet, so the offer still looks live until Undo flushes it.
  const unregister = registerPendingRasterCommit(() => {
    useEditorStore.getState().setLayerName(layerId, 'Smudge stroke');
  });
  try {
    act(() => { expect(result.current.undo()).toBe(false); });
  } finally {
    unregister();
  }
  const after = useEditorStore.getState();
  expect(result.current.available).toBe(false);
  expect(after.document!.layers.find(layer => layer.id === layerId)?.name).toBe('Smudge stroke');
  expect(after.history.redoStack).toHaveLength(0);
});

it('withholds the verified preimage when a subscriber mutates the document during Undo replay', () => {
  const original = useEditorStore.getState().document!;
  const { result } = renderHook(() => useGeneralImageKeptUndo());
  const before = result.current.before();
  const layerId = keep();
  act(() => { expect(result.current.admit(before, layerId)).toBe(true); });
  let mutated = false;
  const unsubscribe = useEditorStore.subscribe(state => {
    if (!mutated && state.document === original) {
      mutated = true;
      useEditorStore.setState({ document: { ...original } });
    }
  });
  let outcome!: ReturnType<typeof result.current.undoOutcome>;
  try {
    act(() => { outcome = result.current.undoOutcome(); });
  } finally {
    unsubscribe();
  }
  expect(outcome).toEqual({ code: 'undone', preimage: null, payload: undefined });
});

it('re-admits a redone Keep command for Undo and restores the exact preimage with its payload', () => {
  const original = useEditorStore.getState().document!;
  const { result } = renderHook(() => useGeneralImageKeptUndo<{ readonly request: string }>());
  const before = result.current.before();
  const keptLayer = createRasterLayer({ name: 'Kept result', width: original.width, height: original.height });
  act(() => {
    useEditorStore.getState().commitDocumentChange('Keep', original, {
      ...original,
      layers: [...original.layers, keptLayer],
      activeLayerId: keptLayer.id,
    });
  });
  const command = useEditorStore.getState().history.undoStack.at(-1)!;
  act(() => { expect(result.current.admit(before, keptLayer.id, { request: 'Brighter' })).toBe(true); });
  act(() => { expect(result.current.undo()).toBe(true); });
  expect(useEditorStore.getState().document).toBe(original);
  expect(result.current.available).toBe(false);

  // Redo puts the Keep back as a new document object; admitCommand(..., redone = true) re-arms Undo.
  act(() => useEditorStore.getState().redo());
  expect(commandPublishedForDocument(useEditorStore.getState().document)).not.toBe(command);
  act(() => { expect(result.current.admitCommand(command, keptLayer.id, { request: 'Brighter' }, true)).toBe(true); });
  expect(result.current.available).toBe(true);

  let outcome!: ReturnType<typeof result.current.undoOutcome>;
  act(() => { outcome = result.current.undoOutcome(); });
  expect(outcome).toEqual({ code: 'undone', preimage: original, payload: { request: 'Brighter' } });
  expect(useEditorStore.getState().document).toBe(original);
  expect(result.current.available).toBe(false);
});

it('flushes a pending raster stroke before undoing a redone Keep and refuses rather than undoing the stroke', () => {
  const original = useEditorStore.getState().document!;
  const { result } = renderHook(() => useGeneralImageKeptUndo());
  const keptLayer = createRasterLayer({ name: 'Kept result', width: original.width, height: original.height });
  act(() => {
    useEditorStore.getState().commitDocumentChange('Keep', original, {
      ...original,
      layers: [...original.layers, keptLayer],
      activeLayerId: keptLayer.id,
    });
  });
  const command = useEditorStore.getState().history.undoStack.at(-1)!;
  act(() => useEditorStore.getState().undo());
  act(() => useEditorStore.getState().redo());
  expect(commandPublishedForDocument(useEditorStore.getState().document)).not.toBe(command);
  act(() => { expect(result.current.admitCommand(command, keptLayer.id, undefined, true)).toBe(true); });

  const unregister = registerPendingRasterCommit(() => {
    useEditorStore.getState().setLayerName(keptLayer.id, 'Brush touch-up');
  });
  let outcome!: ReturnType<typeof result.current.undoOutcome>;
  try {
    act(() => { outcome = result.current.undoOutcome(); });
  } finally {
    unregister();
  }
  expect(outcome).toEqual({ code: 'refused', reason: 'not-top' });
  expect(result.current.available).toBe(false);
  expect(useEditorStore.getState().document!.layers.find(layer => layer.id === keptLayer.id)?.name).toBe('Brush touch-up');
  expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
});
