// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { requestLayerDuplicate } from '@/lib/layer/layerDuplicateRequest';
import { awaitPendingFullResolutionUpgrade, forgetFullResolutionUpgrade, registerPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { FULL_RESOLUTION_COPY } from '@/lib/image/fullResolutionCopy';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { inspectLayerDuplicateSettlement } from '@/ui/dialogs/layerDuplicateReviewModel';
import { LAYER_DUPLICATE_COPY as COPY } from '@/ui/dialogs/layerDuplicateCopy';
import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';
import { useLayerDuplicateWorkflow } from './useLayerDuplicateWorkflow';

const { showToast } = vi.hoisted(() => ({ showToast: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => ({ showToast }) }));

beforeEach(() => {
  showToast.mockReset();
  useEditorStore.setState({ hubOpen: false, resourceBridge: null });
});
afterEach(() => { cleanup(); useEditorStore.getState().setDocument(null); });

function setup(clipped = false) {
  const source = createRasterLayer({ name: 'Product', width: 8, height: 8 });
  const clip = createRasterLayer({ name: 'Lighting', width: 8, height: 8, clipToBelow: true });
  const document = createDocument({ name: 'Scene', width: 8, height: 8,
    layers: clipped ? [source, clip] : [source], activeLayerId: source.id });
  useEditorStore.getState().setDocument(document);
  return { document, source, clip, ...renderHook(useLayerDuplicateWorkflow) };
}

function toastUndo(): ToastAction {
  expect(showToast).toHaveBeenLastCalledWith(expect.any(String), 'success', expect.objectContaining({ label: COPY.undo }), undefined,
    expect.objectContaining({ undoCommand: expect.any(WeakRef) }));
  return showToast.mock.lastCall![2] as ToastAction;
}

describe('manual layer duplication', () => {
  it('reports the pending photo from the duplicate shortcut and allows a fresh request when ready', async () => {
    const { document, result } = setup();
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    registerPendingFullResolutionUpgrade(document.id, pending);
    const pageError = vi.fn((event: ErrorEvent) => event.preventDefault());
    window.addEventListener('error', pageError);
    try {
      act(() => { requestLayerDuplicate(); });
      expect(pageError).not.toHaveBeenCalled();
      expect(showToast).toHaveBeenLastCalledWith(FULL_RESOLUTION_COPY.pending, 'info');
      expect(result.current.review).toBeNull();
      expect(useEditorStore.getState().document).toBe(document);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

      finish();
      await awaitPendingFullResolutionUpgrade(document.id);
      act(() => { requestLayerDuplicate(); });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    } finally {
      window.removeEventListener('error', pageError);
      forgetFullResolutionUpgrade(document.id);
    }
  });

  it('duplicates at once, numbers copies, and undoes the exact newest copy', () => {
    const { document, result } = setup();
    act(() => result.current.begin());
    expect(result.current.review).toBeNull();
    expect(useEditorStore.getState().document?.layers.at(-1)?.name).toBe('Product copy');
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().activeEditTarget?.layerId).toBe(useEditorStore.getState().activeLayerId);
    act(() => toastUndo().run());
    expect(useEditorStore.getState().document).toBe(document);
    expect(useEditorStore.getState().activeEditTarget?.layerId).toBe(document.activeLayerId);
    act(() => useEditorStore.getState().redo());
    expect(useEditorStore.getState().activeEditTarget?.layerId).toBe(useEditorStore.getState().activeLayerId);
    act(() => useEditorStore.getState().undo());
    act(() => { result.current.begin(); result.current.begin(); });
    expect(useEditorStore.getState().document?.layers.at(-1)?.name).toBe('Product copy 2');
  });

  it('does not let an old toast undo a later edit or another document', () => {
    const { result } = setup();
    act(() => result.current.begin());
    const firstUndo = toastUndo();
    act(() => result.current.begin());
    const after = useEditorStore.getState().document;
    act(() => firstUndo.run());
    expect(useEditorStore.getState().document).toBe(after);
    const latestUndo = toastUndo();
    act(() => useEditorStore.getState().setDocument(createDocument({ name: 'Other', width: 8, height: 8 })));
    const other = useEditorStore.getState().document;
    act(() => latestUndo.run());
    expect(useEditorStore.getState().document).toBe(other);
  });

  it('does not offer Undo for a document replaced during dispatch', () => {
    const { result } = setup();
    const native = useEditorStore.getState().duplicateActiveLayer;
    const otherLayer = createRasterLayer({ name: 'Other', width: 8, height: 8 });
    const other = createDocument({ name: 'Other', width: 8, height: 8, layers: [otherLayer], activeLayerId: otherLayer.id });
    useEditorStore.setState({ duplicateActiveLayer: (options, includeSelection) => {
      native(options, includeSelection);
      useEditorStore.setState({ document: other, activeLayerId: otherLayer.id });
    } });
    try { act(() => result.current.begin()); }
    finally { useEditorStore.setState({ duplicateActiveLayer: native }); }
    expect(showToast).not.toHaveBeenCalled();
  });

  it('offers Undo for a multi-layer duplicate, which removes every copy', () => {
    const { source } = setup();
    const others = [createRasterLayer({ name: 'Second', width: 8, height: 8 }), createRasterLayer({ name: 'Third', width: 8, height: 8 })];
    const before = useEditorStore.getState().document!;
    act(() => useEditorStore.getState().setDocument({ ...before, layers: [...before.layers, ...others] }));
    const document = useEditorStore.getState().document!;
    act(() => useEditorStore.setState({ selectedLayerIds: [source.id, ...others.map((layer) => layer.id)] }));
    act(() => requestLayerDuplicate());
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Duplicate 3 layers');
    expect(useEditorStore.getState().document?.layers).toHaveLength(6);
    act(() => toastUndo().run());
    expect(useEditorStore.getState().document).toBe(document);
  });

  it('routes panel and shortcut requests through the same immediate action', () => {
    const { result } = setup();
    act(() => requestLayerDuplicate());
    expect(result.current.review).toBeNull();
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    expect(showToast).toHaveBeenCalledTimes(1);
  });

  it('copies only the selection to a new layer when pixels are selected, with an Undo toast', () => {
    const { document, source } = setup();
    const mask = new Float32Array(64);
    mask[9] = 1;
    const selected = { ...document, selection: createSelectionFromMask(8, 8, mask) };
    act(() => useEditorStore.getState().setDocument(selected));
    act(() => requestLayerDuplicate());
    const after = useEditorStore.getState().document!;
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).toEqual(['Layer via copy']);
    expect(after.layers.map((layer) => layer.name)).toEqual([source.name, expect.stringMatching(/^Layer \d+$/)]);
    expect(after.selection).toBe(selected.selection);
    act(() => toastUndo().run());
    expect(useEditorStore.getState().document).toBe(selected);
  });

  it('copies the whole layer for a Duplicate control, even when pixels are selected', () => {
    const { document } = setup();
    const mask = new Float32Array(64);
    mask[9] = 1;
    act(() => useEditorStore.getState().setDocument({ ...document, selection: createSelectionFromMask(8, 8, mask) }));
    act(() => requestLayerDuplicate(true, true));
    expect(useEditorStore.getState().history.undoStack.map((command) => command.label)).not.toContain('Layer via copy');
    expect(useEditorStore.getState().document?.layers.map((layer) => layer.name)).toEqual(['Product', 'Product copy']);
  });

  it('says so, and copies nothing, when the selection misses the layer', () => {
    const { document } = setup();
    const offset = { ...document.layers[0]!, offset: { x: 20, y: 20 } };
    const mask = new Float32Array(64);
    mask[0] = 1;
    const missed = { ...document, layers: [offset], selection: createSelectionFromMask(8, 8, mask) };
    act(() => useEditorStore.getState().setDocument(missed));
    act(() => requestLayerDuplicate());
    expect(useEditorStore.getState().document).toBe(missed);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(showToast).toHaveBeenLastCalledWith(COPY.selectionMissesLayer, 'info');
  });

  it('reviews clipping consequences, then closes automatically after one publication', () => {
    const { source, result } = setup(true);
    act(() => result.current.begin());
    expect(useEditorStore.getState().document?.layers).toHaveLength(2);
    const visit = result.current.review!.admission.visit;
    expect(result.current.review!.admission.sourceId).toBe(source.id);
    act(() => result.current.confirm(visit, inspectLayerDuplicateSettlement));
    expect(result.current.review).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers).toHaveLength(3);
    expect(showToast).toHaveBeenCalledTimes(1);
    act(() => result.current.confirm(visit, inspectLayerDuplicateSettlement));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });

  it('preserves multiple selected roots through clipping review', () => {
    const { source, result } = setup(true);
    const other = createRasterLayer({ name: 'Other', width: 8, height: 8 });
    const before = useEditorStore.getState().document!;
    act(() => useEditorStore.getState().setDocument({ ...before, layers: [...before.layers, other] }));
    act(() => useEditorStore.setState({ selectedLayerIds: [source.id, other.id] }));
    act(() => requestLayerDuplicate());
    const visit = result.current.review!.admission.visit;
    act(() => result.current.confirm(visit, inspectLayerDuplicateSettlement));
    expect(result.current.review).toBeNull();
    expect(useEditorStore.getState().selectedLayerIds).toHaveLength(2);
    expect(useEditorStore.getState().document?.layers.map((layer) => layer.name)).toContain('Other copy');
    expect(useEditorStore.getState().activeEditTarget?.layerId).toBe(useEditorStore.getState().activeLayerId);
  });

  it('recognises its own copy of an adjusted, styled layer, whose effect and style ids are fresh', () => {
    const source = {
      ...createRasterLayer({ name: 'Product', width: 8, height: 8 }),
      effects: [{ id: 'node-source', type: 'posterize' as const, params: { levels: 5 }, enabled: true, opacity: 1 }],
      styles: [{ id: 'style-source', type: 'stroke' as const, enabled: true, params: { width: 2 } }],
    };
    useEditorStore.getState().setDocument(createDocument({ name: 'Scene', width: 8, height: 8, layers: [source], activeLayerId: source.id }));
    const { result } = renderHook(useLayerDuplicateWorkflow);
    act(() => result.current.begin({ options: true }));
    const visit = result.current.review!.admission.visit;
    act(() => result.current.confirm(visit, inspectLayerDuplicateSettlement));
    const layers = useEditorStore.getState().document!.layers;
    expect(layers).toHaveLength(2);
    expect(layers[1]!.effects[0]).toEqual({ ...source.effects[0], id: expect.not.stringMatching(/^node-source$/) });
    expect(layers[1]!.styles[0]).toEqual({ ...source.styles[0], id: expect.not.stringMatching(/^style-source$/) });
    // An unrecognised publication keeps the review open as "uncertain".
    expect(result.current.review).toBeNull();
  });

  it('keeps optional naming reachable without changing the ordinary action', () => {
    const { result } = setup();
    act(() => result.current.begin({ options: true }));
    const visit = result.current.review!.admission.visit;
    act(() => result.current.changeName(visit, 'Retouch'));
    act(() => result.current.confirm(visit, inspectLayerDuplicateSettlement));
    expect(useEditorStore.getState().document?.layers.at(-1)?.name).toBe('Retouch');
    expect(result.current.review).toBeNull();
  });
});
