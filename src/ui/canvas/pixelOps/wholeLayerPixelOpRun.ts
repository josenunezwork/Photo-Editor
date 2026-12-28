import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { Document as EditorDocument } from '@/model/Document';
import type { WholeLayerFilterMethod } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import { type Compositor } from '@/engine/Compositor';
import { type Layer, layerSourceSize, createId } from '@/model/Layer';
import { type LayerResourceBridge, type CompletedResourceCommandOptions, useEditorStore, type DocumentCommitWitness, commandPublishedForDocument } from '@/state/editorStore';
import { paintPastTransparencyLock } from '@/state/transparencyLock';
import { pixelFailureReason } from '@/state/graphicsMemoryNotice';
import { type CanvasMutationOptions, type CanvasActionOutcome } from '@/ui/canvas/CanvasActionsContext';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import { commitBoundedRegionPixelOpTransaction, BoundedRegionPixelOpIntegrityError } from '@/ui/canvas/pixelOps/boundedRegionPixelOpTransaction';
import { prepareLayerExchange } from '@/ui/canvas/pixelOps/preparedLayerExchange';
import { type RegionTileDiff, imagePixelsRegion, fullLayerHistoryBytes } from '@/ui/canvas/pixelOps/regionTileHistory';
import { type WholeLayerFilterCatalogEntry } from '@/ui/canvas/pixelOps/wholeLayerFilterCatalog';
import { resolveWholeLayerFilterParams } from '@/ui/canvas/pixelOps/wholeLayerFilterResolvedParams';
import { type WholeLayerFilterSelectionScope, type WholeLayerFilterCoverage, wholeLayerFilterCoverage } from '@/ui/canvas/pixelOps/wholeLayerFilterSelection';
import { planWholeLayerFilterUpload } from '@/ui/canvas/pixelOps/wholeLayerFilterUploadPlan';
import { type WholeLayerFilterWorkerHost } from '@/ui/canvas/pixelOps/wholeLayerFilterWorkerHost';
import { wholeLayerPixelOpReadbackMatches } from '@/ui/canvas/pixelOps/wholeLayerPixelOpReadback';
import { commitWholeLayerPixelOpTransaction, WholeLayerPixelOpIntegrityError, wholeLayerPixelOpPublicationIsExact } from '@/ui/canvas/pixelOps/wholeLayerPixelOpTransaction';
import { type StagedWholeLayerReadback, stageWholeLayerReadbackForWorker } from '@/ui/canvas/pixelOps/wholeLayerReadbackStaging';

/** A pointer-driven gesture that writes this layer's GPU pixels before it publishes a revision. */
interface LiveGestureRef { readonly current: { readonly layerId: string } | null }

interface WholeLayerBusyEntry {
  firstFrame: number | null;
  label: string;
  reject: (reason?: unknown) => void;
  resolve: () => void;
  secondFrame: number | null;
  settled: boolean;
  timer: number | null;
  dropOnLeaving?: () => void;
}

/** What `CanvasView` lends a whole-layer worker job once it is admitted. */
export interface WholeLayerRunPorts {
  readonly workerHost: WholeLayerFilterWorkerHost;
  readonly currentDocument: EditorDocument;
  readonly layer: Layer;
  readonly strokeRef: LiveGestureRef;
  readonly healStrokeRef: LiveGestureRef;
  readonly cloneRef: LiveGestureRef;
  readonly liquifyRef: LiveGestureRef;
  readonly options: CanvasMutationOptions | undefined;
  readonly deferHeavyWorkRef: MutableRefObject<Set<WholeLayerBusyEntry>>;
  readonly setBusyLabel: Dispatch<SetStateAction<string | null>>;
  readonly setCancellableBusyWork: (next: SetStateAction<{ cancel: () => void; label: string; owner: object; } | null>) => void;
  readonly deferHeavyWork: (label: string, work: () => void | Promise<void>) => Promise<void>;
  readonly assertCanvasMutationActive: (options?: CanvasMutationOptions) => void;
  readonly activeRasterLayer: (document: EditorDocument | null) => Layer | null;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly compositor: Compositor;
  readonly resourceBridge: LayerResourceBridge;
  readonly showToast: ShowNotification;
  readonly canvasActionNoOp: (reason: string, revision: number | null, sideEffect?: 'document' | 'workspace') => CanvasActionOutcome;
  readonly revisionBefore: number | null;
  readonly label: string;
  readonly copyLayerChecked: (sourceId: string, targetId: string) => boolean;
  readonly restoreLayerChecked: (sourceId: string, targetId: string) => boolean;
  readonly commitCompletedResourceCommand: (label: string, redo: () => void, undo: () => void, backupIds?: string[], memoryBytes?: number, options?: CompletedResourceCommandOptions) => DocumentCommitWitness | null;
  readonly dirtyRef: MutableRefObject<boolean>;
  readonly canvasActionAppliedAtRevision: (historyLabel: string, revisionBefore: number | null, revisionAfter: number, sideEffect?: 'document' | 'workspace') => CanvasActionOutcome;
}

export interface WholeLayerPixelOpRun extends WholeLayerRunPorts {
  readonly entry: WholeLayerFilterCatalogEntry;
  readonly method: WholeLayerFilterMethod;
  readonly selectionScope: WholeLayerFilterSelectionScope;
  readonly params: EditorCommandParameters;
  readonly commitLayerTileCommand: (label: string, layerId: string, diff: RegionTileDiff, options?: CompletedResourceCommandOptions) => DocumentCommitWitness | null;
  readonly successMsg: string;
}

const NO_HAZE_NOTICE = 'This photo has no haze to clear.';
const ZERO_STRENGTH_NOTICE = 'Haze removal is at 0%, so nothing changed.';

/** The admitted part of `runWholeLayerPixelOp`: readback, worker round trip and checked write-back. */
export async function executeWholeLayerPixelOp({
  workerHost, currentDocument, layer, strokeRef, healStrokeRef, cloneRef, liquifyRef,
  options, entry, deferHeavyWorkRef, setBusyLabel, setCancellableBusyWork, deferHeavyWork, assertCanvasMutationActive,
  activeRasterLayer, compositorRef, compositor, resourceBridge, method, selectionScope, showToast,
  canvasActionNoOp, revisionBefore, params, commitLayerTileCommand, label, copyLayerChecked, restoreLayerChecked,
  commitCompletedResourceCommand, successMsg, dirtyRef, canvasActionAppliedAtRevision,
}: WholeLayerPixelOpRun): Promise<CanvasActionOutcome> {

  // Minted HERE, before the Cancel control below is exposed, and deliberately not after the
  // two-frame yield. `cancel()` bumps the host generation unconditionally, but with no pending
  // job it leaves no other record; an identity minted after the yield would carry the bumped
  // generation and `run` would admit the very job the operator just cancelled. Minted from the
  // retained pre-defer captures, which the in-defer fence below proves are still the live
  // document/layer/revision, so every scalar is byte-identical to the old post-defer mint on
  // every path that proceeds. Nothing else crosses: no registry function, no store, no GPU
  // resource, no authority object.
  const identity = workerHost.nextIdentity(currentDocument.id, layer.id, currentDocument.revision);

  /**
   * True while a pointer-driven raster gesture owns this layer's GPU pixels.
   *
   * Those tools write coverage on every pointer event and publish to history only when the
   * gesture completes, so the document revision can be unchanged while the layer's pixels are
   * not. Follows the reviewed Regional Blur precedent exactly.
   */
  const hasActiveRasterEditSession = (layerId: string): boolean => strokeRef.current?.layerId === layerId
    || healStrokeRef.current?.layerId === layerId
  || cloneRef.current?.layerId === layerId
    || liquifyRef.current?.layerId === layerId;

  let noOpReason: string | null = null;
  let cancelledBeforeAdmission = false;
  const staged: {
    original: StagedWholeLayerReadback | null;
    coverage: { width: number; height: number; value: WholeLayerFilterCoverage } | null;
  } = { original: null, coverage: null };

  const readbackAbort = new AbortController();
  const abortReadback = () => { readbackAbort.abort(); };
  options?.signal?.addEventListener('abort', abortReadback, { once: true });

  // The busy label is registered here, around the whole asynchronous job, so it survives the
  // worker round trip; `deferHeavyWork` below pushes and pops its own entry underneath it.
  // `reject` is what the teardown effect calls, so unmount terminates the worker.
  const busyEntry = {
    firstFrame: null as number | null,
    label: entry.label,
    reject: () => {
      readbackAbort.abort();
      workerHost.cancel('The filter was canceled because the editor view closed.');
    },
    resolve: () => { /* settled by this function's own control flow */ },
    secondFrame: null as number | null,
    settled: false,
    timer: null as number | null,
  };
  deferHeavyWorkRef.current.add(busyEntry);
  // The filter's name alone: its settings belong to the History row, not to a wait or to Cancel's name.
  setBusyLabel(entry.label);
  setCancellableBusyWork({
    cancel: () => {
      readbackAbort.abort();
      workerHost.cancel('The filter was canceled.');
    },
    label: entry.label,
    owner: busyEntry,
  });

  try {
    await deferHeavyWork(entry.label, async () => {
      // The window lives while the card finishes what it was given; everything is looked at after that.
      await compositor.whenGpuIdle?.(readbackAbort.signal);
      // This is deliberately the first work after the two-frame yield. Do
      // not move a GPU readback, CPU process, or resource allocation above
      // this exact identity/revision fence.
      // First instruction after deferHeavyWork resolves: Stop must win
      // before identity checks, readback, allocation, or processing.
      assertCanvasMutationActive(options);
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
      // Cancel is clickable from the moment the busy overlay first paints, which is a whole
      // frame before this callback runs. `cancel()` on an idle host records nothing except the
      // generation bump, so this comparison against the pre-yield identity is the only thing
      // that sees such a click — and seeing it here is what saves the operator the full-layer
      // GPU readback below. `run`'s own stale-identity refusal remains the backstop.
      if (workerHost.generation !== identity.generation) {
        cancelledBeforeAdmission = true;
        return;
      }
      const liveState = useEditorStore.getState();
      const liveDocument = liveState.document;
      const liveLayer = activeRasterLayer(liveDocument);
      if (compositorRef.current !== compositor
        || liveState.resourceBridge !== resourceBridge
        || liveDocument !== currentDocument
        || liveDocument.revision !== currentDocument.revision
        || !liveLayer
        || liveLayer.id !== layer.id
        || hasActiveRasterEditSession(liveLayer.id)) {
        noOpReason = PIXEL_EDIT_FAILURE_COPY.changedBeforeStart;
        return;
      }

      // Fail fast before paying for a full-layer GPU→CPU readback when the selection misses this layer,
      // and keep the computed mask so the worker call below does not scan 24 MP a second time.
      const liveSourceSize = layerSourceSize(liveLayer);
      const coverage = wholeLayerFilterCoverage(
        method,
        selectionScope,
        liveLayer,
        { width: liveSourceSize.w, height: liveSourceSize.h },
        liveDocument.selection,
      );
      if (coverage === 'none') {
        noOpReason = 'The selection does not overlap the active layer.';
        return;
      }
      staged.coverage = { width: liveSourceSize.w, height: liveSourceSize.h, value: coverage };

      // Re-check immediately before the first expensive GPU→CPU readback.
      assertCanvasMutationActive(options);
      const sourcePixels = liveLayer.size.w * liveLayer.size.h > 262_144
        ? await compositor.readLayerPixelsSrgbAsync(liveLayer, readbackAbort.signal)
        : compositor.readLayerPixelsSrgb(liveLayer);
      if (!sourcePixels) {
        if (readbackAbort.signal.aborted && !options?.signal?.aborted) {
          cancelledBeforeAdmission = true;
          return;
        }
        assertCanvasMutationActive(options);
        noOpReason = pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable);
        return;
      }
      // The readback's own buffer crosses to the worker; nothing here reads it again. Rollback
      // is verified on the GPU against the backup (`verifyRollback`), so no CPU copy is kept.
      staged.original = stageWholeLayerReadbackForWorker(sourcePixels);
    });

    if (cancelledBeforeAdmission) {
      // 'info', not 'error': the operator asked for this, exactly as with the worker's own
      // `kind: 'cancelled'` outcome. `noOpReason` is deliberately not reused — it is surfaced
      // as an error, and an honoured Cancel is not a failure.
      const reason = 'The filter was canceled.';
      showToast(reason, 'info');
      return canvasActionNoOp(reason, revisionBefore);
    }

    const sourcePixels = staged.original;
    if (noOpReason || !sourcePixels) {
      const reason = noOpReason ?? pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable);
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore);
    }

    const runCoverage = staged.coverage
      && staged.coverage.width === sourcePixels.width
      && staged.coverage.height === sourcePixels.height
      ? staged.coverage.value
      : wholeLayerFilterCoverage(method, selectionScope, layer, sourcePixels, currentDocument.selection);
    const resolvedParams = resolveWholeLayerFilterParams(method, params);
    const outcome = await workerHost.run({
      coverage: runCoverage,
      height: sourcePixels.height,
      identity,
      method,
      // Resolved here, against the authoritative descriptor table, so the worker carries no
      // copy of it and only the closed scalar vocabulary crosses.
      params: resolvedParams,
      pixels: sourcePixels.pixels,
      preserveAlpha: layer.transparencyLocked === true,
      width: sourcePixels.width,
    }, options?.signal);

    if (outcome.kind !== 'ok') {
      showToast(outcome.reason, outcome.kind === 'cancelled' ? 'info' : 'error');
      return canvasActionNoOp(outcome.reason, revisionBefore);
    }
    if (outcome.width !== sourcePixels.width
      || outcome.height !== sourcePixels.height
      || outcome.data.byteLength !== sourcePixels.byteLength) {
      const reason = pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.failed);
      showToast(reason, 'error');
      return canvasActionNoOp(reason, revisionBefore);
    }
    const output = new Uint8Array(outcome.data.buffer, outcome.data.byteOffset, outcome.data.byteLength);
    const workerNoOpNotice = outcome.noOpReason === 'no-haze'
      ? NO_HAZE_NOTICE
      : outcome.noOpReason === 'zero-strength'
      ? ZERO_STRENGTH_NOTICE
      : null;
    const backupId = createId('op-backup');
    const finalId = createId('op-final');
    // With a selection, write back only its rectangle: a full 8-bit upload would requantise
    // every stored texel outside it. Whole scope keeps exactly the full-layer path.
    const uploadPlan = planWholeLayerFilterUpload({
      coverage: runCoverage,
      width: sourcePixels.width,
      height: sourcePixels.height,
      regionSupported: !layer.quad && !!resourceBridge.applyImageRegion
        && !!resourceBridge.captureDrawableTiles && !!resourceBridge.restoreDrawableTilesChecked,
    });
    const regionPlan = uploadPlan.kind === 'region' ? uploadPlan : null;
    const regionExpected = regionPlan
      ? { width: regionPlan.rect.w, height: regionPlan.rect.h, data: imagePixelsRegion(output, sourcePixels.width, regionPlan.rect) }
      : null;
    const prepared = !workerNoOpNotice && !regionPlan && output.byteLength > 1_048_576 ? await prepareLayerExchange(
      compositor, layer.id, backupId, finalId, { width: sourcePixels.width, height: sourcePixels.height, data: output }, readbackAbort.signal,
    ) : null;
    let historyOwnsSnapshots = false;

    try {
      // ── THE PUBLICATION FENCE ────────────────────────────────────────────────────────────────
      // Everything from here to the transaction is one synchronous run. No await, no yield, no
      // allocation that could trigger one. The store's resource-only commit cannot reject a
      // stale result after the GPU has been written, so this is the only thing standing between
      // a superseded computation and the wrong layer's pixels.
      assertCanvasMutationActive(options);
      useEditorStore.getState().assertDocumentMutationAuthority(options?.mutationAuthority?.isolationToken);
      const mutationState = useEditorStore.getState();
      const mutationDocument = mutationState.document;
      const mutationLayer = activeRasterLayer(mutationDocument);
      if (workerHost.generation !== identity.generation) {
        const reason = 'The filter was canceled.';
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

      if (workerNoOpNotice) {
        showToast(workerNoOpNotice, 'info');
        return canvasActionNoOp(workerNoOpNotice, revisionBefore);
      }

      // Region write-back (selection scope only): read the live rect inside this fence, upload
      // only that rect, and verify the same rect. Undo/redo then never touch texels outside it.
      const regionOriginal = regionPlan ? compositor.readLayerRegionPixelsSrgb(layer, regionPlan.rect) : null;
      if (regionPlan && regionExpected && (!regionOriginal || wholeLayerPixelOpReadbackMatches(regionExpected, regionOriginal))) {
        const reason = regionOriginal ? 'The filter did not change the selected area.' : pixelFailureReason(PIXEL_EDIT_FAILURE_COPY.unreadable);
        showToast(reason, regionOriginal ? 'info' : 'error');
        return canvasActionNoOp(reason, revisionBefore);
      }
      const uploadRegion = (): boolean => !!regionPlan && !!regionExpected && paintPastTransparencyLock(() => resourceBridge.applyImageRegion?.(
        layer.id, 'layer', layer.id, sourcePixels.width, sourcePixels.height, regionPlan.rect, regionExpected.data, 1, true,
      )) === true;
      const readRegion = () => regionPlan ? compositor.readLayerRegionPixelsSrgb(layer, regionPlan.rect) : null;
      const isolation = options?.mutationAuthority ? { isolationToken: options.mutationAuthority.isolationToken } : undefined;

      let commitWitness: DocumentCommitWitness;
      try {
        if (regionPlan?.history === 'tiles' && regionOriginal && regionExpected) commitWitness = commitBoundedRegionPixelOpTransaction({
          expectedDocumentId: currentDocument.id,
          expectedRevision: currentDocument.revision + 1,
          original: regionOriginal,
          expected: regionExpected,
          rects: regionPlan.tileRects,
          captureTiles: (rects) => resourceBridge.captureDrawableTiles!(layer.id, 'layer', layer.id, rects, { preferHalfFloat: true }),
          uploadReplaceRegion: uploadRegion,
          readbackRegion: readRegion,
          restoreTilesChecked: (desired, current) => resourceBridge.restoreDrawableTilesChecked!(layer.id, 'layer', desired, current),
          commit: (diff) => commitLayerTileCommand(label, layer.id, diff, isolation),
        });
        else commitWitness = commitWholeLayerPixelOpTransaction({
          backupId,
          finalId,
          layerId: layer.id,
          expectedDocumentId: currentDocument.id,
          expectedRevision: currentDocument.revision + 1,
          original: null,
          expected: { width: sourcePixels.width, height: sourcePixels.height, data: output },
          copyLayer: prepared?.copyLayer ?? copyLayerChecked,
          upload: () => compositor.uploadPixelsToLayer(layer.id, sourcePixels.width, sourcePixels.height, output),
          readback: () => compositor.readLayerPixelsSrgb(layer),
          uploadAndVerify: () => regionExpected
            ? uploadRegion() && wholeLayerPixelOpReadbackMatches(regionExpected, readRegion())
            : prepared
            ? prepared.uploadAndVerify()
            : compositor.uploadAndVerifyPixelsToLayerChecked(layer.id, sourcePixels.width, sourcePixels.height, output),
          verifyRollback: () => compositor.verifyLayerMatchesBackupBitExact(layer.id, backupId),
          restoreLayer: restoreLayerChecked,
          disposeBackup: resourceBridge.disposeBackup,
          commit: () => {
            const witness = commitCompletedResourceCommand(
              label,
              () => useEditorStore.getState().resourceBridge?.restoreLayer(finalId, layer.id),
              () => useEditorStore.getState().resourceBridge?.restoreLayer(backupId, layer.id),
              [finalId, backupId],
              fullLayerHistoryBytes(sourcePixels.width, sourcePixels.height),
              isolation,
            );
            if (witness) historyOwnsSnapshots = true;
            return witness;
          },
        });
      } catch (error) {
        if (error instanceof WholeLayerPixelOpIntegrityError || error instanceof BoundedRegionPixelOpIntegrityError) {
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

      showDocumentEditSuccess(showToast, successMsg, commitWitness);
      dirtyRef.current = true;
      return canvasActionAppliedAtRevision(label, revisionBefore, commitWitness.revision);
    } finally {
      if (!historyOwnsSnapshots) prepared?.discard();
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
