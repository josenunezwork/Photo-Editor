import type { MutableRefObject } from 'react';
import type { Document as EditorDocument } from '@/model/Document';
import { type Compositor } from '@/engine/Compositor';
import { type Layer, createId } from '@/model/Layer';
import { type Selection } from '@/model/Selection';
import { type LayerResourceBridge, type DocumentIsolationToken, type CompletedResourceCommandOptions, type DocumentCommitWitness, useEditorStore } from '@/state/editorStore';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { type AutomationTransientDocumentLease, type CanvasActionOutcome } from '@/ui/canvas/CanvasActionsContext';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import { fillSelectionRegion } from './selectionRegionFill';
import { fullLayerHistoryBytes } from '@/ui/canvas/pixelOps/regionTileHistory';
import { spatialContentAwareFillMutationIsAllowed, type SpatialContentAwareFillRequestSnapshot } from '@/ui/canvas/pixelOps/spatialContentAwareFill';
import { commitSpatialContentAwareFillResourceTransaction, SpatialContentAwareFillIntegrityError } from './spatialContentAwareFillCommit';
import { opaqueCoverReviewedMask as applyOpaqueCoverReviewedMask, commitSpatialOpaqueCoverResourceTransaction, SpatialOpaqueCoverIntegrityError } from '@/ui/canvas/pixelOps/spatialOpaqueCover';

/** What `CanvasView` lends a reviewed fill once its request has been snapshotted and admitted. */
interface ReviewedMaskRun {
  readonly deferHeavyWork: (label: string, work: () => void | Promise<void>) => Promise<void>;
  readonly activeRasterLayer: (document: EditorDocument | null) => Layer | null;
  readonly snapshot: SpatialContentAwareFillRequestSnapshot;
  readonly driftReason: string;
  readonly resourceBridge: LayerResourceBridge;
  readonly hasActiveRasterEditSession: (layerId: string) => boolean;
  readonly activeSpatialContentAwareFillLeaseRef: { current: AutomationTransientDocumentLease | null; };
  readonly compositor: Compositor;
  readonly copyLayerChecked: (sourceId: string, targetId: string) => boolean;
  readonly restoreLayerChecked: (sourceId: string, targetId: string) => boolean;
  readonly activeSpatialDocumentIsolationRef: { current: { lease: AutomationTransientDocumentLease; token: DocumentIsolationToken; } | null; };
  readonly commitCompletedResourceCommand: (label: string, redo: () => void, undo: () => void, backupIds?: string[], memoryBytes?: number, options?: CompletedResourceCommandOptions) => DocumentCommitWitness | null;
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly canvasActionNoOp: (reason: string, revision: number | null, sideEffect?: 'document' | 'workspace') => CanvasActionOutcome;
  readonly revisionBefore: number | null;
  readonly canvasActionAppliedAtRevision: (historyLabel: string, revisionBefore: number | null, revisionAfter: number, sideEffect?: 'document' | 'workspace') => CanvasActionOutcome;
}

interface ReviewedContentAwareFillRun extends ReviewedMaskRun {
  readonly mask: { readonly selection: Selection };
  readonly inpaint: typeof import('@/lib/patchMatch').inpaint;
}

export async function executeReviewedContentAwareFill({
  deferHeavyWork, activeRasterLayer, snapshot, driftReason, resourceBridge, hasActiveRasterEditSession,
  activeSpatialContentAwareFillLeaseRef, compositor, mask, inpaint, copyLayerChecked, restoreLayerChecked,
  activeSpatialDocumentIsolationRef, commitCompletedResourceCommand, dirtyRef, canvasActionNoOp, revisionBefore, canvasActionAppliedAtRevision,
}: ReviewedContentAwareFillRun): Promise<CanvasActionOutcome> {
  let noOpReason: string | null = null;
  const commitResult: { witness: DocumentCommitWitness | null } = { witness: null };
  await deferHeavyWork('Content-aware fill', () => {
    // Recheck after the heavy-work yield and immediately before touching GPU pixels.
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;
    const currentLayer = activeRasterLayer(currentDocument);
    try {
      snapshot.lease.assertActive();
    } catch {
      noOpReason = driftReason;
      return;
    }
    if (!currentDocument || !currentLayer || currentState.resourceBridge !== resourceBridge || !spatialContentAwareFillMutationIsAllowed(snapshot, {
      documentId: currentDocument.id,
      revision: currentDocument.revision,
      activeRasterLayerId: currentDocument.activeLayerId,
      width: currentDocument.width,
      height: currentDocument.height,
    }, hasActiveRasterEditSession(currentLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
      noOpReason = driftReason;
      return;
    }

    // Read only after deferred work has established the exact live lease,
    // document/layer fence, and no concurrent raster edit session.
    const sourcePixels = compositor.readLayerPixelsSrgb(currentLayer);
    if (!sourcePixels) {
      noOpReason = pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable);
      return;
    }

    const result = fillSelectionRegion(
      currentLayer,
      sourcePixels,
      mask.selection,
      { margin: (w, h) => Math.min(256, Math.max(24, Math.round(0.6 * Math.max(w, h)))), cap: 384 },
      (region, holeMask) => inpaint(region, holeMask, { seed: 1, patchSize: 7, iterations: 6 }),
    );
    if ('skip' in result) {
      noOpReason = result.skip.message;
      return;
    }

    // The source/session is checked again directly before the pixel mutation.
    const beforeMutation = useEditorStore.getState();
    try {
      snapshot.lease.assertActive();
    } catch {
      noOpReason = driftReason;
      return;
    }
    const mutationDocument = beforeMutation.document;
    const mutationLayer = activeRasterLayer(mutationDocument);
    if (!mutationDocument || !mutationLayer || beforeMutation.resourceBridge !== resourceBridge || !spatialContentAwareFillMutationIsAllowed(snapshot, {
      documentId: mutationDocument.id,
      revision: mutationDocument.revision,
      activeRasterLayerId: mutationDocument.activeLayerId,
      width: mutationDocument.width,
      height: mutationDocument.height,
    }, hasActiveRasterEditSession(mutationLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
      noOpReason = driftReason;
      return;
    }

    const backupId = createId('fill-backup');
    const finalId = createId('fill-final');
    try {
      commitSpatialContentAwareFillResourceTransaction({
        backupId,
        finalId,
        layerId: currentLayer.id,
        original: sourcePixels,
        copyLayer: copyLayerChecked,
        upload: () => compositor.uploadPixelsToLayer(currentLayer.id, sourcePixels.width, sourcePixels.height, result.output),
        readback: () => compositor.readLayerPixelsSrgb(currentLayer),
        restoreLayer: restoreLayerChecked,
        disposeBackup: resourceBridge.disposeBackup,
        commit: () => {
          const isolation = activeSpatialDocumentIsolationRef.current;
          commitResult.witness = commitCompletedResourceCommand(
            'Content-aware fill',
            () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, currentLayer.id),
            () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, currentLayer.id),
            [finalId, backupId],
            fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
            isolation?.lease === snapshot.lease ? { isolationToken: isolation.token } : undefined,
          );
        },
      });
      dirtyRef.current = true;
    } catch (error) {
      if (error instanceof SpatialContentAwareFillIntegrityError) {
        throw error;
      }
      noOpReason = 'Could not apply Content-Aware Fill.';
    }
  });

  if (noOpReason) return canvasActionNoOp(noOpReason, revisionBefore);
  const commitWitness = commitResult.witness;
  if (!commitWitness || commitWitness.documentId !== snapshot.expectedDocumentId
    || commitWitness.revision !== snapshot.expectedDocumentRevision + 1) {
    return canvasActionNoOp('Could not confirm the Content-Aware Fill revision.', revisionBefore);
  }
  return canvasActionAppliedAtRevision('Content-aware fill', revisionBefore, commitWitness.revision);
}

export async function executeReviewedOpaqueCover({
  deferHeavyWork, activeRasterLayer, snapshot, driftReason, resourceBridge, hasActiveRasterEditSession,
  activeSpatialContentAwareFillLeaseRef, compositor, copyLayerChecked, restoreLayerChecked, activeSpatialDocumentIsolationRef, commitCompletedResourceCommand,
  dirtyRef, canvasActionNoOp, revisionBefore, canvasActionAppliedAtRevision,
}: ReviewedMaskRun): Promise<CanvasActionOutcome> {

  let noOpReason: string | null = null;
  const commitResult: { witness: DocumentCommitWitness | null } = { witness: null };
  await deferHeavyWork('Opaque cover', () => {
    const currentState = useEditorStore.getState();
    const currentDocument = currentState.document;
    const currentLayer = activeRasterLayer(currentDocument);
    try {
      snapshot.lease.assertActive();
    } catch {
      noOpReason = driftReason;
      return;
    }
    if (!currentDocument || !currentLayer || currentState.resourceBridge !== resourceBridge
      || !spatialContentAwareFillMutationIsAllowed(snapshot, {
        documentId: currentDocument.id,
        revision: currentDocument.revision,
        activeRasterLayerId: currentDocument.activeLayerId,
        width: currentDocument.width,
        height: currentDocument.height,
      }, hasActiveRasterEditSession(currentLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
      noOpReason = driftReason;
      return;
    }

    const sourcePixels = compositor.readLayerPixelsSrgb(currentLayer);
    if (!sourcePixels) {
      noOpReason = pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable);
      return;
    }
    const result = applyOpaqueCoverReviewedMask(currentLayer, sourcePixels, snapshot);
    if (!result.ok) {
      noOpReason = result.reason;
      return;
    }

    // Fence the exact live lease/document/layer immediately before upload.
    const beforeMutation = useEditorStore.getState();
    const mutationDocument = beforeMutation.document;
    const mutationLayer = activeRasterLayer(mutationDocument);
    try {
      snapshot.lease.assertActive();
    } catch {
      noOpReason = driftReason;
      return;
    }
    if (!mutationDocument || !mutationLayer || beforeMutation.resourceBridge !== resourceBridge
      || !spatialContentAwareFillMutationIsAllowed(snapshot, {
        documentId: mutationDocument.id,
        revision: mutationDocument.revision,
        activeRasterLayerId: mutationDocument.activeLayerId,
        width: mutationDocument.width,
        height: mutationDocument.height,
      }, hasActiveRasterEditSession(mutationLayer.id), activeSpatialContentAwareFillLeaseRef.current)) {
      noOpReason = driftReason;
      return;
    }

    const backupId = createId('opaque-cover-backup');
    const finalId = createId('opaque-cover-final');
    try {
      commitSpatialOpaqueCoverResourceTransaction({
        backupId,
        finalId,
        layerId: currentLayer.id,
        original: sourcePixels,
        expected: { width: sourcePixels.width, height: sourcePixels.height, data: result.output },
        copyLayer: copyLayerChecked,
        upload: () => compositor.uploadPixelsToLayer(currentLayer.id, sourcePixels.width, sourcePixels.height, result.output),
        readback: () => compositor.readLayerPixelsSrgb(currentLayer),
        restoreLayer: restoreLayerChecked,
        disposeBackup: resourceBridge.disposeBackup,
        commit: () => {
          const isolation = activeSpatialDocumentIsolationRef.current;
          commitResult.witness = commitCompletedResourceCommand(
            'Opaque cover',
            () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, currentLayer.id),
            () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, currentLayer.id),
            [finalId, backupId],
            fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
            isolation?.lease === snapshot.lease ? { isolationToken: isolation.token } : undefined,
          );
        },
      });
      dirtyRef.current = true;
    } catch (error) {
      if (error instanceof SpatialOpaqueCoverIntegrityError) throw error;
      noOpReason = 'Could not apply Opaque cover.';
    }
  });

  if (noOpReason) return canvasActionNoOp(noOpReason, revisionBefore);
  const commitWitness = commitResult.witness;
  if (!commitWitness || commitWitness.documentId !== snapshot.expectedDocumentId
    || commitWitness.revision !== snapshot.expectedDocumentRevision + 1) {
    return canvasActionNoOp('Could not confirm the Opaque Cover revision.', revisionBefore);
  }
  return canvasActionAppliedAtRevision('Opaque cover', revisionBefore, commitWitness.revision);
}
