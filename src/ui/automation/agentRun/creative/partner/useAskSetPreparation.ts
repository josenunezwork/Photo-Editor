import { needsConnection } from '@/lib/segmentation/modelStart';
import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { readAskSetBindingFacts } from './scope/askScopeFacts';
import { bindAskSet } from './scope/askSetScope';
import type { AskSetVia, AskSetBinding, AskScopeFacts } from './scope/askSetScope';
import { useCallback } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { deriveReferenceLookProfile } from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import type { ReferenceLookProfile } from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import { appendSetFollowUpWords, wordsFor } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { refsWithLibraryThumbnailDataUrls } from '@/lib/library/libraryDb';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import type { ImageToneAdjustment, ProductToneSample } from '@/lib/marketplace/toneMatch';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { projectLinkedFailureMessage } from '@/ui/projects/projectLinkedCopy';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { openProjectHub } from '@/lib/shell/projectHub';
import { requestProjectMethods } from '@/ui/projects/projectMethodsRequest';
import { projectAskPhotoStorageKey } from '@/ui/projects/projectAskPhotoMemory';
import { getProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { projectEditorSession, projectSessionHasUnsavedEdit } from '@/ui/projects/projectEditorSession';
import { photoMeasurementFileKey, photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import { intentForPhoto } from '@/lib/automation/agent/creativePartner/setPhotoIntent';
import { measuredCorrectionHeldBack } from '@/lib/automation/agent/creativePartner/setPhotoOperations';
import { peekReusablePhotoLook } from './host/askDocumentConversations';
import { ASK_DOCUMENT_COPY } from './host/askDocumentCopy';
import { askSetLinkedFileStamp, askSetStampNeedsDigest } from './askSetSourceRevision';
import type { AskSetReplyHandler } from './askSetReplies';
import { askSetToneSummary, countAskSetOutcomes } from './askSetProgress';
import { setWordsReshapePhotos } from '@/lib/automation/agent/creativePartner/setDirectWords';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
import { clearProjectTriage } from '@/ui/projects/projectTriageActions';
import { onlySoManyPhotosHere } from '@/ui/projects/photoNameList';
import { resolveAskSetTargets, type AskSetExactPhotos, type AskSetRememberedScope } from './askSetTargets';
import { ASK_SET_COPY, ASK_SET_GRID_COPY, ASK_SET_SCOPE_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY, wayWithoutEngine } from './askSetReviewCopy';
import { askSetGridHosted, askSetGridResults, askSetNeedsPanel } from './askSetGridResults';
import { FIRST_THREE_COPY, pickFirstThree, type CarriedSetWords, type PhotoToChoose } from './pickFirstThree';
import type { FirstThreePhoto } from '@/lib/automation/agent/creativePartner/chooseFirstThree';
import type {
  AskSetResolvedScope,
  AskSetSample,
  AskSetTileView,
  InternalTileData,
  AskSetPrepTarget,
  AskSetTonePool,
  AskSetPrepInputs,
  AskSetPrepContext,
  AskSetPrepOutcome,
  AskSetReplanTileData,
} from './askSetTypes';
import { SHOW_THREE_FROM } from '@/lib/automation/agent/creativePartner/chooseFirstThree';
import {
  SET_LANES,
  isBlurryAgainstSet,
  setSharpnessMedian,
  sameWords,
  showsOwnState,
  photoRecordKey,
  WORKING_DECODE_MAX_EDGE,
  PREVIEW_THUMB_MAX_EDGE,
  cutoutFromSourceAlpha,
  cutTileSubject,
  compileTileOperations,
  replanSetToneAdjustments,
  toneAgainstFrozenSet,
  decodeFileWorkingPixels,
  downsampleBuffer,
  isEngineOnlySetIntent,
  askSetCropPlacement,
  askSetGeometrySize,
  askSetIntentReshapes,
  describeDefaultTileNote,
  deliveredTileTone,
} from './askSetTilePure';
import { askSetInstructions } from './askSetInstructions';
import { showsThreeFirst, MAX_ASK_SET_PHOTOS, type AskActiveScope } from './askSetProjectScope';
import type { AskSetSettledJudgement, PreservedKeptRecord } from './askSetTypes';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import type { SetFollowUpLog } from '@/lib/automation/agent/creativePartner/setFollowUpResolver';

interface AskSetSourceReadsNeeds {
  readonly actionsRef: MutableRefObject<CanvasActions | null>;
  readonly engineSourceGateRef: MutableRefObject<Promise<void>>;
}

export function useAskSetSourceReads(needs: AskSetSourceReadsNeeds) {
  const { actionsRef, engineSourceGateRef } = needs;
  const resolveLiveTileSource = useCallback(
    async (
      entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null },
      projectSnapshot?: LibraryProject | null,
    ): Promise<
      | {
          readonly kind: 'document';
          readonly stamp: string;
          readonly doc: NonNullable<ReturnType<typeof useEditorStore.getState>['document']>;
        }
      | {
          readonly kind: 'snapshot';
          readonly stamp: string;
          readonly project: LibraryProject;
          readonly ref: LibraryDocumentRef;
          readonly tileDocumentId: string;
        }
      | {
          readonly kind: 'handle';
          readonly stamp: string;
          readonly project: LibraryProject;
          readonly ref: LibraryDocumentRef;
          readonly file: File;
          /** The file's sha256 when the stamp needed it (folder sources), so Keep does not hash it twice. */
          readonly byteHash: string | null;
        }
    > => {
      const actions = actionsRef.current;
      const tabsState = useDocumentTabsStore.getState();
      const activeDoc = useEditorStore.getState().document;

      if (entry.tabId) {
        const tab = tabsState.tabs.find(item => item.id === entry.tabId);
        const doc = entry.tabId === tabsState.activeTabId ? activeDoc : tab?.session?.document ?? null;
        if (!doc) throw new Error('Photo unavailable.');
        return {
          kind: 'document',
          stamp: `doc:${doc.id}:${doc.revision}:${doc.width}:${doc.height}`,
          doc,
        };
      }

      if (entry.projectId && entry.projectRefId) {
        const project = projectSnapshot ?? useLibraryStore.getState().projects.find(p => p.id === entry.projectId) ?? null;
        if (project) {
          const openSession = projectEditorSession(
            entry.projectId,
            entry.projectRefId,
            tabsState.tabs,
            tabsState.activeTabId,
            activeDoc,
          );
          if (openSession && (actions?.sampleAskSetDocument || actions?.inspectAskSetFullSize)) {
            const doc = openSession.document;
            return {
              kind: 'document',
              stamp: `doc:${doc.id}:${doc.revision}:${doc.width}:${doc.height}`,
              doc,
            };
          }
          const ref = project.documents.find(item => item.id === entry.projectRefId);
          if (!ref || ref.source.kind === 'placeholder') throw new Error(COPY.noteSaveFailed);
          if (ref.source.kind === 'snapshot') {
            return {
              kind: 'snapshot',
              stamp: `snap:${project.id}:${ref.id}:${ref.source.tileDocumentId}`,
              project,
              ref,
              tileDocumentId: ref.source.tileDocumentId,
            };
          }
          const read = await readLinkedFile(ref.source, { mustBe: ref, prompt: true });
          if (!read.ok) throw 'error' in read ? read.error : new Error(COPY.noteSaveFailed);
          const file = read.file;
          const stampDigest = askSetStampNeedsDigest(ref.source)
            ? await (await import('@/lib/automation/core/digest')).sha256Bytes(new Uint8Array(await file.arrayBuffer()))
            : null;
          return {
            kind: 'handle',
            stamp: askSetLinkedFileStamp(project.id, ref.id, ref.source, file, stampDigest),
            project,
            ref,
            file,
            byteHash: stampDigest,
          };
        }
      }

      throw new Error('Photo source unavailable.');
    },
    [actionsRef],
  );

  const readWorkingPixelsForTarget = useCallback(
    async (
      entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null },
      projectSnapshot: LibraryProject | null,
    ): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array; readonly sourceStamp: string; readonly tonePath?: string; readonly measuredKey?: string; readonly sourceSize?: InternalTileData['sourceSize'] }> => {
      const resolved = await resolveLiveTileSource(entry, projectSnapshot);
      if (resolved.kind === 'document') {
        const actions = actionsRef.current;
        if (!actions?.sampleAskSetDocument) throw new Error('Photo source unavailable.');
        const sampled = await actions.sampleAskSetDocument(resolved.doc, WORKING_DECODE_MAX_EDGE);
        // Check Consistency measures the saved photo: an open one with unsaved changes is not what was measured.
        const ref = (projectSnapshot ?? useLibraryStore.getState().projects.find(item => item.id === entry.projectId))?.documents.find(item => item.id === entry.projectRefId);
        const tabs = useDocumentTabsStore.getState();
        const session = ref && entry.projectId ? projectEditorSession(entry.projectId, ref.id, tabs.tabs, tabs.activeTabId, useEditorStore.getState().document) : null;
        const measuredKey = ref && session?.document === resolved.doc && !projectSessionHasUnsavedEdit(ref, session) ? photoMeasurementSourceKey(ref) : undefined;
        return { ...sampled, sourceStamp: resolved.stamp, measuredKey, sourceSize: { width: resolved.doc.width, height: resolved.doc.height } };
      }
      if (resolved.kind === 'snapshot') {
        const { loadProjectDocumentComposite } = await loadProjectDocuments();
        const comp = await loadProjectDocumentComposite(resolved.tileDocumentId);
        if (!comp) throw new Error(COPY.noteSaveFailed);
        return {
          ...downsampleBuffer(comp.data, comp.width, comp.height, WORKING_DECODE_MAX_EDGE),
          sourceStamp: resolved.stamp,
          sourceSize: { width: comp.width, height: comp.height },
          measuredKey: photoMeasurementSourceKey(resolved.ref),
        };
      }
      return {
        ...(await decodeFileWorkingPixels(resolved.file, WORKING_DECODE_MAX_EDGE)),
        sourceStamp: resolved.stamp,
        measuredKey: photoMeasurementSourceKey(resolved.ref) + photoMeasurementFileKey(resolved.file),
        tonePath: resolved.file.webkitRelativePath?.split('/').slice(1).join('/') || resolved.file.name,
      };
    },
    [resolveLiveTileSource, actionsRef],
  );

  const withEngineSourceGate = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    const previous = engineSourceGateRef.current;
    let release!: () => void;
    engineSourceGateRef.current = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try { return await action(); } finally { release(); }
  }, [engineSourceGateRef]);
  return { resolveLiveTileSource, readWorkingPixelsForTarget, withEngineSourceGate };
}

interface AskSetPreparationNeeds {
  readonly internalMapRef: MutableRefObject<Map<string, InternalTileData>>;
  readonly isTileFrozen: (tileId: string) => boolean;
  readonly commitTiles: (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => readonly AskSetTileView[];
  readonly judgementOf: (ctx: { readonly generation: number; }) => AskSetSettledJudgement | null;
  readonly readWorkingPixelsForTarget: (entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null; }, projectSnapshot: LibraryProject | null) => Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array<ArrayBufferLike>; readonly sourceStamp: string; readonly tonePath?: string | undefined; readonly measuredKey?: string | undefined; readonly sourceSize?: InternalTileData['sourceSize']; }>;
  readonly frozenToneSamplesRef: MutableRefObject<ReadonlyMap<string, ProductToneSample>>;
  readonly followUpLogRef: MutableRefObject<SetFollowUpLog>;
  readonly makePngUrl: (pngBytes: Uint8Array<ArrayBufferLike>) => string;
  readonly draftNote: (internal: InternalTileData) => string;
  readonly settleJudgement: (ctx: { readonly generation: number; }, patch: Partial<Omit<AskSetSettledJudgement, 'generation'>>) => void;
  readonly isCurrentPrep: (ctx: { readonly generation: number; }) => boolean;
  readonly tilesRef: MutableRefObject<readonly AskSetTileView[]>;
  readonly setScope: Dispatch<SetStateAction<AskActiveScope>>;
  readonly setProjectId: Dispatch<SetStateAction<string | null>>;
  readonly setPreparedCount: Dispatch<SetStateAction<number>>;
  readonly setOpen: Dispatch<SetStateAction<boolean>>;
  readonly setIntent: Dispatch<SetStateAction<AskSetCompiledIntent | null>>;
  readonly setFirstPreviewMs: Dispatch<SetStateAction<number | null>>;
  readonly setAllPreviewsMs: Dispatch<SetStateAction<number | null>>;
  readonly scopeRef: MutableRefObject<AskActiveScope>;
  readonly referenceProfileRef: MutableRefObject<ReferenceLookProfile | null>;
  readonly prepGenerationRef: MutableRefObject<number>;
  readonly prepContextRef: MutableRefObject<AskSetPrepContext | null>;
  readonly prepAbortRef: MutableRefObject<AbortController | null>;
  readonly pendingReferenceRef: MutableRefObject<AskSetCompiledIntent | null>;
  readonly pendingEngineReplyRef: MutableRefObject<AskSetReplyHandler | null>;
  readonly newSetPendingRef: MutableRefObject<object | null>;
  readonly keptRecordsRef: MutableRefObject<Map<string, PreservedKeptRecord>>;
  readonly followUpTurnRef: MutableRefObject<AbortController | null>;
  readonly chosenScopeRef: MutableRefObject<AskSetRememberedScope | null>;
  readonly setSample: (sample: AskSetSample | null) => void;
  readonly bindingBeforeNewSetRef: MutableRefObject<{ readonly binding: AskSetBinding | null; } | null>;
  readonly actionsRef: MutableRefObject<CanvasActions | null>;
  readonly tearDownReplacedSet: (preserveKept: boolean) => void;
  readonly stopEngineWork: () => void;
  readonly settleAt: (facts: AskScopeFacts) => void;
  readonly markPreparing: (value: boolean) => void;
  readonly markDraftNotUpdated: (tileId: string, note: string) => void;
  readonly haltSetChanges: (turnRunning: boolean) => void;
  readonly endNewSetWindow: () => void;
  readonly captureReply: () => AskSetReplyHandler | undefined;
  /** Answers the request whose drafts are on screen, for what becomes of them when the set closes; null while there are none. */
  readonly setReplyRef: MutableRefObject<AskSetReplyHandler | null>;
  readonly boundProjectId: () => string | null;
  readonly bindingRef: MutableRefObject<AskSetBinding | null>;
  readonly beginSetLifecycleEvent: (event: 'stop' | 'close' | 'retire' | 'prepare') => void;
}

export function useAskSetPreparation(needs: AskSetPreparationNeeds) {
  const { setReplyRef, internalMapRef, isTileFrozen, commitTiles, judgementOf, readWorkingPixelsForTarget, frozenToneSamplesRef, followUpLogRef, makePngUrl, draftNote, settleJudgement, isCurrentPrep, tilesRef, setScope, setProjectId, setPreparedCount, setOpen, setIntent, setFirstPreviewMs, setAllPreviewsMs, scopeRef, referenceProfileRef, prepGenerationRef, prepContextRef, prepAbortRef, pendingReferenceRef, pendingEngineReplyRef, newSetPendingRef, keptRecordsRef, followUpTurnRef, chosenScopeRef, setSample, bindingBeforeNewSetRef, actionsRef, tearDownReplacedSet, stopEngineWork, settleAt, markPreparing, markDraftNotUpdated, haltSetChanges, endNewSetWindow, captureReply, boundProjectId, bindingRef, beginSetLifecycleEvent } = needs;
  /**
   * The set-level blur check, applied once when the set's median settles (the run's settle pass, or the first Retry
   * after a Stop that came before it): every ready photo not kept is judged against the median. It sets only isBlurry
   * and leaves everything else alone; a photo still preparing or showing Retry is judged when it lands
   * (settleTilePrepared), against the same median.
   */
  const judgeSetBlur = useCallback((median: number) => commitTiles(current => current.map(tile => {
    if (tile.status !== 'ready' || isTileFrozen(tile.id)) return tile;
    const internal = internalMapRef.current.get(tile.id);
    const blurry = Boolean(internal && isBlurryAgainstSet(internal.sharpnessScore, median));
    return blurry === tile.isBlurry ? tile : { ...tile, isBlurry: blurry };
  })), [commitTiles, isTileFrozen, internalMapRef]);

  /**
   * The one place a photo's preparation ends ready (drafted, a product choice, a scene photo, set aside): its
   * preparation Retry flags are cleared, so its next Retry is routed by what it is now (an engine failure goes back
   * to the engine), and it gets the set's blur check. During the run the blur check waits for the set-level pass over
   * the settled median (judgeSetBlur); a Retry is judged at once against the median the set settled (setJudgementRef,
   * by generation: a Retry's context copy reads it). A set with no settled median leaves the flag as it is.
   */
  const settleTilePrepared = useCallback((tileId: string, ctx: AskSetPrepContext, drafted: boolean) => {
    const internal = internalMapRef.current.get(tileId);
    if (!internal) return;
    internal.prepFailed = false;
    internal.errorNote = undefined;
    // A photo that ends without a draft (set aside, a product choice, a scene photo) replaces whatever draft its
    // tile still showed (a Retry starts from an error that kept its last draft): no operations, outcome or
    // no-change mark of an old draft stay behind. Its own patch sets afterUrl.
    if (!drafted) {
      internal.operations = [];
      internal.toneAdjustment = null;
    }
    const median = judgementOf(ctx)?.median ?? null;
    commitTiles(current => current.map(item => {
      if (item.id !== tileId) return item;
      const isBlurry = median === null ? item.isBlurry : isBlurryAgainstSet(internal.sharpnessScore, median);
      const stale = !drafted && (item.toneOutcome !== undefined || item.noChange);
      return item.prepRetry || item.isBlurry !== isBlurry || stale
        ? { ...item, prepRetry: false, isBlurry, ...(drafted ? {} : { toneOutcome: undefined, noChange: false }) } : item;
    }));
  }, [commitTiles, judgementOf, internalMapRef]);

  /**
   * Reads one photo of the set and analyses it as its preparation would, and decides what the photo is (set aside,
   * a product choice or scene photo, or a draft). It writes nothing: no tile and no internal field. prepareSetTile
   * builds the photo's state from it; measureSetTile takes only the tone sample the run would have pooled. Throws on
   * a failed read or analysis.
   */
  const analyzeSetTarget = useCallback(
    async (
      entry: AskSetPrepTarget,
      ctx: AskSetPrepContext,
      inputs: AskSetPrepInputs,
      signal: AbortSignal,
      mode: 'set' | 'retry' | 'measure',
      chosen: InternalTileData['chosenPoint'],
    ) => {
      const { project } = ctx, compiled = intentForPhoto(ctx.compiled, entry.projectRefId);
      const { segmentationMod, toneMatchMod, unchangedReferenceTileId } = inputs;
      // A Retry reads only the photo the library holds now, never the run's snapshot. A photo the library
      // replaced or removed is never drafted from the old snapshot: its draft could not be kept. While the
      // library still holds the same photo, the snapshot names that same source, so reading it would repeat this
      // very read; a failure shows the error again and the next Retry reads again.
      const working = await readWorkingPixelsForTarget(entry, mode === 'set' ? project : null);
      if (signal.aborted) return 'aborted' as const;
      // The person's click belongs to the photo they clicked: a photo changed since is prepared as a new photo.
      const click = chosen && chosen.sourceStamp === working.sourceStamp ? chosen : undefined;

      let cutoutSeed = compiled.backgroundFill && compiled.subjectFilter !== 'portrait' ? cutoutFromSourceAlpha(working) : null;
      let cutoutMethod: SubjectCutoutMethod | null = null;
      let cutoutRefusalReason: 'more-than-one-product' | null = null;
      let hasFace = false;
      /** What the cut itself found, before any override: what the photo shows when the click does not land again. */
      let cutHasFace = false;
      /** The product finder could not load without a connection, so nothing is known about this photo's product. */
      let finderOffline = false;
      let cutSeed = cutoutSeed;

      if (segmentationMod && !cutoutSeed) {
        try {
          const cut = await cutTileSubject(segmentationMod, working, entry.id, signal, click?.point);
          if (signal.aborted) return 'aborted' as const;
          ({ seed: cutoutSeed, method: cutoutMethod, refusal: cutoutRefusalReason, hasFace } = cut);
          cutHasFace = hasFace;
          cutSeed = cutoutSeed;
          // The point fix overrode the face flag on the cutout its click made: a Retry that cuts the same photo from
          // the same click and finds the same flag stores exactly what the fix stored (its face flag on its seed).
          // Nothing else is overridden: no seed, or no face found, leaves the cut as it is.
          if (click?.faceOverridden && cutHasFace && cutoutSeed) {
            hasFace = click.hasFace;
            cutoutSeed = { ...cutoutSeed, hasFace: click.hasFace };
          }
        } catch (error) {
          if (signal.aborted) return 'aborted' as const;
          finderOffline = needsConnection(error);
        }
      }

      const analyzeWith = (faceFlag: boolean, seed: typeof cutoutSeed) => askPreparationWorkerClient.analyzeSetTile(
        {
          tileId: entry.id,
          width: working.width,
          height: working.height,
          rgba: working.data,
          cutoutAlpha: seed?.workingAlpha ?? null,
          cutoutWidth: seed?.workingWidth,
          cutoutHeight: seed?.workingHeight,
          cutoutMethod,
          ...(click ? { cutoutPoint: click.point } : {}),
          sourceAlphaCutout: seed?.sourceAlphaCutout,
          cutoutRefusalReason,
          hasFace: faceFlag,
          needsCutout: Boolean(compiled.backgroundFill),
          frameSubjectRequested: Boolean(compiled.backgroundFill?.frameSubject),
          // A crop or straighten can also be asked of these drafts later, so where the product sits is measured now.
          ...(askSetIntentReshapes(compiled) ? { measureGeometry: true } : {}),
          previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
        },
        signal,
      );
      let analyzed = await analyzeWith(hasFace, cutoutSeed);
      if (signal.aborted) return 'aborted' as const;
      if (analyzed && hasFace !== cutHasFace && analyzed.matteConfidence === 'low') {
        // The override applies only where the click lands again (a product matte): otherwise the photo is what the
        // cut found, face flag included, so "Choose the Product" offers the click again.
        hasFace = cutHasFace;
        cutoutSeed = cutSeed;
        analyzed = await analyzeWith(hasFace, cutoutSeed);
        if (signal.aborted) return 'aborted' as const;
      }
      // The worker reports a failed step as ok:false, which the client returns as null: the same failure as a
      // throw, so it reaches the caller's error path.
      if (!analyzed) throw new Error('set tile analysis failed');
      const toneSample: ProductToneSample = {
        ...analyzed.toneSample,
        productGroup: toneMatchMod?.productToneGroup(working.tonePath ?? entry.name),
      };
      if (cutoutSeed) {
        cutoutSeed = { ...cutoutSeed, matteConfidence: analyzed.matteConfidence, sourceBorderContact: analyzed.sourceBorderContact };
      }
      // The chosen point still isolates the product: the person's choice stands, as the point fix decided it.
      const pointLanded = Boolean(click && cutoutSeed && !hasFace && analyzed.matteConfidence !== 'low');
      const isProductCutout = Boolean(compiled.backgroundFill && compiled.subjectFilter !== 'portrait');
      // The person-or-pet flag can be wrong on a product. Where a click can still pick the product (a
      // plain backdrop), the photo asks the person to choose it instead of being skipped as a portrait.
      const choosableFace = isProductCutout && hasFace && analyzed.plainBackdrop && !cutoutSeed?.sourceAlphaCutout;
      const filteredBySubject =
        (compiled.subjectFilter === 'product' && hasFace && !choosableFace)
        || (compiled.subjectFilter === 'portrait' && !hasFace);
      const isRefSource = entry.id === unchangedReferenceTileId;
      // "Choose the Product" only where pointing works (a plain backdrop); elsewhere the photo is a scene
      // photo, which the person can skip or send to the engine.
      const scene = isProductCutout && !cutoutSeed?.sourceAlphaCutout
        && ((hasFace && !choosableFace) || (!analyzed.plainBackdrop && analyzed.matteConfidence === 'low'));
      const chooseProduct = isProductCutout && (choosableFace || !cutoutSeed || analyzed.matteReason === 'more-than-one-product'
        || analyzed.matteReason === 'no-subject');
      const kind = filteredBySubject || isRefSource ? 'set-aside' as const
        : !pointLanded && (scene || chooseProduct) ? 'choose' as const : 'draft' as const;
      return { working, cutoutSeed, hasFace, analyzed, toneSample, pointLanded, isProductCutout, choosableFace, filteredBySubject,
        isRefSource, scene, finderOffline, kind };
    },
    [readWorkingPixelsForTarget],
  );

  /**
   * The settle pass's measure of a photo Stop left unprepared: the sharpness the run would have read and the tone
   * sample it would have pooled (null when set aside, a product choice or scene photo), or null for a failed read.
   * Read only: it never patches a tile nor writes the photo's internal state, so a skip, a note or a Retry flag the
   * person sees stays as it is.
   */
  const measureSetTile = useCallback(
    async (entry: AskSetPrepTarget, ctx: AskSetPrepContext, inputs: AskSetPrepInputs, signal: AbortSignal) => {
      try {
        const read = await analyzeSetTarget(entry, ctx, inputs, signal, 'measure', undefined);
        if (read === 'aborted') return 'aborted' as const;
        return { sample: read.kind === 'draft' ? read.toneSample : null, sharpness: read.analyzed.sharpnessScore };
      } catch {
        return signal.aborted ? 'aborted' as const : null;
      }
    },
    [analyzeSetTarget],
  );

  /**
   * Prepares one photo of the set on this device: reads it, cuts it out when asked, analyses it and renders its
   * draft (analyzeSetTarget, then the draft). The set run calls it per photo; a preparation Retry calls it again for
   * one photo ('retry' plans tone against the frozen set instead of joining the provisional plan).
   */
  const prepareSetTile = useCallback(
    async (
      entry: AskSetPrepTarget,
      ctx: AskSetPrepContext,
      inputs: AskSetPrepInputs,
      signal: AbortSignal,
      mode: 'set' | 'retry',
    ): Promise<AskSetPrepOutcome> => {
      const { toneBounds, collectedToneSamples, provisionalAdjustments, patchTile, noteFirstPreview } = ctx, compiled = intentForPhoto(ctx.compiled, entry.projectRefId);
      const { toneMatchMod, referenceProfile } = inputs;
      const internal = internalMapRef.current.get(entry.id);
      if (!internal) return 'dropped';
      internal.drafted = false;
      // A Retry of a photo the person point-fixed cuts it again from the point they chose, and so does the whole set
      // after its first three; no other photo of a new set has a point.
      const chosen = internal.chosenPoint;
      try {
        const read = await analyzeSetTarget(entry, ctx, inputs, signal, mode, chosen);
        if (read === 'aborted') return 'aborted';
        const { working, cutoutSeed, hasFace, analyzed, pointLanded, isProductCutout, choosableFace, isRefSource, scene, finderOffline } = read;
        internal.sourceStamp = working.sourceStamp;
        const measuredFrom = internal.projectRefId ? compiled.photoOperations?.[internal.projectRefId]?.sourceKey : undefined;
        // An open linked photo names its version without its file, hence the prefix; each part closes its own JSON array.
        internal.measuredCurrent = measuredFrom !== undefined && working.measuredKey !== undefined && measuredFrom.startsWith(working.measuredKey);
        internal.workingWidth = working.width;
        internal.workingHeight = working.height;
        internal.workingRgba = working.data;
        internal.sourceSize = working.sourceSize;
        internal.geometry = analyzed.geometry;
        internal.statsSample = {
          width: analyzed.statsWidth,
          height: analyzed.statsHeight,
          rgba: analyzed.statsRgba,
        };
        internal.statistics = analyzed.statistics;
        internal.sharpnessScore = analyzed.sharpnessScore;
        internal.toneSample = read.toneSample;
        internal.cutout = cutoutSeed;
        if (!pointLanded) internal.chosenPoint = undefined;

        const beforeUrl = makePngUrl(analyzed.beforePng);

        if (read.kind === 'set-aside') {
          const rejectedForProduct = !isRefSource && compiled.subjectFilter === 'product' && hasFace;
          const skipNote = isRefSource
            ? COPY.noteReferenceSource
            : compiled.subjectFilter === 'product'
              ? COPY.noteSkippedPortrait
              : COPY.noteSkippedNotPortrait;
          internal.defaultNote = skipNote;
          internal.operations = [];
          patchTile(entry.id, prev => ({
            ...prev,
            status: 'ready',
            beforeUrl,
            afterUrl: rejectedForProduct ? null : beforeUrl,
            subjectReview: rejectedForProduct ? 'scene-photo' : null,
            doubtReason: rejectedForProduct ? 'person-or-pet' : null,
            productChosen: false,
            checked: false,
            skipped: !isRefSource,
            isReferenceSource: isRefSource,
            hasFace,
            matteConfidence: analyzed.matteConfidence,
            warmthScore: analyzed.warmthScore,
            brightnessScore: analyzed.brightnessScore,
            colorRangeFractions: analyzed.statistics?.colorRangeFractions,
            note: skipNote,
          }));
          settleTilePrepared(entry.id, ctx, false);
          return 'set-aside';
        }

        if (read.kind === 'choose') {
          const pointable = !scene && analyzed.plainBackdrop;
          const note = finderOffline ? COPY.noteFinderOffline : !pointable ? hasFace ? COPY.noteScenePerson : COPY.noteScenePhoto : choosableFace ? COPY.noteChooseProductFace : COPY.noteChooseProduct;
          internal.defaultNote = note;
          internal.cutout = null;
          patchTile(entry.id, prev => ({
            ...prev, status: 'ready', beforeUrl, afterUrl: null, checked: false, hasFace, productChosen: false,
            matteConfidence: 'low', subjectReview: pointable ? 'choose-product' : 'scene-photo',
            doubtReason: hasFace ? 'person-or-pet' : analyzed.matteReason ?? 'no-subject',
            pointRepairable: pointable,
            warmthScore: analyzed.warmthScore, brightnessScore: analyzed.brightnessScore,
            colorRangeFractions: analyzed.statistics?.colorRangeFractions,
            note,
          }));
          settleTilePrepared(entry.id, ctx, false);
          return 'choose';
        }

        let provisionalTone: ImageToneAdjustment | null = null;
        if (toneMatchMod && mode === 'set') {
          collectedToneSamples.set(entry.id, internal.toneSample);
          const provisionalPlan = toneMatchMod.planSetToneMatch([...collectedToneSamples.values()], toneBounds);
          provisionalTone = provisionalPlan.adjustments.get(entry.id) ?? null;
          if (provisionalTone) provisionalAdjustments.set(entry.id, provisionalTone);
        } else if (toneMatchMod && pointLanded) {
          // A point-fixed photo is planned from outside the frozen samples, exactly as its point fix planned it.
          provisionalTone = toneAgainstFrozenSet(toneMatchMod.planSetToneMatch, [...frozenToneSamplesRef.current.values()], internal.toneSample, compiled);
        } else if (toneMatchMod) {
          // One rule for every Retry: its tone target is the one its never-failed siblings were rendered with, frozen
          // once (retryPreparedTile settles it first after a Stop that came before the run's settle pass). The set is
          // not rewritten, so no other draft or kept photo moves, and the fresh sample never joins that target.
          provisionalTone = toneAgainstFrozenSet(toneMatchMod.planSetToneMatch, [...frozenToneSamplesRef.current.values()], internal.toneSample, compiled, true,
            judgementOf(ctx)?.toneTarget ?? null);
        }
        internal.toneAdjustment = provisionalTone;
        const renderDraft = (operations: readonly CreativeAssignmentOperationValueV1[]) => askPreparationWorkerClient.renderSetTilePreview(
          {
            width: working.width,
            height: working.height,
            rgba: working.data,
            cutoutAlpha: cutoutSeed?.workingAlpha ?? null,
            cutoutWidth: cutoutSeed?.workingWidth,
            cutoutHeight: cutoutSeed?.workingHeight,
            sourceAlphaCutout: cutoutSeed?.sourceAlphaCutout,
            hasFace,
            faceUnchecked: cutoutSeed?.faceUnchecked,
            litBackdropChecked: cutoutSeed?.litBackdropChecked,
            cutoutOpenings: cutoutSeed?.openings,
            matteConfidence: analyzed.matteConfidence,
            sourceBorderContact: analyzed.sourceBorderContact,
            backgroundFill: compiled.backgroundFill,
            toneAdjustment: provisionalTone?.regional || (compiled.backgroundFill && cutoutSeed) ? provisionalTone : null,
            operations,
            geometrySize: askSetGeometrySize(internal),
            previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
          },
          signal,
        );
        // The draft carries the follow-up words in effect on this photo, read from the log at render time. Words
        // given or undone while it renders change them: it renders again until it lands with the log as it stands
        // (the last check and the landing patch below have no await between them).
        const compileDraft = () => {
          const candidate: AskSetReplanTileData = { ...internal, steerWords: wordsFor(internal.ordinal, followUpLogRef.current) };
          compileTileOperations(candidate, compiled, referenceProfile);
          internal.operations = candidate.operations;
          internal.undoDraftStack = candidate.undoDraftStack;
          internal.steerWords = candidate.steerWords;
          return candidate.operations;
        };
        let operations = compileDraft();
        let rendered = await renderDraft(operations);
        if (signal.aborted) return 'aborted';
        if (!rendered) throw new Error('set tile render failed');
        while (!sameWords(internal.steerWords, wordsFor(internal.ordinal, followUpLogRef.current))) {
          operations = compileDraft();
          rendered = await renderDraft(operations);
          if (signal.aborted) return 'aborted';
          if (!rendered) throw new Error('set tile render failed');
        }
        internal.drafted = true;

        if (mode === 'set') noteFirstPreview();

        const noChange = compiled.toneMatch === 'none' && !compiled.backgroundFill && operations.length === 0;
        let afterUrl = rendered.framingIssue || noChange ? null : makePngUrl(rendered.afterPng);
        // The chosen product reads as the point fix left it: high confidence, its point-fixed note.
        const productChosen = pointLanded && !rendered.framingIssue;
        if (pointLanded && !productChosen) internal.chosenPoint = undefined;
        const framingConfidence = productChosen ? 'high' : rendered.framingIssue ? 'low' : analyzed.matteConfidence;
        if (rendered.framingIssue && internal.cutout) internal.cutout = { ...internal.cutout, matteConfidence: 'low' };
        const defaultNote = productChosen
          ? COPY.notePointFixed(describeDefaultTileNote(compiled, 'high'))
          : analyzed.matteReason === 'more-than-one-product'
            ? COPY.noteMoreThanOneProduct
            : rendered.framingIssue ?? describeDefaultTileNote(compiled, framingConfidence);
        const reshapes = compiled.directAdjustmentWords !== null && askSetIntentReshapes(compiled) && setWordsReshapePhotos(compiled.directAdjustmentWords);
        const noLine = noChange && reshapes && analyzed.geometry?.straighten.confident === false && /\b(?:straighten|level)\b/iu.test(compiled.directAdjustmentWords ?? '');
        const placement = askSetCropPlacement(internal);
        const measuredNote = measuredFrom === undefined ? null : !internal.measuredCurrent ? COPY.noteMeasuredChanged
          : measuredCorrectionHeldBack({ intent: compiled, projectRefId: internal.projectRefId, statistics: internal.statistics }) ? COPY.noteMeasuredHeldBack : null;
        internal.defaultNote = measuredNote ?? (noLine ? COPY.noteNoLine : noChange ? reshapes ? COPY.noteAlreadyShape : ASK_SET_COPY.noChange
          : placement ? `${defaultNote} · ${COPY.noteCropPlacement[placement]}` : defaultNote);
        let checked = Boolean(afterUrl) && framingConfidence !== 'low';
        let deliveredNoChange = noChange;
        let toneOutcome: AskSetTileView['toneOutcome'];
        if (mode === 'retry' && toneMatchMod && afterUrl && judgementOf(ctx)?.toneSettled) {
          // The set's target is frozen (retryPreparedTile settles it first if Stop came before the run did): this
          // photo gets the same tone note and outcome its siblings got from the settle pass.
          const delivered = deliveredTileTone(internal, compiled, referenceProfile);
          internal.defaultNote = [...delivered.notes, internal.defaultNote].filter(Boolean).join(' · ');
          toneOutcome = delivered.outcome;
          checked = checked && delivered.hasChanges;
          deliveredNoChange = !delivered.hasChanges;
          if (!delivered.hasChanges) afterUrl = null;
        }
        const nextAfterUrl = afterUrl;

        patchTile(entry.id, prev => ({
          ...prev,
          status: 'ready',
          beforeUrl,
          afterUrl: nextAfterUrl,
          checked,
          noChange: deliveredNoChange,
          cropPlacement: placement,
          noLine,
          ...(mode === 'retry' ? { toneOutcome } : {}),
          skipped: false,
          hasFace,
          matteConfidence: framingConfidence,
          productChosen,
          subjectReview: framingConfidence === 'low' ? 'check-edges' : null,
          doubtReason: framingConfidence !== 'low' ? null : analyzed.matteReason ?? 'framing',
          pointRepairable: isProductCutout && analyzed.plainBackdrop && !hasFace && !cutoutSeed?.sourceAlphaCutout,
          warmthScore: rendered.warmthScore,
          brightnessScore: rendered.brightnessScore,
          colorRangeFractions: analyzed.statistics?.colorRangeFractions,
          // The same caption a photo that never failed shows: its default note and the words given to it by number.
          note: draftNote(internal),
        }));
        settleTilePrepared(entry.id, ctx, true);
      } catch (error) {
        if (signal.aborted) return 'aborted';
        internal.prepFailed = true;
        const note = projectLinkedFailureMessage(error, ASK_SET_COPY.previewFailed);
        internal.errorNote = note;
        patchTile(entry.id, prev => ({
          ...prev,
          status: 'error',
          checked: false,
          prepRetry: true,
          note,
        }));
        return 'failed';
      }
      return 'drafted';
    },
    [analyzeSetTarget, draftNote, judgementOf, makePngUrl, settleTilePrepared, followUpLogRef, frozenToneSamplesRef, internalMapRef],
  );

  /**
   * Stores the set's one tone target, over the photos the run gathered, and marks it settled for Retry. The run's
   * settle pass calls it, and so does the first Retry after a Stop that came before that pass; both see the same
   * pool, so they store the same target.
   */
  const freezeSetTone = useCallback((ctx: AskSetPrepContext, toneMatchMod: NonNullable<AskSetPrepInputs['toneMatchMod']>) => {
    const plan = toneMatchMod.planSetToneMatch([...ctx.collectedToneSamples.values()], ctx.toneBounds);
    if (isCurrentPrep(ctx)) {
      frozenToneSamplesRef.current = ctx.collectedToneSamples;
      settleJudgement(ctx, { toneTarget: { targetLuminance: plan.targetLuminance, targetNeutralPoint: plan.targetNeutralPoint,
        referenceCount: plan.referenceCount } });
    }
    return plan;
  }, [isCurrentPrep, settleJudgement, frozenToneSamplesRef]);

  /**
   * Before a Retry renders, the set's judgement must be settled: its sharpness median and, in a tone set, its tone
   * target. If Stop ended the run before its settle pass (tone set or not), the Retry finishes what the run would have
   * done first: every photo the run never reached is measured in the run's order (measureSetTile: read only, no
   * draft), then the median is settled over every photo it can measure and the tone target is frozen over the whole
   * pool, exactly as the run's settle pass would have settled them. Every ready photo is then judged once against
   * that median (judgeSetBlur, isBlurry only); the retried photo is judged when it lands. A run whose every photo
   * failed settled nothing: there the first Retry measures every photo it can read. Every later Retry finds the
   * judgement settled. Never a partial median, so a Retry never reproduces the run's unsettled provisional draft. A
   * skipped photo is not measured; a photo whose measure fails just gives no sample. Stopped part-way, what it
   * measured stays measured and the next Retry continues.
   */
  const settleRetryJudgement = useCallback(async (ctx: AskSetPrepContext, inputs: AskSetPrepInputs, signal: AbortSignal): Promise<boolean> => {
    const settled = judgementOf(ctx);
    const toneDue = Boolean(inputs.toneMatchMod) && !settled?.toneSettled;
    const medianDue = settled?.median === null || settled?.median === undefined;
    if (!toneDue && !medianDue) return true;
    for (const entry of ctx.targets) {
      if (signal.aborted || !isCurrentPrep(ctx)) return false;
      // Only photos the run never reached are measured: one the run read before Stop (Stop during its draft render)
      // already has its sharpness and its pooled sample, exactly as the run's settle pass would see it.
      if (ctx.reached.has(entry.id) || ctx.collectedToneSamples.has(entry.id)) {
        ctx.reached.add(entry.id);
        continue;
      }
      const internal = internalMapRef.current.get(entry.id);
      const live = tilesRef.current.find(tile => tile.id === entry.id);
      if (internal && (isTileFrozen(entry.id) || (live && showsOwnState(live, internal)))) {
        // Read only: a kept photo, or one that already shows a draft, a product choice or the engine queue (a kept
        // photo undone after Stop, say), gives the sample it was drafted from and its own sharpness. Its draft state
        // and view stay as they are, so later words still reach it.
        if (toneDue && internal.toneSample) ctx.collectedToneSamples.set(entry.id, internal.toneSample);
      } else if (internal && live && !live.skipped) {
        // The photo is still the run's placeholder: measured as the run would have measured it, writing nothing.
        const measured = await measureSetTile(entry, ctx, inputs, signal);
        if (measured === 'aborted' || signal.aborted || !isCurrentPrep(ctx)) return false;
        // A photo that could not be measured (an outage, say) is not reached: it gives nothing now, and the next
        // Retry measures it again. Only photos actually measured count toward the median and the tone pool.
        if (!measured) continue;
        if (toneDue && measured.sample) ctx.collectedToneSamples.set(entry.id, measured.sample);
        if (Number.isFinite(measured.sharpness)) ctx.measuredSharpness.set(entry.id, measured.sharpness);
      }
      ctx.reached.add(entry.id);
    }
    // An empty pool freezes nothing: the tone target stays open until a Retry measures at least one photo.
    if (toneDue && inputs.toneMatchMod && ctx.collectedToneSamples.size > 0) {
      freezeSetTone(ctx, inputs.toneMatchMod);
      settleJudgement(ctx, { toneSettled: true });
    }
    if (medianDue) {
      // The run's set-level blur check, which Stop kept the run from applying, over the median it would have settled.
      // One score per photo: its own when it has one, else the one a Retry measured for it.
      const scores = new Map<string, number>();
      for (const [id, item] of internalMapRef.current) scores.set(id, item.sharpnessScore);
      for (const [id, score] of ctx.measuredSharpness) if (!Number.isFinite(scores.get(id) ?? Number.NaN)) scores.set(id, score);
      const pooled = [...scores.values()].map(sharpnessScore => ({ sharpnessScore }));
      if (pooled.some(item => Number.isFinite(item.sharpnessScore))) {
        const median = setSharpnessMedian(pooled);
        settleJudgement(ctx, { median });
        judgeSetBlur(median);
      }
    }
    return true;
  }, [freezeSetTone, isCurrentPrep, isTileFrozen, judgeSetBlur, judgementOf, measureSetTile, settleJudgement, internalMapRef, tilesRef]);

  const runPreparation = useCallback(
    async (
      compiled: AskSetCompiledIntent,
      requestedScopeOverride?: AskSetResolvedScope,
      requestReply?: AskSetReplyHandler,
      prepOptions?: {
        readonly preserveKept?: boolean;
        /** Exactly these photos of this project (Ask's after-Keep repeat, the rest of a sample), whatever is selected or open. */
        readonly only?: AskSetExactPhotos;
        /** Draft only the first photo the request covers, and remember the rest (`AskSetSample`). */
        readonly firstOnly?: boolean;
        /** The words in effect on a sample, carried to the whole set it stood for. */
        readonly sampleWords?: readonly CarriedSetWords[];
        /** The person said Go On: the whole set, without these open photos, and with the products they pointed at on the first three. */
        readonly rest?: { readonly leftOut: ReadonlySet<string>; readonly points: ReadonlyMap<string, NonNullable<InternalTileData['chosenPoint']>> };
      },
    ) => {
      const actionReply = captureReply();
      const actionId = createId('ask-set');
      const reply: AskSetReplyHandler = requestReply ?? ((text, drafted) => actionReply?.(text, drafted, actionId));
      const editorState = useEditorStore.getState();
      const openDoc = editorState.document;
      const library = useLibraryStore.getState();
      // The facts the new set binds under (the scope rule's), read with the editor and library above.
      const bindFacts = readAskSetBindingFacts();
      const projectScopeId = bindFacts.seatedProjectId;
      // A refused reuse request starts nothing: it is answered before the set's lifecycle moment, so the open set,
      // its engine runs and the message running on it are untouched.
      if (compiled.reuseCurrentLook) {
        const source = projectScopeId ? null : openDoc;
        const storageKey = source ? projectAskPhotoStorageKey(source.id, library.projects) : null;
        const reusable = peekReusablePhotoLook(source?.id ?? null, storageKey, source);
        if (!reusable) { reply(COPY.noReusableEdit, false); return; }
        if (reusable.requiresMarkedArea) { reply(ASK_DOCUMENT_COPY.repeatMarkedArea, false); return; }

        const reusableText = reusable.requests.join(' and ').trim();
        const recompiled = reusableText
          ? readAskSetRequest(reusableText, { hasOpenDocument: false, availableSetCount: 2 })
          : null;
        if (!recompiled && !reusable.operations.length) { reply(COPY.noDraft, false); return; }
        const summary = recompiled?.summaryLabel ?? (reusableText || compiled.summaryLabel);
        compiled = Object.freeze({
          ...(recompiled ?? compiled),
          originalText: compiled.originalText,
          scope: compiled.scope,
          subjectFilter: compiled.subjectFilter,
          reuseCurrentLook: false,
          ...(compiled.excludeCurrentPhoto ? { excludeCurrentPhoto: true } : {}),
          summaryLabel: ASK_DOCUMENT_COPY.setLookFrom(summary, reusable.sourceName, !reusable.portable),
          ...(reusable.portable ? { directAdjustmentWords: null, engineStepWords: null } : {}),
          ...(reusable.operations.length > 0 ? { reusedOperations: reusable.operations } : {}),
        });
      }
      const referenceDocument = projectScopeId ? null : openDoc;
      const only = prepOptions?.only ?? null;
      const bindVia: AskSetVia = only ? 'offer' : requestedScopeOverride ? 'scope-change' : 'typed';
      const offerProjectId = only ? { offerProjectId: only.projectId } : {};
      const targets = resolveAskSetTargets({ words: compiled.scope, onDevice: compiled.engineStepWords === null, facts: bindFacts, via: bindVia, remembered: chosenScopeRef.current,
        override: requestedScopeOverride, only, excludeCurrentPhoto: compiled.excludeCurrentPhoto });
      const { scope: chosenScope, project, photos: chosenProjectDocs, selectedIds, hubFocusRequest } = targets;
      const rest = prepOptions?.rest, docTabs = rest ? targets.tabs.filter(tab => !rest.leftOut.has(tab.tabId)) : targets.tabs;
      const tabsState = useDocumentTabsStore.getState();
      const sampling = Boolean(prepOptions?.firstOnly) && chosenProjectDocs.length > 1;
      const targetCount = chosenScope === 'tabs' ? docTabs.length : chosenProjectDocs.length;
      // Photos already kept from this very set were seen: a wider scope then goes straight on.
      const threeFirst = !sampling && !rest && showsThreeFirst(compiled, targetCount) && !(prepOptions?.preserveKept && keptRecordsRef.current.size > 0);
      // A crop these drafts cannot carry is refused before the lifecycle moment too, and drafts already made stay. Words
      // left for the image engine are its own to answer where this build has it.
      if (compiled.directAdjustmentWords !== null && !askSetIntentReshapes(compiled) && setWordsReshapePhotos(compiled.directAdjustmentWords)) {
        reply(COPY.replySetCropAlone, false);
        return;
      }
      if (!compiled.directAdjustmentWords && compiled.engineStepWords && !__AGENTIC_PROVIDERS__ && !compiled.backgroundFill && setWordsReshapePhotos(compiled.engineStepWords)) {
        reply(COPY.replyNoSetCrop, false);
        return;
      }
      // The project's Instructions for Ask bind a set this device drafts as they bind one photo; engine work reads its own.
      const instructions = project && chosenScope !== 'tabs' && compiled.engineStepWords === null ? askSetInstructions(project.brief, compiled) : null;
      if (instructions?.blocked) { reply(instructions.blocked, false); return; }
      const withInstructions = (line: string) => [line, instructions?.line].filter(Boolean).join(' ');
      // A named reference photo outside this set is refused before the lifecycle moment, keeping any open set intact.
      const refTarget = compiled.referenceLook?.target;
      if (refTarget && typeof refTarget === 'object' && (refTarget.ordinal < 1 || refTarget.ordinal > targetCount)) {
        reply(onlySoManyPhotosHere(targetCount), false);
        return;
      }
      // Refuse sets over the interactive cap before the lifecycle moment so any open set stays intact and
      // thumbnails are never read for thousands of photos. Offer a Project Look run for project sets instead.
      if (targetCount > MAX_ASK_SET_PHOTOS) {
        const canUseProjectLook = Boolean(project && chosenScope !== 'tabs');
        const message = COPY.replySetTooLarge(targetCount, MAX_ASK_SET_PHOTOS, canUseProjectLook);
        reply(message, false);
        if (canUseProjectLook && project) {
          const projectIdForLook = project.id;
          const targetPhotoIds = chosenScope === 'selection' ? chosenProjectDocs.map(ref => ref.id) : undefined;
          actionsRef.current?.showToast?.(message, 'info', {
            label: COPY.openProjectLookAction,
            run: () => {
              if (!useLibraryStore.getState().projects.some(item => item.id === projectIdForLook && item.deletedAt === undefined)) return;
              openProjectHub({
                section: 'projects',
                projectId: projectIdForLook,
                onApplied: () => requestProjectMethods(projectIdForLook, targetPhotoIds ? { targetPhotoIds } : undefined),
              });
            },
          });
        }
        return;
      }
      // The drafts take the grid from Ask's photo review; the photos it listed become the selection the set was made for.
      if (project && targets.reviewed) selectProjectReviewPhotos(project.id, [...selectedIds]);
      if (project && chosenScope !== 'tabs' && compiled.engineStepWords === null) clearProjectTriage();

      // The lifecycle moment. The message, Keep, point fix, Retry or set run in progress on the old set ends as Stop
      // ends it, the old set's engine Run included (stopEngineWork, the same abort Stop uses), and the window marker
      // locks the old tiles (messages and per-photo actions are refused) until the new tiles show. The old set's
      // assignment, spend line and Retry context are not touched here: that teardown happens only when the new tiles
      // replace the old ones (tearDownReplacedSet below). A Stop or close during the read ends the window and leaves
      // the old set with its engine photos waiting for the next Run.
      const turnRunning = followUpTurnRef.current !== null;
      const windowOpen = newSetPendingRef.current !== null;
      beginSetLifecycleEvent('prepare');
      haltSetChanges(turnRunning);
      stopEngineWork();
      // From here until the window ends, an old-set write still in flight (a Keep, an Undo) is refused at its next
      // write point (oldSetWritable); the message, Keep All, point fix, Retry and engine Run were stopped above. The
      // review itself moves only at the commit point, so a new set stopped or closed before its tiles show leaves
      // every old-set action working.
      const newSetToken = {};
      newSetPendingRef.current = newSetToken;
      markPreparing(true);
      const abort = new AbortController();
      prepAbortRef.current = abort;
      let replyPending = false;
      abort.signal.addEventListener('abort', () => {
        if (replyPending) reply(COPY.replyPreparationStopped, false);
      }, { once: true });
      const t0 = performance.now();

      // The review is bound to the new set's project from this moment, not from when its tiles show: switching to
      // that project is what retires the old set, and it must not also fence the new set's first read. A project
      // removed or rescoped during that read still retires it (and the fence after the read holds). Stop during the
      // read puts the old binding back (and retires the old set if it no longer belongs where the person is).
      // A second new set during the first one's read keeps the binding from before the first: that is the set on screen.
      if (!windowOpen) {
        bindingBeforeNewSetRef.current = { binding: bindingRef.current };
      }
      // The scope rule binds the set: its project (or the tabs), where it started, and the photo it started beside.
      const binding = bindAskSet(bindFacts, { via: bindVia, scope: chosenScope, ...offerProjectId });
      bindingRef.current = binding;
      let rawTargets: AskSetPrepTarget[] = [];

      if (chosenScope === 'tabs') {
        for (const tab of docTabs) {
          rawTargets.push({
            id: tab.tabId,
            name: tab.name,
            projectId: getProjectDocumentLink(tab.doc.id)?.projectId ?? null,
            projectRefId: getProjectDocumentLink(tab.doc.id)?.refId ?? null,
            tabId: tab.tabId,
            initialThumb: null,
          });
        }
      } else if (project) {
        // Targets show their stored thumbnail as the before image until a draft exists. An unreadable
        // thumbnail only leaves that before image empty; the draft itself does not depend on it.
        const drafting = sampling ? chosenProjectDocs.slice(0, 1) : chosenProjectDocs;
        const docs = await refsWithLibraryThumbnailDataUrls(drafting)
          .catch(() => drafting.map(ref => ({ ...ref, thumbnail: null })));
        // A newer preparation took over during the read, or Stop, close or retire ended this one: it publishes
        // nothing, posts nothing and leaves `preparing` as they set it. Stop and close also ended the window
        // (beginSetLifecycleEvent), so the set on screen, if any, is the old one, unlocked, with its own Retry context.
        if (prepAbortRef.current !== abort || abort.signal.aborted) return;
        for (const ref of docs) {
          rawTargets.push({
            id: ref.id,
            name: ref.title,
            projectId: project.id,
            projectRefId: ref.id,
            tabId: null,
            initialThumb: ref.thumbnail,
          });
        }
      }

      // The tab scope reads nothing; a Stop or close before this point still ends the run here.
      if (prepAbortRef.current !== abort || abort.signal.aborted) return;
      // A reference photo named by its place is found among all of them, also while only three are drafted.
      const everyTarget: readonly AskSetPrepTarget[] = rawTargets;
      let three: readonly FirstThreePhoto[] | null = null;
      if (threeFirst) {
        const draw = actionsRef.current?.sampleAskSetDocument;
        const pictures: readonly PhotoToChoose[] = chosenScope !== 'tabs' ? rawTargets.map(({ id, initialThumb }) => ({ id, thumbnail: initialThumb }))
          : docTabs.map(({ tabId, doc }) => ({ id: tabId, thumbnail: null, ...(draw ? { draw: maxEdge => draw(doc, maxEdge) } : {}) }));
        const named = compiled.referenceLook?.target, reference = named === 'first' ? rawTargets[0]?.id : typeof named === 'object' ? rawTargets[named.ordinal - 1]?.id : undefined;
        three = await pickFirstThree(pictures.filter(({ id }) => id !== reference), compiled, abort.signal);
        if (!three || prepAbortRef.current !== abort || abort.signal.aborted) return;
        rawTargets = three.flatMap(({ id }) => everyTarget.find(target => target.id === id) ?? []);
      }
      // The reference-photo question is settled before the tiles show: a set that must ask has no run to retry.
      let clarifyReference = false;
      if (compiled.referenceLook?.target === 'current' && !referenceDocument) {
        const selected = rawTargets.flatMap((target, index) => target.projectRefId && selectedIds.has(target.projectRefId) ? [index + 1] : []);
        if (selected.length !== 1) clarifyReference = true;
        else compiled = { ...compiled, referenceLook: { ...compiled.referenceLook, target: { ordinal: selected[0]! } } };
      }
      const preserveKept = Boolean(prepOptions?.preserveKept);
      // The kept photos a scope change brings back were rendered with the old set's frozen tone target. If they are
      // all it brings back, the new context carries that target, so a later Retry is matched to it.
      const carriedJudgement = prepContextRef.current ? judgementOf(prepContextRef.current) : null;
      const carriedTone = preserveKept && carriedJudgement?.toneSettled
        ? { samples: [...frozenToneSamplesRef.current.values()], target: carriedJudgement.toneTarget } : null;
      tearDownReplacedSet(preserveKept);
      const placesOf = (ids: readonly string[]) => ids.flatMap(id => { const at = rawTargets.findIndex(target => target.id === id); return at < 0 ? [] : [at + 1]; });
      for (const { words, only: onlyIds, not } of prepOptions?.sampleWords ?? []) appendSetFollowUpWords(followUpLogRef.current, onlyIds ? placesOf(onlyIds) : 'all', words, placesOf(not));
      const sample: AskSetSample | null = three ? { projectId: chosenScope === 'tabs' ? null : project?.id ?? null, scope: chosenScope, refIds: everyTarget.map(({ id }) => id), intent: compiled, reply, three }
        : sampling && project ? { projectId: project.id, scope: chosenScope, refIds: chosenProjectDocs.map(ref => ref.id), intent: compiled, reply } : null;
      setSample(sample);
      // Finishing a sample is the same request: it leaves the remembered scope as sending it whole would have.
      if ((requestedScopeOverride && !prepOptions?.sampleWords) || compiled.scope !== 'auto') {
        chosenScopeRef.current = { projectId: project?.id ?? null, scope: chosenScope, hubFocusRequest };
      }
      scopeRef.current = chosenScope;
      bindingRef.current = binding;
      settleAt(bindFacts);
      const engineOnly = isEngineOnlySetIntent(compiled);
      setScope(chosenScope);
      setProjectId(project?.id ?? null);
      setIntent(compiled);
      const activeCompiled = compiled;
      const toneBounds = { matchWhiteBalance: compiled.toneMatch === 'full', scope: compiled.toneScope };
      const collectedToneSamples: AskSetTonePool = new Map();
      const provisionalAdjustments = new Map<string, ImageToneAdjustment>();
      let recordedFirstMs = null as number | null;
      const patchTile = (tileId: string, updater: (prev: AskSetTileView) => AskSetTileView) => {
        commitTiles(current => current.map(item => (item.id === tileId ? updater(item) : item)));
      };
      const activeTabId = tabsState.activeTabId;
      // What the run loads before its first photo. The run calls it once; a Retry that comes before the run got
      // that far (Stop during the warm-up) calls it again under its own signal.
      const loadInputs = async (signal: AbortSignal): Promise<AskSetPrepInputs | null> => {
        const needsSegmentation = Boolean(activeCompiled.backgroundFill) || Object.keys(activeCompiled.photoFills ?? {}).length > 0 || activeCompiled.subjectFilter !== 'all';
        const segmentationMod = needsSegmentation ? await import('@/ui/projects/marketplace-batch-lazy/subjectCutout') : null;
        if (signal.aborted) return null;
        if (segmentationMod) {
          try {
            await segmentationMod.warmSubjectCutoutRuntime(signal);
          } catch {
            // Individual cutout calls report unavailable masks cleanly per photo.
          }
        }
        if (signal.aborted) return null;
        const toneMatchMod = activeCompiled.toneMatch !== 'none' ? await import('@/lib/marketplace/toneMatch') : null;
        if (signal.aborted) return null;
        // Resolve reference look profile when requested ("same warm look as this one", "match these to the first photo").
        let referenceProfile: ReferenceLookProfile | null = null;
        let unchangedReferenceTileId: string | null = null;
        if (activeCompiled.referenceLook) {
          const refSpec = activeCompiled.referenceLook;
          if (refSpec.target === 'current' && referenceDocument && actionsRef.current?.sampleAskSetDocument) {
            try {
              const sampled = await actionsRef.current.sampleAskSetDocument(referenceDocument, 256);
              referenceProfile = deriveReferenceLookProfile({
                document: referenceDocument,
                rgba: sampled.data,
                width: sampled.width,
                height: sampled.height,
                extraWords: refSpec.extraWords,
              });
              if (!refSpec.extraWords) {
                const linkedRefId = getProjectDocumentLink(referenceDocument.id)?.refId;
                const matchEntry = rawTargets.find(t => t.tabId === activeTabId || (linkedRefId && t.projectRefId === linkedRefId));
                if (matchEntry) unchangedReferenceTileId = matchEntry.id;
              }
            } catch {
              // Fall back to first target in set below.
            }
          }
          if (!referenceProfile) {
            const refOrdinal = refSpec.target === 'first' || refSpec.target === 'current'
              ? 1
              : refSpec.target.ordinal;
            const refEntry = everyTarget[refOrdinal - 1];
            if (refEntry) {
              try {
                const refPixels = await readWorkingPixelsForTarget(refEntry, project);
                const refStatsSample = downsampleBuffer(refPixels.data, refPixels.width, refPixels.height, 256);
                referenceProfile = deriveReferenceLookProfile({
                  name: refEntry.name,
                  rgba: refStatsSample.data,
                  width: refStatsSample.width,
                  height: refStatsSample.height,
                  extraWords: refSpec.extraWords,
                });
                if (!refSpec.extraWords) {
                  unchangedReferenceTileId = refEntry.id;
                }
              } catch {
                referenceProfile = deriveReferenceLookProfile({ extraWords: refSpec.extraWords });
              }
            }
          }
        }
        if (signal.aborted) return null;
        const loaded: AskSetPrepInputs = { segmentationMod, toneMatchMod, referenceProfile, unchangedReferenceTileId };
        ctx.inputs = loaded;
        if (isCurrentPrep(ctx)) referenceProfileRef.current = referenceProfile;
        return loaded;
      };
      // The prep context exists before any tile shows as preparing, so every photo Stop leaves unprepared offers a
      // Retry that can run. A set that must first ask which photo is the reference has none: nothing ran yet.
      const ctx: AskSetPrepContext = {
        abort, compiled: activeCompiled, project, targets: rawTargets, toneBounds, inputs: null, loadInputs, generation: ++prepGenerationRef.current,
        collectedToneSamples, reached: new Set<string>(), measuredSharpness: new Map<string, number>(), provisionalAdjustments, patchTile,
        noteFirstPreview: () => {
          if (recordedFirstMs !== null) return;
          recordedFirstMs = Math.round(performance.now() - t0);
          setFirstPreviewMs(recordedFirstMs);
        },
      };
      if (!clarifyReference && !engineOnly) {
        prepContextRef.current = ctx;
        frozenToneSamplesRef.current = collectedToneSamples;
      }

      /** Old tile id → new tile id of each kept photo brought back (its tone sample keeps the old id). */
      const keptIdRemap = new Map<string, string>();
      const initialViews: AskSetTileView[] = rawTargets.map((entry, idx) => {
        const ordinal = idx + 1;
        const recordKey = photoRecordKey(entry);
        const preserved = preserveKept ? keptRecordsRef.current.get(recordKey) : undefined;
        if (preserved) {
          keptIdRemap.set(preserved.internal.id, entry.id);
          const adaptedInternal: InternalTileData = {
            ...preserved.internal,
            // Its Keep belongs to the old set's log; on the new set it is no "undo that" target.
            keptSeq: undefined,
            // A fresh set starts from no choice of the person's.
            personChecked: undefined,
            id: entry.id,
            ordinal,
            name: entry.name,
            projectId: entry.projectId,
            projectRefId: entry.projectRefId,
            tabId: entry.tabId,
          };
          const adaptedView: AskSetTileView = {
            ...preserved.view,
            id: entry.id,
            ordinal,
            name: entry.name,
            projectId: entry.projectId,
            projectRefId: entry.projectRefId,
            tabId: entry.tabId,
            status: 'kept',
            checked: false,
            busyAction: null,
          };
          internalMapRef.current.set(entry.id, adaptedInternal);
          keptRecordsRef.current.set(recordKey, { internal: adaptedInternal, view: adaptedView });
          return adaptedView;
        }
        internalMapRef.current.set(entry.id, {
          id: entry.id,
          ordinal,
          name: entry.name,
          projectId: entry.projectId,
          projectRefId: entry.projectRefId,
          tabId: entry.tabId,
          revision: 1,
          sourceStamp: null,
          workingWidth: 0,
          workingHeight: 0,
          workingRgba: null,
          statsSample: null,
          statistics: null,
          cutout: null,
          toneSample: null,
          toneAdjustment: null,
          // Not measured yet: NaN stays out of the set's sharpness median until analysis gives the real score.
          sharpnessScore: Number.NaN,
          operations: [],
          undoDraftStack: [],
          steerWords: [],
          undoReceipt: null,
          defaultNote: COPY.notePreparing,
          ...(rest?.points.has(entry.id) ? { chosenPoint: rest.points.get(entry.id)! } : {}),
        });
        return {
          id: entry.id,
          ordinal,
          name: entry.name,
          projectId: entry.projectId,
          projectRefId: entry.projectRefId,
          tabId: entry.tabId,
          status: engineOnly ? 'needs-engine' : 'preparing',
          beforeUrl: entry.initialThumb,
          afterUrl: null,
          checked: false,
          skipped: false,
          isReferenceSource: false,
          hasFace: false,
          isBlurry: false,
          matteConfidence: 'none',
          warmthScore: 0,
          brightnessScore: 0.2,
          note: engineOnly ? '' : COPY.notePreparing,
          busyAction: null,
          canUndo: false,
        };
      });
      const unkeptTargetCount = initialViews.filter(item => item.status !== 'kept').length;
      markPreparing(unkeptTargetCount > 0 && !engineOnly);
      setPreparedCount(rawTargets.length - unkeptTargetCount);
      setFirstPreviewMs(null);
      setAllPreviewsMs(null);
      commitTiles(initialViews);
      setOpen(true);
      if (newSetPendingRef.current === newSetToken) endNewSetWindow();

      if (rawTargets.length === 0 || unkeptTargetCount === 0 || engineOnly) {
        if (unkeptTargetCount === 0 && carriedTone && isCurrentPrep(ctx) && activeCompiled.toneMatch !== 'none') {
          // Every photo is a kept one: nothing is measured again. The context carries the target they were rendered
          // with, and their samples under their new ids, so a photo later undone and retried is matched to it.
          const remapped = carriedTone.samples.map(sample => {
            const id = keptIdRemap.get(sample.id);
            return id ? { ...sample, id } : sample;
          });
          for (const internal of internalMapRef.current.values()) {
            if (internal.toneSample && keptIdRemap.has(internal.toneSample.id)) {
              internal.toneSample = { ...internal.toneSample, id: keptIdRemap.get(internal.toneSample.id)! };
            }
          }
          for (const sample of remapped) collectedToneSamples.set(sample.id, sample);
          for (const entry of rawTargets) ctx.reached.add(entry.id);
          settleJudgement(ctx, { toneTarget: carriedTone.target, toneSettled: true });
        }
        markPreparing(false);
        setReplyRef.current = null;
        if (engineOnly && unkeptTargetCount > 0) {
          pendingEngineReplyRef.current = reply;
          reply(wayWithoutEngine(compiled.originalText) ?? COPY.replyNeedsEngine(unkeptTargetCount), false);
        }
        return;
      }

      if (clarifyReference) {
        pendingReferenceRef.current = compiled;
        markPreparing(false);
        reply?.(COPY.replyClarifyOnce('this one', [], rawTargets.length), false);
        return;
      }

      replyPending = true;
      setReplyRef.current = reply;
      reply?.(COPY.preparingProgress(0, rawTargets.length), true);

      const inputs = await loadInputs(abort.signal);
      if (!inputs || abort.signal.aborted) return;
      const { toneMatchMod, referenceProfile } = inputs;

      // Side by side only where no photo's draft reads another's: a tone match plans on the photos before it, and an open
      // photo is read in the one editor.
      const lanes = rawTargets.length >= SHOW_THREE_FROM && !toneMatchMod && !referenceProfile && rawTargets.every(entry => entry.projectRefId) ? SET_LANES : 1;
      let next = 0, prepared = 0;
      const lane = async (): Promise<void> => {
        for (let entry = rawTargets[next++]; entry && !abort.signal.aborted; entry = rawTargets[next++]) {
          const internal = internalMapRef.current.get(entry.id);
          if (!internal) continue;
          if (isTileFrozen(entry.id)) {
            if (internal.toneSample) collectedToneSamples.set(entry.id, internal.toneSample);
            ctx.reached.add(entry.id);
            setPreparedCount(prepared += 1);
            continue;
          }
          const outcome = await prepareSetTile(entry, ctx, inputs, abort.signal, 'set');
          if (outcome === 'aborted') return;
          ctx.reached.add(entry.id);
          if (outcome === 'dropped') continue;
          setPreparedCount(prepared += 1);
          if (outcome === 'choose') continue;
          await new Promise<void>(resolve => setTimeout(resolve, 0));
        }
      };
      await Promise.all(Array.from({ length: lanes }, lane));

      if (abort.signal.aborted) return;

      // Settle provisional drafts once all reference measurements are available.
      const medSharp = setSharpnessMedian(internalMapRef.current.values());
      // A set whose every photo failed before analysis measured nothing: no median is settled. The first Retry
      // measures every photo it can read (settleRetryJudgement) and settles the median from those.
      const measured = [...internalMapRef.current.values()].some(item => Number.isFinite(item.sharpnessScore));
      // Likewise a tone set whose every photo failed pooled nothing: no target is frozen over the empty pool. The
      // first Retry measures every photo it can read and settles the target from those samples.
      const toneAllFailed = Boolean(toneMatchMod) && ctx.collectedToneSamples.size === 0
        && ctx.targets.some(entry => internalMapRef.current.get(entry.id)?.prepFailed);

      if (toneMatchMod && !toneAllFailed) {
        const finalPlan = freezeSetTone(ctx, toneMatchMod);
        await replanSetToneAdjustments({
          adjustments: finalPlan.adjustments,
          provisionalAdjustments,
          internalMap: internalMapRef.current,
          isTileFrozen: id => isTileFrozen(id) || !tilesRef.current.find(tile => tile.id === id)?.afterUrl,
          compiled,
          referenceProfile,
          signal: abort.signal,
          renderPreview: (previewInput, signal) => askPreparationWorkerClient.renderSetTilePreview(previewInput, signal),
          makePngUrl,
          patchTile,
          onRenderFailed: id => markDraftNotUpdated(id, ASK_SET_COPY.previewFailed),
        });
        if (abort.signal.aborted) return;
        commitTiles(current => current.map(tile => {
          if (tile.status !== 'ready' || tile.skipped || tile.isReferenceSource || isTileFrozen(tile.id)) return tile;
          const internal = internalMapRef.current.get(tile.id);
          if (!internal || !tile.afterUrl) return tile;
          const delivered = deliveredTileTone(internal, compiled, referenceProfile);
          const note = [...delivered.notes, tile.note].filter(Boolean).join(' · ');
          internal.defaultNote = note;
          return {
            ...tile,
            note,
            toneOutcome: delivered.outcome,
            checked: tile.checked && delivered.hasChanges,
            noChange: !delivered.hasChanges,
            afterUrl: delivered.hasChanges ? tile.afterUrl : null,
          };
        }));
      }
      // From here a Retry is matched to the settled target and labelled as its siblings are.
      if (toneAllFailed || !measured) {
        for (const entry of ctx.targets) if (internalMapRef.current.get(entry.id)?.prepFailed) ctx.reached.delete(entry.id);
      }
      if (!toneAllFailed) settleJudgement(ctx, { toneSettled: true });

      if (abort.signal.aborted) return;

      // The median settles with the blur check over it, in one step: a Stop before here leaves both to the first Retry.
      if (measured) settleJudgement(ctx, { median: medSharp });
      const settledTiles = judgeSetBlur(medSharp);
      const outcomes = countAskSetOutcomes(settledTiles);
      const toneSummary = askSetToneSummary(settledTiles);
      const unchanged = settledTiles.filter(tile => tile.noChange && !tile.skipped && !tile.isReferenceSource);

      const readyMs = Math.round(performance.now() - t0);
      if (recordedFirstMs === null) setFirstPreviewMs(readyMs);
      setAllPreviewsMs(readyMs);
      markPreparing(false);

      replyPending = false;
      // With the project's grid on screen the drafts are painted there, so the panel says one line and points at it.
      const onGrid = activeCompiled.scope !== 'tabs' && scopeRef.current !== 'tabs' && askSetGridHosted(boundProjectId())
        && !askSetNeedsPanel({ tiles: settledTiles, inspection: null, engineRunning: false, engineStarted: false });
      if (sample?.three) {
        reply(withInstructions(FIRST_THREE_COPY.reply(sample.refIds.length, settledTiles.filter(tile => !tile.skipped && (tile.subjectReview || !tile.afterUrl) && !tile.noChange).length)), true);
        return;
      }
      if (sample && outcomes.drafts > 0) {
        reply(withInstructions(ASK_SET_GRID_COPY.leftOut(ASK_SET_SCOPE_COPY.sampleReply(sample.refIds.length), activeCompiled.engineStepWords)), true);
        setSample({ ...sample, saidTotal: sample.refIds.length });
        return;
      }
      // "Tell me which are doubtful" is always answered: how many are good, how many are not, and where they stand.
      const { good, toCheck } = askSetGridResults(settledTiles, false);
      reply?.(withInstructions(onGrid && toCheck > 0 ? ASK_SET_GRID_COPY.leftOut(ASK_SET_GRID_COPY.panelCheckLine(good, toCheck), activeCompiled.engineStepWords) : onGrid ? ASK_SET_GRID_COPY.leftOut(ASK_SET_GRID_COPY.panelLine(outcomes.drafts, outcomes.total - outcomes.kept, activeCompiled.summaryLabel, {
          reference: activeCompiled.referenceLook ? settledTiles.find(tile => tile.isReferenceSource)?.name ?? null : null,
          unchanged: unchanged.map(tile => tile.name),
          unmatched: unchanged.length > 0 && unchanged.every(tile => tile.toneOutcome?.noPeers === true),
          failed: outcomes.unavailable,
        }), activeCompiled.engineStepWords)
        : COPY.replyPreparedSet(outcomes, toneSummary)), outcomes.drafts > 0);
    },
    [setReplyRef, beginSetLifecycleEvent, bindingRef, boundProjectId, captureReply, commitTiles, endNewSetWindow, freezeSetTone, haltSetChanges, isCurrentPrep, isTileFrozen, judgeSetBlur, judgementOf,
      makePngUrl, markDraftNotUpdated, markPreparing, prepareSetTile, readWorkingPixelsForTarget, settleAt, settleJudgement, stopEngineWork, tearDownReplacedSet, actionsRef, bindingBeforeNewSetRef, chosenScopeRef, followUpTurnRef, frozenToneSamplesRef, internalMapRef, keptRecordsRef, newSetPendingRef, pendingEngineReplyRef, pendingReferenceRef, prepAbortRef, prepContextRef, prepGenerationRef, followUpLogRef, referenceProfileRef, scopeRef, setAllPreviewsMs, setFirstPreviewMs, setIntent, setOpen, setPreparedCount, setProjectId, setSample, setScope, tilesRef],
  );
  return { prepareSetTile, settleRetryJudgement, runPreparation };
}
