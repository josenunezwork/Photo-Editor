/**
 * Regression coverage for the IMP47-found data-loss defect: a quad
 * (perspective/skew) drag published per-frame previews through
 * `previewDocument`, then committed with the DRAG-START document as
 * `commitDocumentChange`'s expected predecessor. `pushCompletedCommand`'s
 * predecessor fence ("A same-id/revision replacement is still a different
 * editor state") saw `state.document !== before` and silently dropped the
 * command — the warped preview stayed live with NO history entry, so Undo
 * could not revert it. Rotation and Move-layer drags shared the exact call
 * shape.
 *
 * The fix (`useCanvasInteraction.ts` `claimDragPreviewForCommit`) claims the
 * exact final preview object, then republishes the drag-start document as the
 * live predecessor immediately before the commit. These tests pin the store
 * half of that contract: the fence still
 * drops the stale-predecessor pattern, and the republish-then-commit pattern
 * lands exactly one history entry whose Undo restores the drag-start document
 * byte-identically (the exact object, quad and all).
 */
import { beforeEach, describe, expect, it } from 'vitest';

import { updateLayer } from '@/model/Document';
import { useEditorStore } from './editorStore';

const QUAD_MID = [
  { x: 14, y: 6 },
  { x: 100, y: 0 },
  { x: 100, y: 50 },
  { x: 0, y: 50 },
] as const;

const QUAD_FINAL = [
  { x: 26, y: 10 },
  { x: 100, y: 0 },
  { x: 100, y: 50 },
  { x: 0, y: 50 },
] as const;

function openDragStartDocument() {
  useEditorStore.getState().newDocument(100, 50, 'transparent');
  const before = useEditorStore.getState().document;
  const layerId = before?.activeLayerId;
  if (!before || !layerId) throw new Error('Expected a document with an active layer');
  return { before, layerId };
}

describe('preview-publishing drag commits and the predecessor fence', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
  });

  it('still drops a commit whose expected predecessor went stale behind preview publishes (the fence itself)', () => {
    const { before, layerId } = openDragStartDocument();
    const preview = updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_MID] } }));
    useEditorStore.getState().previewDocument(preview);

    // The pre-fix call shape: drag-start `before` while the preview is live.
    const after = updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_FINAL] } }));
    const witness = useEditorStore.getState().commitDocumentChange('Perspective transform', before, after);

    expect(witness).toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('republish-then-commit lands exactly one entry and Undo restores the drag-start document byte-identically', () => {
    const { before, layerId } = openDragStartDocument();

    // Per-pointermove quad previews, each derived from the drag-start document.
    useEditorStore.getState().previewDocument(
      updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_MID] } })),
    );
    useEditorStore.getState().previewDocument(
      updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_FINAL] } })),
    );

    // Pointerup: republish the drag-start document as the live predecessor,
    // then commit the final quad computed from drag-start state.
    useEditorStore.getState().previewDocument(before);
    const after = updateLayer(before, layerId, (layer) => ({ ...layer, quad: { corners: [...QUAD_FINAL] } }));
    const witness = useEditorStore.getState().commitDocumentChange('Perspective transform', before, after);

    expect(witness).not.toBeNull();
    const committed = useEditorStore.getState();
    expect(committed.history.undoStack).toHaveLength(1);
    expect(committed.history.undoStack[0]?.label).toBe('Perspective transform');
    const committedLayer = committed.document?.layers.find((layer) => layer.id === layerId);
    expect(committedLayer?.quad?.corners).toEqual(QUAD_FINAL);

    useEditorStore.getState().undo();
    const undone = useEditorStore.getState();
    expect(undone.history.undoStack).toHaveLength(0);
    // Byte-identical: Undo publishes the exact drag-start object, so the
    // layer's quad (absent before the drag) is exactly as it started.
    expect(undone.document).toBe(before);
    expect(undone.document?.layers.find((layer) => layer.id === layerId)?.quad).toBeUndefined();

    useEditorStore.getState().redo();
    const redone = useEditorStore.getState();
    expect(redone.history.undoStack).toHaveLength(1);
    expect(redone.document?.layers.find((layer) => layer.id === layerId)?.quad?.corners).toEqual(QUAD_FINAL);
  });

  it('serves the Move-layer call shape: commit(before, lastPreview) after republishing the drag start', () => {
    const { before, layerId } = openDragStartDocument();

    // Move previews offset the layer per frame; the last one is the commit's `after`.
    const lastPreview = updateLayer(before, layerId, (layer) => ({ ...layer, offset: { x: 12, y: -4 } }));
    useEditorStore.getState().previewDocument(lastPreview);

    useEditorStore.getState().previewDocument(before);
    const witness = useEditorStore.getState().commitDocumentChange('Move layer', before, lastPreview);

    expect(witness).not.toBeNull();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack[0]?.label).toBe('Move layer');
    expect(useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.offset)
      .toEqual({ x: 12, y: -4 });

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document).toBe(before);
  });

  it('does not let a drag-start snapshot replace a newer same-document revision', () => {
    const { before, layerId } = openDragStartDocument();
    const concurrentAfter = updateLayer(before, layerId, (layer) => ({
      ...layer,
      opacity: 0.42,
    }));

    const witness = useEditorStore
      .getState()
      .commitDocumentChange('Concurrent layer edit', before, concurrentAfter);
    expect(witness).not.toBeNull();

    const live = useEditorStore.getState().document;
    expect(live?.id).toBe(before.id);
    expect(live?.revision).toBeGreaterThan(before.revision);

    // This is the state a transform's republish guard must preserve. Matching
    // only the document id would resurrect `before`, discard the concurrent
    // commit, and let the stale drag land on top of it.
    expect(
      live &&
        live.id === before.id &&
        live.revision === before.revision,
    ).toBe(false);
    expect(
      useEditorStore.getState().document?.layers.find((layer) => layer.id === layerId)?.opacity,
    ).toBe(0.42);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
  });
});
