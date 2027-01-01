// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';

import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

function createMockCompositor() {
  const uploadedIds = new Set<string>();
  const disposedIds: string[] = [];
  const compositor = {
    drawnFrame: () => null,
    invalidate: vi.fn(),
    readCompositePixelsSrgb: vi.fn((doc: { width: number; height: number }) => ({
      width: doc.width,
      height: doc.height,
      data: new Uint8Array(doc.width * doc.height * 4),
    })),
    uploadPixelsToLayer: vi.fn((layerId: string) => {
      uploadedIds.add(layerId);
    }),
    disposeLayerResource: vi.fn((layerId: string) => {
      uploadedIds.delete(layerId);
      disposedIds.push(layerId);
    }),
    isContextLost: () => false,
  } as unknown as Compositor;

  return { compositor, uploadedIds, disposedIds };
}

function makePorts(compositor: Compositor): LayerMergeActionsPorts {
  return {
    commitCompletedDocumentResourceCommand: useEditorStore.getState().commitCompletedDocumentResourceCommand,
    commitCropRef: { current: null },
    compositorRef: { current: compositor },
    deferHeavyWork: vi.fn(async (_label, work) => { await work(); }),
    showToast: vi.fn(),
  };
}

afterEach(() => {
  useEditorStore.getState().setDocument(null);
});

describe('multi-layer merge/flatten GPU layer cleanup on Undo and History retirement', () => {
  it('disposes the flattened layer GPU resource when Flatten image is undone and retired from Redo', () => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(16, 16, 'Flatten leak'));
    store.addLayer({ name: 'Overlay' });
    const { compositor, uploadedIds } = createMockCompositor();
    const { result } = renderHook(() => useLayerMergeActions(makePorts(compositor)));

    result.current.flattenImage();
    const flattenedLayerId = useEditorStore.getState().document!.layers[0]!.id;
    expect(uploadedIds.has(flattenedLayerId)).toBe(true);

    // Undo Flatten image, then make a new edit so Flatten image is permanently discarded from Redo.
    useEditorStore.getState().undo();
    useEditorStore.getState().setLayerName(useEditorStore.getState().activeLayerId!, 'Branch');
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);

    // The orphaned flattened layer texture must be freed once it is no longer reachable.
    expect(uploadedIds.has(flattenedLayerId)).toBe(false);
  });

  it('disposes the stamped layer GPU resource when Stamp visible is undone and retired from Redo', () => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(16, 16, 'Stamp leak'));
    store.addLayer({ name: 'Top' });
    const { compositor, uploadedIds } = createMockCompositor();
    const { result } = renderHook(() => useLayerMergeActions(makePorts(compositor)));

    result.current.stampVisible();
    const stampedLayerId = useEditorStore.getState().activeLayerId!;
    expect(uploadedIds.has(stampedLayerId)).toBe(true);

    useEditorStore.getState().undo();
    useEditorStore.getState().clearHistory();

    expect(uploadedIds.has(stampedLayerId)).toBe(false);
  });

  it('disposes the merged layer GPU resource when Merge down is undone and retired from Redo', () => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(16, 16, 'Merge down leak'));
    store.addLayer({ name: 'Upper' });
    const { compositor, uploadedIds } = createMockCompositor();
    const { result } = renderHook(() => useLayerMergeActions(makePorts(compositor)));

    result.current.mergeDown();
    const mergedLayerId = useEditorStore.getState().activeLayerId!;
    expect(uploadedIds.has(mergedLayerId)).toBe(true);

    useEditorStore.getState().undo();
    useEditorStore.getState().setLayerName(useEditorStore.getState().activeLayerId!, 'Divergent');

    expect(uploadedIds.has(mergedLayerId)).toBe(false);
  });

  it('re-uploads the merged layer on Redo and keeps it alive if History is cleared while live', () => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(16, 16, 'Redo and live clear'));
    store.addLayer({ name: 'Upper' });
    const { compositor, uploadedIds } = createMockCompositor();
    const { result } = renderHook(() => useLayerMergeActions(makePorts(compositor)));

    result.current.mergeDown();
    const mergedLayerId = useEditorStore.getState().activeLayerId!;
    expect(uploadedIds.has(mergedLayerId)).toBe(true);

    useEditorStore.getState().undo();
    expect(uploadedIds.has(mergedLayerId)).toBe(false);

    useEditorStore.getState().redo();
    expect(uploadedIds.has(mergedLayerId)).toBe(true);

    useEditorStore.getState().clearHistory();
    expect(uploadedIds.has(mergedLayerId)).toBe(true);
  });

  it('disposes the multi-layer photographic merge GPU resource when undone', async () => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(8, 8, 'Photographic leak'));
    store.addLayer({ name: 'Second' });
    const allIds = useEditorStore.getState().document!.layers.map((layer) => layer.id);
    store.setLayerSelection(allIds, allIds[0]);
    const { compositor, uploadedIds } = createMockCompositor();
    const { result } = renderHook(() => useLayerMergeActions(makePorts(compositor)));

    await result.current.runMultiLayerMerge('exposure-fusion');
    const mergedLayerId = useEditorStore.getState().activeLayerId!;
    expect(uploadedIds.has(mergedLayerId)).toBe(true);

    useEditorStore.getState().undo();
    expect(uploadedIds.has(mergedLayerId)).toBe(false);
  });

  it('frees Flatten image source layers on bottom eviction and applied clear, never on redo discard or undone clear', () => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(16, 16, 'Flatten retire'));
    store.addLayer({ name: 'Overlay' });
    const sourceIds = useEditorStore.getState().document!.layers.map((layer) => layer.id);
    expect(sourceIds).toHaveLength(2);

    const { compositor, uploadedIds, disposedIds } = createMockCompositor();
    for (const id of sourceIds) uploadedIds.add(id);
    const { result } = renderHook(() => useLayerMergeActions(makePorts(compositor)));

    // 1. Undo + redo-branch discard must NEVER dispose the live source layers.
    result.current.flattenImage();
    expect(sourceIds.every((id) => uploadedIds.has(id))).toBe(true);
    useEditorStore.getState().undo();
    useEditorStore.getState().setLayerName(sourceIds[0]!, 'Kept after undo');
    expect(sourceIds.every((id) => uploadedIds.has(id))).toBe(true);
    expect(sourceIds.some((id) => disposedIds.includes(id))).toBe(false);

    // 2. Undo + clearHistory must NEVER dispose the live source layers.
    result.current.flattenImage();
    useEditorStore.getState().undo();
    useEditorStore.getState().clearHistory();
    expect(sourceIds.every((id) => uploadedIds.has(id))).toBe(true);
    expect(sourceIds.some((id) => disposedIds.includes(id))).toBe(false);

    // 3. Applied Flatten evicted from the bottom of Undo DOES dispose its retired sources.
    useEditorStore.setState({ history: createHistoryState(2) });
    result.current.flattenImage();
    const flattenedId = useEditorStore.getState().document!.layers[0]!.id;
    expect(sourceIds.every((id) => uploadedIds.has(id))).toBe(true);

    useEditorStore.getState().setLayerName(flattenedId, 'Step 2');
    expect(sourceIds.every((id) => uploadedIds.has(id))).toBe(true);

    // Pushing a 3rd step with maxDepth=2 evicts Flatten from the bottom of Undo.
    useEditorStore.getState().setLayerName(flattenedId, 'Step 3');
    expect(sourceIds.every((id) => !uploadedIds.has(id))).toBe(true);
    expect(sourceIds.every((id) => disposedIds.includes(id))).toBe(true);
    expect(uploadedIds.has(flattenedId)).toBe(true);
  });

  it('frees Merge down source layers on bottom eviction after undo/redo and on applied clear, never on redo discard', () => {
    const store = useEditorStore.getState();
    store.setDocument(createBlankDocument(16, 16, 'Merge down retire'));
    store.addLayer({ name: 'Middle' });
    store.addLayer({ name: 'Upper' });
    const [baseId, middleId, upperId] = useEditorStore.getState().document!.layers.map((layer) => layer.id);
    const { compositor, uploadedIds, disposedIds } = createMockCompositor();
    for (const id of [baseId!, middleId!, upperId!]) uploadedIds.add(id);
    const { result } = renderHook(() => useLayerMergeActions(makePorts(compositor)));

    // 1. Undo + divergent edit discards Merge down from Redo; source layers stay live.
    result.current.mergeDown();
    useEditorStore.getState().undo();
    useEditorStore.getState().setLayerName(upperId!, 'Diverged');
    expect(uploadedIds.has(middleId!)).toBe(true);
    expect(uploadedIds.has(upperId!)).toBe(true);
    expect(disposedIds).not.toContain(middleId);
    expect(disposedIds).not.toContain(upperId);

    // 2. Undo -> Redo -> bottom eviction frees the two merged sources while keeping base and merged live.
    useEditorStore.setState({ history: createHistoryState(2) });
    result.current.mergeDown();
    const mergedId = useEditorStore.getState().activeLayerId!;
    useEditorStore.getState().undo();
    expect(uploadedIds.has(middleId!)).toBe(true);
    expect(uploadedIds.has(upperId!)).toBe(true);
    useEditorStore.getState().redo();
    expect(uploadedIds.has(middleId!)).toBe(true);
    expect(uploadedIds.has(upperId!)).toBe(true);

    useEditorStore.getState().setLayerName(mergedId, 'Rename 1');
    expect(uploadedIds.has(middleId!)).toBe(true);
    expect(uploadedIds.has(upperId!)).toBe(true);

    useEditorStore.getState().setLayerName(mergedId, 'Rename 2');
    expect(uploadedIds.has(middleId!)).toBe(false);
    expect(uploadedIds.has(upperId!)).toBe(false);
    expect(uploadedIds.has(baseId!)).toBe(true);
    expect(uploadedIds.has(mergedId)).toBe(true);

    // 3. Merging again and clearing applied history also frees the retired source layers.
    result.current.mergeDown();
    const finalMergedId = useEditorStore.getState().activeLayerId!;
    expect(uploadedIds.has(baseId!)).toBe(true);
    expect(uploadedIds.has(mergedId)).toBe(true);

    useEditorStore.getState().clearHistory();
    expect(uploadedIds.has(baseId!)).toBe(false);
    expect(uploadedIds.has(mergedId)).toBe(false);
    expect(uploadedIds.has(finalMergedId)).toBe(true);
  });
});
