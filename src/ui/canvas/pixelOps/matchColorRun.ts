import type { WholeLayerRunPorts } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';
import { type Layer, createId } from '@/model/Layer';
import { useEditorStore, type DocumentCommitWitness, commandPublishedForDocument } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { type CanvasActionOutcome } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import { fullLayerHistoryBytes } from '@/ui/canvas/pixelOps/regionTileHistory';
import { commitWholeLayerPixelOpTransaction, WholeLayerPixelOpIntegrityError, wholeLayerPixelOpPublicationIsExact } from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';
import { type StagedWholeLayerReadback, stageWholeLayerReadbackForWorker } from '@/ui/canvas/pixelOps/wholeLayerReadbackStaging';

export interface MatchColorRun extends WholeLayerRunPorts {
  readonly referenceLayer: Layer;
}

/** The admitted part of `matchColorToBelow`: two readbacks, worker round trip and checked write-back. */
export async function executeMatchColor({
  workerHost, currentDocument, layer, strokeRef, healStrokeRef, cloneRef, liquifyRef,
  options, label, deferHeavyWorkRef, setBusyLabel, setCancellableBusyWork, deferHeavyWork, assertCanvasMutationActive,
  activeRasterLayer, referenceLayer, compositorRef, compositor, resourceBridge, showToast, canvasActionNoOp,
  revisionBefore, copyLayerChecked, restoreLayerChecked, commitCompletedResourceCommand, dirtyRef, canvasActionAppliedAtRevision,
}: MatchColorRun): Promise<CanvasActionOutcome> {
  const identity = workerHost.nextIdentity(currentDocument.id, layer.id, currentDocument.revision);
  const hasActiveRasterEditSession = (layerId: string): boolean => strokeRef.current?.layerId === layerId
    || healStrokeRef.current?.layerId === layerId
    || cloneRef.current?.layerId === layerId
    || liquifyRef.current?.layerId === layerId;

  let noOpReason: string | null = null;
  let cancelledBeforeAdmission = false;
  const staged: {
    original: StagedWholeLayerReadback | null;
    targetCopy: Uint8ClampedArray | null;
    refCopy: Uint8ClampedArray | null;
    refWidth: number;
    refHeight: number;
  } = {
    original: null,
    targetCopy: null,
    refCopy: null,
    refWidth: 0,
    refHeight: 0,
  };

  const readbackAbort = new AbortController();
  const abortReadback = () => { readbackAbort.abort(); };
  options?.signal?.addEventListener('abort', abortReadback, { once: true });

  const busyEntry = {
    firstFrame: null as number | null,
    label,
    reject: () => {
      readbackAbort.abort();
      workerHost.cancel('Match color was canceled because the editor view closed.');
    },
    resolve: () => { /* settled by this function's own control flow */ },
    secondFrame: null as number | null,
    settled: false,
    timer: null as number | null,
  };
  deferHeavyWorkRef.current.add(busyEntry);
  setBusyLabel(label);
  setCancellableBusyWork({
    cancel: () => {
      readbackAbort.abort();
      workerHost.cancel('Match color was canceled.');
    },
    label,
    owner: busyEntry,
  });

  try {
    await deferHeavyWork(label, async () => {
      assertCanvasMutationActive(options);
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
      if (workerHost.generation !== identity.generation) {
        cancelledBeforeAdmission = true;
        return;
      }
      const liveState = useEditorStore.getState();
      const liveDocument = liveState.document;
      const liveLayer = activeRasterLayer(liveDocument);
      const liveRef = liveDocument?.layers.find((cand) => cand.id === referenceLayer.id && cand.type === 'raster') ?? null;
      if (compositorRef.current !== compositor
        || liveState.resourceBridge !== resourceBridge
        || liveDocument !== currentDocument
        || liveDocument.revision !== currentDocument.revision
        || !liveLayer
        || liveLayer.id !== layer.id
        || !liveRef
        || hasActiveRasterEditSession(liveLayer.id)
        || hasActiveRasterEditSession(liveRef.id)) {
        noOpReason = PIXEL_EDIT_FAILURE_COPY.changedBeforeStart;
        return;
      }

      assertCanvasMutationActive(options);
      const targetPixels = liveLayer.size.w * liveLayer.size.h > 262_144
        ? await compositor.readLayerPixelsSrgbAsync(liveLayer, readbackAbort.signal)
        : compositor.readLayerPixelsSrgb(liveLayer);
      const refPixels = targetPixels
        ? (liveRef.size.w * liveRef.size.h > 262_144
          ? await compositor.readLayerPixelsSrgbAsync(liveRef, readbackAbort.signal)
          : compositor.readLayerPixelsSrgb(liveRef))
        : null;
      if (!targetPixels || !refPixels) {
        if (readbackAbort.signal.aborted && !options?.signal?.aborted) {
          cancelledBeforeAdmission = true;
          return;
        }
        assertCanvasMutationActive(options);
        noOpReason = pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable);
        return;
      }
      // Both readbacks' own buffers cross to the worker; neither is read here again.
      staged.original = stageWholeLayerReadbackForWorker(targetPixels);
      staged.targetCopy = staged.original.pixels;
      staged.refCopy = stageWholeLayerReadbackForWorker(refPixels).pixels;
      staged.refWidth = refPixels.width;
      staged.refHeight = refPixels.height;
    });

    if (cancelledBeforeAdmission) {
      const reason = 'Match color was canceled.';
      showToast(reason, 'info');
      return canvasActionNoOp(reason, revisionBefore);
    }

    const targetPixels = staged.original;
    const targetCopy = staged.targetCopy;
    const refCopy = staged.refCopy;
    if (noOpReason || !targetPixels || !targetCopy || !refCopy) {
      const reason = noOpReason ?? pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable);
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore);
    }

    const outcome = await workerHost.runMatchColor({
      identity,
      width: targetPixels.width,
      height: targetPixels.height,
      pixels: targetCopy,
      referenceWidth: staged.refWidth,
      referenceHeight: staged.refHeight,
      referencePixels: refCopy,
    }, options?.signal);

    if (outcome.kind !== 'ok') {
      showToast(outcome.reason, outcome.kind === 'cancelled' ? 'info' : 'error');
      return canvasActionNoOp(outcome.reason, revisionBefore);
    }
    if (outcome.width !== targetPixels.width
      || outcome.height !== targetPixels.height
      || outcome.data.byteLength !== targetPixels.byteLength) {
      const reason = pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.failed);
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore);
    }
    const output = new Uint8Array(outcome.data.buffer, outcome.data.byteOffset, outcome.data.byteLength);
    const backupId = createId('match-backup');
    const finalId = createId('match-final');
    const preparedUpload = output.byteLength > 1_048_576
      && await compositor.prepareWholeLayerPixelsAsync(
        backupId,
        finalId,
        targetPixels.width,
        targetPixels.height,
        output,
        readbackAbort.signal,
      );
    let historyOwnsSnapshots = false;

    try {
      assertCanvasMutationActive(options);
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
      const mutationState = useEditorStore.getState();
      const mutationDocument = mutationState.document;
      const mutationLayer = activeRasterLayer(mutationDocument);
      if (workerHost.generation !== identity.generation) {
        const reason = 'Match color was canceled.';
        showToast(reason, 'info');
        return canvasActionNoOp(reason, revisionBefore);
      }
      if (compositorRef.current !== compositor
        || compositor.isContextLost()
        || mutationState.resourceBridge !== resourceBridge
        || mutationDocument !== currentDocument
        || mutationDocument.revision !== currentDocument.revision
        || !mutationLayer
        || mutationLayer.id !== layer.id
        || hasActiveRasterEditSession(mutationLayer.id)) {
        const reason = PIXEL_EDIT_FAILURE_COPY.changedBeforeApply;
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }

      let commitWitness: DocumentCommitWitness;
      try {
        commitWitness = commitWholeLayerPixelOpTransaction({
          backupId,
          finalId,
          layerId: layer.id,
          expectedDocumentId: currentDocument.id,
          expectedRevision: currentDocument.revision + 1,
          original: null,
          expected: { width: targetPixels.width, height: targetPixels.height, data: output },
          copyLayer: (sourceId, targetId) => (
            preparedUpload && sourceId === layer.id && targetId === finalId
              ? compositor.verifyLayerMatchesBackupBitExact(layer.id, finalId)
              : copyLayerChecked(sourceId, targetId)
          ),
          upload: () => compositor.uploadPixelsToLayer(layer.id, targetPixels.width, targetPixels.height, output),
          readback: () => compositor.readLayerPixelsSrgb(layer),
          uploadAndVerify: () => preparedUpload
            ? compositor.installPreparedWholeLayerPixelsChecked(layer.id, finalId, targetPixels.width, targetPixels.height)
            : compositor.uploadAndVerifyPixelsToLayerChecked(layer.id, targetPixels.width, targetPixels.height, output),
          verifyRollback: () => compositor.verifyLayerMatchesBackupBitExact(layer.id, backupId),
          restoreLayer: restoreLayerChecked,
          disposeBackup: resourceBridge.disposeBackup,
          commit: () => {
            const witness = commitCompletedResourceCommand(
              label,
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
              [finalId, backupId],
              fullLayerHistoryBytes(targetPixels.width, targetPixels.height),
              options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined,
            );
            if (witness) historyOwnsSnapshots = true;
            return witness;
          },
        });
      } catch (error) {
        if (error instanceof WholeLayerPixelOpIntegrityError) {
          historyOwnsSnapshots = true;
          throw error;
        }
        const reason = pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.failed);
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }

      const publishedState = useEditorStore.getState();
      const published = publishedState.document;
      const publishedCommand = commandPublishedForDocument(published);
      const publication = {
        witness: commitWitness,
        published,
        publishedCommand,
        topUndoCommand: publishedState.history.undoStack[publishedState.history.undoStack.length - 1],
      };
      if (!wholeLayerPixelOpPublicationIsExact(publication)) {
        const reason = PIXEL_EDIT_FAILURE_COPY.unconfirmed;
        showToast(reason, 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }
      try { options?.onCheckedDocumentSuccessor?.(publication.published); } catch { /* publication is already proven */ }

      dirtyRef.current = true;
      showDocumentEditSuccess(showToast, `Matched color to ${referenceLayer.name}`, commitWitness);
      return canvasActionAppliedAtRevision(label, revisionBefore, commitWitness.revision);
    } finally {
      if (preparedUpload && !historyOwnsSnapshots) {
        try { resourceBridge.disposeBackup(finalId); } catch { /* best-effort cleanup */ }
        try { resourceBridge.disposeBackup(backupId); } catch { /* best-effort cleanup */ }
      }
    }
  } finally {
    options?.signal?.removeEventListener('abort', abortReadback);
    busyEntry.settled = true;
    deferHeavyWorkRef.current.delete(busyEntry);
    const remaining = Array.from(deferHeavyWorkRef.current);
    setBusyLabel(remaining[remaining.length - 1]?.label ?? null);
    setCancellableBusyWork((current) => current?.owner === busyEntry ? null : current);
  }
}
