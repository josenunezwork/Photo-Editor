// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

function createMockCompositor() {
  const uploadedIds = new Set<string>();
  const disposedIds: string[] = [];
  const compositor = {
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
});
