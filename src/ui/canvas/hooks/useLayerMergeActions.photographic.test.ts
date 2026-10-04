// @vitest-environment jsdom
import { cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { Compositor } from '@/engine/Compositor';
import { MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';
import type { LayerPhotographicMergeRequest } from '@/lib/layer/layerPhotographicMergeContract';
import { estimateMultiLayerMergeBytes, MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { commandPublishedForDocument, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

// Only GPU I/O is substituted; native store publication, History and photographic kernels execute.
vi.mock('@/engine/Compositor', () => ({
  Compositor: class {
    invalidate = vi.fn();
    isContextLost = vi.fn(() => false);
    disposeLayerResource = vi.fn();
    uploadPixelsToLayer = vi.fn();
    readCompositePixelsSrgb = vi.fn((source: EditorDocument) => ({
      width: source.width, height: source.height,
      data: new Uint8Array(source.width * source.height * 4).fill(128),
    }));
  },
}));

function bridge(): LayerResourceBridge {
  return {
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applyDisplacementWarp: vi.fn(), applyImage: vi.fn(), applyMask: vi.fn(),
    captureCompositeSample: () => null, captureHistogram: () => null, clearLayer: vi.fn(), copyLayer: vi.fn(), copyMask: vi.fn(),
    createLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(), disposeBackup: vi.fn(), disposeLayer: vi.fn(), duplicateLayer: vi.fn(),
    flipLayer: vi.fn(), getPerfStats: () => null, invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), replaceLayer: vi.fn(),
    replaceMask: vi.fn(), resampleDrawable: vi.fn(), restoreLayer: vi.fn(), restoreMask: vi.fn(), rotateLayer: vi.fn(),
    runBenchmark: () => null, uploadMask: vi.fn(),
  };
}
function source(width = 2, height = 2, count = 2): EditorDocument {
  return createDocument({ name: 'Photographic inputs', width, height,
    layers: Array.from({ length: count }, (_, index) => createRasterLayer({ id: `input-${index}`, name: `Input ${index}`, width, height })),
    activeLayerId: 'input-0' });
}
function mount(document = source(), ids = document.layers.map(layer => layer.id), overrides: Partial<LayerMergeActionsPorts> = {}) {
  useEditorStore.getState().setDocument(document);
  useEditorStore.getState().setLayerSelection(ids, ids[0]);
  useEditorStore.getState().setResourceBridge(bridge());
  const compositor = new Compositor(globalThis.document.createElement('canvas'));
  const ports = {
    compositorRef: { current: compositor }, commitCropRef: { current: null }, showToast: vi.fn(),
    commitCompletedDocumentResourceCommand: vi.fn<LayerMergeActionsPorts['commitCompletedDocumentResourceCommand']>((...args) =>
      useEditorStore.getState().commitCompletedDocumentResourceCommand(...args)),
    deferHeavyWork: vi.fn<LayerMergeActionsPorts['deferHeavyWork']>(async (_label, work) => { work(); }),
    reviewedWorkIsAvailable: vi.fn(() => true), ...overrides,
  };
  const { result } = renderHook(() => useLayerMergeActions(ports));
  const binding = result.current.captureLayerPhotographicMerge();
  if (!binding) throw new Error('Expected an admitted photographic review fixture.');
  const request: LayerPhotographicMergeRequest = {
    binding, kind: 'exposure-fusion', isCurrent: vi.fn(() => true), onExecuting: vi.fn(() => true), onPublishing: vi.fn(() => true),
  };
  return { actions: result.current, compositor, ports, request, before: useEditorStore.getState() };
}

beforeEach(() => {
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  useEditorStore.setState({ hubOpen: false, zenMode: false, showPanels: true, quickMaskActive: false, activeTool: 'move',
    effectDraft: null, opacityDraft: null, effectSoloTarget: null, compareEffectsEnabled: false, compareEffectsPeek: false,
    automationDocumentIsolationActive: false, automationIsolationQuarantine: null, studioPublicationTransitionQuarantine: null });
});
afterEach(() => {
  cleanup();
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  vi.restoreAllMocks();
});

describe('reviewed photographic merge complete selection and resource fences', () => {
  it.each(['hidden', 'group', 'missing', 'duplicate', 'too-many'] as const)('rejects the complete %s selection before pixel work', async (kind) => {
    const document = source(2, 2, kind === 'too-many' ? 9 : 3);
    if (kind === 'hidden') document.layers[2] = { ...document.layers[2]!, visible: false };
    if (kind === 'group') document.layers[2] = createGroupLayer({ id: 'input-2', name: 'Selected group', width: 2, height: 2 });
    const fixture = mount(document);
    // Missing/duplicate IDs cannot be installed by native selection; corrupt them before capture to test fail-closed admission.
    if (kind === 'missing' || kind === 'duplicate') {
      useEditorStore.setState({ selectedLayerIds: ['input-0', 'input-1', kind === 'missing' ? 'missing' : 'input-1'] });
      const binding = fixture.actions.captureLayerPhotographicMerge();
      if (!binding) throw new Error('Expected context capture before selection validation.');
      fixture.request.binding.release();
      fixture.request = { ...fixture.request, binding };
    }
    const before = useEditorStore.getState();
    expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'refused', reason: 'selection' });
    expect(fixture.ports.deferHeavyWork).not.toHaveBeenCalled();
    expect(fixture.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
    expect(fixture.ports.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it.each([{ width: 6000, height: 6000, count: 2 }, { width: 8192, height: 8192, count: 8 }])(
    'refuses memory at $width × $height for $count inputs before allocation', async ({ width, height, count }) => {
      const fixture = mount(source(width, height, count));
      expect(estimateMultiLayerMergeBytes(count, width, height)).toBeGreaterThan(MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES);
      if (count === 2) expect(count * width * height * 4).toBeLessThanOrEqual(MAX_RGBA8_BUFFER_BYTES);
      else expect(count * width * height * 4).toBeGreaterThan(MAX_RGBA8_BUFFER_BYTES);
      expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'refused', reason: 'memory' });
      expect(fixture.ports.deferHeavyWork).not.toHaveBeenCalled();
      expect(fixture.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(useEditorStore.getState().history).toBe(fixture.before.history);
    });

  it('consumes the native binding before yielding and refuses replay', async () => {
    const fixture = mount();
    const first = fixture.actions.runReviewedMultiLayerMerge(fixture.request);
    expect(fixture.request.binding.isCurrent()).toBe(false);
    expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'retired' });
    expect((await first).kind).toBe('confirmed');
    expect(fixture.ports.commitCompletedDocumentResourceCommand).toHaveBeenCalledOnce();
  });

  it.each(['document', 'selection', 'bridge', 'context-loss', 'work', 'foreground'] as const)(
    'retires a deferred %s departure before readback', async (departure) => {
      let depart = () => {};
      const fixture = mount(source(), undefined, { deferHeavyWork: async (_label, work) => { depart(); work(); } });
      depart = () => {
        if (departure === 'document') useEditorStore.getState().setDocument(source());
        if (departure === 'selection') useEditorStore.getState().setLayerSelection(['input-1'], 'input-1');
        if (departure === 'bridge') useEditorStore.getState().setResourceBridge(bridge());
        if (departure === 'context-loss') vi.mocked(fixture.compositor.isContextLost).mockReturnValue(true);
        if (departure === 'work') vi.mocked(fixture.ports.reviewedWorkIsAvailable).mockReturnValue(false);
        if (departure === 'foreground') vi.mocked(fixture.request.isCurrent).mockReturnValue(false);
      };
      expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'retired' });
      expect(fixture.compositor.readCompositePixelsSrgb).not.toHaveBeenCalled();
      expect(fixture.ports.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    });
});

describe('reviewed photographic merge native publication', () => {
  it.each<MultiLayerMergeKind>(['exposure-fusion', 'focus-stack'])('confirms %s through a native witness and preserves one-step Undo/Redo', async (kind) => {
    const document = source();
    document.layers[1] = { ...document.layers[1]!, clipToBelow: true, opacity: 0.4, hasMask: true };
    const fixture = mount(document);
    const outcome = await fixture.actions.runReviewedMultiLayerMerge({ ...fixture.request, kind });
    expect(outcome.kind).toBe('confirmed');
    if (outcome.kind !== 'confirmed') throw new Error('Native publication was not confirmed.');
    const published = useEditorStore.getState();
    expect(outcome.inputCount).toBe(2);
    expect(outcome.isCurrent()).toBe(true);
    expect(published.document?.layers.slice(0, 2)).toEqual(fixture.before.document?.layers);
    fixture.before.document?.layers.forEach((layer, index) => expect(published.document?.layers[index]).toBe(layer));
    expect(published.document?.layers.at(-1)?.id).toBe(outcome.resultId);
    expect(published.selectedLayerIds).toEqual([outcome.resultId]);
    expect(published.history.undoStack).toHaveLength(1);
    expect(commandPublishedForDocument(published.document)).toBe(published.history.undoStack[0]);
    const readbacks = vi.mocked(fixture.compositor.readCompositePixelsSrgb).mock.calls.map(([target]) => target);
    expect(readbacks.map(target => target.layers.map(layer => layer.id))).toEqual([['input-0'], ['input-1']]);
    expect(readbacks.every(target => target.selection === null && target.layers[0]?.clipToBelow === false)).toBe(true);
    expect(readbacks[0]?.revision).not.toBe(readbacks[1]?.revision);
    expect(readbacks[1]?.layers[0]).toMatchObject({ opacity: 0.4, hasMask: true });
    expect(fixture.compositor.uploadPixelsToLayer).toHaveBeenCalledOnce();
    expect(fixture.ports.showToast).not.toHaveBeenCalled();

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(fixture.before.document);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(fixture.before.selectedLayerIds);
    expect(outcome.isCurrent()).toBe(false);
    useEditorStore.getState().redo();
    expect(useEditorStore.getState().document).toEqual(published.document);
    expect(useEditorStore.getState().history.undoStack).toEqual(published.history.undoStack);
    expect(useEditorStore.getState().history.undoStack[0]).toBe(published.history.undoStack[0]);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(outcome.isCurrent()).toBe(false);
    expect(useEditorStore.getState().selectedLayerIds).toEqual([outcome.resultId]);
    expect(fixture.compositor.uploadPixelsToLayer).toHaveBeenCalledTimes(2);
  });

  it('does not confirm a witness-shaped return without native publication', async () => {
    const fixture = mount(source(), undefined, { commitCompletedDocumentResourceCommand: (_label, before) =>
      ({ documentId: before.id, revision: before.revision + 1 }) });
    expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'unconfirmed' });
    expect(useEditorStore.getState().document).toBe(fixture.before.document);
    expect(useEditorStore.getState().history).toBe(fixture.before.history);
    expect(fixture.compositor.disposeLayerResource).not.toHaveBeenCalled();
  });

  it('retires publication reentry after upload and disposes only the unpublished result', async () => {
    const fixture = mount();
    vi.mocked(fixture.request.onPublishing).mockImplementation(() => {
      useEditorStore.getState().setLayerSelection(['input-1'], 'input-1');
      return true;
    });
    expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'unconfirmed' });
    expect(fixture.ports.commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
    expect(fixture.compositor.disposeLayerResource).toHaveBeenCalledWith(vi.mocked(fixture.compositor.uploadPixelsToLayer).mock.calls[0]?.[0]);
    expect(useEditorStore.getState().history).toBe(fixture.before.history);
  });

  it('does not confirm foreign synchronous publication or automatically undo it', async () => {
    const fixture = mount();
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (next.history !== previous.history && next.history.undoStack.length === 1) {
        useEditorStore.setState({ activeTool: 'brush' });
        useEditorStore.setState({ activeTool: 'move' });
      }
    });
    try {
      expect(await fixture.actions.runReviewedMultiLayerMerge(fixture.request)).toEqual({ kind: 'unconfirmed' });
    } finally { unsubscribe(); }
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().document?.layers).toHaveLength(3);
    expect(useEditorStore.getState().activeTool).toBe('move');
    expect(fixture.compositor.disposeLayerResource).not.toHaveBeenCalled();
    expect(fixture.ports.commitCompletedDocumentResourceCommand).toHaveBeenCalledOnce();
  });
});
