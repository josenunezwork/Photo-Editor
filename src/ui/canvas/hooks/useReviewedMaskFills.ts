import { useCallback, useEffect } from 'react';
import { createId } from '@/model/Layer';
import { useEditorStore, type DocumentCommitWitness, type DocumentIsolationToken } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import type { AutomationTransientDocumentLease, CanvasActionOutcome } from '@/ui/canvas/CanvasActionsContext';
import { canvasActionAppliedAtRevision, canvasActionNoOp } from '@/ui/canvas/canvasActionOutcomes';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import { fullLayerHistoryBytes } from '@/ui/canvas/lazyCanvasEditing';
import { lendSeenPixels } from '@/ui/canvas/pixelOps/seenPixels';
import { spatialContentAwareFillMutationIsAllowed, selectionFromSpatialContentAwareFillMask, snapshotSpatialContentAwareFillRequest, type SpatialContentAwareFillRequest } from '@/ui/canvas/pixelOps/spatialContentAwareFill';
import type { SpatialOpaqueCoverRequest } from '@/ui/canvas/pixelOps/spatialOpaqueCover';
import type { SpatialRegionalGaussianBlurRequest } from '@/ui/canvas/pixelOps/spatialRegionalGaussianBlur';
import type { WholeLayerRunPorts } from '@/ui/canvas/pixelOps/wholeLayerPixelOpRun';
import type { CanvasInteractionState } from './useCanvasInteractionState';

interface ReviewedMaskFillsPorts extends Pick<WholeLayerRunPorts,
  'activeRasterLayer' | 'commitCompletedResourceCommand' | 'compositorRef' | 'deferHeavyWork' | 'dirtyRef'> {
  /** The exact frozen lease a reviewed mask was made under, read when a fill runs. */
  readonly activeSpatialContentAwareFillLeaseRef: { current: AutomationTransientDocumentLease | null };
  readonly activeSpatialDocumentIsolationRef: { current: { lease: AutomationTransientDocumentLease; token: DocumentIsolationToken } | null };
  /** Whole, because a fill must see a brush, heal, clone or liquify stroke that is still being drawn. */
  readonly canvasInteractionState: CanvasInteractionState;
}

/** The fill, the opaque cover and the blur of a mask that was reviewed first. */
export function useReviewedMaskFills({
  activeRasterLayer, activeSpatialContentAwareFillLeaseRef, activeSpatialDocumentIsolationRef, canvasInteractionState,
  commitCompletedResourceCommand, compositorRef, deferHeavyWork, dirtyRef,
}: ReviewedMaskFillsPorts) {
  const { cloneRef, healStrokeRef, liquifyRef, strokeRef } = canvasInteractionState;
  // Lent from here because the canvas already hands this hook its renderer; Content-Aware Fill reads it on a clear layer.
  useEffect(() => lendSeenPixels((document, rect) => compositorRef.current?.readCompositeRegionPixelsSrgb(document, rect) ?? null), [compositorRef]);

  const contentAwareFillReviewedMask = useCallback(async (
    request: SpatialContentAwareFillRequest,
  ): Promise<CanvasActionOutcome> => {
    const initialState = useEditorStore.getState();
    const initialDocument = initialState.document;
    const revisionBefore = initialDocument?.revision ?? null;
    const driftReason = 'The active document or layer changed before Content-Aware Fill could run.';

    const snapshotResult = snapshotSpatialContentAwareFillRequest(request, {
      documentId: initialDocument?.id ?? '',
      revision: initialDocument?.revision ?? -1,
      activeRasterLayerId: initialDocument?.activeLayerId ?? null,
      width: initialDocument?.width ?? 0,
      height: initialDocument?.height ?? 0,
    }, activeSpatialContentAwareFillLeaseRef.current);
    if (!snapshotResult.ok) {
      return canvasActionNoOp(snapshotResult.reason, revisionBefore);
    }
    const snapshot = snapshotResult.snapshot;

    try {
      snapshot.lease.assertActive();
    } catch {
      return canvasActionNoOp(driftReason, revisionBefore);
    }

    const mask = selectionFromSpatialContentAwareFillMask(snapshot, initialDocument!.width, initialDocument!.height);
    if (!mask.ok) {
      return canvasActionNoOp(mask.reason, revisionBefore);
    }

    const compositor = compositorRef.current;
    const layer = activeRasterLayer(initialDocument);
    const resourceBridge = initialState.resourceBridge;
    const copyLayerChecked = resourceBridge?.copyLayerChecked;
    const restoreLayerChecked = resourceBridge?.restoreLayerChecked;
    const hasActiveRasterEditSession = (layerId: string) => (
      strokeRef.current?.layerId === layerId
      || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId
      || liquifyRef.current?.layerId === layerId
    );
    if (!compositor || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer || layer.id !== snapshot.activeRasterLayerId || hasActiveRasterEditSession(layer.id)) {
      const reason = 'Select an unlocked pixel layer to fill.';
      return canvasActionNoOp(reason, revisionBefore);
    }

    const [{ inpaint }, { executeReviewedContentAwareFill }] = await Promise.all([import('@/lib/patchMatch'), import('@/ui/canvas/pixelOps/reviewedMaskFillRun')]);
    return await executeReviewedContentAwareFill({
      deferHeavyWork, activeRasterLayer, snapshot, driftReason, resourceBridge, hasActiveRasterEditSession,
      activeSpatialContentAwareFillLeaseRef, compositor, mask, inpaint, copyLayerChecked, restoreLayerChecked,
      activeSpatialDocumentIsolationRef, commitCompletedResourceCommand, dirtyRef, canvasActionNoOp, revisionBefore, canvasActionAppliedAtRevision,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- The refs and setters among the ports are CanvasView's own, the same for the whole mount; this is the list as it stood there.
  }, [activeSpatialContentAwareFillLeaseRef, activeSpatialDocumentIsolationRef, healStrokeRef, cloneRef, commitCompletedResourceCommand, deferHeavyWork, liquifyRef, strokeRef]);

  const opaqueCoverReviewedMask = useCallback(async (
    request: SpatialOpaqueCoverRequest,
  ): Promise<CanvasActionOutcome> => {
    const initialState = useEditorStore.getState();
    const initialDocument = initialState.document;
    const revisionBefore = initialDocument?.revision ?? null;
    const driftReason = 'The active document or layer changed before Opaque cover could run.';

    // The shared snapshot routine copies untrusted alpha bytes before this
    // async action yields, and requires the same frozen transient lease.
    const snapshotResult = snapshotSpatialContentAwareFillRequest(request, {
      documentId: initialDocument?.id ?? '',
      revision: initialDocument?.revision ?? -1,
      activeRasterLayerId: initialDocument?.activeLayerId ?? null,
      width: initialDocument?.width ?? 0,
      height: initialDocument?.height ?? 0,
    }, activeSpatialContentAwareFillLeaseRef.current);
    if (!snapshotResult.ok) return canvasActionNoOp(snapshotResult.reason, revisionBefore);
    const snapshot = snapshotResult.snapshot;

    try {
      snapshot.lease.assertActive();
    } catch {
      return canvasActionNoOp(driftReason, revisionBefore);
    }
    // This also enforces nonempty/nonfull/at-most-50%-coverage before any
    // source raster is read or touched.
    const mask = selectionFromSpatialContentAwareFillMask(snapshot, initialDocument!.width, initialDocument!.height);
    if (!mask.ok) return canvasActionNoOp(mask.reason, revisionBefore);

    const compositor = compositorRef.current;
    const layer = activeRasterLayer(initialDocument);
    const resourceBridge = initialState.resourceBridge;
    const copyLayerChecked = resourceBridge?.copyLayerChecked;
    const restoreLayerChecked = resourceBridge?.restoreLayerChecked;
    const hasActiveRasterEditSession = (layerId: string) => (
      strokeRef.current?.layerId === layerId
      || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId
      || liquifyRef.current?.layerId === layerId
    );
    if (!compositor || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer
      || layer.id !== snapshot.activeRasterLayerId || hasActiveRasterEditSession(layer.id)) {
      return canvasActionNoOp('Select an unlocked pixel layer to cover.', revisionBefore);
    }

    const { executeReviewedOpaqueCover } = await import('@/ui/canvas/pixelOps/reviewedMaskFillRun');
    return await executeReviewedOpaqueCover({
      deferHeavyWork, activeRasterLayer, snapshot, driftReason, resourceBridge, hasActiveRasterEditSession,
      activeSpatialContentAwareFillLeaseRef, compositor, copyLayerChecked, restoreLayerChecked, activeSpatialDocumentIsolationRef, commitCompletedResourceCommand,
      dirtyRef, canvasActionNoOp, revisionBefore, canvasActionAppliedAtRevision,
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- The refs and setters among the ports are CanvasView's own, the same for the whole mount; this is the list as it stood there.
  }, [activeSpatialContentAwareFillLeaseRef, activeSpatialDocumentIsolationRef, healStrokeRef, cloneRef, commitCompletedResourceCommand, deferHeavyWork, liquifyRef, strokeRef]);

  const regionalGaussianBlurReviewedMask = useCallback(async (
    request: SpatialRegionalGaussianBlurRequest,
    approvedMaskAuthority?: import('@/ui/canvas/pixelOps/spatialRegionalGaussianBlur').SpatialRegionalGaussianBlurApprovedAuthority,
  ): Promise<CanvasActionOutcome> => {
    const initialState = useEditorStore.getState();
    const initialDocument = initialState.document;
    const revisionBefore = initialDocument?.revision ?? null;
    const driftReason = 'The active document or layer changed before Regional Blur could run.';
    const snapshotResult = snapshotSpatialContentAwareFillRequest(request, {
      documentId: initialDocument?.id ?? '', revision: initialDocument?.revision ?? -1,
      activeRasterLayerId: initialDocument?.activeLayerId ?? null,
      width: initialDocument?.width ?? 0, height: initialDocument?.height ?? 0,
    }, activeSpatialContentAwareFillLeaseRef.current);
    if (!snapshotResult.ok) return canvasActionNoOp(snapshotResult.reason, revisionBefore);
    const snapshot = snapshotResult.snapshot;
    const {
      commitSpatialRegionalGaussianBlurResourceTransaction,
      regionalGaussianBlurOutsideMaskBytesMatch,
      regionalGaussianBlurMaskOverlapsSource,
      regionalGaussianBlurSourceFitsBound,
      SpatialRegionalGaussianBlurIntegrityError,
      validateRegionalGaussianBlurMask,
    } = await import('@/ui/canvas/pixelOps/spatialRegionalGaussianBlur');
    try { snapshot.lease.assertActive(); } catch { return canvasActionNoOp(driftReason, revisionBefore); }
    const reviewedMask = validateRegionalGaussianBlurMask(snapshot);
    if (!reviewedMask.ok) return canvasActionNoOp(reviewedMask.reason, revisionBefore);

    const compositor = compositorRef.current;
    const layer = activeRasterLayer(initialDocument);
    const resourceBridge = initialState.resourceBridge;
    const copyLayerChecked = resourceBridge?.copyLayerChecked;
    const restoreLayerChecked = resourceBridge?.restoreLayerChecked;
    const hasActiveRasterEditSession = (layerId: string) => strokeRef.current?.layerId === layerId
      || healStrokeRef.current?.layerId === layerId
      || cloneRef.current?.layerId === layerId || liquifyRef.current?.layerId === layerId;
    if (!compositor || !resourceBridge || !copyLayerChecked || !restoreLayerChecked || !layer
      || layer.id !== snapshot.activeRasterLayerId || hasActiveRasterEditSession(layer.id)) {
      return canvasActionNoOp('Select an unlocked pixel layer to blur.', revisionBefore);
    }
    let invertStoredMask = false;
    if (approvedMaskAuthority) {
      const approved = approvedMaskAuthority;
      const { consumeApprovedMaskCapabilityV1, consumeApprovedMaskCapabilityV2 } = await import('@/lib/automation/spatial/approvedMaskAuthority');
      if ('acceptedProvenanceDigest' in approved.context) {
        const polarity = await consumeApprovedMaskCapabilityV2(approved.capability, { ...approved.context, alpha8: snapshot.alpha8, width: snapshot.width, height: snapshot.height, family: 'regional-gaussian-blur', stdDev: 8, hashMask: approved.hashMask });
        if (polarity !== 'background-complement') return canvasActionNoOp('The approved Regional Blur mask is no longer current.', revisionBefore);
        invertStoredMask = true;
      } else {
        const consumed = await consumeApprovedMaskCapabilityV1(approved.capability, { ...approved.context, alpha8: snapshot.alpha8, width: snapshot.width, height: snapshot.height, family: 'regional-gaussian-blur', stdDev: 8, hashMask: approved.hashMask });
        if (!consumed) return canvasActionNoOp('The approved Regional Blur mask is no longer current.', revisionBefore);
      }
    }

    let noOpReason: string | null = null;
    const commitResult: { witness: DocumentCommitWitness | null } = { witness: null };
    await deferHeavyWork('Regional Blur', () => {
      const currentState = useEditorStore.getState();
      const currentDocument = currentState.document;
      const currentLayer = activeRasterLayer(currentDocument);
      try { snapshot.lease.assertActive(); } catch { noOpReason = driftReason; return; }
      if (!currentDocument || !currentLayer || currentState.resourceBridge !== resourceBridge
        || !spatialContentAwareFillMutationIsAllowed(snapshot, {
          documentId: currentDocument.id, revision: currentDocument.revision,
          activeRasterLayerId: currentDocument.activeLayerId, width: currentDocument.width, height: currentDocument.height,
        }, hasActiveRasterEditSession(currentLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
        noOpReason = driftReason;
        return;
      }
      // This metadata-only fence intentionally precedes readLayerPixelsSrgb:
      // a too-large source must not trigger a GPU→CPU readback/allocation.
      if (!regionalGaussianBlurSourceFitsBound(currentLayer.sourceSize.w, currentLayer.sourceSize.h)) {
        noOpReason = 'The active layer is too large for fixed Regional Blur.';
        return;
      }
      if (!regionalGaussianBlurMaskOverlapsSource(currentLayer, currentLayer.sourceSize.w, currentLayer.sourceSize.h, snapshot, invertStoredMask)) {
        noOpReason = 'No reviewed pixels overlap the active layer.';
        return;
      }
      const sourcePixels = compositor.readLayerPixelsSrgb(currentLayer);
      if (!sourcePixels) { noOpReason = pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable); return; }
      // Retain the post-readback check as a defensive fence against a stale or
      // malformed compositor resource dimension.
      if (!regionalGaussianBlurSourceFitsBound(sourcePixels.width, sourcePixels.height)) {
        noOpReason = 'The active layer is too large for fixed Regional Blur.';
        return;
      }
      const expected = compositor.regionalGaussianBlurReviewedMask(currentLayer, snapshot.alpha8, snapshot.width, snapshot.height, invertStoredMask);
      if (!expected || !regionalGaussianBlurOutsideMaskBytesMatch(currentLayer, sourcePixels, expected, snapshot, invertStoredMask)) {
        noOpReason = 'Could not verify the reviewed Regional Blur output.';
        return;
      }
      const beforeMutation = useEditorStore.getState();
      const mutationDocument = beforeMutation.document;
      const mutationLayer = activeRasterLayer(mutationDocument);
      try { snapshot.lease.assertActive(); } catch { noOpReason = driftReason; return; }
      if (!mutationDocument || !mutationLayer || beforeMutation.resourceBridge !== resourceBridge
        || !spatialContentAwareFillMutationIsAllowed(snapshot, {
          documentId: mutationDocument.id, revision: mutationDocument.revision,
          activeRasterLayerId: mutationDocument.activeLayerId, width: mutationDocument.width, height: mutationDocument.height,
        }, hasActiveRasterEditSession(mutationLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
        noOpReason = driftReason;
        return;
      }
      const backupId = createId('regional-blur-backup');
      const finalId = createId('regional-blur-final');
      try {
        commitSpatialRegionalGaussianBlurResourceTransaction({
          backupId, finalId, layerId: currentLayer.id, original: sourcePixels, expected,
          copyLayer: copyLayerChecked,
          upload: () => compositor.uploadPixelsToLayer(currentLayer.id, sourcePixels.width, sourcePixels.height, expected.data),
          readback: () => compositor.readLayerPixelsSrgb(currentLayer),
          restoreLayer: restoreLayerChecked,
          disposeBackup: resourceBridge.disposeBackup,
          commit: () => {
            const isolation = activeSpatialDocumentIsolationRef.current;
            commitResult.witness = commitCompletedResourceCommand(
              'Regional Blur',
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, currentLayer.id),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, currentLayer.id),
              [finalId, backupId], fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
              isolation?.lease === snapshot.lease ? { isolationToken: isolation.token } : undefined,
            );
          },
        });
        dirtyRef.current = true;
      } catch (error) {
        if (error instanceof SpatialRegionalGaussianBlurIntegrityError) throw error;
        noOpReason = 'Could not apply Regional Blur.';
      }
    });
    if (noOpReason) return canvasActionNoOp(noOpReason, revisionBefore);
    const commitWitness = commitResult.witness;
    if (!commitWitness || commitWitness.documentId !== snapshot.expectedDocumentId
      || commitWitness.revision !== snapshot.expectedDocumentRevision + 1) {
      return canvasActionNoOp('Could not confirm the Regional Blur revision.', revisionBefore);
    }
    return canvasActionAppliedAtRevision('Regional Blur', revisionBefore, commitWitness.revision);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- The refs and setters among the ports are CanvasView's own, the same for the whole mount; this is the list as it stood there.
  }, [activeSpatialContentAwareFillLeaseRef, activeSpatialDocumentIsolationRef, healStrokeRef, cloneRef, commitCompletedResourceCommand, deferHeavyWork, liquifyRef, strokeRef]);

  return { contentAwareFillReviewedMask, opaqueCoverReviewedMask, regionalGaussianBlurReviewedMask };
}
