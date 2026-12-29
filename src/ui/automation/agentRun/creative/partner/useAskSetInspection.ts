import { acquireHubAskTransientLease } from '@/lib/shell/agentWorkspaceLayout';
import { useCallback, useRef } from 'react';
import { wordsFor } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import type { ProductToneSample } from '@/lib/marketplace/toneMatch';
import { useEditorStore } from '@/state/editorStore';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { ASK_SET_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY, POINT_FIX_MISS_COPY, pointFixMissFor, type PointFixMiss } from './askSetReviewCopy';
import type { AskSetTileView, InternalTileData, AskSetInspectionView, AskSetPrepContext, AskSetPrepInputs } from './askSetTypes';
import {
  PREVIEW_THUMB_MAX_EDGE,
  askSetGeometrySize,
  cutTileSubject,
  clickFaceIsProductPrint,
  compileTileOperations,
  tilePreviewInput,
  toneAgainstFrozenSet,
  describeDefaultTileNote,
  deliveredTileTone,
} from './askSetTilePure';
import type { Document } from '@/model/Document';
import { intentForPhoto } from '@/lib/automation/agent/creativePartner/setPhotoIntent';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ReferenceLookProfile } from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import type { SetFollowUpConversationState, SetFollowUpLog } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';

interface AskSetInspectionNeeds {
  readonly transientLeaseDepthRef: MutableRefObject<number>;
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly setInspection: Dispatch<SetStateAction<AskSetInspectionView | null>>;
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly followUpStateRef: MutableRefObject<SetFollowUpConversationState>;
  readonly actionsRef: MutableRefObject<CanvasActions | null>;
  readonly resolveLiveTileSource: (entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null; }, projectSnapshot?: LibraryProject | null | undefined) => Promise<{ readonly kind: 'document'; readonly stamp: string; readonly doc: Document; } | { readonly kind: 'snapshot'; readonly stamp: string; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly tileDocumentId: string; } | { readonly kind: 'handle'; readonly stamp: string; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly file: File; readonly byteHash: string | null; }>;
  readonly makePngUrl: (pngBytes: Uint8Array<ArrayBufferLike>) => string;
  readonly intent: AskSetCompiledIntent | null;
  readonly reviewRevisionRef: MutableRefObject<number>;
  readonly referenceProfileRef: MutableRefObject<ReferenceLookProfile | null>;
  readonly preparingRef: MutableRefObject<boolean>;
  readonly prepContextRef: MutableRefObject<AskSetPrepContext | null>;
  readonly newSetPendingRef: MutableRefObject<object | null>;
  readonly keepAbortRef: MutableRefObject<AbortController | null>;
  readonly inspectionTileRef: MutableRefObject<string | null>;
  readonly inspectionRef: MutableRefObject<AskSetInspectionView | null>;
  readonly frozenToneSamplesRef: MutableRefObject<ReadonlyMap<string, ProductToneSample>>;
  readonly followUpLogRef: MutableRefObject<SetFollowUpLog>;
  readonly fixAbortRef: MutableRefObject<AbortController | null>;
  readonly syncTileWords: (tileId: string, activeIntent: AskSetCompiledIntent, expectedReviewRevision: number, patchView: (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView) => Partial<AskSetTileView>, signal?: AbortSignal | undefined) => Promise<'stale' | 'updated' | 'unchanged' | 'frozen' | 'failed'>;
  readonly settleRetryJudgement: (ctx: AskSetPrepContext, inputs: AskSetPrepInputs, signal: AbortSignal) => Promise<boolean>;
  readonly refuseWhileBusy: (engineKeep?: boolean) => boolean;
  readonly markDraftNotUpdated: (tileId: string, note: string) => void;
  readonly isTileFrozen: (tileId: string) => boolean;
  readonly isCurrentPrep: (ctx: { readonly generation: number; }) => boolean;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
}

export function useAskSetInspection(needs: AskSetInspectionNeeds) {
  const { transientLeaseDepthRef, tilesRef, setInspection, internalMapRef, followUpStateRef, actionsRef, resolveLiveTileSource, makePngUrl, intent: setIntent, reviewRevisionRef, referenceProfileRef, preparingRef, prepContextRef, newSetPendingRef, keepAbortRef, inspectionTileRef, inspectionRef, frozenToneSamplesRef, followUpLogRef, fixAbortRef, syncTileWords, settleRetryJudgement, refuseWhileBusy, markDraftNotUpdated, isTileFrozen, isCurrentPrep, commitTiles } = needs;
  const inspectionRequestIdRef = useRef(0);
  const closeInspection = useCallback(() => {
    inspectionRequestIdRef.current += 1;
    setInspection(null);
  }, [setInspection]);
  const inspectTile100 = useCallback(
    async (tileId: string) => {
      const actions = actionsRef.current;
      const internal = internalMapRef.current.get(tileId);
      const tile = tilesRef.current.find(t => t.id === tileId);
      const intent = setIntent && intentForPhoto(setIntent, internal?.projectRefId);
      if (!actions?.inspectAskSetFullSize || !internal || !tile || !intent) return;
      const requestId = ++inspectionRequestIdRef.current;
      const isCurrentInspection = () =>
        inspectionRequestIdRef.current === requestId && internalMapRef.current.get(tileId) === internal;

      followUpStateRef.current = {
        ...followUpStateRef.current,
        lastFocusedOrdinals: [tile.ordinal],
      };

      setInspection({
        tileId: tile.id,
        ordinal: tile.ordinal,
        name: tile.name,
        loading: true,
        width: 0,
        height: 0,
        beforeUrl: null,
        afterUrl: null,
        error: null,
        draftUrl: tile.afterUrl,
      });

      const isEngineDraft = Boolean(tile.engineDraft);
      const initialEngineTask = isEngineDraft ? internal.engineController?.getSnapshot() : null;
      // The candidate the tile shows now: a later one is never drawn here, so the view matches `draftUrl`.
      const engineCandidate = initialEngineTask?.candidates.find(item => item.id === initialEngineTask.selectedCandidateId)
        ?? (isEngineDraft ? internal.engineKept : undefined);
      const hasEngineCandidate = Boolean(engineCandidate);
      const originalOnly = !tile.afterUrl || (isEngineDraft && !hasEngineCandidate);
      const skipOnDeviceOps = originalOnly || isEngineDraft;
      const inspectReq = {
        label: intent.summaryLabel,
        operations: skipOnDeviceOps ? [] : internal.operations,
        geometrySize: askSetGeometrySize(internal),
        backgroundFill: skipOnDeviceOps ? null : intent.backgroundFill,
        toneAdjustment: !skipOnDeviceOps && (internal.toneAdjustment?.regional || (intent.backgroundFill && internal.cutout))
          ? internal.toneAdjustment : null,
        cutout: skipOnDeviceOps ? null : internal.cutout,
      };

      const wasHubOpen = useEditorStore.getState().hubOpen;
      const releaseHubLease = wasHubOpen ? acquireHubAskTransientLease() : null;
      transientLeaseDepthRef.current += 1;
      try {
        let pair: { width: number; height: number; beforeWidth?: number; beforeHeight?: number; beforePng: Uint8Array; afterPng: Uint8Array };
        const resolved = await resolveLiveTileSource(internal);
        if (tile.status !== 'kept' && internal.sourceStamp && resolved.stamp !== internal.sourceStamp) {
          throw new Error(ASK_SET_COPY.changed);
        }

        if (resolved.kind === 'document') {
          pair = await actions.inspectAskSetFullSize(resolved.doc, inspectReq);
        } else if (resolved.kind === 'snapshot') {
          pair = await actions.withTransientLibrarySnapshotDocument(
            { tileDocumentId: resolved.tileDocumentId, title: resolved.ref.title },
            async () => {
              const doc = useEditorStore.getState().document;
              if (!doc) throw new Error('Photo unavailable.');
              return actions.inspectAskSetFullSize!(doc, inspectReq);
            },
            { isolateDocument: true, ...(wasHubOpen ? { preserveHubOnOpen: true } : {}) },
          );
        } else {
          pair = await actions.withTransientImageDocument(
            resolved.file,
            async () => {
              const doc = useEditorStore.getState().document;
              if (!doc) throw new Error('Photo unavailable.');
              return actions.inspectAskSetFullSize!(doc, inspectReq);
            },
            { isolateDocument: true, ...(wasHubOpen ? { preserveHubOnOpen: true } : {}) },
          );
        }

        if (isEngineDraft && engineCandidate) {
          const taskSource = internal.engineController?.getSnapshot().source ?? internal.engineKept?.source;
          const selectedCandidate = engineCandidate;
          // Dynamic import mirrors useAskSetEngine so agent-ask-set adds no static cross-chunk import.
          const { decodeGeneralImagePixels, encodeGeneralImagePng } = await import('@/lib/automation/generalImage/pixels');
          const candidateRgba = decodeGeneralImagePixels(selectedCandidate.pixels);
          if (!candidateRgba) throw new Error(ASK_SET_COPY.previewFailed);
          const afterPng = await encodeGeneralImagePng(selectedCandidate.pixels.width, selectedCandidate.pixels.height, candidateRgba);
          let beforePng: Uint8Array = pair.beforePng;
          let beforeWidth = pair.beforeWidth ?? pair.width;
          let beforeHeight = pair.beforeHeight ?? pair.height;
          // After Keep, the live photo already holds the kept edit; use the task's captured source for Before when available.
          if (tile.status === 'kept' && taskSource) {
            const sourceRgba = decodeGeneralImagePixels(taskSource);
            if (sourceRgba) {
              beforePng = await encodeGeneralImagePng(taskSource.width, taskSource.height, sourceRgba);
              beforeWidth = taskSource.width;
              beforeHeight = taskSource.height;
            }
          }
          if (!isCurrentInspection()) return;
          const beforeUrl = makePngUrl(beforePng);
          const afterUrl = makePngUrl(afterPng);
          setInspection(current =>
            current?.tileId === tile.id && isCurrentInspection()
              ? {
                  ...current,
                  loading: false,
                  sourceStamp: resolved.stamp,
                  width: selectedCandidate.pixels.width,
                  height: selectedCandidate.pixels.height,
                  beforeWidth,
                  beforeHeight,
                  beforeUrl,
                  afterUrl,
                }
              : current,
          );
          return;
        }

        if (!isCurrentInspection()) return;
        const { askSetInspectionRegions } = await import('./askSetInspectionRegions');
        if (!isCurrentInspection()) return;
        const regions = askSetInspectionRegions(internal.cutout, intent.backgroundFill);
        const beforeUrl = makePngUrl(pair.beforePng);
        const afterUrl = originalOnly ? null : makePngUrl(pair.afterPng);
        setInspection(current =>
          current?.tileId === tile.id && isCurrentInspection()
            ? {
                ...current,
                loading: false,
                sourceStamp: resolved.stamp,
                ...regions,
                width: pair.width,
                height: pair.height,
                beforeWidth: pair.beforeWidth,
                beforeHeight: pair.beforeHeight,
                beforeUrl,
                afterUrl,
              }
            : current,
        );
      } catch (error) {
        if (!isCurrentInspection()) return;
        setInspection(current =>
          current?.tileId === tile.id && isCurrentInspection()
            ? {
                ...current,
                loading: false,
                error: error instanceof Error && error.message === ASK_SET_COPY.changed ? ASK_SET_COPY.changed : ASK_SET_COPY.previewFailed,
              }
            : current,
        );
      } finally {
        if (!wasHubOpen && useEditorStore.getState().hubOpen) {
          useEditorStore.getState().leaveHubForAsk();
        } else if (wasHubOpen && !useEditorStore.getState().hubOpen) {
          useEditorStore.getState().setHubOpen(true);
        }
        releaseHubLease?.();
        transientLeaseDepthRef.current = Math.max(0, transientLeaseDepthRef.current - 1);
      }
    },
    [setIntent, makePngUrl, resolveLiveTileSource, actionsRef, followUpStateRef, internalMapRef, setInspection, tilesRef, transientLeaseDepthRef],
  );

  /**
   * Redoes a needs-check tile's cutout guided by the point the person clicked (normalized 0–1 in the
   * source photo) and checks it again. A pass makes the draft ready like any other; it is never kept here.
   * A miss leaves the earlier draft exactly as it was. Nothing touches the document.
   */
  const fixTileAtPoint = useCallback(
    async (tileId: string, point: { readonly x: number; readonly y: number }) => {
      const internal = internalMapRef.current.get(tileId);
      const tile = tilesRef.current.find(item => item.id === tileId);
      const rgba = internal?.workingRgba;
      const intent = setIntent && intentForPhoto(setIntent, internal?.projectRefId);
      if (refuseWhileBusy()) return;
      if (
        !intent?.backgroundFill || !internal || !rgba || !tile
        || preparingRef.current || newSetPendingRef.current || keepAbortRef.current || isTileFrozen(tileId)
        || tile.status !== 'ready' || tile.busyAction !== null || tile.skipped || !tile.pointRepairable || tile.matteConfidence !== 'low'
        || !Number.isFinite(point.x) || !Number.isFinite(point.y)
      ) {
        return;
      }
      const patch = (update: Partial<AskSetTileView>) => {
        commitTiles(current => current.map(item => (item.id === tileId ? { ...item, ...update } : item)));
      };
      if (
        inspectionRef.current?.tileId === tileId
        && inspectionRef.current.sourceStamp
        && internal.sourceStamp
        && inspectionRef.current.sourceStamp !== internal.sourceStamp
      ) {
        patch({ busyAction: null, note: ASK_SET_COPY.changed });
        return;
      }
      fixAbortRef.current?.abort();
      const abort = new AbortController();
      fixAbortRef.current = abort;
      const { signal } = abort;
      const activeIntent = intent;
      const fixReviewRevision = reviewRevisionRef.current;
      const backgroundFill = intent.backgroundFill;
      followUpStateRef.current = { ...followUpStateRef.current, lastFocusedOrdinals: [tile.ordinal] };
      const isCurrent = () => !signal.aborted && internalMapRef.current.get(tileId) === internal;
      patch({ busyAction: 'fixing', note: COPY.noteFixingCutout });

      let fixed = false;
      let sourceChanged = false;
      let workerFailed = false;
      let miss: PointFixMiss = 'failed';
      let framingIssue: string | undefined;
      try {
        if (internal.sourceStamp) {
          const liveBefore = await resolveLiveTileSource(internal);
          if (!isCurrent()) return;
          if (liveBefore.stamp !== internal.sourceStamp) {
            sourceChanged = true;
            return;
          }
        }
        const segmentation = await import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
        const working = { width: internal.workingWidth, height: internal.workingHeight, data: rgba };
        const clamped = { x: Math.min(1, Math.max(0, point.x)), y: Math.min(1, Math.max(0, point.y)) };
        // Only a "Choose the Product" photo flagged for a person or pet may release a face on the click: only it asks
        // for the selfie model's person matte.
        const faceReleasable = tile.hasFace && tile.subjectReview === 'choose-product';
        const cut = await cutTileSubject(segmentation, working, tileId, signal, clamped, faceReleasable);
        if (!isCurrent()) return;
        // Point repair isolates a single product; reject person/pet masks and respect the set's subject filter.
        // A photo already flagged for a person or pet and offered as "Choose the Product" is the exception, as on
        // the project screens: a face the click cut finds is released only when it is print on the clicked product
        // against the selfie model's matte (`clickedFaceIsProductPrint`). A real person clicked by mistake, a missing
        // matte or a failed check keeps the face, and the photo keeps "Choose the Product".
        const faceOverridden = cut.hasFace && faceReleasable && await clickFaceIsProductPrint(cut.faceEvidence, working);
        if (!isCurrent()) return;
        if (cut.hasFace && !faceOverridden) { miss = 'person'; return; }
        if (activeIntent.subjectFilter === 'portrait') { miss = 'people-only'; return; }
        const pointedHasFace = cut.hasFace && !faceOverridden;
        const analyzed = await askPreparationWorkerClient.analyzeSetTile(
          {
            tileId,
            width: working.width,
            height: working.height,
            rgba,
            cutoutAlpha: cut.seed?.workingAlpha ?? null,
            cutoutWidth: cut.seed?.workingWidth,
            cutoutHeight: cut.seed?.workingHeight,
            cutoutMethod: cut.method,
            cutoutPoint: clamped,
            priorCutoutAlpha: internal.cutout
              && internal.cutout.workingWidth === working.width
              && internal.cutout.workingHeight === working.height
              ? internal.cutout.workingAlpha
              : null,
            cutoutRefusalReason: cut.refusal,
            hasFace: pointedHasFace,
            needsCutout: true,
            frameSubjectRequested: Boolean(backgroundFill.frameSubject),
            previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
          },
          signal,
        );
        if (!isCurrent()) return;
        // The worker's ok:false (null) is a failure, not a miss: the photo goes to its error with Retry.
        if (!analyzed) {
          workerFailed = true;
          return;
        }
        if (!cut.seed || analyzed.matteConfidence === 'low') {
          miss = pointFixMissFor(analyzed.matteReason);
          return;
        }
        // The set's judgement first, as a Retry settles it (settleRetryJudgement): after a Stop that came before the
        // run's settle pass, the fix is planned against the settled tone pool, never the run's partial one.
        const prepCtx = prepContextRef.current;
        if (prepCtx && isCurrentPrep(prepCtx)) {
          const inputs = prepCtx.inputs ?? await prepCtx.loadInputs(signal);
          if (!isCurrent()) return;
          if (inputs && !await settleRetryJudgement(prepCtx, inputs, signal)) { miss = 'interrupted'; return; }
          if (!isCurrent()) return;
        }

        // The sample the fix stores (the worker's measure with the photo's product group) is the one it plans tone
        // from, so a Retry of the point-fixed photo, which plans from the stored sample, reproduces the fix exactly.
        const toneSample: ProductToneSample = { ...analyzed.toneSample, productGroup: internal.toneSample?.productGroup };
        let toneAdjustment = internal.toneAdjustment;
        if (activeIntent.toneMatch !== 'none') {
          const { planSetToneMatch } = await import('@/lib/marketplace/toneMatch');
          toneAdjustment = toneAgainstFrozenSet(planSetToneMatch, [...frozenToneSamplesRef.current.values()], toneSample, activeIntent);
        }
        const candidate: InternalTileData = {
          ...internal,
          revision: internal.revision + 1,
          statsSample: { width: analyzed.statsWidth, height: analyzed.statsHeight, rgba: analyzed.statsRgba },
          statistics: analyzed.statistics,
          sharpnessScore: analyzed.sharpnessScore,
          toneSample,
          toneAdjustment,
          cutout: { ...cut.seed, hasFace: pointedHasFace, matteConfidence: analyzed.matteConfidence, sourceBorderContact: analyzed.sourceBorderContact },
          steerWords: wordsFor(internal.ordinal, followUpLogRef.current),
          drafted: true,
          chosenPoint: { point: clamped, faceOverridden, hasFace: pointedHasFace, sourceStamp: internal.sourceStamp },
          defaultNote: COPY.notePointFixed(describeDefaultTileNote(activeIntent, 'high')),
        };
        compileTileOperations(candidate, activeIntent, referenceProfileRef.current);
        const delivered = activeIntent.toneMatch !== 'none' ? deliveredTileTone(candidate, activeIntent, referenceProfileRef.current) : null;
        if (delivered) candidate.defaultNote = [...delivered.notes, candidate.defaultNote].filter(Boolean).join(' · ');
        const rendered = await askPreparationWorkerClient.renderSetTilePreview(tilePreviewInput(candidate, activeIntent, rgba), signal);
        if (!isCurrent()) return;
        if (!rendered) {
          workerFailed = true;
          return;
        }
        if (rendered.framingIssue) { framingIssue = rendered.framingIssue; return; }
        if (internal.sourceStamp) {
          const liveAfter = await resolveLiveTileSource(internal);
          if (!isCurrent()) return;
          if (liveAfter.stamp !== internal.sourceStamp) {
            sourceChanged = true;
            return;
          }
        }

        // The frozen tone samples stay as they were: they are the target the siblings were drafted with, and a
        // later Retry is matched to that same target. The fixed photo itself is planned from outside them.
        internalMapRef.current.set(tileId, candidate);
        fixed = true;
        patch({
          busyAction: null,
          afterUrl: makePngUrl(rendered.afterPng),
          matteConfidence: 'high',
          subjectReview: null,
          productChosen: true,
          toneOutcome: delivered?.outcome,
          checked: true,
          hasFace: pointedHasFace,
          warmthScore: rendered.warmthScore,
          brightnessScore: rendered.brightnessScore,
          colorRangeFractions: analyzed.statistics?.colorRangeFractions,
          note: candidate.defaultNote,
        });
      } catch {
        // A thrown step (the cutout runtime included) is the `failed` miss below; the earlier draft stays.
      } finally {
        if (!fixed && workerFailed && isCurrent()) {
          markDraftNotUpdated(tileId, ASK_SET_COPY.previewFailed);
        } else if (!fixed && internalMapRef.current.get(tileId) === internal) {
          patch({
            busyAction: null,
            note: signal.aborted ? internal.defaultNote : sourceChanged ? ASK_SET_COPY.changed : framingIssue ?? POINT_FIX_MISS_COPY[miss],
          });
        }
        // Words given or undone while the photo was being fixed reach it now, whether the fix landed, missed, was
        // refused or stopped (every early return passes here): the follow-ups skipped it while it was busy. A
        // newer review is left alone.
        void syncTileWords(tileId, activeIntent, fixReviewRevision, () => ({}));
      }
      if (fixed && inspectionTileRef.current === tileId) void inspectTile100(tileId);
    },
    [commitTiles, inspectTile100, setIntent, isCurrentPrep, isTileFrozen, makePngUrl, markDraftNotUpdated, refuseWhileBusy, resolveLiveTileSource,
      settleRetryJudgement, syncTileWords, fixAbortRef, followUpLogRef, followUpStateRef, frozenToneSamplesRef, inspectionRef, inspectionTileRef, internalMapRef, keepAbortRef, newSetPendingRef, prepContextRef, preparingRef, referenceProfileRef, reviewRevisionRef, tilesRef],
  );
  return { inspectTile100, closeInspection, fixTileAtPoint };
}
