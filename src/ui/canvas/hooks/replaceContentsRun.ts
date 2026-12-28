import { type Compositor } from '@/engine/Compositor';
import { graphicsMemoryJustRefused, TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { fittedStepLabels, fittedTakenOffText, withoutFittedSteps } from '@/lib/effect/fittedSteps';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes, documentTabsMemoryBytes, MAX_DOCUMENT_TABS_SESSION_BYTES } from '@/lib/document/documentTabs';
import { applyHomography, homographyFromRect, isRenderableQuad } from '@/lib/homography';
import { createRasterSourceProvenance } from '@/lib/image/sourceProvenance';
import { coveringPlacement, photoFrameBox, photoFrameHolding } from '@/lib/layer/photoFrame';
import { operationNotificationPolicy, undoableNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import { type Document as EditorDocument } from '@/model/Document';
import type { Size } from '@/model/types';
import { type Layer, findLayerById, type layerSourceSize } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForWitness, useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { HistoryStepOverLimitError, memoryLimitNotice } from '@/state/memoryLimitNotice';
import { showDocumentEditSuccess, undoNotificationAction } from '@/ui/canvas/documentEditNotifications';
import { FileOpenRefusal, MemoryLimitRefusal } from '@/ui/canvas/hooks/fileOpenRefusal';
import { REPLACE_CONTENTS_COPY } from '@/ui/canvas/hooks/replaceContentsCopy';
import { findOldCutOut, rememberSwapCutsOut, stageCutOut, swapCutsOut, type NewCutOut } from '@/ui/canvas/hooks/replaceContentsCutOut';
import { replacementMemoryReservation } from '@/ui/canvas/hooks/replaceContentsMemory';
import { closeOpenedPicture, heldContentsIdList, heldContentsIds, holdContents, releaseHeldContents, showHeldContents, stageReplaceContents, type HeldContents } from '@/ui/canvas/hooks/replaceContentsStage';
import { smartObjectPreviewCopy } from '@/ui/canvas/hooks/smartObjectPreviewCopy';
import { type MutableRefObject } from 'react';

export interface ReplaceContentsRun {
  readonly writeOthersAway: (() => Promise<void>) | undefined;
  readonly file: File;
  readonly assertOwner: (checkSource?: boolean) => void;
  readonly target: Layer;
  readonly openImageFile: typeof import('@/lib/image/open').openImageFile;
  readonly nextSource: Awaited<ReturnType<typeof import('@/lib/image/open').probePlacedImageSourceSize>>;
  readonly currentDocument: EditorDocument;
  readonly originalSize: ReturnType<typeof layerSourceSize>;
  readonly initial: ReturnType<typeof useEditorStore.getState>;
  readonly compositor: Compositor;
  readonly compositorRef: MutableRefObject<Compositor | null>;
  readonly methods: { readonly proof: Compositor['captureLayerHistoryResourceProof'] };
  readonly showToast: ShowNotification;
  /** Replaces the layer with the same file once more, after this step was undone. */
  readonly again: () => void;
}

/** The two pictures a replacement exchanges: one shows in the layer, the other is held for Undo or Redo. */
type Side = 'old' | 'new';

/** Where the new picture sits, and which part of the old mask (in the old picture's pixels) now lies over it. */
type ReplacedPlace = Pick<Layer, 'offset' | 'size'> & Partial<Pick<Layer, 'quad'>> & { readonly maskRect?: { x: number; y: number; w: number; h: number } };

/**
 * Where a picture of another shape sits: in proportion, centered on the old one, filling the photo if the old one did
 * and inside its place if not. Behind a mask or in perspective it always stays inside, so the outline the person made
 * still holds and nothing of the new picture is cut off. A layer stretched by hand, or with its mask moved on its own,
 * keeps its exact box.
 */
function replacedPicturePlace(target: Layer, before: Size, next: Size, canvas: EditorDocument): ReplacedPlace | null {
  const { offset, quad, size } = target;
  const maskMoved = target.maskProperties?.offset;
  if ((target.hasMask && (maskMoved?.x || maskMoved?.y)) || !(size.w > 0 && size.h > 0)) return null;
  // A box rounded to whole pixels is off its picture's shape by up to a pixel a side; more than that is a stretch.
  const holds = (picture: Size) => Math.abs(size.w * picture.h - size.h * picture.w) <= picture.w + picture.h;
  if (!holds(before) || holds(next)) return null;
  const fillsPhoto = !target.hasMask && !quad && target.rotation === 0 && offset.x <= 0 && offset.y <= 0
    && offset.x + size.w >= canvas.width && offset.y + size.h >= canvas.height;
  const frame = photoFrameHolding(canvas.layers, target);
  if (frame && target.rotation === 0 && !target.hasMask && !quad) return coveringPlacement(next, photoFrameBox(frame));
  const scale = (fillsPhoto ? Math.max : Math.min)(size.w / next.w, size.h / next.h);
  const box = { w: Math.max(1, Math.round(next.w * scale)), h: Math.max(1, Math.round(next.h * scale)) };
  const at = { x: Math.round((size.w - box.w) / 2), y: Math.round((size.h - box.h) / 2) };
  const place = {
    size: box, offset: { x: Math.round(offset.x + (size.w - box.w) / 2), y: Math.round(offset.y + (size.h - box.h) / 2) },
    maskRect: { x: at.x / size.w * before.w, y: at.y / size.h * before.h, w: box.w / size.w * before.w, h: box.h / size.h * before.h },
  };
  if (!quad) return place;
  const surface = homographyFromRect(size.w, size.h, quad.corners);
  const corner = (x: number, y: number) => surface && applyHomography(surface, { x, y });
  const corners = [corner(at.x, at.y), corner(at.x + box.w, at.y), corner(at.x + box.w, at.y + box.h), corner(at.x, at.y + box.h)];
  return isRenderableQuad(corners) ? { ...place, quad: { corners } } : null;
}

/** Replaces the layer once its new source has been measured; every step re-asserts the caller's owner check. */
export async function executeReplaceContents({
  file, openImageFile, writeOthersAway, assertOwner, target, nextSource, currentDocument, originalSize, initial, compositor, compositorRef, methods, showToast, again,
}: ReplaceContentsRun): Promise<void> {
  const provenance = await createRasterSourceProvenance(file, 'place');
  // The new picture is measured against all open photos, and one of many layers just left may still be loaded.
  const { tabs: openTabs, activeTabId } = useDocumentTabsStore.getState();
  if (documentTabsMemoryBytes(openTabs, activeTabId ?? undefined) > MAX_DOCUMENT_TABS_SESSION_BYTES / 2) await writeOthersAway?.().catch(() => { /* The measure below refuses. */ });
  assertOwner();
  const old = findOldCutOut(compositor, target, currentDocument);
  const { maskRect, ...place } = old ? {} : replacedPicturePlace(target, originalSize, { w: nextSource.width, h: nextSource.height }, currentDocument) ?? {};
  let afterLayer: Layer = {
    ...target,
    aiMade: undefined,
    sourceProvenance: provenance,
    sourceSize: { w: nextSource.width, h: nextSource.height },
    ...place,
    effects: withoutFittedSteps(target.effects),
    ...(old ? { hasMask: true } : {}),
  };
  const lost = fittedStepLabels(target.effects);
  const told = (message: string) => (lost.length > 0 ? `${message} ${fittedTakenOffText(lost)}` : message);
  const documentWith = (replaced: Layer): EditorDocument => ({
    ...currentDocument,
    layers: currentDocument.layers.map((layer) => layer === target ? replaced : layer),
  });
  let after = documentWith(afterLayer);
  const newSize = { w: nextSource.width, h: nextSource.height };
  const reservation = replacementMemoryReservation({ ...originalSize, mask: target.hasMask }, { ...newSize, mask: afterLayer.hasMask }, nextSource.source ?? nextSource, Boolean(old));
  const retainedBytes = reservation.retained;
  const workingBytes = reservation.initial;
  const tabs = useDocumentTabsStore.getState();
  const otherPhotosBytes = documentTabsMemoryBytes(tabs.tabs, tabs.activeTabId ?? undefined);
  const admission = admitPredictedDocumentByteGrowth({
    beforeDocument: currentDocument,
    predictedAfterRetainedBytes: estimateDocumentRetainedBytes(after) + workingBytes + otherPhotosBytes,
    historyBytes: initial.history.estimatedMemoryBytes,
    additionalCommandHistoryBytes: retainedBytes,
  });
  if (!admission.admitted) throw new MemoryLimitRefusal(memoryLimitNotice(admission.refusal, initial.history, currentDocument, undefined, otherPhotosBytes));
  if (![originalSize.w, originalSize.h, nextSource.width, nextSource.height].every(value => Number.isSafeInteger(value) && value > 0)
    || !Number.isSafeInteger(retainedBytes) || !Number.isSafeInteger(workingBytes) || !Number.isSafeInteger(reservation.replay)) {
    throw new FileOpenRefusal(REPLACE_CONTENTS_COPY.tooLarge);
  }
  const opened = await openImageFile(file, { maxTextureSize: compositor.caps.maxTextureSize, probe: nextSource }, 'place');
  if (opened.aiMade) {
    afterLayer = { ...afterLayer, aiMade: opened.aiMade };
    after = documentWith(afterLayer);
  }
  const oldContents = heldContentsIds('replaced-contents', target.hasMask);
  let newContents = heldContentsIds('replacing-contents', target.hasMask);
  let publishing = false;
  try {
    assertOwner();
    let outcome: NewCutOut | null = null;
    if (old) {
      const cutOut = swapCutsOut();
      if (cutOut) showToast(REPLACE_CONTENTS_COPY.cuttingOut, 'info', undefined, undefined, { ...operationNotificationPolicy(currentDocument.id, 'info'), replaceKey: 'document-edit-undo' });
      const staged = await stageCutOut({ target, old, cutOut, compositor, opened, afterLayer: { ...afterLayer, hasMask: target.hasMask }, assertOwner });
      newContents = staged.held;
      afterLayer = staged.layer;
      after = documentWith(afterLayer);
      outcome = staged.outcome;
    } else {
      stageReplaceContents(compositor, target, newContents, opened, newSize.w, newSize.h, assertOwner, maskRect);
    }
    assertOwner();
    // History holds the picture that does not show, never both.
    const contents: Readonly<Record<Side, HeldContents>> = { old: oldContents, new: newContents };
    let shown = 'old' as Side;
    let stillShows: (() => boolean) | null = null;
    const show = (runtime: Compositor, side: Side): void => {
      showHeldContents(runtime, target.id, contents[side]);
      shown = side;
      const size = side === 'old' ? originalSize : newSize;
      stillShows = runtime.captureLayerHistoryResourceProof(target.id, size.w, size.h);
      if (!stillShows) throw new Error(REPLACE_CONTENTS_COPY.historyVerifyFailed);
    };
    const captureReplayOwner = () => {
      const runtime = compositorRef.current;
      return {
        state: new WeakRef(useEditorStore.getState()),
        runtime: runtime ? new WeakRef(runtime) : null,
        restoreMethod: runtime?.returnLayerFromBackup,
        copyMethod: runtime?.copyLayerForUndo,
      };
    };
    type ReplayOwner = ReturnType<typeof captureReplayOwner>;
    let redoOwner: ReplayOwner | null = null;
    let undoOwner: ReplayOwner | null = null;
    // A step refused for want of room wrote nothing, so there is nothing to put back. Putting the pixels back asks for
    // the same room: refused again, it would lock the photo.
    let refusedUntouched = false;
    const putBack = (restorePixels: () => void) => {
      if (!refusedUntouched) restorePixels();
      refusedUntouched = false;
    };
    const restore = (side: Side, expectedLayer: Layer, owner: ReplayOwner | null): void => {
      refusedUntouched = false;
      if (!owner) throw new Error(REPLACE_CONTENTS_COPY.historyOwnerLost);
      const state = owner.state.deref();
      const runtime = owner.runtime?.deref();
      const restoreMethod = owner.restoreMethod;
      const copyMethod = owner.copyMethod;
      const bridge = state?.resourceBridge;
      const current = useEditorStore.getState();
      if (!state || !runtime || !bridge || !restoreMethod || !copyMethod || runtime.returnLayerFromBackup !== restoreMethod || runtime.copyLayerForUndo !== copyMethod
        || compositorRef.current !== runtime || current.document !== state.document
        || current.history !== state.history || current.documentReplacementEpoch !== state.documentReplacementEpoch
        || current.resourceBridge !== bridge || current.activeLayerId !== state.activeLayerId
        || current.selectedLayerIds !== state.selectedLayerIds || current.activeEditTarget !== state.activeEditTarget
        || !state.document || state.document.id !== currentDocument.id
        || findLayerById(state.document.layers, target.id) !== expectedLayer) {
        throw new Error(REPLACE_CONTENTS_COPY.historyOwnerLost);
      }
      // Stopped before the exchange: the layer never changed.
      if (shown === side) return;
      const replayTabs = useDocumentTabsStore.getState();
      const replayAdmission = admitPredictedDocumentByteGrowth({
        beforeDocument: state.document,
        predictedAfterRetainedBytes: estimateDocumentRetainedBytes(state.document) + reservation.replay
          + documentTabsMemoryBytes(replayTabs.tabs, replayTabs.activeTabId ?? undefined),
        historyBytes: state.history.estimatedMemoryBytes,
        additionalCommandHistoryBytes: 0,
      });
      if (!replayAdmission.admitted) {
        refusedUntouched = true;
        throw new HistoryStepOverLimitError(replayAdmission.refusal);
      }
      const assertReplayOwner = () => {
        const latest = useEditorStore.getState();
        if (compositorRef.current !== runtime || latest.document !== state.document || latest.history !== state.history
          || latest.documentReplacementEpoch !== state.documentReplacementEpoch || latest.resourceBridge !== bridge
          || latest.activeLayerId !== state.activeLayerId || latest.selectedLayerIds !== state.selectedLayerIds
          || latest.activeEditTarget !== state.activeEditTarget || runtime.returnLayerFromBackup !== restoreMethod || runtime.copyLayerForUndo !== copyMethod)
          throw new Error(REPLACE_CONTENTS_COPY.historyOwnerChanged);
      };
      assertReplayOwner();
      const leaving = contents[shown];
      try {
        holdContents(runtime, target.id, leaving);
      } catch (error) {
        if (!(error instanceof TextureRefusedError) && !graphicsMemoryJustRefused()) throw error;
        assertReplayOwner();
        // Only a copy was refused; the layer still shows what it did.
        refusedUntouched = true;
        throw error instanceof TextureRefusedError ? error : new TextureRefusedError('No graphics memory for the layer of this History step.');
      }
      try {
        show(runtime, side);
      } catch (error) {
        if (shown !== side) releaseHeldContents(runtime, leaving);
        throw error;
      }
      assertReplayOwner();
    };
    const verify = (side: Side): void => {
      const runtime = compositorRef.current;
      const state = useEditorStore.getState();
      if (!runtime || !state.resourceBridge || runtime.captureLayerHistoryResourceProof !== methods.proof) throw new Error(REPLACE_CONTENTS_COPY.historyUnavailable);
      const matches = shown === side && stillShows !== null && stillShows();
      const latest = useEditorStore.getState();
      if (compositorRef.current !== runtime || runtime.captureLayerHistoryResourceProof !== methods.proof
        || latest.document !== state.document || latest.history !== state.history
        || latest.documentReplacementEpoch !== state.documentReplacementEpoch || latest.resourceBridge !== state.resourceBridge
        || !matches) {
        throw new Error(REPLACE_CONTENTS_COPY.historyVerifyFailed);
      }
    };
    let witness: DocumentCommitWitness | null;
    try {
      holdContents(compositor, target.id, oldContents);
      show(compositor, 'new');
      assertOwner(false);
      publishing = true;
      witness = useEditorStore.getState().commitCompletedDocumentResourceCommand(
        'Replace contents', currentDocument, after,
        () => { redoOwner = captureReplayOwner(); restore('new', target, redoOwner); },
        () => { undoOwner = captureReplayOwner(); restore('old', afterLayer, undoOwner); },
        [...heldContentsIdList(oldContents), ...heldContentsIdList(newContents)], retainedBytes,
        {
          onRetire: () => { stillShows = null; redoOwner = null; undoOwner = null; },
          resourceReplayRecovery: {
            compensateRedo: () => putBack(() => restore('old', target, redoOwner)),
            compensateUndo: () => putBack(() => restore('new', afterLayer, undoOwner)),
            verifyPublishedRedo: () => verify('new'),
            verifyPublishedUndo: () => verify('old'),
          },
        },
      );
      if (!witness) throw new Error(REPLACE_CONTENTS_COPY.publicationFailed);
    } catch (error) {
      if (shown !== 'old') {
        let ownerIsCurrent = false;
        try { assertOwner(false); ownerIsCurrent = true; } catch { /* A replacement owner must not receive old pixels. */ }
        if (ownerIsCurrent) show(compositor, 'old');
      }
      throw error;
    }
    const command = outcome && commandPublishedForWitness(witness), now = useEditorStore.getState();
    if (outcome && command && now.document) {
      const undo = undoNotificationAction(now.document, now.documentReplacementEpoch, command);
      const cutNext = outcome === 'whole';
      showToast(told(REPLACE_CONTENTS_COPY.cutOut[outcome](target.name)), 'success', outcome === 'not-found' ? undo : { ...undo, second: {
        label: cutNext ? REPLACE_CONTENTS_COPY.cutOutToo : REPLACE_CONTENTS_COPY.showWhole,
        run: () => {
          undo.run();
          // An Undo that was refused, or came too late, leaves the picture as it is.
          if (useEditorStore.getState().history.undoStack.at(-1) === command) return;
          rememberSwapCutsOut(cutNext);
          again();
        },
      } }, undefined, undoableNotificationPolicy(currentDocument.id, command));
      return;
    }
    showDocumentEditSuccess(showToast, told(target.smartObject?.originalSourceId ? smartObjectPreviewCopy.replacedOriginal : REPLACE_CONTENTS_COPY.success(target.name)), witness);
  } catch (error) {
    // A step that is in History owns both, and frees them when it goes.
    if (!publishing || useEditorStore.getState().history === initial.history) {
      for (const held of [oldContents, newContents]) releaseHeldContents(compositor, held);
    }
    throw error;
  } finally {
    closeOpenedPicture(opened);
  }
}
