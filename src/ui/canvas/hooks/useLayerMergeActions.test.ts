// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument, type Document as EditorDocument } from '@/model/Document';
import type { RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { useLayerMergeActions, type LayerMergeActionsPorts } from './useLayerMergeActions';

/**
 * Reaching these refusals through the coordinator meant mounting CanvasView
 * against a WebGL2 compositor, so they were only ever read. As a hook with
 * ports the merge family's two fail-closed branches — no selection, no engine —
 * are directly addressable (ADR 0068 §4.5).
 */
function ports(overrides: Partial<LayerMergeActionsPorts> = {}): LayerMergeActionsPorts {
  return {
    commitCompletedDocumentResourceCommand: vi.fn(() => null),
    commitCropRef: { current: null },
    compositorRef: { current: null },
    deferHeavyWork: vi.fn(async () => {}),
    showToast: vi.fn(),
    ...overrides,
  };
}

afterEach(() => {
  useEditorStore.setState({ document: null });
});

describe('useLayerMergeActions', () => {
  it('refuses a crop with no selection, and never reaches the interaction hook s crop commit', () => {
    const commitCrop = vi.fn();
    const showToast = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Crop') });
    const { result } = renderHook(() => useLayerMergeActions(ports({ commitCropRef: { current: commitCrop }, showToast })));

    result.current.cropToSelection();

    expect(showToast).toHaveBeenCalledWith('No active selection to crop.', 'error');
    expect(commitCrop).not.toHaveBeenCalled();
  });

  it('refuses a crop with no document at all, with the same sentence', () => {
    const commitCrop = vi.fn();
    const showToast = vi.fn();
    useEditorStore.setState({ document: null });
    const { result } = renderHook(() => useLayerMergeActions(ports({ commitCropRef: { current: commitCrop }, showToast })));

    result.current.cropToSelection();

    expect(showToast).toHaveBeenCalledWith('No active selection to crop.', 'error');
    expect(commitCrop).not.toHaveBeenCalled();
  });

  it('hands the selection s exact bounds to the crop commit, and says nothing', () => {
    const commitCrop = vi.fn();
    const showToast = vi.fn();
    const document = createBlankDocument(64, 48, 'Crop');
    const bounds: RectShape = { x: 4, y: 6, w: 20, h: 10 };
    useEditorStore.setState({
      document: { ...document, selection: { ...(document.selection ?? {}), bounds } } as unknown as EditorDocument,
    });
    const { result } = renderHook(() => useLayerMergeActions(ports({ commitCropRef: { current: commitCrop }, showToast })));

    result.current.cropToSelection();

    expect(commitCrop).toHaveBeenCalledWith({ x: 4, y: 6, w: 20, h: 10 });
    expect(showToast).not.toHaveBeenCalled();
  });

  it('is a silent no-op for flatten, stamp and merge down while the engine is still starting', () => {
    const commitCompletedDocumentResourceCommand = vi.fn(() => null);
    const showToast = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'No engine') });
    const { result } = renderHook(() => useLayerMergeActions(ports({ commitCompletedDocumentResourceCommand, showToast })));

    result.current.flattenImage();
    result.current.stampVisible();
    result.current.mergeDown();

    // No toast: a compositor that has not finished starting is not a user error,
    // and the menu items are disabled in that window anyway.
    expect(showToast).not.toHaveBeenCalled();
    expect(commitCompletedDocumentResourceCommand).not.toHaveBeenCalled();
  });

  it('says why a multi-layer merge is unavailable, and defers no heavy work for it', async () => {
    const deferHeavyWork = vi.fn(async () => {});
    const showToast = vi.fn();
    const compositorRef: { current: Compositor | null } = { current: { invalidate: vi.fn() } as unknown as Compositor };
    // A blank document has one layer, so no merge set can be assembled.
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Merge'), selectedLayerIds: [] });
    const { result } = renderHook(() => useLayerMergeActions(ports({ compositorRef, deferHeavyWork, showToast })));

    await result.current.runMultiLayerMerge('exposure-fusion');

    expect(deferHeavyWork).not.toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledWith(expect.any(String), 'error');
  });

  it('starts no multi-layer merge at all while the engine is still starting', async () => {
    const deferHeavyWork = vi.fn(async () => {});
    const showToast = vi.fn();
    useEditorStore.setState({ document: createBlankDocument(16, 8, 'Merge') });
    const { result } = renderHook(() => useLayerMergeActions(ports({ deferHeavyWork, showToast })));

    await result.current.runMultiLayerMerge('exposure-fusion');

    expect(deferHeavyWork).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });
});
