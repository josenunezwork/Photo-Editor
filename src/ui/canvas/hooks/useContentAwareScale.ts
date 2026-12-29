import { useCallback, type MutableRefObject } from 'react';
import { showMemoryLimit } from '@/ui/canvas/memoryLimitToast';
import { publishUnevenMove } from '@/lib/document/canvasPointMoves';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { aiMadeIn } from '@/lib/layer/aiMade';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import type { CarveImage } from '@/lib/seamCarving';
import { scaleGuides } from '@/lib/shell/guides';
import { replaceLayers } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { commandPublishedForDocument, commandPublishedForWitness, useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import type { SizeRequest } from '@/ui/canvas/CanvasActionsContext';
import { contentAwareScaleAlreadyRunningMessage, contentAwareScaleBusyLabel, contentAwareScaleCancelledMessage, contentAwareScaleDocumentChangedMessage, contentAwareScalePublicationFailedMessage, contentAwareScaleStaleMessage, contentAwareScaleSuccessMessage } from '@/ui/canvas/contentAwareScaleCopy';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { geometryEditCanvasLimitMessage } from '@/ui/canvas/geometryEditCopy';
import { contentAwareScaleCommitMatches, contentAwareScaleWorkIsCurrent } from '@/ui/canvas/pixelOps/contentAwareScalePublication';
import type { WholeLayerRunPorts } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';
import type { LayerMergeActionsPorts } from './useLayerMergeActions';

interface ContentAwareScalePorts extends Pick<LayerMergeActionsPorts, 'commitCompletedDocumentResourceCommand'>,
  Pick<WholeLayerRunPorts, 'compositorRef' | 'deferHeavyWork' | 'deferHeavyWorkRef' | 'setBusyLabel' | 'setCancellableBusyWork' | 'showToast'> {
  readonly cancelContentAwareScale: (controller: AbortController) => void;
  /** The one slot for a job that can be cancelled. The fills, Escape and a closing editor use it too, so it stays in CanvasView. */
  readonly contentAwareScaleOperationRef: MutableRefObject<AbortController | null>;
  readonly sourceDocumentEditIsActive: () => boolean;
  readonly wholeLayerWorkerHostRef: { readonly current: { readonly busy: boolean } | null };
}

/** Content-Aware Scale: carves the photo to the size asked for in one cancellable job and one History entry. */
export function useContentAwareScale({
  cancelContentAwareScale, commitCompletedDocumentResourceCommand, compositorRef, contentAwareScaleOperationRef, deferHeavyWork, deferHeavyWorkRef,
  setBusyLabel, setCancellableBusyWork, showToast, sourceDocumentEditIsActive, wholeLayerWorkerHostRef,
}: ContentAwareScalePorts) {
  const contentAwareScale = useCallback(
    ({ width, height }: SizeRequest) => {
      const compositor = compositorRef.current;
      const initial = useEditorStore.getState();
      const currentDocument = initial.document;
      const resourceBridge = initial.resourceBridge;
      const documentReplacementEpoch = initial.documentReplacementEpoch;
      const safeWidth = Math.max(1, Math.round(width));
      const safeHeight = Math.max(1, Math.round(height));

      if (!compositor || !currentDocument) {
        return;
      }

      if (safeWidth === currentDocument.width && safeHeight === currentDocument.height) {
        return;
      }

      if (safeWidth > compositor.caps.maxTextureSize || safeHeight > compositor.caps.maxTextureSize) {
        showToast(geometryEditCanvasLimitMessage(compositor.caps.maxTextureSize), 'error');
        return;
      }

      // The carved result replaces every layer with one raster at the target
      // size; that pure after-model is built — and byte admission decided —
      // before any readback, carve work, or upload happens.
      const layer = createRasterLayer({ name: 'Background', width: safeWidth, height: safeHeight, aiMade: aiMadeIn(currentDocument) });
      const after = {
        ...replaceLayers({ ...currentDocument, selection: null }, [layer], layer.id),
        width: safeWidth,
        height: safeHeight,
        guides: scaleGuides(
          currentDocument.guides,
          { width: currentDocument.width, height: currentDocument.height },
          { width: safeWidth, height: safeHeight },
        ),
      };
      // History retains the final byte buffer for redo in addition to the new
      // document-owned texture. Reserve it before the first readback or GPU allocation.
      const finalOutputBytes = safeWidth * safeHeight * 4;
      const admission = admitPredictedDocumentByteGrowth({
        beforeDocument: currentDocument,
        predictedAfterRetainedBytes: estimateDocumentRetainedBytes(after),
        historyBytes: initial.history.estimatedMemoryBytes,
        additionalCommandHistoryBytes: finalOutputBytes,
      });

      if (!admission.admitted) {
        showMemoryLimit(showToast, admission.refusal);
        return;
      }

      if (contentAwareScaleOperationRef.current || wholeLayerWorkerHostRef.current?.busy || deferHeavyWorkRef.current.size > 0) {
        showToast(contentAwareScaleAlreadyRunningMessage, 'info');
        return;
      }

      // Mint ownership before the two-frame defer: Cancel must be able to win
      // before readback, and no second operation may pass the overlap fence.
      const controller = new AbortController();
      contentAwareScaleOperationRef.current = controller;
      const busyEntry = {
        firstFrame: null as number | null,
        label: contentAwareScaleBusyLabel,
        reject: () => { controller.abort(); },
        resolve: () => { /* settled by the operation's own control flow */ },
        secondFrame: null as number | null,
        settled: false,
        timer: null as number | null,
      };
      deferHeavyWorkRef.current.add(busyEntry);
      setBusyLabel(contentAwareScaleBusyLabel);
      setCancellableBusyWork({
        cancel: () => cancelContentAwareScale(controller),
        label: contentAwareScaleBusyLabel,
        owner: controller,
      });

      const workSnapshot = { compositor, document: currentDocument, documentReplacementEpoch, resourceBridge };
      const workIsCurrent = (): boolean => {
        const live = useEditorStore.getState();
        return contentAwareScaleWorkIsCurrent(workSnapshot, {
          compositor: compositorRef.current,
          document: live.document,
          documentReplacementEpoch: live.documentReplacementEpoch,
          resourceBridge: live.resourceBridge,
          compositorHealthy: !compositor.isContextLost(),
          rasterEditActive: sourceDocumentEditIsActive(),
        });
      };

      return (async () => {
        let publishedWitness: DocumentCommitWitness | null = null;
        try {
          let source: CarveImage | null = null;
          let sourceResourceWitness: ReturnType<typeof compositor.captureDocumentResourceWitness> = null;
          await deferHeavyWork(contentAwareScaleBusyLabel, () => {
            useEditorStore.getState().assertDocumentMutationAuthority();
            if (controller.signal.aborted || !workIsCurrent()) return;
            compositor.invalidate();
            const composite = readPixelOnlyDocumentOutput(
              'editor-composite-readback',
              currentDocument,
              (target) => compositor.readCompositePixelsSrgb(target),
            );
            // Own an independent source buffer before the cooperative iterator yields.
            source = { width: composite.width, height: composite.height, data: new Uint8ClampedArray(composite.data.buffer.slice(0)) };
            sourceResourceWitness = compositor.captureDocumentResourceWitness(currentDocument);
          });

          if (controller.signal.aborted) {
            showToast(contentAwareScaleCancelledMessage, 'info');
            return;
          }
          if (!source || !sourceResourceWitness || !workIsCurrent()) {
            showToast(contentAwareScaleDocumentChangedMessage, 'info');
            return;
          }

          const { contentAwareScaleWorkSteps, drainCooperatively } = await import('@/ui/canvas/pixelOps/contentAwareScaleCooperative');
          const finalImage = await drainCooperatively(
            contentAwareScaleWorkSteps(source, safeWidth, safeHeight),
            controller.signal,
            () => workIsCurrent() && compositor.documentResourceWitnessMatches(sourceResourceWitness!),
          );
          if (!finalImage) {
            showToast(controller.signal.aborted ? contentAwareScaleCancelledMessage : contentAwareScaleStaleMessage, 'info');
            return;
          }

          // No await below this final fence: resource drift, a replacement epoch
          // (including A→B→A), or a subscriber cannot publish stale pixels.
          useEditorStore.getState().assertDocumentMutationAuthority();
          if (controller.signal.aborted || !workIsCurrent() || !compositor.documentResourceWitnessMatches(sourceResourceWitness)) {
            showToast(controller.signal.aborted ? contentAwareScaleCancelledMessage : contentAwareScaleStaleMessage, 'info');
            return;
          }
          const pixels = new Uint8Array(finalImage.data.buffer, finalImage.data.byteOffset, finalImage.data.byteLength);
          compositor.uploadPixelsToLayer(layer.id, safeWidth, safeHeight, pixels);
          const witness = publishUnevenMove({ w: safeWidth, h: safeHeight }, () => commitCompletedDocumentResourceCommand(
            contentAwareScaleBusyLabel,
            currentDocument,
            after,
            () => compositorRef.current?.uploadPixelsToLayer(layer.id, safeWidth, safeHeight, pixels),
            () => compositorRef.current?.invalidate(),
            undefined,
            pixels.byteLength,
            { fitViewportOnSizeChange: true },
          ));
          if (!witness) {
            compositor.disposeLayerResource(layer.id);
            showToast(pixelFailureReason(contentAwareScalePublicationFailedMessage), 'error');
            return;
          }
          publishedWitness = witness;
          const published = useEditorStore.getState();
          const topUndoCommand = published.history.undoStack[published.history.undoStack.length - 1];
          const publishedCommand = commandPublishedForDocument(published.document);
          const witnessedCommand = commandPublishedForWitness(witness);
          if (!contentAwareScaleCommitMatches(witness, after, published.document, publishedCommand, witnessedCommand, topUndoCommand)) {
            const liveDocumentOwnsLayer = published.document?.layers.some((entry) => entry.id === layer.id) === true;
            const historyOwnsLayer = witnessedCommand !== null && (
              published.history.undoStack.includes(witnessedCommand)
              || published.history.redoStack.includes(witnessedCommand)
            );
            if (!(liveDocumentOwnsLayer || historyOwnsLayer)) {
              compositor.disposeLayerResource(layer.id);
            }
            showToast(pixelFailureReason(contentAwareScalePublicationFailedMessage), 'error');
            return;
          }
          try {
            showDocumentEditSuccess(showToast, contentAwareScaleSuccessMessage(safeWidth, safeHeight), witness);
          } catch {
            // Publication already owns the resource; a toast subscriber cannot undo it.
          }
        } catch {
          // A store subscriber can throw after History has already adopted the
          // command. That resource is no longer provisional; reclaiming it
          // here would corrupt the published redo path.
          const state = useEditorStore.getState();
          const liveDocumentOwnsLayer = state.document?.layers.some((entry) => entry.id === layer.id) === true;
          const witnessedCommand = commandPublishedForWitness(publishedWitness);
          const historyOwnsLayer = witnessedCommand !== null && (
            state.history.undoStack.includes(witnessedCommand)
            || state.history.redoStack.includes(witnessedCommand)
          );
          if (!(liveDocumentOwnsLayer || historyOwnsLayer)) {
            try { compositor.disposeLayerResource(layer.id); } catch { /* Exact absence is not required before publication. */ }
          }
          showToast(pixelFailureReason(contentAwareScalePublicationFailedMessage), 'error');
        } finally {
          if (contentAwareScaleOperationRef.current === controller) {
            contentAwareScaleOperationRef.current = null;
            busyEntry.settled = true;
            deferHeavyWorkRef.current.delete(busyEntry);
            const remaining = Array.from(deferHeavyWorkRef.current);
            setBusyLabel(remaining[remaining.length - 1]?.label ?? null);
            setCancellableBusyWork((current) => current?.owner === controller ? null : current);
          }
        }
      })();
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- The refs and setters among the ports are CanvasView's own, the same for the whole mount; this is the list as it stood there.
    [cancelContentAwareScale, commitCompletedDocumentResourceCommand, deferHeavyWork, setCancellableBusyWork, showToast, sourceDocumentEditIsActive],
  );

  return contentAwareScale;
}
