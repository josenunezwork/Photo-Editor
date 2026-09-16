/**
 * The layer-stack merge family: the five actions that collapse what is on the
 * canvas into fewer layers — crop to selection, flatten, stamp visible, merge
 * down, and the multi-layer Exposure Fusion / Focus Stacking merge.
 *
 * Extracted from `CanvasView.tsx` on 2026-09-16 under ADR 0068 §4 (SHAPE2 lane
 * A) with every body unchanged. It reads five identifiers from the
 * coordinator's closure and they all arrive through `LayerMergeActionsPorts`;
 * this module must never import `CanvasView.tsx` — a leaf that imports its
 * coordinator boots into a TDZ (SHAPE1's lesson).
 *
 * The one edit inside a moved body is its `useCallback` dependency array:
 * `react-hooks/exhaustive-deps` treated `compositorRef` as stable while it was
 * a `useRef` in the same component, and treats it as an ordinary value now that
 * it is a port (the IMP61D deviation pattern). `commitCropRef` was already
 * named in `cropToSelection`'s array for exactly that reason — it has always
 * arrived from `useCanvasInteractionState`, never from this closure.
 *
 * `commitCropRef` itself is declared and assigned in
 * `hooks/useCanvasInteraction.ts` (`manualDocumentGeometryHistory.test.ts` pins
 * the assignment there); `CanvasView` destructures it and passes it here.
 */
import { useCallback, type MutableRefObject } from 'react';

import type { Compositor } from '@/engine/Compositor';
import { MAX_RGBA8_BUFFER_BYTES, formatBytes } from '@/lib/dimensions';
import { MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES, estimateMultiLayerMergeBytes, multiLayerMergeActionMeta, multiLayerMergeSummary, type MultiLayerMergeKind } from '@/lib/multiLayerMerge';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { countNoun, dimensionText } from '@/lib/shell/copyFormat';
import { stampVisibleSummary } from '@/lib/stampVisible';
import { replaceLayers, type Document as EditorDocument } from '@/model/Document';
import { createRasterLayer, findLayerById } from '@/model/Layer';
import type { RectShape } from '@/model/Selection';
import { normalizeLayerOperationIds, useEditorStore, type CompletedDocumentResourceCommandOptions, type DocumentCommitWitness } from '@/state/editorStore';
import type { ToastAction, ToastTone } from '@/ui/canvas/CanvasActionsContext';

/** Everything the moved bodies read from `CanvasView`'s closure. */
export interface LayerMergeActionsPorts {
  /** Declared and assigned in `useCanvasInteraction`; the crop commit is that hook's. */
  readonly commitCropRef: MutableRefObject<((rect: RectShape) => void) | null>;
  readonly commitCompletedDocumentResourceCommand: (
    label: string,
    before: EditorDocument,
    after: EditorDocument,
    redo: () => void,
    undo: () => void,
    backupIds?: string[],
    memoryBytes?: number,
    options?: CompletedDocumentResourceCommandOptions,
  ) => DocumentCommitWitness | null;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly deferHeavyWork: (label: string, work: () => void) => Promise<void>;
  readonly showToast: (message: string, tone?: ToastTone, action?: ToastAction) => void;
}

export interface LayerMergeActions {
  readonly cropToSelection: () => void;
  readonly flattenImage: () => void;
  readonly stampVisible: () => void;
  readonly mergeDown: () => void;
  readonly runMultiLayerMerge: (kind: MultiLayerMergeKind) => Promise<void>;
}

export function useLayerMergeActions(ports: LayerMergeActionsPorts): LayerMergeActions {
  const {
    commitCompletedDocumentResourceCommand,
    commitCropRef,
    compositorRef,
    deferHeavyWork,
    showToast,
  } = ports;

  const cropToSelection = useCallback(() => {
    const currentDocument = useEditorStore.getState().document;
    const bounds = currentDocument?.selection?.bounds;

    if (!currentDocument || !bounds) {
      showToast('No active selection to crop.', 'error');
      return;
    }

    commitCropRef.current?.({ x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h });
  }, [commitCropRef, showToast]);

  const flattenImage = useCallback(() => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    compositor.invalidate();
    const pixels = readPixelOnlyDocumentOutput('flatten', currentDocument, (target) => compositor.readCompositePixelsSrgb(target));
    const layer = createRasterLayer({
      name: 'Background',
      width: currentDocument.width,
      height: currentDocument.height,
    });
    compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);
    const after = replaceLayers({ ...currentDocument, selection: null }, [layer], layer.id);

    commitCompletedDocumentResourceCommand(
      'Flatten image',
      currentDocument,
      after,
      () => compositorRef.current?.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data),
      () => compositorRef.current?.invalidate(),
      undefined,
      pixels.data.byteLength,
    );
    showToast('Image flattened', 'success');
  }, [commitCompletedDocumentResourceCommand, compositorRef, showToast]);

  const stampVisible = useCallback(() => {
    const compositor = compositorRef.current;
    const currentDocument = useEditorStore.getState().document;

    if (!compositor || !currentDocument) {
      return;
    }

    const summary = stampVisibleSummary(currentDocument);

    if (!summary) {
      showToast('Show at least one layer before stamping visible.', 'error');
      return;
    }

    compositor.invalidate();
    const pixels = readPixelOnlyDocumentOutput(
      'flatten',
      currentDocument,
      (target) => compositor.readCompositePixelsSrgb(target),
    );
    const layer = createRasterLayer({
      name: summary.layerName,
      width: currentDocument.width,
      height: currentDocument.height,
    });
    compositor.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data);

    const afterLayers = [...currentDocument.layers];
    afterLayers.splice(summary.insertIndex, 0, layer);
    const after = replaceLayers(currentDocument, afterLayers, layer.id);

    commitCompletedDocumentResourceCommand(
      'Stamp visible',
      currentDocument,
      after,
      () => compositorRef.current?.uploadPixelsToLayer(layer.id, pixels.width, pixels.height, pixels.data),
      () => compositorRef.current?.invalidate(),
      undefined,
      pixels.data.byteLength,
    );
    showToast('Stamped visible composite', 'success');
  }, [commitCompletedDocumentResourceCommand, compositorRef, showToast]);

  const mergeDown = useCallback(() => {
    const compositor = compositorRef.current;
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;

    if (!compositor || !currentDocument?.activeLayerId) {
      return;
    }

    const activeIndex = currentDocument.layers.findIndex((layer) => layer.id === currentDocument.activeLayerId);
    const active = currentDocument.layers[activeIndex] ?? null;
    const lowerIndex = active
      ? currentDocument.layers
          .slice(0, activeIndex)
          .map((layer, index) => ({ layer, index }))
          .reverse()
          .find((entry) => entry.layer.parentId === active.parentId)?.index ?? -1
      : -1;
    const lower = lowerIndex >= 0 ? currentDocument.layers[lowerIndex] ?? null : null;

    if (!active || !lower || active.type === 'group' || lower.type === 'group') {
      showToast('Merge Down is available for raster or adjustment layers above a non-group layer.', 'error');
      return;
    }

    compositor.invalidate();
    const previewDocument = {
      ...currentDocument,
      layers: [lower, active],
      activeLayerId: active.id,
      selection: null,
      revision: currentDocument.revision + 1000003,
    };
    const pixels = readPixelOnlyDocumentOutput(
      'flatten',
      previewDocument,
      (target) => compositor.readCompositePixelsSrgb(target),
    );
    const mergedLayer = createRasterLayer({
      name: lower.name + ' merged',
      width: currentDocument.width,
      height: currentDocument.height,
      parentId: lower.parentId,
    });
    compositor.uploadPixelsToLayer(mergedLayer.id, pixels.width, pixels.height, pixels.data);

    const afterLayers = currentDocument.layers.filter((_, index) => index !== lowerIndex && index !== activeIndex);
    afterLayers.splice(lowerIndex, 0, mergedLayer);
    const after = replaceLayers(currentDocument, afterLayers, mergedLayer.id);
    const selectedLayerIdsAfter = [
      ...currentState.selectedLayerIds.filter((layerId) => layerId !== active.id && layerId !== lower.id),
      mergedLayer.id,
    ];

    commitCompletedDocumentResourceCommand(
      'Merge down',
      currentDocument,
      after,
      () => compositorRef.current?.uploadPixelsToLayer(mergedLayer.id, pixels.width, pixels.height, pixels.data),
      () => compositorRef.current?.invalidate(),
      undefined,
      pixels.data.byteLength,
      { selectedLayerIdsAfter },
    );
    showToast('Merged layer down', 'success');
  }, [commitCompletedDocumentResourceCommand, compositorRef, showToast]);

  /**
   * Exposure Fusion / Focus Stacking over the multi-select set (GIMP_ALGORITHMS.md §8).
   *
   * The two merges differ only in how they weight their inputs, so they share this whole
   * callback: normalize the selection, read every input layer *rendered alone in document
   * space* (so offsets, rotations, masks, and effect stacks are already baked in and every
   * frame is document-sized), run the shared Laplacian-pyramid blend, and commit one new
   * raster layer above the topmost input. Source layers are never mutated or reordered.
   *
   * The pyramid algorithms are dynamically imported here on purpose: `src/lib` is reachable
   * from `CanvasView`, which is on the eager entry path, so a static import would pull
   * hundreds of lines of float-pyramid code into the hub's cold boot for a command most
   * sessions never run. `scripts/check-bundle-budget.ts` enforces that.
   */
  const runMultiLayerMerge = useCallback(async (kind: MultiLayerMergeKind): Promise<void> => {
    const compositor = compositorRef.current;
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;

    if (!compositor || !currentDocument) {
      return;
    }

    const normalizedIds = normalizeLayerOperationIds(currentDocument, currentState.selectedLayerIds, 'property');
    const summary = multiLayerMergeSummary(currentDocument, normalizedIds, kind);

    if (!summary) {
      showToast(
        multiLayerMergeActionMeta(currentDocument, normalizedIds, kind).disabledReason
          ?? 'Select 2 to 8 visible raster layers to merge.',
        'error',
      );
      return;
    }

    // Two fences, because the input count alone does not bound memory: every input is a
    // document-sized RGBA readback and they are all resident at once, on top of the float
    // pyramids. Refuse politely rather than letting the allocation take the tab down —
    // there is no mid-flight cancel to escape a merge that was started too big.
    const inputBytes = summary.layerIds.length * currentDocument.width * currentDocument.height * 4;
    const workingSetBytes = estimateMultiLayerMergeBytes(
      summary.layerIds.length,
      currentDocument.width,
      currentDocument.height,
    );

    if (inputBytes > MAX_RGBA8_BUFFER_BYTES || workingSetBytes > MULTI_LAYER_MERGE_MAX_WORKING_SET_BYTES) {
      showToast(
        'Merging ' + countNoun(summary.layerIds.length, 'layer') + ' at '
        + dimensionText(currentDocument.width, currentDocument.height)
        + ' needs about ' + formatBytes(workingSetBytes)
        + ' of memory. Select fewer layers or scale the image down.',
        'error',
      );
      return;
    }

    const merge = kind === 'exposure-fusion'
      ? (await import('@/lib/pixelOps/exposureFusion')).fuseExposures
      : (await import('@/lib/pixelOps/focusStack')).focusStack;

    try {
      await deferHeavyWork(summary.busyLabel, () => {
        const liveDocument = useEditorStore.getState().document;

        // The dynamic import above yielded to the event loop; anything could have
        // happened to the document while it resolved.
        if (!liveDocument || liveDocument.id !== currentDocument.id || liveDocument.revision !== currentDocument.revision) {
          showToast('The document changed before the merge could start.', 'error');
          return;
        }

        compositor.invalidate();

        const inputs = summary.layerIds.map((layerId, index) => {
          const layer = findLayerById(currentDocument.layers, layerId);

          if (!layer) {
            throw new Error('A selected merge input disappeared.');
          }

          const isolated: EditorDocument = {
            ...currentDocument,
            // Clipping against a base that is not in the synthetic document is dangling
            // metadata, and the selection must not crop what the merge reads.
            layers: [{ ...layer, clipToBelow: false }],
            activeLayerId: layer.id,
            selection: null,
            // Distinct per input: the compositor caches by document id + revision.
            revision: currentDocument.revision + 1000003 + index,
          };
          const readback = readPixelOnlyDocumentOutput(
            'flatten',
            isolated,
            (target) => compositor.readCompositePixelsSrgb(target),
          );

          return {
            width: readback.width,
            height: readback.height,
            data: new Uint8ClampedArray(readback.data.buffer, readback.data.byteOffset, readback.data.length),
          };
        });

        const output = merge(inputs);
        const outputPixels = new Uint8Array(output.data.buffer, output.data.byteOffset, output.data.length);
        const mergedLayer = createRasterLayer({
          name: summary.layerName,
          width: output.width,
          height: output.height,
          parentId: summary.parentId,
        });
        compositor.uploadPixelsToLayer(mergedLayer.id, output.width, output.height, outputPixels);

        const afterLayers = [...currentDocument.layers];
        afterLayers.splice(summary.insertIndex, 0, mergedLayer);
        const after = replaceLayers(currentDocument, afterLayers, mergedLayer.id);

        commitCompletedDocumentResourceCommand(
          summary.historyLabel,
          currentDocument,
          after,
          () => compositorRef.current?.uploadPixelsToLayer(mergedLayer.id, output.width, output.height, outputPixels),
          () => compositorRef.current?.invalidate(),
          undefined,
          outputPixels.byteLength,
          { selectedLayerIdsAfter: [mergedLayer.id] },
        );
        showToast(
          summary.historyLabel + ' of ' + countNoun(summary.layerIds.length, 'layer'),
          'success',
        );
      });
    } catch (error) {
      showToast(error instanceof Error ? error.message : 'The merge could not be completed.', 'error');
    }
  }, [commitCompletedDocumentResourceCommand, compositorRef, deferHeavyWork, showToast]);

  return { cropToSelection, flattenImage, mergeDown, runMultiLayerMerge, stampVisible };
}
