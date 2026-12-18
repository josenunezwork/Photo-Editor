import type { StoredAskSavedPhoto } from '@/lib/library/askPhotoConversations';
import type { AskSetInspectionRegion } from './askSetInspectionRegions';
import { regionMaskIsAdmittedV1, type SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { acquireHubAskTransientLease, useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { readEffectiveAskProjectScopeId, useEffectiveAskProjectScopeId } from './host/askProjectContext';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import {
  deriveReferenceLookProfile,
  type ReferenceLookProfile,
} from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import {
  appendSetFollowUpWords,
  emptySetFollowUpLog,
  newestLiveSetFollowUp,
  reserveSetFollowUpSeq,
  resolveSetFollowUp,
  undoNewestSetFollowUp,
  undoNewestSetFollowUpFor,
  wordsFor,
  type AskSetTileDescriptor,
  type SetFollowUpAction,
  type SetFollowUpConversationState,
  type SetFollowUpLog,
} from '@/lib/automation/agent/creativePartner/setFollowUpResolver';
import {
  appendSetPhotoFollowUpWords,
  compileSetPhotoOperations,
} from '@/lib/automation/agent/creativePartner/setPhotoOperations';
import { SET_FRAMING_COPY } from '@/lib/automation/agent/creativePartner/setFramingCopy';
import { readAskSetRequest, type AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { isAskKeepConfirmation } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { MAX_DOCUMENT_VERSIONS, libraryThumbnailDataUrl, mutateProjectTileReferences, projectMetadataBytes, refsWithLibraryThumbnailDataUrls } from '@/lib/library/libraryDb';
import type { AskSetProjectRevertReceipt } from './askSetProjectRevert';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import { projectPhotoSelection, projectPhotoSelectionRevision, subscribeProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import { TONE_KEPT_NO_PEERS, type ImageToneAdjustment, type ProductToneSample, type ToneTarget } from '@/lib/marketplace/toneMatch';
import { readLinkedFile } from '@/lib/library/linkedSource';
import { METHOD_CLIPPED_CONTACT } from '@/lib/automation/generalImage/methodLocalFraming';
import { TextureLimitError } from '@/lib/platform/gpuTextureLimits';
import { OPEN_PROJECTS_FOR_STORAGE, StorageFullError, STORAGE_FULL_OPERATION, storageFullErrorFor } from '@/lib/platform/storageFullCopy';
import { openProjectHub, openProjectsForStorage } from '@/lib/shell/projectHub';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForDocument, documentCommandHasUndoPreimage, hasPendingRasterCommit, useEditorStore, type DocumentMutationOptions } from '@/state/editorStore';
import type { Command } from '@/state/history';
import { deferProjectPhotoKeepHistory } from '@/state/projectPhotoKeepHistory';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { AskSetWorkingCutoutSeed } from '@/ui/canvas/agent/partner/askSetFullSizeKeep';
import { askPreparationWorkerClient } from '@/ui/canvas/agent/partner/askPreparationWorkerClient';
import { projectAskPhotoStorageKey } from '@/ui/projects/projectAskPhotoMemory';
import { getProjectDocumentLink, recordProjectDocumentCommit } from '@/ui/projects/projectDocumentLinkage';
import { projectEditorSession } from '@/ui/projects/projectEditorSession';
import { PROJECT_LINKED_COPY } from '@/ui/projects/projectLinkedCopy';
import { saveProjectEdit } from '@/ui/projects/saveProjectEdit';
import { withProjectPhotoWrite, type ProjectPhotoWriteRefusal } from '@/lib/library/projectPhotoOpenLock';
import { PROJECT_PHOTO_TAB_COPY } from '@/lib/library/projectPhotoTabCopy';
import { peekReusablePhotoLook } from './host/askDocumentConversations';
import { ASK_DOCUMENT_COPY } from './host/askDocumentCopy';
import { askSetStorageFit } from './askSetStorage';
import { askSetLinkedFileStamp, askSetLinkedReadUnchanged, askSetStampNeedsDigest } from './askSetSourceRevision';
import type { AskSetReplyHandler } from './askSetReplies';
import { askSetToneSummary, canKeepSetTile, canKeepSetTileInBatch, countAskSetOutcomes, needsSetProductChoice } from './askSetProgress';
import { ASK_SET_COPY, ASK_SET_GRID_COPY } from './askSetCopy';
import { ASK_SET_REVIEW_COPY as COPY, askSetEngineWords, isSendableToEngine } from './askSetReviewCopy';
import { askSetGridHosted, askSetGridSnapshot, askSetNeedsPanel, publishAskSetGrid, subscribeAskSetGrid, type AskSetGridPublication } from './askSetGridResults';
import { askCaptureProviderTarget } from '@/lib/automation/generalImage/wholePhotoScale';
import type { GeneralImageCanvasPort, GeneralImagePublication, GeneralImageSourceBinding, GeneralImageTaskController, GeneralImageSpendLedgerSnapshot } from '@/lib/automation/generalImage/types';
import { generalImageSessionSetup } from '@/ui/automation/agentRun/generalImage/generalImageSessionSetup';
import { generalImageConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { askSetEngineConsentKey } from './askSetEngineConsent';
import {
  askSetProjectLookCandidates, askSetProjectLookSamples, askSetProjectLookSettings, sameAskSetProjectLookSettings,
  type AskSetProjectLookOffer, type AskSetProjectLookSample, type AskSetProjectLookSettings,
} from './askSetToProjectLook';
import { resolveAskScope, resolveLiveSetProjectId, type AskActiveScope } from './askSetProjectScope';
import type { AskProjectRepeatPlan } from './askProjectRepeatFix';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Types and Pure Helpers       — Tile/session views, working-pixel decode and tile notes.
//   2. Set Controller Hook          — Tile state, preview URLs and working-pixel reads for one set session.
//   3. Draft Preparation            — Worker-bound previews, mattes, set tone matching and reference looks.
//   4. Keep and Per-Photo Undo      — One History command or one saved version per photo; non-destructive Undo.
//   5. 100% Inspection & Point Fix  — Native-resolution Before/After and point-guided cutout without writing History.
//   6. Follow-ups by Tile Number    — Ordinal, focus and measured follow-ups, then scope/stop/close.
// Search for "── N." to jump. Readers that parse this file as text: useAskSetController.round8.test.tsx, @/ui/automation/agentRun/generalImage/GeneralImageTaskHost.wholePhoto.test.tsx, @/ui/projects/projectDocumentCommitRoutes.test.ts (each reads every file in its own Ask set source list).
// ─────────────────────────────────────────────────────────────────────────────

// ── 1. Types and Pure Helpers ────────────────────────────────────────────────

export type AskSetResolvedScope = 'project' | 'selection' | 'tabs';

export type AskSetTileStatus = 'preparing' | 'ready' | 'needs-engine' | 'kept' | 'undone' | 'error';

interface AskSetUndoReceipt {
  readonly tabUndo?: {
    readonly tabId: string;
    /** The History command the Keep added; Undo refuses once another command sits above it. */
    readonly command: Command | null;
  };
  readonly projectRestore?: AskSetProjectRevertReceipt;
}

export type AskSetSubjectReview = 'choose-product' | 'check-edges' | 'scene-photo';

export interface AskSetTileView {
  readonly id: string;
  readonly ordinal: number;
  readonly name: string;
  readonly projectId: string | null;
  readonly projectRefId: string | null;
  readonly tabId: string | null;
  readonly status: AskSetTileStatus;
  readonly beforeUrl: string | null;
  readonly afterUrl: string | null;
  readonly checked: boolean;
  readonly skipped: boolean;
  readonly isReferenceSource: boolean;
  readonly hasFace: boolean;
  readonly isBlurry: boolean;
  readonly matteConfidence: 'high' | 'low' | 'none';
  readonly subjectReview?: AskSetSubjectReview | null;
  readonly productChosen?: boolean;
  readonly noChange?: boolean;
  readonly toneOutcome?: { readonly matched: boolean; readonly noPeers: boolean; readonly matchedGroup: string | null };
  /** A click can redo this draft's cutout: a plain backdrop and no person or pet. */
  readonly pointRepairable?: boolean;
  readonly warmthScore: number;
  readonly brightnessScore: number;
  readonly colorRangeFractions?: readonly number[];
  readonly note: string;
  readonly busyAction: 'keeping' | 'undoing' | 'fixing' | null;
  readonly canUndo: boolean;
  readonly smallerVersionAvailable?: boolean;
  readonly engineWholePhotoQuestion?: Readonly<{ taskId: string; intentRevision: number }>;
  readonly engineQuestion?: { readonly text: string; readonly intentRevision: number };
  readonly engineDraft?: boolean;
  readonly enginePreviewCandidateId?: string;
  /** The engine stopped on this photo; the tile offers Retry. */
  readonly engineRetry?: boolean;
  /** This device could not prepare the photo; the tile offers Retry, which prepares it again on device. */
  readonly prepRetry?: boolean;
  /** An engine task is open on this photo (drafting or asking); a new run leaves it alone. */
  readonly engineTaskOpen?: boolean;
}

export interface AskSetInspectionView {
  readonly beforeRegion?: AskSetInspectionRegion;
  readonly afterRegion?: AskSetInspectionRegion;
  readonly sourceStamp?: string | null;
  readonly tileId: string;
  readonly ordinal: number;
  readonly name: string;
  readonly loading: boolean;
  readonly width: number;
  readonly height: number;
  readonly beforeWidth?: number;
  readonly beforeHeight?: number;
  readonly beforeUrl: string | null;
  readonly afterUrl: string | null;
  readonly error: string | null;
}

export interface AskSetSessionView {
  /** A set is live. Routing reads this: while it is true, Ask's words are the set's follow-ups, never a new set. */
  readonly open: boolean;
  /**
   * The live set paints on the project grid, so only Ask's in-panel review hides; `open` stays true. Absent means false.
   * Do not fold this back into `open`: a set "closed" for the panel lets follow-up words start a new set over it.
   */
  readonly onGrid?: boolean;
  readonly intent: AskSetCompiledIntent | null;
  readonly scope: AskActiveScope;
  readonly projectId: string | null;
  readonly projectName: string | null;
  readonly hasProject: boolean;
  readonly hasSelection: boolean;
  readonly hasMultipleTabs: boolean;
  readonly fidelity: SnapshotFidelity;
  readonly preparing: boolean;
  readonly preparedCount: number;
  readonly storageNotice?: string | null;
  readonly keepingAll: boolean;
  readonly keepProgress: { readonly done: number; readonly total: number } | null;
  readonly firstPreviewMs: number | null;
  readonly allPreviewsMs: number | null;
  readonly toneReviewLine?: string | null;
  readonly tiles: readonly AskSetTileView[];
  readonly inspection: AskSetInspectionView | null;
  readonly engineRunning?: boolean;
  readonly engineSpend?: GeneralImageSpendLedgerSnapshot | null;
  readonly engineSpendUnavailable?: boolean;
  readonly engineStarted?: boolean;
  readonly projectLook?: AskSetProjectLookOffer;
}

interface InternalTileData {
  readonly id: string;
  readonly ordinal: number;
  readonly name: string;
  readonly projectId: string | null;
  readonly projectRefId: string | null;
  readonly tabId: string | null;
  revision: number;
  sourceStamp: string | null;
  workingWidth: number;
  workingHeight: number;
  workingRgba: Uint8Array | null;
  statsSample: { readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null;
  statistics: PhotoStatistics | null;
  cutout: AskSetWorkingCutoutSeed | null;
  toneSample: ProductToneSample | null;
  toneAdjustment: ImageToneAdjustment | null;
  sharpnessScore: number;
  operations: readonly CreativeAssignmentOperationValueV1[];
  /** The operations before each effective word of `steerWords`; relative words ("a bit less") read it. */
  undoDraftStack: (readonly CreativeAssignmentOperationValueV1[])[];
  /**
   * The follow-up words this photo's current draft was compiled with: `wordsFor(ordinal, log)` at that render. It
   * is never a source of truth; a photo whose `steerWords` differ from `wordsFor` is redrafted.
   */
  steerWords: string[];
  /** The photo has an on-device draft that follow-up words apply to (not set aside, not waiting for a product). */
  drafted?: boolean;
  undoReceipt: AskSetUndoReceipt | null;
  originalProjectPhoto?: AskSetProjectLookSample;
  keptProjectLook?: AskSetProjectLookSettings;
  /**
   * The person's own Keep All choice for this photo, set only by their click on its box (toggleChecked). `false` means
   * they unticked it: no other path (Retry, the set's settle pass, Undo, a follow-up, a point fix, the engine) may tick
   * it again; commitTiles holds every tile to it. Only a fresh set (new internals) clears it.
   */
  personChecked?: boolean;
  engineController?: GeneralImageTaskController;
  refreshEngineTile?: () => void;
  engineDispatchCurrent?: () => Promise<boolean>;
  enginePresentedCandidateId?: string;
  enginePreviewPixels?: string;
  enginePresentedPixels?: string;
  engineEverReady?: boolean;
  engineExpectedTarget?: Readonly<{ documentId: string; revision: number }>;
  engineKeepWrite?: {
    readonly mutation?: DocumentMutationOptions;
    readonly persist: (document: Document, signal?: AbortSignal) => Promise<void>;
    failure?: { readonly error: unknown };
  };
  engineDocumentId?: string;
  /** The engine stopped on this photo; Retry sends it again. */
  engineFailed?: boolean;
  /** Preparing this photo on device failed; Retry prepares it again. */
  prepFailed?: boolean;
  /** The run this photo's open engine task belongs to; its questions are answered under this signal. */
  engineAbort?: AbortController;
  /** The note a photo queued for the engine showed before the person skipped it. */
  queuedNote?: string;
  /** Why this photo has no draft, shown again when a skipped error photo is included. */
  errorNote?: string;
  /**
   * The point the person chose the product with, stored when the point fix lands: a Retry cuts the photo again
   * from it, so the retried draft is the photo the person made, not the automatic cutout.
   */
  chosenPoint?: {
    readonly point: { readonly x: number; readonly y: number };
    /** The click overrode the photo's person-or-pet flag (a "Choose the Product" photo). */
    readonly faceOverridden: boolean;
    /** The face flag the point fix stored on its cutout. */
    readonly hasFace: boolean;
    /** The photo the person clicked: a Retry of a changed photo never reuses the click. */
    readonly sourceStamp: InternalTileData['sourceStamp'];
  };
  /**
   * The Keep that kept this photo, in the follow-up log's order (one Keep All shares one place). "undo that" names
   * the newest Keep's photos still kept when that Keep is newer than the newest words in effect.
   */
  keptSeq?: number;
  defaultNote: string;
}

interface AskSetPrepTarget {
  readonly id: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly projectRefId: string | null;
  readonly tabId: string | null;
  readonly initialThumb: string | null;
}

/** The set's tone samples keyed by photo id, in the order the run reached the photos. */
type AskSetTonePool = Map<string, ProductToneSample>;

/** The set's blur rule: very soft, or much softer than the set's median sharpness. */
function isBlurryAgainstSet(sharpness: number, median: number): boolean {
  return sharpness < 16 || (sharpness < median * 0.18 && sharpness < 34);
}

function setSharpnessMedian(internals: Iterable<{ readonly sharpnessScore: number }>): number {
  const scores = [...internals].map(item => item.sharpnessScore).filter(Number.isFinite).sort((a, b) => a - b);
  return scores.length > 0 ? scores[Math.floor(scores.length / 2)]! : 100;
}

/** What a set run loads before its first photo: the cutout runtime, the tone planner and the reference look. */
interface AskSetPrepInputs {
  readonly segmentationMod: typeof import('@/ui/projects/marketplace-batch-lazy/subjectCutout') | null;
  readonly toneMatchMod: typeof import('@/lib/marketplace/toneMatch') | null;
  readonly referenceProfile: ReferenceLookProfile | null;
  readonly unchangedReferenceTileId: string | null;
}

/**
 * One set preparation run's shared inputs; a preparation Retry reuses it for one photo. It exists before any tile
 * shows as preparing, so every photo Stop leaves unprepared can be retried: `inputs` is filled once the run has
 * loaded them, and a Retry that comes first loads them itself with `loadInputs`.
 */
interface AskSetPrepContext {
  /** The run this context belongs to; a newer run (or Stop) aborts it. */
  readonly abort: AbortController;
  readonly compiled: AskSetCompiledIntent;
  readonly project: LibraryProject | null;
  readonly targets: readonly AskSetPrepTarget[];
  readonly toneBounds: { readonly matchWhiteBalance: boolean; readonly scope: AskSetCompiledIntent['toneScope'] };
  inputs: AskSetPrepInputs | null;
  readonly loadInputs: (signal: AbortSignal) => Promise<AskSetPrepInputs | null>;
  /**
   * The set's lifecycle generation: each preparation run's context takes the next one. The set's settled judgement
   * (setJudgementRef) is keyed by it, and every "is this still the set on screen" check compares it, never the
   * context object, so a Retry's copy of the context (retryCtx) reads the same judgement.
   */
  readonly generation: number;
  /** The set's tone pool, one sample per photo id: whatever path measures a photo, it never counts twice. */
  readonly collectedToneSamples: AskSetTonePool;
  /** Photos whose place in the tone pool is decided (measured, set aside, failed, or kept), in the run's order. */
  readonly reached: Set<string>;
  /**
   * The sharpness of each placeholder photo a Retry measured (read only, settleRetryJudgement) before the set's
   * median was settled. It lives with the context, as `reached` does, so a Stop part-way through that settle loses
   * nothing: the next Retry pools what was measured and measures only the rest.
   */
  readonly measuredSharpness: Map<string, number>;
  readonly provisionalAdjustments: Map<string, ImageToneAdjustment>;
  readonly patchTile: (tileId: string, updater: (prev: AskSetTileView) => AskSetTileView) => void;
  readonly noteFirstPreview: () => void;
}

/**
 * How one photo's preparation ended: 'dropped' has no draft and is not counted, 'choose' asks the person to pick
 * the product, 'set-aside' is filtered out or the reference, 'failed' shows the preview error with Retry.
 */
type AskSetPrepOutcome = 'aborted' | 'dropped' | 'set-aside' | 'choose' | 'drafted' | 'failed';

/** The set's settled judgement for one generation (setJudgementRef). */
interface AskSetSettledJudgement {
  readonly generation: number;
  /** The sharpness median the set's blur check is judged on; null until a photo could be measured. */
  readonly median: number | null;
  /** The whole-set tone target (final plan): a Retry is matched to it, not to a new median. */
  readonly toneTarget: ToneTarget | null;
  /** The tone target is final: every reached sibling was rendered with it, so every Retry is matched to it. */
  readonly toneSettled: boolean;
}

const sameWords = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((word, i) => word === b[i]);

/**
 * An engine task waiting on the person's question with nothing in flight: no request out, no transition pending.
 * Stop leaves it as it is (stopEngineWork); its answer is the next paid call.
 */
function engineTaskIdleOnQuestion(controller: GeneralImageTaskController): boolean {
  const task = controller.getSnapshot();
  return task.phase === 'needs-input' && task.question !== null && task.activeRequest === null && !task.transitionPending;
}

/**
 * An engine task with work of its own under way: a call out, a transition pending, or a phase that leads to the next
 * call. The spend line keeps reading the ledger while any task is working (engineSpendLive).
 */
function engineTaskWorking(controller: GeneralImageTaskController): boolean {
  const task = controller.getSnapshot();
  return task.activeRequest !== null || task.transitionPending
    || task.phase === 'planning' || task.phase === 'experimenting' || task.phase === 'reviewing' || task.phase === 'publishing';
}

function abortEngineRuns(runs: Set<AbortController>): void {
  for (const run of runs) run.abort();
  runs.clear();
}

/**
 * Whether a photo shows a state of its own (a draft, even one a failed change left with Retry; a product choice; the
 * engine queue or an engine error) rather than the stopped run's unprepared placeholder or a Retry preparing it.
 */
function showsOwnState(tile: AskSetTileView, internal: InternalTileData): boolean {
  if (tile.status === 'preparing') return false;
  return !(tile.status === 'error' && tile.prepRetry && !internal.drafted);
}

/** What bringing skipped photos back into the set did, by ordinal. */
interface AskSetUnskipResult {
  /** Back in the set, as a draft, a product choice or an error with Retry. */
  readonly included: readonly number[];
  /** Back in the paid engine queue: the bar offers Run again. */
  readonly requeued: readonly number[];
  /** Left as they are: kept (or keeping, undoing), or queued while a run dispatches or their task is open. */
  readonly held: readonly number[];
  /** Waiting for the image engine and skipped: words never put them back in the paid queue. */
  readonly engineSkipped: readonly number[];
}

/** The note a photo shows when the person includes it again: its error cause, its queue note, or its draft note. */
function includedTileNote(tile: AskSetTileView, internal: InternalTileData | undefined): string {
  if (tile.status === 'error') return internal?.errorNote ?? tile.note;
  // An engine draft's note is the engine's own (its summary or question), never the device draft's default, and
  // read from its task: the skip overwrote the tile's note, so a re-included draft never stays labelled skipped.
  if (tile.engineDraft) {
    const task = internal?.engineController?.getSnapshot();
    return (task && (task.question?.text ?? task.error ?? task.summary)) || tile.note;
  }
  if (tile.status === 'needs-engine') return internal?.queuedNote ?? tile.note;
  return internal?.defaultNote ?? tile.note;
}

/** A busy write lock is this photo's own work in progress, so it keeps the caller's generic note. */
function photoWriteRefusalNote(refusal: ProjectPhotoWriteRefusal, busy: string): string {
  return refusal === 'editor-busy' ? busy : PROJECT_PHOTO_TAB_COPY[refusal];
}

function isPhotoWriteRefusalNote(message: string): boolean {
  return Object.values(PROJECT_PHOTO_TAB_COPY).some(note => note === message);
}

function hasRegionalTone(adjustment: ImageToneAdjustment | null | undefined): boolean {
  return Boolean(adjustment && (!adjustment.identity || (adjustment.backdrop && !adjustment.backdrop.identity)));
}

interface PreservedKeptRecord {
  readonly internal: InternalTileData;
  readonly view: AskSetTileView;
}

function photoRecordKey(entry: {
  readonly id: string;
  readonly projectId: string | null;
  readonly projectRefId: string | null;
  readonly tabId: string | null;
}): string {
  if (entry.projectId && entry.projectRefId) return `project:${entry.projectId}:${entry.projectRefId}`;
  if (entry.tabId) return `tab:${entry.tabId}`;
  return `tile:${entry.id}`;
}

const WORKING_DECODE_MAX_EDGE = 768;
const PREVIEW_THUMB_MAX_EDGE = 320;

type SubjectCutoutModule = typeof import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
type WorkingPixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };

function cutoutFromSourceAlpha({ width, height, data }: WorkingPixels): AskSetWorkingCutoutSeed | null {
  const pixels = width * height;
  let clear = 0;
  let solid = 0;
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] === 0) clear += 1;
    if (data[i]! >= 240) solid += 1;
  }
  // A stray transparent pixel or a uniformly translucent layer is not a cutout.
  if (clear < pixels * 0.01 || solid < pixels * 0.01) return null;
  const workingAlpha = Uint8Array.from({ length: pixels }, (_, i) => data[i * 4 + 3]!);
  if (!regionMaskIsAdmittedV1(workingAlpha, width, height)) return null;
  return {
    workingWidth: width, workingHeight: height, workingAlpha, seed: null, seedGrid: null,
    details: null, hasFace: false, matteConfidence: 'high', sourceBorderContact: 0, sourceAlphaCutout: true,
  };
}

/** What a click cut's face check reads: the faces the cut found, its own cut-out and the selfie model's person matte. */
type ClickFaceEvidence = {
  readonly faces: readonly FaceConfidenceGridV1[];
  readonly clicked: Uint8Array | null;
  readonly personMatte: Uint8Array | null;
};

/**
 * Runs the on-device cutout and builds the seed full-size Keep refines; a point guides it to one product. Only a
 * caller that may release a face on the click (`withPersonMatte`) asks for the selfie model's matte and gets the
 * face evidence back.
 */
async function cutTileSubject(
  segmentation: SubjectCutoutModule,
  working: WorkingPixels,
  documentId: string,
  signal: AbortSignal,
  point?: { readonly x: number; readonly y: number },
  withPersonMatte = false,
): Promise<{
  readonly seed: AskSetWorkingCutoutSeed | null;
  readonly method: SubjectCutoutMethod | null;
  readonly refusal: 'more-than-one-product' | null;
  readonly hasFace: boolean;
  readonly faceEvidence?: ClickFaceEvidence;
}> {
  let reportedFace = null as FaceConfidenceGridV1 | null;
  let personMatte = null as Uint8Array | null;
  let refusal: 'more-than-one-product' | null = null;
  const outcome = await segmentation.computeSubjectCutout(
    { width: working.width, height: working.height, rgba: working.data, documentId, ...(point ? { hint: { point } } : {}) },
    signal,
    undefined,
    {
      retainRuntime: true,
      onFaceGrid: face => { reportedFace = face; },
      onRefusalReason: reason => { refusal = reason; },
      ...(withPersonMatte ? { onPersonMatte: (matte: Uint8Array | null) => { personMatte = matte; } } : {}),
    },
  );
  const hasFace = reportedFace !== null || Boolean(outcome?.faceGrid);
  const faceEvidence: ClickFaceEvidence | undefined = withPersonMatte
    ? {
      faces: [outcome?.faceGrid ?? null, reportedFace].filter((face): face is FaceConfidenceGridV1 => face !== null),
      clicked: outcome?.alpha ?? null,
      personMatte,
    }
    : undefined;
  if (!outcome?.alpha) return { seed: null, method: null, refusal, hasFace, ...(faceEvidence ? { faceEvidence } : {}) };
  const rawSeed = outcome.seedAlpha;
  const seedMatchesWorking = outcome.method === 'plain-background' || rawSeed?.length === working.width * working.height;
  const { subjectCutoutGrid } = await import('@/lib/automation/agent/creativePartner/regions/subjectCutoutGrid');
  const grid = seedMatchesWorking
    ? { width: working.width, height: working.height }
    : subjectCutoutGrid(working.width, working.height);
  let seedBuf: Uint8Array;
  if (seedMatchesWorking) {
    seedBuf = rawSeed && rawSeed.length === working.width * working.height ? rawSeed.slice() : outcome.alpha.slice();
  } else if (rawSeed && rawSeed.length === grid.width * grid.height) {
    seedBuf = rawSeed.slice();
  } else {
    seedBuf = new Uint8Array(grid.width * grid.height);
    for (let y = 0; y < grid.height; y += 1) {
      for (let x = 0; x < grid.width; x += 1) {
        const px = Math.min(working.width - 1, Math.floor(((x + 0.5) * working.width) / grid.width));
        const py = Math.min(working.height - 1, Math.floor(((y + 0.5) * working.height) / grid.height));
        seedBuf[y * grid.width + x] = outcome.alpha[py * working.width + px]!;
      }
    }
  }
  return {
    seed: {
      workingWidth: working.width,
      workingHeight: working.height,
      workingAlpha: outcome.alpha,
      seed: seedBuf,
      seedGrid: grid,
      details: outcome.details ?? null,
      hasFace,
      matteConfidence: 'high',
      sourceBorderContact: 0,
    },
    method: outcome.method,
    refusal,
    hasFace,
    ...(faceEvidence ? { faceEvidence } : {}),
  };
}

/**
 * True when every face the click cut found is print on the clicked product, by the project screens' rule
 * (`clickedFaceIsProductPrint` on the selfie model's person matte). No matte, no cut-out or no face refuses.
 */
async function clickFaceIsProductPrint(evidence: ClickFaceEvidence | undefined, working: WorkingPixels): Promise<boolean> {
  if (!evidence?.clicked || !evidence.personMatte || evidence.faces.length === 0) return false;
  const { clickedFaceIsProductPrint } = await import('@/ui/projects/project-methods-lazy/projectMethodReviewResolve');
  const { clicked, personMatte } = evidence;
  return evidence.faces.every(face => clickedFaceIsProductPrint(face, working.width, working.height, clicked, personMatte));
}

export type AskSetReplanTileData = Pick<
  InternalTileData,
  | 'workingWidth'
  | 'workingHeight'
  | 'workingRgba'
  | 'statsSample'
  | 'statistics'
  | 'cutout'
  | 'toneAdjustment'
  | 'operations'
  | 'undoDraftStack'
  | 'steerWords'
>;

/** Compiles a tile's draft from its measurements, then replays the person's follow-ups so a recompile never drops them. */
function compileTileOperations(
  internal: AskSetReplanTileData,
  intent: AskSetCompiledIntent,
  referenceProfile: ReferenceLookProfile | null,
): string[] {
  const size = { width: internal.workingWidth, height: internal.workingHeight };
  let operations = compileSetPhotoOperations({
    intent,
    size,
    statistics: internal.statistics,
    sample: internal.statsSample,
    toneAdjustment: internal.toneAdjustment?.regional ? null : internal.toneAdjustment,
    toneHandledInBackgroundFill: Boolean(intent.backgroundFill && internal.cutout),
    referenceProfile,
  });
  const undoDraftStack: (readonly CreativeAssignmentOperationValueV1[])[] = [];
  // Words that change nothing on this photo are passed over, as a follow-up that changed nothing never landed.
  const effective: string[] = [];
  for (const words of internal.steerWords) {
    const steered = appendSetPhotoFollowUpWords(operations, words, size, internal.statistics, {
      words: effective, undo: undoDraftStack,
    });
    if (steered === operations) continue;
    undoDraftStack.push(operations);
    effective.push(words);
    operations = steered;
  }
  internal.operations = operations;
  internal.undoDraftStack = undoDraftStack;
  return effective;
}

function tilePreviewInput(internal: AskSetReplanTileData, intent: AskSetCompiledIntent, rgba: Uint8Array) {
  return {
    width: internal.workingWidth,
    height: internal.workingHeight,
    rgba,
    cutoutAlpha: internal.cutout?.workingAlpha ?? null,
    cutoutWidth: internal.cutout?.workingWidth,
    cutoutHeight: internal.cutout?.workingHeight,
    sourceAlphaCutout: internal.cutout?.sourceAlphaCutout,
    hasFace: internal.cutout?.hasFace ?? false,
    matteConfidence: internal.cutout?.matteConfidence ?? 'none',
    sourceBorderContact: internal.cutout?.sourceBorderContact ?? 0,
    backgroundFill: intent.backgroundFill,
    toneAdjustment: internal.toneAdjustment?.regional || (intent.backgroundFill && internal.cutout) ? internal.toneAdjustment : null,
    operations: internal.operations,
    previewMaxEdge: PREVIEW_THUMB_MAX_EDGE,
  } as const;
}

/**
 * Applies the frozen whole-set tone plan to unkept tiles only. Any tile already kept (or mid-Keep/Undo)
 * retains the exact operations, tone adjustment and preview it was kept with.
 */
export async function replanSetToneAdjustments(input: {
  readonly adjustments: ReadonlyMap<string, ImageToneAdjustment>;
  readonly provisionalAdjustments: ReadonlyMap<string, ImageToneAdjustment>;
  readonly internalMap: ReadonlyMap<string, AskSetReplanTileData>;
  readonly isTileFrozen: (tileId: string) => boolean;
  readonly compiled: AskSetCompiledIntent;
  readonly referenceProfile: ReferenceLookProfile | null;
  readonly signal: AbortSignal;
  readonly renderPreview: (
    previewInput: ReturnType<typeof tilePreviewInput>,
    signal: AbortSignal,
  ) => Promise<{ readonly afterPng: Uint8Array; readonly warmthScore: number; readonly brightnessScore: number } | null>;
  readonly makePngUrl: (pngBytes: Uint8Array) => string;
  readonly patchTile: (tileId: string, updater: (prev: AskSetTileView) => AskSetTileView) => void;
  /** The settle render failed (the worker's ok:false, or a throw): the photo goes to its error with Retry. */
  readonly onRenderFailed?: (tileId: string) => void;
}): Promise<void> {
  for (const [id, finalAdj] of input.adjustments) {
    if (input.signal.aborted) return;
    const internal = input.internalMap.get(id);
    if (!internal || !internal.workingRgba || input.isTileFrozen(id)) continue;
    const prevAdj = input.provisionalAdjustments.get(id);
    const unchanged = (prevAdj?.exposureEv ?? 0) === finalAdj.exposureEv
      && finalAdj.wbGains.every((gain, i) => (prevAdj?.wbGains[i] ?? 1) === gain)
      && (prevAdj?.backdrop?.exposureEv ?? 0) === (finalAdj.backdrop?.exposureEv ?? 0)
      && (finalAdj.backdrop?.wbGains.every((gain, i) => (prevAdj?.backdrop?.wbGains[i] ?? 1) === gain) ?? !prevAdj?.backdrop)
      && prevAdj?.regional === finalAdj.regional;
    if (unchanged) {
      internal.toneAdjustment = finalAdj;
      continue;
    }

    const candidate: AskSetReplanTileData = {
      ...internal,
      toneAdjustment: finalAdj,
      steerWords: [...internal.steerWords],
    };
    compileTileOperations(candidate, input.compiled, input.referenceProfile);
    let rerendered: Awaited<ReturnType<typeof input.renderPreview>> = null;
    try {
      rerendered = await input.renderPreview(tilePreviewInput(candidate, input.compiled, internal.workingRgba), input.signal);
    } catch {
      rerendered = null;
    }
    if (input.signal.aborted || input.isTileFrozen(id)) continue;
    // A failed settle render is the same failure as a failed first render: never a provisional draft passed off
    // as matched to the set.
    if (!rerendered) {
      input.onRenderFailed?.(id);
      continue;
    }
    internal.toneAdjustment = finalAdj;
    internal.operations = candidate.operations;
    internal.undoDraftStack = candidate.undoDraftStack;
    if ('revision' in internal && typeof internal.revision === 'number') {
      internal.revision += 1;
    }
    const nextAfterUrl = input.makePngUrl(rerendered.afterPng);
    input.patchTile(id, prev => ({
      ...prev,
      afterUrl: nextAfterUrl,
      warmthScore: rerendered.warmthScore,
      brightnessScore: rerendered.brightnessScore,
    }));
  }
}

/**
 * Plans one tile's tone against the set target already frozen at the end of preparation. The tile is measured from
 * outside that target, so the target every other draft (and every kept photo) used stays put: a fresh sample never
 * joins it. `keepOwnInMedian` (a Retry) matches the photo to the stored whole-set target itself; without it (a point
 * fix) the photo's own earlier sample is left out, as the fix planned it.
 */
function toneAgainstFrozenSet(
  planSetToneMatch: typeof import('@/lib/marketplace/toneMatch').planSetToneMatch,
  frozen: readonly ProductToneSample[],
  sample: ProductToneSample,
  intent: AskSetCompiledIntent,
  keepOwnInMedian = false,
  frozenTarget: ToneTarget | null = null,
): ImageToneAdjustment | null {
  const bounds = { matchWhiteBalance: intent.toneMatch === 'full', scope: intent.toneScope };
  if (intent.toneScope !== 'whole-set') {
    // Product groups: the frozen samples are the stored group targets. The photo is measured against its group
    // there, excluded from every target; a photo with no frozen sample (it failed before analysis) uses its own
    // group, and a group with no frozen peer stays unmatched, as its siblings were drafted.
    const reference = frozen.find(item => item.id === sample.id);
    const replacementId = sample.id + ':repair';
    const tagged = { ...sample, id: replacementId, productGroup: reference ? reference.productGroup : sample.productGroup, excludeFromTargets: true };
    const adjusted = planSetToneMatch([...frozen, tagged], bounds).adjustments.get(replacementId);
    return adjusted ? { ...adjusted, id: sample.id } : null;
  }
  if (keepOwnInMedian && frozenTarget) {
    // The stored whole-set target the set was settled to: the fresh sample is matched to it, never to a median
    // taken again. A one-sample reference at the target gives back the target itself.
    if (frozenTarget.targetLuminance === null) return { id: sample.id, exposureEv: 0, wbGains: [1, 1, 1], identity: true };
    const anchorId = sample.id + ':set-target';
    const anchor: ProductToneSample = {
      id: anchorId,
      subjectLuminance: frozenTarget.targetLuminance,
      neutralPoint: frozenTarget.targetNeutralPoint,
      neutralSource: 'identity',
      p99ChannelLinear: 1,
      sampledPixels: Number.MAX_SAFE_INTEGER,
      includeInSetMedian: true,
    };
    return planSetToneMatch([anchor, { ...sample, includeInSetMedian: false }], bounds).adjustments.get(sample.id) ?? null;
  }
  const others = frozen.filter(item => item.id !== sample.id);
  const anyClean = others.some(item => item.includeInSetMedian !== false && item.subjectLuminance !== null && item.sampledPixels >= 32);
  const reference = anyClean ? others : others.map(item => ({ ...item, includeInSetMedian: true }));
  return planSetToneMatch([...reference, { ...sample, includeInSetMedian: false }], bounds).adjustments.get(sample.id) ?? null;
}

async function decodeFileWorkingPixels(
  file: File,
  maxEdge: number,
): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array }> {
  if (file.type === 'image/png' || /\.png$/iu.test(file.name)) {
    const { canDecodePngWithoutColorConversion, decodePngPixels } = await import('@/lib/image/pngDecoder');
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (canDecodePngWithoutColorConversion(bytes)) {
      const pixels = await decodePngPixels(bytes);
      return downsampleBuffer(pixels.data, pixels.width, pixels.height, maxEdge);
    }
  }
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(file);
    try {
      const longest = Math.max(bitmap.width, bitmap.height);
      const scale = longest > maxEdge ? maxEdge / longest : 1;
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      if (typeof OffscreenCanvas !== 'undefined') {
        const canvas = new OffscreenCanvas(width, height);
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.drawImage(bitmap, 0, 0, width, height);
          const img = ctx.getImageData(0, 0, width, height);
          return { width, height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error(COPY.noteSaveFailed);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const img = ctx.getImageData(0, 0, width, height);
      return { width, height, data: new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength) };
    } finally {
      bitmap.close();
    }
  }
  const { openImageFile } = await import('@/lib/image/open');
  const opened = await openImageFile(file, { maxTextureSize: maxEdge });
  try {
    if (opened.pixels) {
      return { width: opened.pixels.width, height: opened.pixels.height, data: opened.pixels.data };
    }
    throw new Error('Could not decode image preview.');
  } finally {
    if ('close' in opened.bitmap && typeof opened.bitmap.close === 'function') {
      opened.bitmap.close();
    }
  }
}

function downsampleBuffer(
  rgba: Uint8Array | Uint8ClampedArray,
  srcW: number,
  srcH: number,
  maxEdge: number,
): { readonly width: number; readonly height: number; readonly data: Uint8Array } {
  const longest = Math.max(srcW, srcH);
  if (longest <= maxEdge) {
    return {
      width: srcW,
      height: srcH,
      data: rgba instanceof Uint8Array ? rgba : new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength),
    };
  }
  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(srcW * scale));
  const height = Math.max(1, Math.round(srcH * scale));
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(srcH - 1, Math.floor(((y + 0.5) * srcH) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(srcW - 1, Math.floor(((x + 0.5) * srcW) / width));
      const sp = (sy * srcW + sx) * 4;
      const dp = (y * width + x) * 4;
      data[dp] = rgba[sp]!;
      data[dp + 1] = rgba[sp + 1]!;
      data[dp + 2] = rgba[sp + 2]!;
      data[dp + 3] = rgba[sp + 3]!;
    }
  }
  return { width, height, data };
}

function isEngineOnlySetIntent(compiled: AskSetCompiledIntent): boolean {
  return Boolean(
    compiled.engineStepWords
      && !compiled.backgroundFill
      && compiled.toneMatch === 'none'
      && !compiled.referenceLook
      && !compiled.directAdjustmentWords
      && !compiled.reusedOperations?.length,
  );
}

function describeDefaultTileNote(
  intent: AskSetCompiledIntent,
  matteConfidence: 'high' | 'low' | 'none',
): string {
  if (intent.backgroundFill) {
    if (matteConfidence === 'low') return COPY.noteMatteUncertain;
    if (intent.backgroundFill.preserveBackground) return SET_FRAMING_COPY.framed;
    return COPY.noteBackgroundReplaced(intent.backgroundFill.label);
  }
  if (intent.referenceLook) return COPY.noteLookMatched;
  if (intent.toneMatch !== 'none' && !intent.directAdjustmentWords) return '';
  return COPY.noteAdjusted(intent.summaryLabel);
}

function deliveredTileTone(
  internal: InternalTileData,
  intent: AskSetCompiledIntent,
  reference: ReferenceLookProfile | null,
) {
  const adjustment = internal.toneAdjustment;
  const productChanged = Boolean(adjustment && !adjustment.identity && (
    adjustment.regional || intent.backgroundFill
    || JSON.stringify(internal.operations) !== JSON.stringify(compileSetPhotoOperations({
      intent,
      size: { width: internal.workingWidth, height: internal.workingHeight },
      statistics: internal.statistics,
      sample: internal.statsSample,
      referenceProfile: reference,
    }))
  ));
  const backdropChanged = Boolean(adjustment?.backdrop && !adjustment.backdrop.identity
    && (!intent.backgroundFill || (intent.backgroundFill.preserveBackground && !intent.backgroundFill.transparent)));
  const noPeers = adjustment?.notes?.includes(TONE_KEPT_NO_PEERS) ?? false;
  const note = productChanged ? (adjustment?.regional ? COPY.noteProductToneMatched : COPY.noteToneMatched)
    : noPeers ? TONE_KEPT_NO_PEERS : intent.backgroundFill ? null : COPY.noteNoToneChange;
  return {
    notes: [...(adjustment?.notes ?? []).filter(item => item !== TONE_KEPT_NO_PEERS), note,
      backdropChanged ? COPY.noteBackdropToneMatched : null].filter(Boolean),
    outcome: {
      matched: productChanged || backdropChanged,
      noPeers,
      matchedGroup: productChanged && intent.toneScope !== 'whole-set' ? internal.toneSample?.productGroup ?? null : null,
    },
    hasChanges: Boolean(intent.backgroundFill && internal.cutout) || internal.operations.length > 0
      || productChanged || backdropChanged,
  };
}

// ── 2. Set Controller Hook ───────────────────────────────────────────────────

/** A message that is only a photo number: the answer to "which photo is the reference?". */
const REFERENCE_ORDINAL_REPLY = /^(?:(?:photo|tile|number)\s*)?#?(\d{1,2})[.!]?$/iu;

export function useAskSetController(options: {
  readonly actions: CanvasActions | null;
  readonly onReply?: AskSetReplyHandler;
  readonly getReplyHandler?: () => AskSetReplyHandler | undefined;
}) {
  const actionsRef = useRef(options.actions);
  actionsRef.current = options.actions;
  const onReplyRef = useRef(options.onReply);
  onReplyRef.current = options.onReply;
  const replyHandlerRef = useRef(options.getReplyHandler);
  replyHandlerRef.current = options.getReplyHandler;
  const captureReply = useCallback(() => replyHandlerRef.current?.() ?? onReplyRef.current, []);
  const pendingEngineReplyRef = useRef<AskSetReplyHandler | null>(null);
  const clearPendingEngineReply = useCallback(() => {
    pendingEngineReplyRef.current?.('', false);
    pendingEngineReplyRef.current = null;
  }, []);

  const [open, setOpen] = useState(false);
  const [intent, setIntent] = useState<AskSetCompiledIntent | null>(null);
  const [scope, setScope] = useState<AskActiveScope>(() => {
    const editor = useEditorStore.getState();
    return resolveAskScope({
      hasOpenPhoto: editor.document !== null,
      hubOpen: editor.hubOpen,
      projectScopeId: readEffectiveAskProjectScopeId(),
      hubProjectId: useLibraryStore.getState().hubProjectId,
    });
  });
  const chosenScopeRef = useRef<{ projectId: string | null; scope: AskSetResolvedScope; hubFocusRequest: number | null } | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [fidelity, setFidelity] = useState<SnapshotFidelity>('editable');
  const [preparing, setPreparing] = useState(false);
  const [preparedCount, setPreparedCount] = useState(0);
  const [storageNotice, setStorageNotice] = useState<string | null>(null);
  const [keepingAll, setKeepingAll] = useState(false);
  const [keepProgress, setKeepProgress] = useState<{ readonly done: number; readonly total: number } | null>(null);
  const [firstPreviewMs, setFirstPreviewMs] = useState<number | null>(null);
  const [allPreviewsMs, setAllPreviewsMs] = useState<number | null>(null);
  const [tiles, setTiles] = useState<readonly AskSetTileView[]>([]);
  const [inspection, setInspection] = useState<AskSetInspectionView | null>(null);
  const inspectionRef = useRef<AskSetInspectionView | null>(null);
  inspectionRef.current = inspection;
  const inspectionTileRef = useRef<string | null>(null);
  inspectionTileRef.current = inspection?.tileId ?? null;

  const tilesRef = useRef<readonly AskSetTileView[]>([]);
  const commitTiles = useCallback(
    (nextOrUpdater: readonly AskSetTileView[] | ((prev: readonly AskSetTileView[]) => readonly AskSetTileView[])) => {
      const proposed = typeof nextOrUpdater === 'function' ? nextOrUpdater(tilesRef.current) : nextOrUpdater;
      // The one place every path's tick lands: a photo the person unticked stays unticked (personChecked).
      const unticked = (tile: AskSetTileView) => tile.checked && internalMapRef.current.get(tile.id)?.personChecked === false;
      const next = proposed.some(unticked) ? proposed.map(tile => unticked(tile) ? { ...tile, checked: false } : tile) : proposed;
      tilesRef.current = next;
      setTiles(next);
      return next;
    },
    [],
  );
  const internalMapRef = useRef<Map<string, InternalTileData>>(new Map());
  const keptRecordsRef = useRef<Map<string, PreservedKeptRecord>>(new Map());
  /** A kept photo (or one being kept or undone) holds exactly what its Keep applied; no draft step may change it. */
  const isTileFrozen = useCallback((tileId: string): boolean => {
    const tile = tilesRef.current.find(item => item.id === tileId);
    return Boolean(tile && (tile.status === 'kept' || tile.busyAction === 'keeping' || tile.busyAction === 'undoing'));
  }, []);
  /** A photo whose preparation failed: it takes the words in effect when its Retry lands. */
  const isAwaitingRetry = useCallback((tile: AskSetTileView): boolean =>
    Boolean(internalMapRef.current.get(tile.id)?.prepFailed) && (tile.status === 'error' || tile.status === 'preparing'), []);
  /**
   * A draft's caption: its default note, then the newest words in effect given to this photo by its number. One
   * function for a "make #N …" redraft and for a Retry that drafts with those words, so both read the same.
   */
  const draftNote = useCallback((internal: InternalTileData): string => {
    const own = followUpLogRef.current.entries.filter(entry => !entry.undone && entry.target !== 'all'
      && entry.target.includes(internal.ordinal) && !entry.excluded.includes(internal.ordinal)).sort((a, b) => a.seq - b.seq).at(-1);
    return own ? `${internal.defaultNote} · ${own.words}` : internal.defaultNote;
  }, []);
  /**
   * Whether the photo belongs to the image engine: queued for it, failed in it (its Retry goes back to the engine),
   * or holding an engine task (open, or the draft it made). Words never reach such a photo, and words never bring a
   * skipped one back (unskipTiles, the "#N" words); only an include does. The one predicate for that rule.
   */
  const engineHeld = useCallback((tile: AskSetTileView): boolean => tile.status === 'needs-engine' || tile.engineRetry === true
    || tile.engineTaskOpen === true || tile.engineDraft || Boolean(internalMapRef.current.get(tile.id)?.engineController), []);
  /**
   * Whether whole-set words reach this photo: its draft now, or the draft its preview Retry or product choice makes.
   * The one predicate for "make them all …": the log leaves out every other photo, and only these are redrafted and
   * named in the reply, so the log and the photos the words changed cannot disagree. Kept, skipped, reference,
   * scene, engine-queued and engine photos (a draft, a failure, a spent allowance) never take them.
   */
  const setWordsReach = useCallback((tile: AskSetTileView): boolean => {
    const internal = internalMapRef.current.get(tile.id);
    if (!internal || isTileFrozen(tile.id) || tile.skipped || tile.isReferenceSource || engineHeld(tile)) return false;
    if (tile.status === 'error' || tile.status === 'preparing') return isAwaitingRetry(tile);
    return tile.status === 'ready' && (internal.drafted || tile.subjectReview === 'choose-product');
  }, [engineHeld, isAwaitingRetry, isTileFrozen]);
  const objectUrlsRef = useRef<Set<string>>(new Set());
  const reviewRevisionRef = useRef(0);
  /** The project the review was bound to before the pending new set bound it to its own (its first read needs that). */
  const bindingBeforeNewSetRef = useRef<{ readonly projectId: string | null; readonly startedInProjectScope: boolean; readonly besideDocId: string | null } | null>(null);
  const prepAbortRef = useRef<AbortController | null>(null);
  /** The last preparation run's shared inputs, for a preparation Retry of one photo. */
  const prepContextRef = useRef<AskSetPrepContext | null>(null);
  /** The generation the next preparation context takes (AskSetPrepContext.generation). */
  const prepGenerationRef = useRef(0);
  /**
   * The set's one settled judgement, stored on the set by its generation: the sharpness median its blur check is
   * judged on (null until settled) and the tone target every reached sibling was rendered with (`toneSettled` once
   * it is final). The run's settle pass writes it; a Stop before that pass leaves it to the first Retry
   * (settleRetryJudgement); a scope change that brings back only kept photos carries the tone target over.
   */
  const setJudgementRef = useRef<AskSetSettledJudgement | null>(null);
  /** The set's settled judgement, if it belongs to this context's generation. */
  const judgementOf = useCallback((ctx: { readonly generation: number }): AskSetSettledJudgement | null => {
    const judgement = setJudgementRef.current;
    return judgement?.generation === ctx.generation ? judgement : null;
  }, []);
  /** Whether this context is still the set on screen's: its generation is the current context's. */
  const isCurrentPrep = useCallback((ctx: { readonly generation: number }) => prepContextRef.current?.generation === ctx.generation, []);
  /** Settles part of the set's judgement; a context that is no longer the set on screen's settles nothing. */
  const settleJudgement = useCallback((ctx: { readonly generation: number }, patch: Partial<Omit<AskSetSettledJudgement, 'generation'>>) => {
    if (!isCurrentPrep(ctx)) return;
    setJudgementRef.current = { ...(judgementOf(ctx) ?? { generation: ctx.generation, median: null, toneTarget: null, toneSettled: false }), ...patch };
  }, [isCurrentPrep, judgementOf]);
  /**
   * One abort per preparation Retry in flight. A Retry owns its controller rather than hanging off the finished
   * run's, so Stop after a run cannot strand Retry: Stop, closing and a fresh run abort only the retries still running.
   */
  const prepRetryAbortsRef = useRef(new Set<AbortController>());
  /** Each photo's latest preparation Retry; only that one may put the photo back to its error. */
  const latestPrepRetryRef = useRef(new Map<string, AbortController>());
  const abortPrepRetries = useCallback(() => {
    for (const retry of [...prepRetryAbortsRef.current]) retry.abort();
    prepRetryAbortsRef.current.clear();
  }, []);
  /**
   * A photo whose draft could not take the change asked of it: a render the worker failed (ok:false or a throw) on
   * any pass (first draft, the set's settle pass, a follow-up, Undo, a point fix), or a change Stop ended before it
   * reached the photo. One rule for all of them: the photo keeps showing the draft it last rendered, and its
   * operations and words stay those of that draft, but it is the error tile with Retry, out of Keep All. Retry
   * prepares it again with the words in effect, against the set's settled targets.
   */
  const markDraftNotUpdated = useCallback((tileId: string, note: string) => {
    const internal = internalMapRef.current.get(tileId);
    if (!internal) return;
    internal.revision += 1;
    // Retry is offered only when it can run: the set's prep context must hold this photo. A photo Stop reached
    // before any run could prepare it (a set still asking which photo is the reference) is plainly stopped.
    const retryable = Boolean(prepContextRef.current?.targets.some(target => target.id === tileId));
    const shown = retryable ? note : COPY.noteStoppedNoRetry;
    internal.prepFailed = retryable;
    internal.errorNote = shown;
    commitTiles(current => current.map(item => item.id === tileId ? {
      ...item, status: 'error', checked: false, prepRetry: retryable, busyAction: null, note: item.skipped ? item.note : shown,
    } : item));
  }, [commitTiles]);
  const keepAbortRef = useRef<AbortController | null>(null);
  const fixAbortRef = useRef<AbortController | null>(null);
  /** One abort per engine run whose tasks may still be open; Stop and closing abort every one. */
  const engineAbortsRef = useRef(new Set<AbortController>());
  /** True while startEngine is dispatching a run; drafts it leaves open do not count. */
  const engineRunActiveRef = useRef(false);
  /** The prepared set's one spend assignment: every run of the set (Retry, Send to Engine) counts against it. */
  const engineAssignmentRef = useRef<{ readonly epoch: number; readonly limits: string; readonly id: string } | null>(null);
  const engineControllersRef = useRef(new Set<GeneralImageTaskController>());
  /**
   * The tasks each live Run owns, one set per Run. A Run's catch, abort and finally act only on the tasks in its own
   * set; endEngineTasks takes a task it keeps (idle on the person's question) out of every set, so from then on no
   * Run stops it.
   */
  const engineRunOwnedRef = useRef(new Set<Set<GeneralImageTaskController>>());
  /**
   * Where the spend line reads the set's ledger: the latest Run's worker and the set's assignment, fenced by
   * enginePollFenceRef. ensureEngineSpendPoll reads it while any task on the assignment is live (engineSpendLive),
   * so a paid answer sent after the Run ended (or after Stop) still shows on the line.
   */
  const engineSpendSourceRef = useRef<{
    readonly fence: number;
    readonly assignmentId: string;
    readonly spendLedger: ((assignmentId: string, signal: AbortSignal) => Promise<{
      readonly ledgerState?: string; readonly assignment?: GeneralImageSpendLedgerSnapshot | null;
    }>) | undefined;
    polling: boolean;
  } | null>(null);
  /** Photos whose answer to an engine question is being sent: in flight, so Stop stops them. */
  const engineRepliesInFlightRef = useRef(new Set<string>());
  /**
   * Photos whose answer the person clicked but which is not sent yet (it waits for a slot and the source check).
   * Nothing is in flight: ending the set's tasks cancels the answer and keeps the task idle on its question.
   */
  const engineRepliesWaitingRef = useRef(new Map<string, AbortController>());
  const engineSourceGateRef = useRef<Promise<void>>(Promise.resolve());
  const enginePollFenceRef = useRef(0);
  const engineValidityEpochRef = useRef(0);
  const [engineRunning, setEngineRunning] = useState(false);
  const [engineRepliesRunning, setEngineRepliesRunning] = useState(0);
  /** Engine answers being sent now (the busy rule reads this, not render state). */
  const engineRepliesRunningRef = useRef(0);
  const [engineStarted, setEngineStarted] = useState(false);
  const [engineSpend, setEngineSpend] = useState<GeneralImageSpendLedgerSnapshot | null>(null);
  const [engineSpendUnavailable, setEngineSpendUnavailable] = useState(false);
  const pendingReferenceRef = useRef<AskSetCompiledIntent | null>(null);
  const sessionProjectIdRef = useRef<string | null>(null);
  const sessionStartedInProjectRef = useRef(false);
  /**
   * The photo a set (a repeat offer, or a typed set request) was started beside, while the editor (hub closed)
   * showed it. The editor showing a photo of no project or of another project retires the set, even while Ask's
   * stale project scope still names its project. Closing the photo or showing another photo of the same project
   * keeps it, so a group run under way is not lost.
   */
  const repeatBesideDocRef = useRef<string | null>(null);
  const scopeRef = useRef<AskActiveScope>(scope);
  const transientLeaseDepthRef = useRef(0);
  const stableLinkedProjectIdRef = useRef<string | null>(null);
  // Keep reads this ref, not render state: a click queued before React re-renders must still be refused
  // while the set's tone target can move.
  const preparingRef = useRef(false);
  const markPreparing = useCallback((value: boolean) => {
    preparingRef.current = value;
    setPreparing(value);
  }, []);
  const referenceProfileRef = useRef<ReferenceLookProfile | null>(null);
  const frozenToneSamplesRef = useRef<ReadonlyMap<string, ProductToneSample>>(new Map());
  const followUpStateRef = useRef<SetFollowUpConversationState>({
    lastFocusedOrdinals: [],
    pendingClarification: null,
  });
  /** The review's follow-up words, append-only; every draft reads its words from here with `wordsFor`. */
  const followUpLogRef = useRef<SetFollowUpLog>(emptySetFollowUpLog());
  /**
   * Set from the moment a new set or scope commits until its tiles show. The old tiles are still on screen then,
   * but they are locked: typed messages, per-photo actions and Retry are refused, never applied to them.
   */
  const newSetPendingRef = useRef<object | null>(null);
  /** Ends the new-set window: the new tiles show, or Stop, close or retire cancelled it. */
  const endNewSetWindow = useCallback(() => {
    newSetPendingRef.current = null;
    bindingBeforeNewSetRef.current = null;
  }, []);
  /**
   * An old-set write (a Keep, an Undo) may land only while its review is current and no new set is pending: a new
   * set's lifecycle moment refuses it until the window ends; a new set stopped or closed before its tiles show
   * leaves the old set's actions working again, and its commit moves the review (tearDownReplacedSet).
   */
  const oldSetWritable = useCallback((reviewRevision: number) =>
    reviewRevisionRef.current === reviewRevision && newSetPendingRef.current === null, []);
    /**
   * The typed message running now, if any. One change at a time: while it (or Keep All, a Run, a point fix or a
   * Retry) is in progress, a new message is refused at once, never queued. Stop aborts it.
   */
  const followUpTurnRef = useRef<AbortController | null>(null);
  /** Typed messages and skip toggles numbered in the order the person sent them. */
  const followUpSeqRef = useRef(0);
  /**
   * Per photo, each skip toggle's number and the skip state just before it; cleared with each new set. A click
   * made while a typed message is running is newer than that message: the message never overwrites it.
   */
  const skipTogglesRef = useRef(new Map<string, { readonly seq: number; readonly skippedBefore: boolean }[]>());
  const recordSkipToggle = useCallback((tileId: string, skippedBefore: boolean, seq: number) => {
    const list = skipTogglesRef.current.get(tileId) ?? [];
    list.push({ seq, skippedBefore });
    skipTogglesRef.current.set(tileId, list);
  }, []);
  /**
   * The one lifecycle moment. Stop, close, retire and runPreparation (a new set, a scope change, the
   * reference-photo answer, any later caller) all call it first. It stops the typed message running now. Stop
   * keeps the set and its skip toggles; everything but a new preparation ends a new-set window, so a Stop or close
   * during the new set's first read leaves nothing locked. A guard test finds every path that resets the set from
   * the source and checks it calls this.
   */
  const beginSetLifecycleEvent = useCallback((event: 'stop' | 'close' | 'retire' | 'prepare') => {
    // The stopped message can land nothing (every commit checks its signal), so it no longer counts as in progress
    // even while a render it awaited is still out.
    followUpTurnRef.current?.abort();
    followUpTurnRef.current = null;
    if (event !== 'stop') skipTogglesRef.current.clear();
    if (event !== 'prepare') endNewSetWindow();
  }, [endNewSetWindow]);

  const currentTargetProjectId = useCallback((): string | null => {
    const projectScopeId = readEffectiveAskProjectScopeId();
    const editor = useEditorStore.getState();
    const transient = transientLeaseDepthRef.current > 0
      || editor.automationDocumentIsolationActive
      || useAgentWorkspaceStore.getState().hubAskTransientLeaseCount > 0;
    let linkedProjectId: string | null;
    if (transient) {
      linkedProjectId = stableLinkedProjectIdRef.current;
    } else {
      linkedProjectId = editor.document ? getProjectDocumentLink(editor.document.id)?.projectId ?? null : null;
      stableLinkedProjectIdRef.current = linkedProjectId;
    }
    const besideDocId = repeatBesideDocRef.current;
    const shownId = editor.document?.id ?? null;
    if (!transient && besideDocId !== null && !editor.hubOpen && shownId !== null && shownId !== besideDocId
      && getProjectDocumentLink(shownId)?.projectId !== sessionProjectIdRef.current) return null;
    return resolveLiveSetProjectId({
      hubOpen: transient ? true : editor.hubOpen,
      hasOpenPhoto: !transient && editor.document !== null,
      explicitProjectScopeId: projectScopeId,
      linkedProjectId,
      hubProjectId: useLibraryStore.getState().hubProjectId,
      startedInProjectScope: sessionStartedInProjectRef.current,
    });
  }, []);

  const makePngUrl = useCallback((pngBytes: Uint8Array): string => {
    const copy = new Uint8Array(pngBytes.byteLength);
    copy.set(pngBytes);
    const url = URL.createObjectURL(new Blob([copy], { type: 'image/png' }));
    objectUrlsRef.current.add(url);
    return url;
  }, []);

  const revokeAllUrls = useCallback((retainPreservedKept = false) => {
    const retained = new Set<string>();
    if (retainPreservedKept) {
      for (const { view: keptView } of keptRecordsRef.current.values()) {
        if (keptView.beforeUrl) retained.add(keptView.beforeUrl);
        if (keptView.afterUrl) retained.add(keptView.afterUrl);
      }
    }
    for (const url of [...objectUrlsRef.current]) {
      if (retained.has(url)) continue;
      URL.revokeObjectURL(url);
      objectUrlsRef.current.delete(url);
    }
  }, []);

  const intentRef = useRef(intent);
  intentRef.current = intent;
  /**
   * Ends every change in progress on the set on screen, as Stop does, and leaves nothing half-done: a photo the set
   * run (or a Retry) had not prepared and a photo a stopped message had not redrafted show their error with Retry.
   * Engine runs are not touched here. Stop calls it; so does a new set at its lifecycle moment, so that a new set
   * stopped before its tiles show leaves the old set as a Stop would have.
   */
  const haltSetChanges = useCallback((turnRunning: boolean) => {
    // A tone-matching run stopped before its settle pass leaves its reached drafts on the run's provisional
    // targets, each matched to a different partial median: none of them is finished.
    const ctx = prepContextRef.current;
    const unsettledRun = Boolean(ctx && prepAbortRef.current === ctx.abort && !ctx.abort.signal.aborted
      && ctx.compiled.toneMatch !== 'none' && !judgementOf(ctx)?.toneSettled);
    prepAbortRef.current?.abort();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    markPreparing(false);
    setKeepingAll(false);
    setKeepProgress(null);
    const activeIntent = intentRef.current;
    for (const tile of tilesRef.current) {
      const internal = internalMapRef.current.get(tile.id);
      if (!internal || isTileFrozen(tile.id) || tile.busyAction !== null) continue;
      // A set still waiting for its reference-photo answer has nothing running on its photos: they keep waiting,
      // and the question stays answerable. Answering it starts a new set, which is not a Stop either.
      if (tile.status === 'preparing' && pendingReferenceRef.current && !ctx?.targets.some(target => target.id === tile.id)) continue;
      // A Retry still running has already shown its own error (its abort, above); these are the run's unreached photos.
      if (tile.status === 'preparing' || (unsettledRun && tile.status === 'ready' && internal.drafted)) {
        markDraftNotUpdated(tile.id, COPY.noteStoppedDraft);
        continue;
      }
      if (!turnRunning || !activeIntent || tile.status !== 'ready' || !internal.drafted || tile.isReferenceSource) continue;
      const words = wordsFor(internal.ordinal, followUpLogRef.current);
      if (sameWords(words, internal.steerWords)) continue;
      const candidate: AskSetReplanTileData = { ...internal, steerWords: words };
      compileTileOperations(candidate, activeIntent, referenceProfileRef.current);
      if (JSON.stringify(candidate.operations) === JSON.stringify(internal.operations)) {
        // The words change nothing on this photo: its draft just records them, as syncTileWords does.
        internal.steerWords = words;
        internal.undoDraftStack = candidate.undoDraftStack;
        continue;
      }
      markDraftNotUpdated(tile.id, COPY.noteStoppedDraft);
    }
  }, [abortPrepRetries, isTileFrozen, judgementOf, markDraftNotUpdated, markPreparing]);

  /**
   * The one way the set's engine tasks are ended, by Stop, a new set's lifecycle moment (stopEngineWork, all tasks)
   * and a Run's own catch (only the tasks that Run owns). Ownership is explicit:
   * - A task idle on the person's question (engineTaskIdleOnQuestion) with no answer being sent is not in flight. It
   *   is kept: its task, controller, own abort and question stay, which the person paid for, and it stays answerable.
   *   It leaves every Run's ownership (engineRunOwnedRef) here, so no Run's catch, abort or finally stops it later.
   * - Every other task is stopped and its own abort aborted. A photo whose stopped task left nothing to keep (still
   *   waiting for the engine, no candidate) goes back to waiting, detached from that task, with `releasedNote`: the
   *   next Run sends it again on the set's assignment and spend line. Its stopped task stays in engineControllersRef
   *   until a new set's tiles replace the set (tearDownReplacedSet), so its stop settles and teardown disposes it.
   */
  const endEngineTasks = useCallback((controllers: ReadonlySet<GeneralImageTaskController>, releasedNote: string = COPY.noteWaitingForEngine) => {
    const kept = new Set<GeneralImageTaskController>();
    for (const tile of tilesRef.current) {
      const controller = internalMapRef.current.get(tile.id)?.engineController;
      if (controller && controllers.has(controller) && engineTaskIdleOnQuestion(controller) && !engineRepliesInFlightRef.current.has(tile.id)) kept.add(controller);
    }
    for (const owned of engineRunOwnedRef.current) for (const controller of kept) owned.delete(controller);
    const stopped = new Set([...controllers].filter(controller => !kept.has(controller)));
    for (const controller of stopped) controller.stop();
    for (const internal of internalMapRef.current.values()) {
      if (internal.engineController && stopped.has(internal.engineController)) internal.engineAbort?.abort();
    }
    // An answer clicked but not sent yet is cancelled with the tasks: Stop sends nothing more, and the kept task
    // keeps its question for the person to answer again.
    for (const tile of tilesRef.current) {
      const controller = internalMapRef.current.get(tile.id)?.engineController;
      if (controller && controllers.has(controller)) engineRepliesWaitingRef.current.get(tile.id)?.abort();
    }
    const released = new Set<string>();
    for (const tile of tilesRef.current) {
      const internal = internalMapRef.current.get(tile.id);
      const controller = internal?.engineController;
      if (!internal || !controller || !stopped.has(controller) || tile.status !== 'needs-engine' || controller.getSnapshot().candidates.length > 0) continue;
      internal.engineController = undefined;
      internal.engineAbort = undefined;
      internal.refreshEngineTile = undefined;
      internal.engineDispatchCurrent = undefined;
      released.add(tile.id);
    }
    if (!released.size) return;
    commitTiles(tiles => tiles.map(tile => released.has(tile.id) && tile.status === 'needs-engine' ? {
      ...tile, engineTaskOpen: false, engineQuestion: undefined, engineWholePhotoQuestion: undefined, note: releasedNote,
    } : tile));
    setEngineStarted(false);
  }, [commitTiles]);

  /**
   * Stops the set's engine work in flight: every Run's dispatch, and every task with a call in flight. Stop calls it,
   * and so does a new set's or scope's lifecycle moment, so nothing of the old set's engine work goes on while the new
   * set is read (no paid call, capture or ledger check waits for it to end). endEngineTasks keeps a task idle on the
   * person's question, so a cancelled new set brings it back still answerable and nothing is proposed or captured
   * again; the set's assignment and spend line stay until a new set's tiles replace the set.
   */
  const stopEngineWork = useCallback(() => {
    abortEngineRuns(engineAbortsRef.current);
    endEngineTasks(engineControllersRef.current);
    // Every Run has ended, so Run is offered again for any photo still waiting; a photo whose task was kept holds
    // its controller, and Run skips it.
    setEngineStarted(false);
  }, [endEngineTasks]);

  /** Whether any task on the set's assignment may still be charged: a Run dispatching, an answer out, a task working. */
  const engineSpendLive = useCallback(() => engineRunActiveRef.current || engineRepliesRunningRef.current > 0
    || [...engineControllersRef.current].some(engineTaskWorking), []);

  /**
   * Keeps the spend line reading the set's ledger while any task on the assignment is live. It stops only after a read
   * that began when nothing was live and found nothing held, so the line ends on what was charged last. A Run starts
   * it, and so does every answer to an engine question, Run or no Run.
   */
  const ensureEngineSpendPoll = useCallback(() => {
    const source = engineSpendSourceRef.current;
    if (!source || source.polling) return;
    const fenced = () => enginePollFenceRef.current !== source.fence || engineSpendSourceRef.current !== source;
    if (fenced()) return;
    source.polling = true;
    const tick = async () => {
      const done = () => { source.polling = false; };
      if (fenced()) return done();
      if (!source.spendLedger) { setEngineSpendUnavailable(true); return done(); }
      const liveBefore = engineSpendLive();
      try {
        const response = await source.spendLedger(source.assignmentId, new AbortController().signal);
        if (fenced()) return done();
        if (response.ledgerState && response.ledgerState !== 'ready') { setEngineSpendUnavailable(true); return done(); }
        if (response.assignment) setEngineSpend(response.assignment);
        if (!liveBefore && !engineSpendLive() && (!response.assignment || response.assignment.heldMicros === 0)) return done();
      } catch {
        if (!fenced()) setEngineSpendUnavailable(true);
        return done();
      }
      setTimeout(() => { void tick(); }, 500);
    };
    void tick();
  }, [engineSpendLive]);

  /**
   * The one place a new set tears the old one down: called only at the commit point, when the new set's tiles
   * replace the old ones. Until then the old set keeps its engine runs, its one spend assignment and spend line,
   * its open engine questions and its Retry context, so a new set stopped or closed during its first read leaves
   * the old set exactly as it was.
   */
  const tearDownReplacedSet = useCallback((preserveKept: boolean) => {
    engineValidityEpochRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    enginePollFenceRef.current += 1;
    setEngineRunning(false);
    setEngineStarted(false);
    setEngineSpend(null);
    setEngineSpendUnavailable(false);
    clearPendingEngineReply();
    abortPrepRetries();
    prepContextRef.current = null;
    setJudgementRef.current = null;
    pendingReferenceRef.current = null;
    if (!preserveKept) keptRecordsRef.current.clear();
    revokeAllUrls(preserveKept);
    // Fences off anything of the old set still in flight (an Undo, an engine update): it lands on nothing.
    reviewRevisionRef.current += 1;
    internalMapRef.current.clear();
    followUpStateRef.current = { lastFocusedOrdinals: [], pendingClarification: null };
    followUpLogRef.current = emptySetFollowUpLog();
    referenceProfileRef.current = null;
    frozenToneSamplesRef.current = new Map();
    setInspection(null);
    setStorageNotice(null);
  }, [abortPrepRetries, clearPendingEngineReply, revokeAllUrls]);

  /**
   * One change at a time, for every action that changes the set (a typed message, Keep, Keep All, Run, a point fix,
   * Retry, skip/include, the checkbox, Undo): while a new set or scope is pending, the set is preparing, a typed
   * message runs, Keep All runs, a Run dispatches, a Retry runs, or a photo is being kept, undone or fixed, the
   * action is refused with one plain line and changes nothing. One exception, named by `engineKeep`: keeping an
   * engine draft while the engine run that made it is still dispatching other photos. Each photo lands as it
   * finishes and is kept as it comes; the engine's own source gate orders that Keep after the run's reads.
   */
  const setBusy = useCallback((engineKeep = false): 'new-set' | 'change' | null => {
    if (newSetPendingRef.current) return 'new-set';
    return preparingRef.current || followUpTurnRef.current !== null || keepAbortRef.current !== null
      || (engineRunActiveRef.current && !engineKeep)
      || prepRetryAbortsRef.current.size > 0 || engineRepliesRunningRef.current > 0
      || tilesRef.current.some(tile => tile.busyAction !== null) ? 'change' : null;
  }, []);
  const refuseWhileBusy = useCallback((engineKeep = false): boolean => {
    const busy = setBusy(engineKeep);
    if (!busy) return false;
    captureReply()?.(busy === 'new-set' ? COPY.replyNewSetPreparing : COPY.replyChangeInProgress, false);
    return true;
  }, [captureReply, setBusy]);

  const retire = useCallback(() => {
    beginSetLifecycleEvent('retire');
    engineValidityEpochRef.current += 1;
    enginePollFenceRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    engineAssignmentRef.current = null;
    engineSpendSourceRef.current = null;
    setEngineRunning(false);
    setEngineStarted(false);
    setEngineSpend(null);
    setEngineSpendUnavailable(false);
    clearPendingEngineReply();
    prepAbortRef.current?.abort();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    keptRecordsRef.current.clear();
    reviewRevisionRef.current += 1;
    revokeAllUrls();
    internalMapRef.current.clear();
    prepContextRef.current = null;
    setJudgementRef.current = null;
    referenceProfileRef.current = null;
    frozenToneSamplesRef.current = new Map();
    commitTiles([]);
    pendingReferenceRef.current = null;
    followUpStateRef.current = { lastFocusedOrdinals: [], pendingClarification: null };
    followUpLogRef.current = emptySetFollowUpLog();
    sessionProjectIdRef.current = null;
    sessionStartedInProjectRef.current = false;
    repeatBesideDocRef.current = null;
    chosenScopeRef.current = null;
    const editor = useEditorStore.getState();
    const nextScope = resolveAskScope({
      hasOpenPhoto: editor.document !== null,
      hubOpen: editor.hubOpen,
      projectScopeId: readEffectiveAskProjectScopeId(),
      hubProjectId: useLibraryStore.getState().hubProjectId,
    });
    scopeRef.current = nextScope;
    setScope(nextScope);
    setOpen(false);
    setIntent(null);
    setProjectId(null);
    markPreparing(false);
    setPreparedCount(0);
    setKeepingAll(false);
    setKeepProgress(null);
    setStorageNotice(null);
    setFirstPreviewMs(null);
    setAllPreviewsMs(null);
    setInspection(null);
  }, [abortPrepRetries, beginSetLifecycleEvent, clearPendingEngineReply, commitTiles, markPreparing, revokeAllUrls]);

  useEffect(() => () => {
    engineValidityEpochRef.current += 1;
    enginePollFenceRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    keptRecordsRef.current.clear();
    revokeAllUrls();
  }, [abortPrepRetries, revokeAllUrls]);
  // The running preparation is aborted one microtask after unmount, and only if nothing mounted again. StrictMode's
  // effect rehearsal and a hot reload clean up and set up again in the same commit. Aborting there killed the set the
  // runtime had just started (its start effect runs once per request) without ending its new-set window: nothing
  // showed, and every later press heard "The new set is being prepared".
  // A step the preparation took in that microtask is undone with it (an image it made is revoked), and `liveRef`
  // (false from the cleanup on) keeps a repeat that finishes after unmount from speaking or opening the hub.
  const mountGenerationRef = useRef(0);
  const liveRef = useRef(false);
  const setLive = useCallback((live: boolean) => { liveRef.current = live; }, []);
  const abortPrepIfUnmounted = useCallback((generation: number) => {
    if (mountGenerationRef.current !== generation) return;
    prepAbortRef.current?.abort();
    revokeAllUrls();
  }, [revokeAllUrls]);
  useEffect(() => {
    const generation = ++mountGenerationRef.current;
    setLive(true);
    return () => { setLive(false); queueMicrotask(() => abortPrepIfUnmounted(generation)); };
  }, [abortPrepIfUnmounted, setLive]);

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
          const read = await readLinkedFile(ref.source, { prompt: true });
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
    [],
  );

  const readWorkingPixelsForTarget = useCallback(
    async (
      entry: { readonly projectId: string | null; readonly projectRefId: string | null; readonly tabId: string | null },
      projectSnapshot: LibraryProject | null,
    ): Promise<{ readonly width: number; readonly height: number; readonly data: Uint8Array; readonly sourceStamp: string; readonly tonePath?: string }> => {
      const resolved = await resolveLiveTileSource(entry, projectSnapshot);
      if (resolved.kind === 'document') {
        const actions = actionsRef.current;
        if (!actions?.sampleAskSetDocument) throw new Error('Photo source unavailable.');
        const sampled = await actions.sampleAskSetDocument(resolved.doc, WORKING_DECODE_MAX_EDGE);
        return { ...sampled, sourceStamp: resolved.stamp };
      }
      if (resolved.kind === 'snapshot') {
        const { loadProjectDocumentComposite } = await loadProjectDocuments();
        const comp = await loadProjectDocumentComposite(resolved.tileDocumentId);
        if (!comp) throw new Error(COPY.noteSaveFailed);
        return {
          ...downsampleBuffer(comp.data, comp.width, comp.height, WORKING_DECODE_MAX_EDGE),
          sourceStamp: resolved.stamp,
        };
      }
      return {
        ...(await decodeFileWorkingPixels(resolved.file, WORKING_DECODE_MAX_EDGE)),
        sourceStamp: resolved.stamp,
        tonePath: resolved.file.webkitRelativePath?.split('/').slice(1).join('/') || resolved.file.name,
      };
    },
    [resolveLiveTileSource],
  );

  const withEngineSourceGate = useCallback(async <T,>(action: () => Promise<T>): Promise<T> => {
    const previous = engineSourceGateRef.current;
    let release!: () => void;
    engineSourceGateRef.current = new Promise<void>(resolve => { release = resolve; });
    await previous;
    try { return await action(); } finally { release(); }
  }, []);

  // `onlyTileIds`: the group driver's batch; a tile queued after its check (a Retry click) is not sent under its approval.
  const startEngine = useCallback(async (consentKey: string, onlyTileIds?: ReadonlySet<string>) => {
    const actions = actionsRef.current;
    const setup = generalImageSessionSetup.get();
    const confirmedStatus = generalImageConnection.get().worker;
    const engineValidityEpoch = engineValidityEpochRef.current;
    // A photo whose engine task is still open (asking a question) keeps that task; only photos without one start.
    if (refuseWhileBusy()) return;
    const targets = tilesRef.current.filter(tile => tile.status === 'needs-engine' && !tile.skipped
      && !internalMapRef.current.get(tile.id)?.engineController && (!onlyTileIds || onlyTileIds.has(tile.id)));
    const words = intent ? askSetEngineWords(intent, targets) : null;
    // A finished run may leave its drafts' tasks open; a new run (Retry, Send to Engine) starts beside them.
    if (!actions?.generalImage || !words || engineRunActiveRef.current || !setup || !confirmedStatus || !targets.length
      || askSetEngineConsentKey(setup, confirmedStatus) !== consentKey) return;
    const abort = new AbortController();
    engineAbortsRef.current.add(abort);
    engineRunActiveRef.current = true;
    // The tasks this Run owns; endEngineTasks takes out any it keeps, and the Run's catch ends only what is left.
    const runControllers = new Set<GeneralImageTaskController>();
    engineRunOwnedRef.current.add(runControllers);
    // The engine's own fence: only the commit point (tearDownReplacedSet), close and retire move it. A new set's
    // lifecycle moment fences the old set's edits (reviewRevisionRef), never its engine state.
    const witnessCurrent = () => engineValidityEpochRef.current === engineValidityEpoch;
    const current = () => {
      const workerStatus = generalImageConnection.get().worker;
      return !abort.signal.aborted && witnessCurrent() && generalImageSessionSetup.get() === setup
        && Boolean(workerStatus && askSetEngineConsentKey(setup, workerStatus) === consentKey);
    };
    try {
      const { createGeneralImageWorkerClient } = await import('@/lib/automation/generalImage/client');
      const { createGeneralImageTaskController } = await import('@/automationRuntime/generalImage/generalImageTaskController');
      const { createGeneralImageWorkerDeliveryGate } = await import('@/automationRuntime/generalImage/generalImageWorkerDeliveryGate');
      const { pinGeneralImageFollowupWorker } = await import('@/automationRuntime/generalImage/generalImageFollowupController');
      const { acquireGeneralImageActiveItemSlot } = await import('@/automationRuntime/generalImage/generalImageActiveItemSlots');
      const { computeEngineBatchConcurrency } = await import('@/automationRuntime/generalImage/generalImageAssignmentCoordinator');
      const { createAskSetEngineCanvas } = await import('./askSetEngineCanvas');
      const { sha256Bytes } = await import('@/lib/automation/core/digest');
      const { createGeneralImagePreview } = await import('@/lib/automation/generalImage/pixels');
      const { canKeepGeneralImageSelection } = await import('@/ui/automation/agentRun/generalImage/generalImageKeepable');
      if (!current() || !actionsRef.current?.generalImage) return;
      const worker = createGeneralImageWorkerClient(setup.pairingAddress);
      // Later runs of the same prepared set (Retry, Send to Engine) reuse the set's assignment, so the worker
      // ledger keeps counting what the set already spent; only new limits the person confirmed open a new one.
      const limits = `${setup.maxModelCostMicros.toString()}:${(setup.allowImageServices ? setup.maxImageCostMicros : 0).toString()}`;
      const held = engineAssignmentRef.current;
      const reuseAssignment = held !== null && held.epoch === engineValidityEpoch && held.limits === limits;
      const assignmentId = reuseAssignment ? held.id : createId('ask-set-engine');
      engineAssignmentRef.current = { epoch: engineValidityEpoch, limits, id: assignmentId };
      const pollFence = ++enginePollFenceRef.current;
      const totalAllowance = setup.maxModelCostMicros + (setup.allowImageServices ? setup.maxImageCostMicros : 0);
      setEngineRunning(true);
      setEngineStarted(true);
      if (!reuseAssignment) setEngineSpend(null);
      setEngineSpendUnavailable(false);
      engineSpendSourceRef.current = { fence: pollFence, assignmentId, polling: false,
        spendLedger: worker.spendLedger ? (id, signal) => worker.spendLedger!(id, signal) : undefined };
      const status = await worker.status(abort.signal);
      const gateStatus = await worker.deliveryGateStatus?.(abort.signal);
      if (!current()) return;
      if (!status.providerReady || status.runtime !== 'ready' || gateStatus === undefined || askSetEngineConsentKey(setup, status) !== consentKey) {
        setEngineSpendUnavailable(true);
        setEngineStarted(false);
        return;
      }
      const imageServiceName = status.imageService ? `${status.imageService.provider} / ${status.imageService.model}` : null;
      if (setup.allowImageServices && imageServiceName !== setup.imageServiceName) { setEngineSpendUnavailable(true); setEngineStarted(false); return; }
      const deliveryPolicy = gateStatus?.ready === true ? { gate: createGeneralImageWorkerDeliveryGate(worker), gateVetoesAccept: true, relaxedAccept: true } : null;
      const providerTarget = askCaptureProviderTarget(status, setup.allowImageServices);
      const captureOptions = { selection: 'ignore' as const, areaEdit: false, providerTarget };
      const pinnedWorker = pinGeneralImageFollowupWorker(worker, status);
      const imageHold = setup.allowImageServices ? status.imageService?.maxCostMicrosPerCall ?? 0 : 0;
      const modelHold = status.modelRouting.routine.maxCostMicrosPerCall;
      const concurrency = computeEngineBatchConcurrency({ modelMicros: setup.maxModelCostMicros,
        imageMicros: setup.allowImageServices ? setup.maxImageCostMicros : 0, totalMicros: totalAllowance },
      { modelMicros: modelHold, imageMicros: imageHold, totalMicros: modelHold + imageHold });
      if (concurrency === 0) {
        for (const tile of targets) {
          const internal = internalMapRef.current.get(tile.id);
          // The set's allowance is spent: no Retry, which would only meet the same limit again.
          if (internal) { internal.engineFailed = false; internal.errorNote = COPY.engineAllowanceExhausted; }
        }
        commitTiles(existing => existing.map(item => targets.some(tile => tile.id === item.id)
          ? { ...item, status: 'error', engineRetry: false, note: COPY.engineAllowanceExhausted } : item));
        return;
      }
      let next = 0;
      ensureEngineSpendPoll();
      await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, async () => {
        while (current()) {
          const tile = targets[next++];
          if (!tile) return;
          const internal = internalMapRef.current.get(tile.id);
          if (!internal) continue;
          // targets is a snapshot: a photo skipped since the run began is never captured, sent or charged.
          const stillQueued = () => tilesRef.current.some(item => item.id === tile.id && item.status === 'needs-engine' && !item.skipped);
          if (!stillQueued()) continue;
          let budgetAvailable = true;
          while (current()) {
            const ledger = await worker.spendLedger?.(assignmentId, abort.signal);
            const snapshot = ledger?.assignment;
            if (ledger?.ledgerState && ledger.ledgerState !== 'ready' || snapshot?.blocked) return;
            const remaining = snapshot ? { modelMicros: snapshot.remainingModelMicros ?? 0,
              imageMicros: snapshot.remainingImageMicros ?? 0, totalMicros: snapshot.remainingMicros }
              : { modelMicros: setup.maxModelCostMicros, imageMicros: setup.allowImageServices ? setup.maxImageCostMicros : 0, totalMicros: totalAllowance };
            if (computeEngineBatchConcurrency(remaining, { modelMicros: modelHold, imageMicros: imageHold, totalMicros: modelHold + imageHold }) > 0) break;
            if (!snapshot?.heldMicros) {
              commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, status: 'error', engineRetry: false, note: COPY.engineAllowanceExhausted } : item));
              budgetAvailable = false;
              break;
            }
            await new Promise<void>(resolve => setTimeout(resolve, 250));
          }
          if (!current()) return;
          if (!budgetAvailable) { internal.engineFailed = false; internal.errorNote = COPY.engineAllowanceExhausted; continue; }
          const releaseSlot = await acquireGeneralImageActiveItemSlot(abort.signal);
          if (!releaseSlot) return;
          let captured = false;
          try {
            const source = await resolveLiveTileSource(internal);
            const documentId = source.kind === 'document' ? source.doc.id : null;
            const fileHash = source.kind === 'handle' ? await sha256Bytes(new Uint8Array(await source.file.arrayBuffer())) : null;
            const sourceCurrent = async () => {
              if (!witnessCurrent() || internalMapRef.current.get(tile.id) !== internal) return false;
              if (source.kind === 'document') {
                const live = await resolveLiveTileSource(internal).catch(() => null);
                return witnessCurrent() && internalMapRef.current.get(tile.id) === internal
                  && live?.kind === 'document' && live.doc === source.doc;
              }
              const project = useLibraryStore.getState().projects.find(item => item.id === source.project.id);
              const ref = project?.documents.find(item => item.id === source.ref.id);
              if (!ref) return false;
              if (source.kind === 'snapshot') return ref.source.kind === 'snapshot' && ref.source.tileDocumentId === source.tileDocumentId;
              const read = await readLinkedFile(ref.source, { prompt: true });
              if (!read.ok && 'error' in read) throw read.error;
              if (!read.ok) return false;
              const file = read.file;
              const digest = await sha256Bytes(new Uint8Array(await file.arrayBuffer()));
              return witnessCurrent() && internalMapRef.current.get(tile.id) === internal
                && askSetLinkedReadUnchanged({ source: source.ref.source, file: source.file, sha256: fileHash }, { source: ref.source, file, sha256: digest });
            };
            // A visit to the photo's source, scoped to whoever owns the work: the Run's capture checks the Run
            // (current), and the task's own previews, regions, crops and stages check the task (taskCurrent), so a
            // task kept idle on its paid question through Stop still reaches its source when the person answers.
            const visitSourceWhile = (live: () => boolean) => <T,>(work: (
              canvas: GeneralImageCanvasPort,
              target: Pick<GeneralImageSourceBinding, 'documentId' | 'revision'>,
              isActive: () => boolean,
            ) => Promise<T>): Promise<T | null> => withEngineSourceGate(async () => {
              if (!live() || !await sourceCurrent()) return null;
              const origin = useDocumentTabsStore.getState().activeTabId;
              const releaseHub = useEditorStore.getState().hubOpen ? acquireHubAskTransientLease() : null;
              transientLeaseDepthRef.current += 1;
              const read = async (lease?: { documentId: string; assertActive: () => void }) => {
                const liveCanvas = actionsRef.current?.generalImage;
                const target = useEditorStore.getState().document;
                if (!liveCanvas || !target || !live()
                  || (source.kind === 'document' ? target !== source.doc : target.id !== lease?.documentId)) return null;
                lease?.assertActive();
                const isActive = () => {
                  lease?.assertActive();
                  return live() && useEditorStore.getState().document === target;
                };
                return work(liveCanvas, { documentId: target.id, revision: target.revision }, isActive);
              };
              try {
                if (source.kind === 'snapshot') return await actions.withTransientLibrarySnapshotDocument({ tileDocumentId: source.tileDocumentId, title: source.ref.title }, read);
                if (source.kind === 'handle') return await actions.withTransientImageDocument(source.file, read);
                const tabs = useDocumentTabsStore.getState();
                const tab = useEditorStore.getState().document === source.doc
                  ? tabs.tabs.find(item => item.id === tabs.activeTabId)
                  : tabs.tabs.find(item => item.id !== tabs.activeTabId && item.session?.document === source.doc);
                if (!tab) return null;
                if (tabs.activeTabId !== tab.id) await actions.switchDocumentTab(tab.id);
                return await read();
              } finally {
                if (origin && useDocumentTabsStore.getState().activeTabId !== origin && useDocumentTabsStore.getState().tabs.some(tab => tab.id === origin)) await actions.switchDocumentTab(origin).catch(() => undefined);
                releaseHub?.();
                transientLeaseDepthRef.current -= 1;
              }
            });
            if (!stillQueued()) continue;
            const capture = await visitSourceWhile(current)(async (canvas, target, isActive) => {
              if (!stillQueued()) return null;
              const result = await canvas.capture(abort.signal, captureOptions);
              return result && isActive() && result.binding.documentId === target.documentId
                && result.binding.revision === target.revision ? result : null;
            });
            if (!stillQueued()) continue;
            if (!capture || !await sourceCurrent()) throw new Error(COPY.noteSaveFailed);
            captured = true;
            // The task's own abort: Stop and a new set's lifecycle moment (stopEngineWork) abort it only while the task
            // has a call in flight. A task idle on the person's question outlives the Run that opened it, so its
            // answer is still sent (no paid call or capture is repeated for it).
            const taskAbort = new AbortController();
            if (abort.signal.aborted) taskAbort.abort();
            const taskCurrent = () => {
              const workerStatus = generalImageConnection.get().worker;
              return !taskAbort.signal.aborted && witnessCurrent() && generalImageSessionSetup.get() === setup
                && Boolean(workerStatus && askSetEngineConsentKey(setup, workerStatus) === consentKey);
            };
            const canvas = createAskSetEngineCanvas({
              captured: capture, captureOptions, previewSignal: taskAbort.signal, sourceCurrent,
              withPreviewSource: visitSourceWhile(taskCurrent),
              withKeepTarget: async callback => {
                const liveCanvas = actionsRef.current?.generalImage;
                const target = internal.engineExpectedTarget;
                const document = useEditorStore.getState().document;
                if (!liveCanvas || !target || !document || target.documentId !== document.id || target.revision !== document.revision) return null;
                const write = internal.engineKeepWrite;
                const settle = async (pending: Promise<GeneralImagePublication>, signal: AbortSignal): Promise<GeneralImagePublication> => {
                  const publication = await pending;
                  if (!write || publication.status !== 'published') return publication;
                  const published = useEditorStore.getState().document;
                  if (!published || published.id !== document.id || published.revision !== document.revision + 1) return { status: 'uncertain' };
                  try { await write.persist(published, signal); }
                  catch (error) {
                    write.failure = { error };
                    return useEditorStore.getState().automationIsolationQuarantine ? { status: 'uncertain' } : { status: 'failed' };
                  }
                  return publication;
                };
                const canvas: GeneralImageCanvasPort = write ? {
                  ...liveCanvas,
                  publish: request => settle(liveCanvas.publish(request, write.mutation), request.signal),
                  publishComposition: liveCanvas.publishComposition
                    ? request => settle(liveCanvas.publishComposition!(request, write.mutation), request.signal) : undefined,
                } : liveCanvas;
                return callback(canvas, target, () => internal.engineExpectedTarget === target && useEditorStore.getState().document === document);
              },
            });
            const dispatchCurrent = async () => taskCurrent() && await sourceCurrent() && taskCurrent();
            const taskWorker = { ...pinnedWorker,
              async propose(request: Parameters<typeof pinnedWorker.propose>[0], signal: AbortSignal) {
                if (!await dispatchCurrent() || signal.aborted) throw new DOMException('Source changed.', 'AbortError');
                return await pinnedWorker.propose(request, signal);
              },
              async imageEdit(request: Parameters<typeof pinnedWorker.imageEdit>[0], signal: AbortSignal, onPartial?: Parameters<typeof pinnedWorker.imageEdit>[2]) {
                if (!await dispatchCurrent() || signal.aborted) throw new DOMException('Source changed.', 'AbortError');
                return await pinnedWorker.imageEdit(request, signal, onPartial);
              },
            };
            const controller = createGeneralImageTaskController(taskWorker, canvas, {
              ...(deliveryPolicy ? { deliveryPolicy } : {}),
            });
            internal.engineController = controller;
            internal.engineAbort = taskAbort;
            internal.engineDispatchCurrent = dispatchCurrent;
            commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, engineTaskOpen: true } : item));
            internal.engineDocumentId = documentId ?? undefined;
            internal.sourceStamp = source.stamp;
            engineControllersRef.current.add(controller);
            runControllers.add(controller);
            void createGeneralImagePreview(capture.asset, capture.asset.id, 'source').then(preview => {
              if (taskCurrent()) commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, beforeUrl: preview.dataUrl } : item));
            }).catch(() => undefined);
            let lastCandidate = '';
            let lastCandidatePixels = '';
            const update = () => {
              if (!witnessCurrent() || internalMapRef.current.get(tile.id) !== internal || internal.engineController !== controller) return;
              const task = controller.getSnapshot();
              const candidate = task.candidates.find(item => item.id === task.selectedCandidateId);
              const candidateId = candidate?.id ?? '';
              const candidatePixels = candidate?.pixels.rgbaBase64 ?? '';
              const changedCandidate = lastCandidate !== candidateId || lastCandidatePixels !== candidatePixels;
              if (changedCandidate) {
                internal.revision += 1;
                lastCandidate = candidateId;
                lastCandidatePixels = candidatePixels;
                internal.enginePresentedCandidateId = undefined;
                internal.enginePresentedPixels = undefined;
              }
              const ready = candidate !== undefined && candidate.id === internal.enginePresentedCandidateId
                && candidatePixels === internal.enginePresentedPixels && canKeepGeneralImageSelection({ selected: candidate, view: task });
              const firstReady = ready && !internal.engineEverReady;
              if (ready) internal.engineEverReady = true;
              // A task that ended in failure with nothing to show is an error tile: its cause, Retry and Skip.
              const failed = task.phase === 'failed' && !candidate;
              if (failed) {
                internal.engineFailed = true;
                internal.errorNote = task.error ?? COPY.noteEngineStartFailed;
              }
              commitTiles(existing => existing.map(item => item.id === tile.id && item.status !== 'kept' && item.busyAction === null ? failed ? {
                ...item, status: 'error', checked: false, engineRetry: true, engineWholePhotoQuestion: undefined, engineQuestion: undefined,
                note: internal.errorNote ?? COPY.noteEngineStartFailed,
              } : {
                ...item, status: ready ? 'ready' : 'needs-engine', engineDraft: Boolean(candidate),
                ...(firstReady ? { checked: true } : {}),
                engineWholePhotoQuestion: task.phase === 'needs-input' && task.taskId && task.question?.canAuthorizeWholePhoto
                  ? { taskId: task.taskId, intentRevision: task.intentRevision } : undefined,
                engineQuestion: task.question && !task.question.canAuthorizeWholePhoto && task.phase === 'needs-input'
                  ? { text: task.question.text, intentRevision: task.intentRevision } : undefined,
                ...(changedCandidate ? { afterUrl: null, enginePreviewCandidateId: candidate?.id } : {}),
                note: task.question?.text ?? task.error ?? task.summary,
              } : item));
              if (candidate && changedCandidate) {
                void createGeneralImagePreview(candidate.pixels, candidate.id, 'candidate').then(preview => {
                  const latest = controller.getSnapshot();
                  const selected = latest.candidates.find(item => item.id === latest.selectedCandidateId);
                  if (!taskAbort.signal.aborted && witnessCurrent() && internalMapRef.current.get(tile.id) === internal
                    && selected?.id === candidate.id && selected.pixels.rgbaBase64 === candidatePixels) {
                    internal.enginePreviewPixels = candidatePixels;
                    commitTiles(existing => existing.map(item => item.id === tile.id
                      ? { ...item, afterUrl: preview.dataUrl, enginePreviewCandidateId: candidate.id } : item));
                  }
                }).catch(() => undefined);
              }
            };
            internal.refreshEngineTile = update;
            controller.subscribe(update);
            controller.setPace(setup.pace);
            if (!stillQueued()) {
              controller.dispose();
              engineControllersRef.current.delete(controller);
              runControllers.delete(controller);
              if (internal.engineController === controller) {
                internal.engineController = undefined;
                internal.refreshEngineTile = undefined;
              }
              commitTiles(existing => existing.map(item => item.id === tile.id ? { ...item, engineTaskOpen: false } : item));
              continue;
            }
            await controller.start({ assignmentId, assignmentAllowanceMicros: setup.allowImageServices ? setup.maxImageCostMicros : 0,
              assignmentModelAllowanceMicros: setup.maxModelCostMicros, assignmentTotalAllowanceMicros: totalAllowance,
              candidateCount: 1, goal: words, assets: capture.selectionMask ? [capture.asset, capture.selectionMask] : [capture.asset],
              binding: capture.binding, sourceKey: capture.sourceKey,
              ...(capture.canonicalRegionKey ? { canonicalRegionKey: capture.canonicalRegionKey, canonicalRegion: capture.canonicalRegion,
                areaEdit: true, areaOrigin: capture.areaOrigin } : {}),
              sharePreviews: setup.sharePreviews, maxImageCostMicros: setup.allowImageServices ? setup.maxImageCostMicros : 0,
              maxModelCostMicros: setup.maxModelCostMicros });
            update();
          } catch {
            // Name what stopped this photo: its source could not be read for the engine, or the engine did not start.
            const note = captured ? COPY.noteEngineStartFailed : COPY.noteEngineSourceUnreadable;
            if (current()) {
              internal.engineFailed = true;
              internal.errorNote = note;
              commitTiles(existing => existing.map(item => item.id === tile.id
                ? { ...item, status: 'error', checked: false, engineRetry: true, note } : item));
            }
          } finally { releaseSlot(); }
        }
      }));
    } catch {
      const live = current();
      if (live) {
        setEngineSpendUnavailable(true);
        // Only this run's photos say the batch stopped; a task an earlier run left open keeps its own question.
        commitTiles(existing => existing.map(item => item.status === 'needs-engine' && targets.some(tile => tile.id === item.id)
          ? { ...item, note: COPY.engineBatchUnavailable } : item));
        if (engineControllersRef.current.size === 0) setEngineStarted(false);
      }
      abort.abort();
      // Only the tasks this Run still owns: a task Stop or a new set kept is no longer in runControllers. A task of
      // this Run idle on its paid question is kept here too; the others are stopped and their photos sent back.
      endEngineTasks(runControllers, live ? COPY.engineBatchUnavailable : COPY.noteWaitingForEngine);
    } finally {
      engineRunOwnedRef.current.delete(runControllers);
      engineRunActiveRef.current = false;
      setEngineRunning(false);
      if (![...runControllers].some(controller => engineControllersRef.current.has(controller))) engineAbortsRef.current.delete(abort);
    }
  }, [commitTiles, endEngineTasks, ensureEngineSpendPoll, intent, refuseWhileBusy, resolveLiveTileSource, withEngineSourceGate]);

  // ── 3. Draft Preparation ───────────────────────────────────────────────────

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
  })), [commitTiles, isTileFrozen]);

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
  }, [commitTiles, judgementOf]);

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
      const { compiled, project } = ctx;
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
        } catch {
          if (signal.aborted) return 'aborted' as const;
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
        isRefSource, scene, kind };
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
      const { compiled, toneBounds, collectedToneSamples, provisionalAdjustments, patchTile, noteFirstPreview } = ctx;
      const { toneMatchMod, referenceProfile } = inputs;
      const internal = internalMapRef.current.get(entry.id);
      if (!internal) return 'dropped';
      internal.drafted = false;
      // A Retry of a photo the person point-fixed cuts it again from the point they chose.
      const chosen = mode === 'retry' ? internal.chosenPoint : undefined;
      try {
        const read = await analyzeSetTarget(entry, ctx, inputs, signal, mode, chosen);
        if (read === 'aborted') return 'aborted';
        const { working, cutoutSeed, hasFace, analyzed, pointLanded, isProductCutout, choosableFace, isRefSource, scene } = read;
        internal.sourceStamp = working.sourceStamp;
        internal.workingWidth = working.width;
        internal.workingHeight = working.height;
        internal.workingRgba = working.data;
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
          const note = !pointable ? COPY.noteScenePhoto : choosableFace ? COPY.noteChooseProductFace : COPY.noteChooseProduct;
          internal.defaultNote = note;
          internal.cutout = null;
          patchTile(entry.id, prev => ({
            ...prev, status: 'ready', beforeUrl, afterUrl: null, checked: false, hasFace, productChosen: false,
            matteConfidence: 'low', subjectReview: pointable ? 'choose-product' : 'scene-photo',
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
            matteConfidence: analyzed.matteConfidence,
            sourceBorderContact: analyzed.sourceBorderContact,
            backgroundFill: compiled.backgroundFill,
            toneAdjustment: provisionalTone?.regional || (compiled.backgroundFill && cutoutSeed) ? provisionalTone : null,
            operations,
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
        internal.defaultNote = noChange ? ASK_SET_COPY.noChange : defaultNote;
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
          ...(mode === 'retry' ? { toneOutcome } : {}),
          skipped: false,
          hasFace,
          matteConfidence: framingConfidence,
          productChosen,
          subjectReview: framingConfidence === 'low' ? 'check-edges' : null,
          pointRepairable: isProductCutout && analyzed.plainBackdrop && !hasFace && !cutoutSeed?.sourceAlphaCutout,
          warmthScore: rendered.warmthScore,
          brightnessScore: rendered.brightnessScore,
          colorRangeFractions: analyzed.statistics?.colorRangeFractions,
          // The same caption a photo that never failed shows: its default note and the words given to it by number.
          note: draftNote(internal),
        }));
        settleTilePrepared(entry.id, ctx, true);
      } catch {
        if (signal.aborted) return 'aborted';
        internal.prepFailed = true;
        internal.errorNote = ASK_SET_COPY.previewFailed;
        patchTile(entry.id, prev => ({
          ...prev,
          status: 'error',
          checked: false,
          prepRetry: true,
          note: ASK_SET_COPY.previewFailed,
        }));
        return 'failed';
      }
      return 'drafted';
    },
    [analyzeSetTarget, draftNote, judgementOf, makePngUrl, settleTilePrepared],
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
  }, [isCurrentPrep, settleJudgement]);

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
  }, [freezeSetTone, isCurrentPrep, isTileFrozen, judgeSetBlur, judgementOf, measureSetTile, settleJudgement]);

  const runPreparation = useCallback(
    async (
      compiled: AskSetCompiledIntent,
      requestedScopeOverride?: AskSetResolvedScope,
      requestReply?: AskSetReplyHandler,
      prepOptions?: {
        readonly preserveKept?: boolean;
        /** Exactly these photos of this project (Ask's after-Keep repeat), whatever is selected or open. */
        readonly only?: { readonly projectId: string; readonly refIds: readonly string[] };
      },
    ) => {
      const actionReply = captureReply();
      const actionId = createId('ask-set');
      const reply: AskSetReplyHandler = requestReply ?? ((text, drafted) => actionReply?.(text, drafted, actionId));
      const editorState = useEditorStore.getState();
      const openDoc = editorState.document;
      const library = useLibraryStore.getState();
      const projectScopeId = readEffectiveAskProjectScopeId();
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
          summaryLabel: ASK_DOCUMENT_COPY.setLookFrom(summary, reusable.sourceName, !reusable.portable),
          ...(reusable.portable ? { directAdjustmentWords: null, engineStepWords: null } : {}),
          ...(reusable.operations.length > 0 ? { reusedOperations: reusable.operations } : {}),
        });
      }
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
      const linkedLink = openDoc ? getProjectDocumentLink(openDoc.id) : null;
      const linkedProjectId = linkedLink?.projectId ?? null;
      const linkedProjectRefId = linkedLink?.refId ?? null;
      const referenceDocument = projectScopeId ? null : openDoc;
      const only = prepOptions?.only ?? null;
      const activeProjectId = only ? only.projectId : resolveLiveSetProjectId({
        hubOpen: editorState.hubOpen,
        hasOpenPhoto: openDoc !== null,
        explicitProjectScopeId: projectScopeId,
        linkedProjectId,
        hubProjectId: library.hubProjectId,
        startedInProjectScope: false,
      });
      const project = activeProjectId
        ? library.projects.find(item => item.id === activeProjectId) ?? null
        : null;
      const workspace = useAgentWorkspaceStore.getState();
      const hubFocusRequest = project && workspace.hubAskProjectId === project.id ? workspace.focusRequest : null;
      const previousChoice = chosenScopeRef.current;
      const selectedIds = only ? new Set(only.refIds) : project ? new Set(projectPhotoSelection(project.id)) : new Set<string>();
      const tabsState = useDocumentTabsStore.getState();
      const docTabs = tabsState.tabs.flatMap(tab => {
        const doc = tab.id === tabsState.activeTabId ? openDoc : tab.session?.document;
        return doc ? [{ tabId: tab.id, name: tab.title, doc }] : [];
      });

      // Double-clicking a tile in ProjectDetail leaves that 1 open photo selected; editor-mode
      // auto-scope set requests must not collapse to that single open photo.
      const implicitSingleOpenSelection = !projectScopeId
        && !workspace.hubAskProjectId
        && selectedIds.size === 1
        && linkedProjectRefId !== null
        && selectedIds.has(linkedProjectRefId);

      let chosenScope: AskSetResolvedScope = requestedScopeOverride ?? 'project';
      if (!requestedScopeOverride) {
        if (compiled.scope === 'tabs') chosenScope = 'tabs';
        else if (compiled.scope === 'selection' && project && selectedIds.size > 0) chosenScope = 'selection';
        else if (compiled.scope === 'project' && project) chosenScope = 'project';
        // Opening Ask from the grid is a fresh subject choice. Scope changes inside that review can still persist.
        else if (previousChoice?.projectId === (project?.id ?? null) && previousChoice.hubFocusRequest === hubFocusRequest) chosenScope = previousChoice.scope;
        else if (project && selectedIds.size > 0 && !implicitSingleOpenSelection) chosenScope = 'selection';
        else if (project && project.documents.some(d => d.source.kind !== 'placeholder')) chosenScope = 'project';
        else chosenScope = 'tabs';
      }

      // The review is bound to the new set's project from this moment, not from when its tiles show: switching to
      // that project is what retires the old set, and it must not also fence the new set's first read. A project
      // removed or rescoped during that read still retires it (and the fence after the read holds). Stop during the
      // read puts the old binding back (and retires the old set if it no longer belongs where the person is).
      // A second new set during the first one's read keeps the binding from before the first: that is the set on screen.
      if (!windowOpen) {
        bindingBeforeNewSetRef.current = {
          projectId: sessionProjectIdRef.current,
          startedInProjectScope: sessionStartedInProjectRef.current,
          besideDocId: repeatBesideDocRef.current,
        };
      }
      // A set started beside a project photo open in the editor (a repeat offer, or a typed set request) never
      // started in project scope, even when Ask still carries the project's scope (Ask opened on the project, then
      // the photo opened from Review). Counting it as project scope made the scope watcher below retire it the
      // moment it showed: nothing appeared.
      const startedBesideOpenPhoto = openDoc !== null && !editorState.hubOpen && chosenScope !== 'tabs'
        && (Boolean(only) || (project !== null && linkedProjectId === project.id));
      const startedInProjectScope = chosenScope !== 'tabs'
        && Boolean((projectScopeId && !startedBesideOpenPhoto) || editorState.hubOpen || openDoc === null);
      const besideDocId = startedBesideOpenPhoto ? openDoc.id : null;
      sessionProjectIdRef.current = chosenScope === 'tabs' ? null : (project?.id ?? null);
      sessionStartedInProjectRef.current = startedInProjectScope;
      repeatBesideDocRef.current = besideDocId;
      const rawTargets: AskSetPrepTarget[] = [];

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
        const chosen = project.documents.filter(
          ref => ref.source.kind !== 'placeholder' && (chosenScope === 'project' || selectedIds.has(ref.id)),
        );
        const docs = await refsWithLibraryThumbnailDataUrls(chosen)
          .catch(() => chosen.map(ref => ({ ...ref, thumbnail: null })));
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
      if (requestedScopeOverride || compiled.scope !== 'auto') {
        chosenScopeRef.current = { projectId: project?.id ?? null, scope: chosenScope, hubFocusRequest };
      }
      scopeRef.current = chosenScope;
      sessionProjectIdRef.current = chosenScope === 'tabs' ? null : (project?.id ?? null);
      sessionStartedInProjectRef.current = startedInProjectScope;
      repeatBesideDocRef.current = besideDocId;
      stableLinkedProjectIdRef.current = linkedProjectId;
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
        const needsSegmentation = Boolean(activeCompiled.backgroundFill) || activeCompiled.subjectFilter !== 'all';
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
              : Math.max(1, Math.min(rawTargets.length, refSpec.target.ordinal));
            const refEntry = rawTargets[refOrdinal - 1];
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
        if (engineOnly && unkeptTargetCount > 0) {
          pendingEngineReplyRef.current = reply;
          reply(COPY.replyNeedsEngine, false);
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
      reply?.(COPY.preparingProgress(0, rawTargets.length), true);

      const inputs = await loadInputs(abort.signal);
      if (!inputs || abort.signal.aborted) return;
      const { toneMatchMod, referenceProfile } = inputs;

      for (let idx = 0; idx < rawTargets.length; idx += 1) {
        if (abort.signal.aborted) return;
        const entry = rawTargets[idx]!;
        const internal = internalMapRef.current.get(entry.id);
        if (!internal) continue;
        if (isTileFrozen(entry.id)) {
          if (internal.toneSample) collectedToneSamples.set(entry.id, internal.toneSample);
          ctx.reached.add(entry.id);
          setPreparedCount(idx + 1);
          continue;
        }

        const outcome = await prepareSetTile(entry, ctx, inputs, abort.signal, 'set');
        if (outcome === 'aborted') return;
        ctx.reached.add(entry.id);
        if (outcome === 'dropped') continue;
        setPreparedCount(idx + 1);
        if (outcome === 'choose') continue;
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }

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

      const readyMs = Math.round(performance.now() - t0);
      if (recordedFirstMs === null) setFirstPreviewMs(readyMs);
      setAllPreviewsMs(readyMs);
      markPreparing(false);

      replyPending = false;
      // With the project's grid on screen the drafts are painted there, so the panel says one line and points at it.
      const onGrid = activeCompiled.scope !== 'tabs' && scopeRef.current !== 'tabs' && askSetGridHosted(sessionProjectIdRef.current)
        && !askSetNeedsPanel({ tiles: settledTiles, inspection: null, engineRunning: false, engineStarted: false });
      reply?.(onGrid ? ASK_SET_GRID_COPY.panelLine(outcomes.drafts, outcomes.total - outcomes.kept, activeCompiled.summaryLabel)
        : COPY.replyPreparedSet(outcomes, toneSummary), outcomes.drafts > 0);
    },
    [beginSetLifecycleEvent, captureReply, commitTiles, endNewSetWindow, freezeSetTone, haltSetChanges, isCurrentPrep, isTileFrozen, judgeSetBlur, judgementOf,
      makePngUrl, markDraftNotUpdated, markPreparing, prepareSetTile, readWorkingPixelsForTarget, settleJudgement, stopEngineWork, tearDownReplacedSet],
  );

  const commitTileDraftChange = useCallback(
    async (
      tileId: string,
      activeIntent: AskSetCompiledIntent,
      expectedReviewRevision: number,
      plan: (
        internal: InternalTileData,
        liveTile: AskSetTileView,
      ) => {
        readonly operations: readonly CreativeAssignmentOperationValueV1[];
        readonly undoDraftStack: (readonly CreativeAssignmentOperationValueV1[])[];
        readonly steerWords: string[];
        readonly patchView?: (prev: AskSetTileView) => Partial<AskSetTileView>;
      } | null,
      signal?: AbortSignal,
    ): Promise<'updated' | 'frozen' | 'stale' | 'failed'> => {
      if (reviewRevisionRef.current !== expectedReviewRevision || signal?.aborted) return 'stale';
      const internal = internalMapRef.current.get(tileId);
      const liveBefore = tilesRef.current.find(item => item.id === tileId);
      if (!internal || !liveBefore) return 'stale';
      if (isTileFrozen(tileId) || liveBefore.busyAction !== null || liveBefore.status !== 'ready') {
        return isTileFrozen(tileId) ? 'frozen' : 'stale';
      }
      if (!internal.workingRgba || needsSetProductChoice(liveBefore)) return 'stale';
      const nextDraft = plan(internal, liveBefore);
      if (!nextDraft) return 'stale';
      const baseTileRevision = internal.revision;
      const candidate: AskSetReplanTileData = { ...internal, operations: nextDraft.operations };
      const hasChanges = nextDraft.operations.length > 0 || Boolean(activeIntent.backgroundFill && internal.cutout)
        || Boolean(internal.toneAdjustment?.regional && hasRegionalTone(internal.toneAdjustment));
      let rendered: Awaited<ReturnType<typeof askPreparationWorkerClient.renderSetTilePreview>> = null;
      let renderFailed = false;
      if (hasChanges) {
        try {
          rendered = await askPreparationWorkerClient.renderSetTilePreview(tilePreviewInput(candidate, activeIntent, internal.workingRgba));
        } catch {
          rendered = null;
        }
        renderFailed = !rendered;
      }
      // Stop ended the change, or a newer set replaced this one: nothing lands.
      if (signal?.aborted || reviewRevisionRef.current !== expectedReviewRevision) return 'stale';
      const currentInternal = internalMapRef.current.get(tileId);
      const liveAfter = tilesRef.current.find(item => item.id === tileId);
      if (currentInternal !== internal || internal.revision !== baseTileRevision || !liveAfter) {
        return isTileFrozen(tileId) ? 'frozen' : 'stale';
      }
      if (isTileFrozen(tileId) || liveAfter.busyAction !== null || liveAfter.status !== 'ready') {
        return isTileFrozen(tileId) ? 'frozen' : 'stale';
      }
      // The worker could not render the change (ok:false): the photo keeps the draft it shows, with Retry.
      if (renderFailed) {
        markDraftNotUpdated(tileId, ASK_SET_COPY.previewFailed);
        return 'failed';
      }
      if (rendered?.framingIssue) return 'stale';
      const nextUrl = rendered ? makePngUrl(rendered.afterPng) : null;
      internal.operations = nextDraft.operations;
      internal.undoDraftStack = nextDraft.undoDraftStack;
      internal.steerWords = nextDraft.steerWords;
      internal.revision += 1;
      commitTiles(current =>
        current.map(item =>
          item.id === tileId
            ? {
                ...item,
                status: 'ready',
                afterUrl: nextUrl,
                warmthScore: rendered?.warmthScore ?? item.warmthScore,
                brightnessScore: rendered?.brightnessScore ?? item.brightnessScore,
                ...(nextDraft.patchView ? nextDraft.patchView(item) : {}),
                ...(!nextUrl ? { checked: false, noChange: true } : { noChange: false }),
              }
            : item,
        ),
      );
      return 'updated';
    },
    [commitTiles, isTileFrozen, makePngUrl, markDraftNotUpdated],
  );

  /**
   * Redrafts one photo until its draft carries `wordsFor(ordinal, log)`. Each attempt reads the log when it
   * plans, so a render that newer words or an Undo overtook is followed by another. 'updated' means the draft's
   * operations changed; a kept photo is 'frozen'; a photo with no on-device draft, busy, or not ready is 'stale'.
   */
  const syncTileWords = useCallback(
    async (
      tileId: string,
      activeIntent: AskSetCompiledIntent,
      expectedReviewRevision: number,
      patchView: (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView) => Partial<AskSetTileView>,
      signal?: AbortSignal,
    ): Promise<'updated' | 'unchanged' | 'frozen' | 'stale' | 'failed'> => {
      let changed = false;
      for (let attempt = 0; attempt < 16; attempt += 1) {
        if (reviewRevisionRef.current !== expectedReviewRevision || signal?.aborted) return changed ? 'updated' : 'stale';
        const internal = internalMapRef.current.get(tileId);
        const live = tilesRef.current.find(item => item.id === tileId);
        if (!internal || !live) return 'stale';
        if (isTileFrozen(tileId)) return 'frozen';
        if (!internal.drafted || live.status !== 'ready' || live.busyAction !== null || live.isReferenceSource) return changed ? 'updated' : 'stale';
        const words = wordsFor(internal.ordinal, followUpLogRef.current);
        if (sameWords(words, internal.steerWords)) return changed ? 'updated' : 'unchanged';
        const candidate: AskSetReplanTileData = { ...internal, steerWords: words };
        const effective = compileTileOperations(candidate, activeIntent, referenceProfileRef.current);
        if (JSON.stringify(candidate.operations) === JSON.stringify(internal.operations)) {
          // The words change nothing on this photo: no render, the draft just records them.
          internal.steerWords = words;
          internal.undoDraftStack = candidate.undoDraftStack;
          continue;
        }
        const revisionBefore = internal.revision;
        const outcome = await commitTileDraftChange(tileId, activeIntent, expectedReviewRevision, () => ({
          operations: candidate.operations,
          undoDraftStack: candidate.undoDraftStack,
          steerWords: words,
          patchView: prev => patchView(internal, effective, prev),
        }), signal);
        if (outcome === 'frozen' || outcome === 'failed') return outcome;
        if (outcome === 'updated') {
          changed = true;
          continue;
        }
        // Refused (the render failed, or the photo changed): try again only if something moved since.
        const current = internalMapRef.current.get(tileId);
        if (current === internal && internal.revision === revisionBefore
          && sameWords(words, wordsFor(internal.ordinal, followUpLogRef.current))) return changed ? 'updated' : 'stale';
      }
      return changed ? 'updated' : 'stale';
    },
    [commitTileDraftChange, isTileFrozen],
  );

  // ── 4. Keep and Per-Photo Undo ─────────────────────────────────────────────

  const keepSingleTileInternal = useCallback(
    async (
      tileId: string,
      activeIntent: AskSetCompiledIntent,
      currentFidelity: SnapshotFidelity,
      allowSmallerVersion = false,
      expected?: {
        readonly reviewRevision: number;
        readonly internal: InternalTileData;
        readonly tileRevision: number;
      },
    ): Promise<boolean> => {
      const actions = actionsRef.current;
      const targetReviewRevision = expected?.reviewRevision ?? reviewRevisionRef.current;
      const liveInternal = internalMapRef.current.get(tileId);
      const internal = expected?.internal ?? liveInternal;
      const tileView = tilesRef.current.find(t => t.id === tileId);
      // Refused while preparing or when the review or tile draft moved since this Keep was requested.
      if (
        preparingRef.current
        || reviewRevisionRef.current !== targetReviewRevision
        || !actions?.applyAskSetFullSize
        || !internal
        || liveInternal !== internal
        || (expected !== undefined && internal.revision !== expected.tileRevision)
        || !tileView
        || !canKeepSetTile(tileView)
        || internal.engineController && (internal.engineController.getSnapshot().selectedCandidateId !== internal.enginePresentedCandidateId
          || internal.engineController.getSnapshot().candidates.find(candidate => candidate.id === internal.enginePresentedCandidateId)?.pixels.rgbaBase64 !== internal.enginePresentedPixels)
      ) {
        return false;
      }
      if (internal.projectId && internal.projectRefId) {
        const boundProjectId = sessionProjectIdRef.current;
        if (!boundProjectId || internal.projectId !== boundProjectId || currentTargetProjectId() !== internal.projectId) {
          retire();
          return false;
        }
      }
      if (internal.toneAdjustment?.regional && !activeIntent.backgroundFill && !internal.operations.length
        && !hasRegionalTone(internal.toneAdjustment)) return false;

      commitTiles(current =>
        current.map(item => (item.id === tileId ? { ...item, busyAction: 'keeping' } : item)),
      );
      const keptRevision = ++internal.revision;

      /** The Keep still belongs to the set on screen: its outcome (kept, or its error) is shown on the photo. */
      const isStillCurrent = () =>
        reviewRevisionRef.current === targetReviewRevision && internalMapRef.current.get(tileId) === internal;
      /** The Keep may write: it is current and no new set is pending. */
      const mayWrite = () => isStillCurrent() && oldSetWritable(targetReviewRevision);

      const originTabId = useDocumentTabsStore.getState().activeTabId;
      const wasHubOpen = useEditorStore.getState().hubOpen;
      const releaseHubLease = wasHubOpen ? acquireHubAskTransientLease() : null;
      transientLeaseDepthRef.current += 1;
      const subjectNote = tileView.productChosen ? COPY.chosenProductBadge : null;
      const deliveredLabel = activeIntent.backgroundFill && activeIntent.toneMatch !== 'none'
        ? COPY.noteBackgroundReplaced(activeIntent.backgroundFill.label) : activeIntent.summaryLabel;
      const applyRequest = {
        label: COPY.noteWithSubject(deliveredLabel, subjectNote),
        operations: internal.operations,
        backgroundFill: activeIntent.backgroundFill,
        toneAdjustment: internal.toneAdjustment?.regional || (activeIntent.backgroundFill && internal.cutout) ? internal.toneAdjustment : null,
        cutout: internal.cutout,
      };
      let engineUndoCommand: Command | null = null;
      /** The engine published onto the target tab, but its History step could not be confirmed afterwards. */
      let engineKeptUnconfirmed = false as boolean;
      let snapshotEstimate: number | undefined;
      const applyDraft = async (expectedDocument = useEditorStore.getState().document,
        expectedDocumentId = expectedDocument?.id ?? null, mutation?: DocumentMutationOptions,
        persist?: (document: Document, signal?: AbortSignal) => Promise<void>) => {
        engineKeptUnconfirmed = false;
        if (!mayWrite() || internal.revision !== keptRevision) throw new Error(ASK_SET_COPY.changed);
        if (!internal.engineController) return await actions.applyAskSetFullSize!({
          ...applyRequest,
          expectedDocument: expectedDocument ?? undefined,
          ...(mutation ? { mutation } : {}),
        });
        const task = internal.engineController.getSnapshot();
        const selected = task.candidates.find(candidate => candidate.id === task.selectedCandidateId);
        const target = useEditorStore.getState().document;
        if (!selected || selected.id !== internal.enginePresentedCandidateId
          || selected.pixels.rgbaBase64 !== internal.enginePresentedPixels
          || !target || target !== expectedDocument || target.id !== expectedDocumentId
          || internal.engineDocumentId && target.id !== internal.engineDocumentId) return null;
        const previousHistory = useEditorStore.getState().history.undoStack;
        internal.engineExpectedTarget = { documentId: target.id, revision: target.revision };
        const write: InternalTileData['engineKeepWrite'] = persist ? { mutation, persist } : undefined;
        internal.engineKeepWrite = write;
        // The one source of truth about the published step: the History command the publication pushed onto the
        // target (the first new History top while the target sits at its next revision). Revision and Redo tell nothing
        // once the person undoes, redoes or edits in the Keep window.
        let publishedCommand = null as Command | null;
        const stopWatching = useEditorStore.subscribe(next => {
          if (publishedCommand || next.document?.id !== target.id || next.document.revision !== target.revision + 1) return;
          const top = next.history.undoStack.at(-1);
          if (top && !previousHistory.includes(top)) publishedCommand = top;
        });
        try {
          const publication = await internal.engineController.keep('human');
          stopWatching();
          if (write?.failure) throw write.failure.error;
          const state = useEditorStore.getState();
          if (publication.status !== 'published' || publication.binding.documentId !== target.id || state.document?.id !== target.id) return null;
          // "Kept in the tab" needs the published command itself still in this tab's History; every other case keeps
          // main's "could not be saved" (an undone Keep, later edits on top of an undone Keep, a restored session).
          const onTab = publishedCommand !== null && state.history.undoStack.includes(publishedCommand);
          const command = commandPublishedForDocument(state.document);
          if (state.document.revision !== publication.binding.revision + 1
            || !command || command !== publishedCommand || command !== state.history.undoStack.at(-1) || previousHistory.includes(command)) {
            engineKeptUnconfirmed = onTab;
            return null;
          }
          engineUndoCommand = command;
          return state.document;
        } finally { stopWatching(); internal.engineExpectedTarget = undefined; internal.engineKeepWrite = undefined; }
      };

      const reviewedSource = async () => {
        const source = await resolveLiveTileSource(internal);
        if (!mayWrite() || !internal.sourceStamp || source.stamp !== internal.sourceStamp) {
          throw new Error(ASK_SET_COPY.changed);
        }
        return source;
      };
      try {
        if (!internal.projectId || !internal.projectRefId) {
          // Open-tab Keep: one History command on that tab.
          if (!internal.tabId) throw new Error('Tab unavailable.');
          await actions.switchDocumentTab(internal.tabId);
          const source = await reviewedSource();
          if (source.kind !== 'document') throw new Error(ASK_SET_COPY.changed);
          const published = await applyDraft(source.doc);
          if (!published && engineKeptUnconfirmed) {
            // The edit is on this tab, but its History step cannot be confirmed: never offer an Undo that could
            // revert another step, and never leave the draft keepable, which would apply it a second time.
            internal.undoReceipt = null;
            if (isStillCurrent()) {
              const nextTiles = commitTiles(current =>
                current.map(item =>
                  item.id === tileId
                    ? {
                        ...item,
                        status: 'kept',
                        checked: false,
                        busyAction: null,
                        canUndo: false,
                        note: COPY.noteWithSubject(COPY.noteKeptTabUnconfirmed, subjectNote),
                      }
                    : item,
                ),
              );
              const keptView = nextTiles.find(item => item.id === tileId);
              if (keptView) keptRecordsRef.current.set(photoRecordKey(internal), { internal, view: keptView });
            }
            return true;
          }
          if (!published) throw new Error(COPY.noteSaveFailed);
          internal.undoReceipt = {
            tabUndo: { tabId: internal.tabId, command: internal.engineController ? engineUndoCommand : useEditorStore.getState().history.undoStack.at(-1) ?? null },
          };
          if (isStillCurrent()) {
            const nextTiles = commitTiles(current =>
              current.map(item =>
                item.id === tileId
                  ? {
                      ...item,
                      status: 'kept',
                      checked: false,
                      busyAction: null,
                      canUndo: true,
                      note: COPY.noteWithSubject(COPY.noteKeptTab, subjectNote),
                    }
                  : item,
              ),
            );
            const keptView = nextTiles.find(item => item.id === tileId);
            if (keptView) keptRecordsRef.current.set(photoRecordKey(internal), { internal, view: keptView });
          }
          return true;
        }

        if (
          sessionProjectIdRef.current === null
          || internal.projectId !== sessionProjectIdRef.current
          || currentTargetProjectId() !== internal.projectId
        ) {
          retire();
          return false;
        }

        const project = useLibraryStore.getState().projects.find(p => p.id === internal.projectId);
        const beforeRef: LibraryDocumentRef | undefined = project?.documents.find(d => d.id === internal.projectRefId);
        if (!project || !beforeRef || beforeRef.source.kind === 'placeholder') {
          throw new Error(COPY.noteSaveFailed);
        }
        snapshotEstimate = beforeRef.width * beforeRef.height * 4;

        const tabsState = useDocumentTabsStore.getState();
        const existingOpen = projectEditorSession(
          project.id,
          beforeRef.id,
          tabsState.tabs,
          tabsState.activeTabId,
          useEditorStore.getState().document,
        );

        // Undo writes this thumbnail back after the save below has replaced its stored record, so keep its bytes.
        const beforeThumbnail = await libraryThumbnailDataUrl(beforeRef.thumbnail);
        const boundSource = await reviewedSource();
        // Undo relinks only the bytes Keep read: a linked file edited after ingest is checked against what was kept
        // from, not the ingest digest. An open-tab Keep did not read the file, so it falls back to the ref's digest.
        // Read before the Library write, so nothing that can throw runs between the write and the undo receipt; a
        // failed read falls back to the ingest digest, and Undo refuses when there is none.
        let keptFromFile: { beforeSourceByteHash: string | undefined; beforeFileSize: number | undefined; keepReadFailed?: true } = {
          beforeSourceByteHash: beforeRef.sourceByteHash, beforeFileSize: undefined,
        };
        if (boundSource.kind === 'handle') {
          let byteHash: string | undefined = boundSource.byteHash ?? undefined;
          let readFailed = false;
          if (!byteHash) {
            try {
              byteHash = await (await import('@/lib/automation/core/digest')).sha256Bytes(new Uint8Array(await boundSource.file.arrayBuffer()));
            } catch {
              byteHash = beforeRef.sourceByteHash;
              readFailed = true;
            }
          }
          keptFromFile = { beforeSourceByteHash: byteHash, beforeFileSize: boundSource.file.size, ...(readFailed ? { keepReadFailed: true } : {}) };
        }
        // Loaded before the Library write: a failed chunk load after it would drop the undo receipt of a committed Keep.
        const revert = beforeRef.source.kind === 'snapshot' ? await import('./askSetProjectRevert') : null;
        let savedRef: LibraryDocumentRef;
        let tabUndoReceipt: AskSetUndoReceipt['tabUndo'] | undefined;
        /** Set once the Library write committed: a later check or cleanup that throws must still record the Keep. */
        let committedRef = undefined as LibraryDocumentRef | undefined;
        const persistProjectDraft = async (beforePhoto: Document | null, expectedDocumentId: string | null, open: boolean) => {
          const editor = useEditorStore.getState();
          if (editor.document !== beforePhoto || open && (!beforePhoto || hasPendingRasterCommit())) throw new Error(ASK_SET_COPY.changed);
          const token = open && beforePhoto ? editor.acquireDocumentIsolation(beforePhoto.id) : undefined;
          const tentative = token ? deferProjectPhotoKeepHistory(token) : undefined;
          let expectedPhoto = beforePhoto;
          let saved: LibraryDocumentRef | undefined;
          const persist = async (published: Document, signal?: AbortSignal) => {
            expectedPhoto = published;
            const command = commandPublishedForDocument(published);
            try {
              const current = () => !signal?.aborted && mayWrite() && internal.revision === keptRevision;
              if (!current()) throw new Error(ASK_SET_COPY.changed);
              // Same rule as a Method Keep: never install a head under an editor open in another tab.
              const locked = await withProjectPhotoWrite(project.id, beforeRef.id,
                () => saveProjectEdit(project.id, beforeRef, published, actions, currentFidelity, { assertMaySave: current }));
              if (typeof locked === 'string') throw new Error(photoWriteRefusalNote(locked, COPY.noteSaveFailed));
              saved = locked;
              committedRef = locked;
            } catch (error) {
              if (tentative && published !== beforePhoto) {
                expectedPhoto = beforePhoto;
                if (command && useEditorStore.getState().document === published) tentative.rollback(command);
              }
              throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.keep, published.width * published.height * 4) ?? error;
            }
          };
          try {
            const published = await applyDraft(beforePhoto, expectedDocumentId, tentative?.options, persist);
            if (!published) throw new Error(COPY.noteSaveFailed);
            if (!internal.engineController) await persist(published);
            if (!saved) throw new Error(COPY.noteSaveFailed);
            return saved;
          } finally {
            if (token) {
              editor.releaseDocumentIsolation(token, () => useEditorStore.getState().document === expectedPhoto
                && (expectedPhoto !== beforePhoto || useEditorStore.getState().history === editor.history), tentative?.finish);
            }
          }
        };

        try {
          if (existingOpen) {
            await actions.switchDocumentTab(existingOpen.tabId);
            const source = await reviewedSource();
            const beforePhoto = source.kind === 'document' ? source.doc : existingOpen.document;
            savedRef = await persistProjectDraft(beforePhoto, existingOpen.document.id, true);
            tabUndoReceipt = { tabId: existingOpen.tabId, command: internal.engineController ? engineUndoCommand : useEditorStore.getState().history.undoStack.at(-1) ?? null };
          } else if (beforeRef.source.kind === 'snapshot' && tileView.smallerVersionAvailable && allowSmallerVersion) {
            const { projectDocumentToFile } = await loadProjectDocuments();
            const file = await projectDocumentToFile(beforeRef);
            if (!file) throw new Error(COPY.noteSaveFailed);
            savedRef = await actions.withTransientImageDocument(file, async lease => {
              if (internal.engineController) lease?.assertActive();
              return persistProjectDraft(useEditorStore.getState().document, lease?.documentId ?? null, false);
            }, { allowTextureLimitResize: true });
          } else if (beforeRef.source.kind === 'snapshot') {
            const snapshotSource = beforeRef.source;
            savedRef = await actions.withTransientLibrarySnapshotDocument(
              { tileDocumentId: snapshotSource.tileDocumentId, title: beforeRef.title },
              async lease => {
                if (internal.engineController) lease?.assertActive();
                return persistProjectDraft(useEditorStore.getState().document, lease?.documentId ?? null, false);
              },
            );
          } else {
            if (boundSource.kind !== 'handle') throw new Error(ASK_SET_COPY.changed);
            const file = boundSource.file;
            savedRef = await actions.withTransientImageDocument(
              file,
              async lease => {
                if (internal.engineController) lease?.assertActive();
                return persistProjectDraft(useEditorStore.getState().document, lease?.documentId ?? null, false);
              },
              { allowTextureLimitResize: Boolean(tileView.smallerVersionAvailable && allowSmallerVersion) },
            );
          }
        } catch (error) {
          // The Library holds the kept head: record it as kept with its Undo. An open tab's Keep command could not be
          // confirmed, so its tab Undo refuses rather than leave the editor and the Library apart.
          if (!committedRef) throw error;
          savedRef = committedRef;
          if (existingOpen) tabUndoReceipt = { tabId: existingOpen.tabId, command: null };
        }

        let projectRestore: AskSetUndoReceipt['projectRestore'];
        if (beforeRef.source.kind === 'snapshot' && savedRef.source.kind === 'snapshot') {
          // Versions are kept oldest first: find the one holding the previous head, never assume an index.
          const archived = revert?.findArchivedHeadVersion(beforeRef, savedRef);
          if (archived) {
            projectRestore = {
              kind: 'version',
              projectId: project.id,
              refId: beforeRef.id,
              keptTileDocumentId: savedRef.source.tileDocumentId,
              archivedVersionId: archived.id,
              beforeThumbnail,
              beforeImportedSnapshot: beforeRef.importedSnapshot,
            };
          }
        } else if (beforeRef.source.kind === 'handle' && savedRef.source.kind === 'snapshot') {
          projectRestore = {
            kind: 'handle',
            projectId: project.id,
            refId: beforeRef.id,
            handle: beforeRef.source.handle,
            keptTileDocumentId: savedRef.source.tileDocumentId,
            keptFidelity: savedRef.source.fidelity,
            keptStorageBytes: savedRef.storageBytes,
            keptRevision: savedRef.revisionAtAdd ?? 1,
            beforeThumbnail,
            beforeWidth: beforeRef.width,
            beforeHeight: beforeRef.height,
            beforeLayerCount: beforeRef.layerCount,
            beforeRevisionAtAdd: beforeRef.revisionAtAdd,
            beforeStorageBytes: beforeRef.storageBytes,
            ...keptFromFile,
          };
        } else if (beforeRef.source.kind === 'folder' && savedRef.source.kind === 'snapshot') {
          projectRestore = {
            kind: 'folder',
            projectId: project.id,
            refId: beforeRef.id,
            folder: { grantId: beforeRef.source.grantId, path: beforeRef.source.path },
            keptTileDocumentId: savedRef.source.tileDocumentId,
            keptFidelity: savedRef.source.fidelity,
            keptStorageBytes: savedRef.storageBytes,
            keptRevision: savedRef.revisionAtAdd ?? 1,
            beforeThumbnail,
            beforeWidth: beforeRef.width,
            beforeHeight: beforeRef.height,
            beforeLayerCount: beforeRef.layerCount,
            beforeRevisionAtAdd: beforeRef.revisionAtAdd,
            beforeStorageBytes: beforeRef.storageBytes,
            ...keptFromFile,
          };
        }

        internal.undoReceipt = {
          ...(tabUndoReceipt ? { tabUndo: tabUndoReceipt } : {}),
          ...(projectRestore ? { projectRestore } : {}),
        };

        if (isStillCurrent()) {
          internal.originalProjectPhoto = { photo: beforeRef, ...(boundSource.kind === 'handle' ? { file: boundSource.file } : {}) };
          const mask = applyRequest.cutout;
          const lookSettings = mask?.matteConfidence === 'high' && !mask.hasFace && mask.sourceBorderContact <= METHOD_CLIPPED_CONTACT
            && !tileView.productChosen && !tileView.smallerVersionAvailable && !internal.engineController
            && !applyRequest.operations.length && !internal.steerWords.length && !hasRegionalTone(applyRequest.toneAdjustment)
            ? askSetProjectLookSettings(activeIntent, savedRef) : null;
          internal.keptProjectLook = lookSettings ?? undefined;
          const nextTiles = commitTiles(current =>
            current.map(item =>
              item.id === tileId
                ? {
                    ...item,
                    status: 'kept',
                    checked: false,
                    busyAction: null,
                    canUndo: Boolean(projectRestore || tabUndoReceipt),
                    note: COPY.noteWithSubject(COPY.noteKeptProject, subjectNote),
                  }
                : item,
            ),
          );
          const keptView = nextTiles.find(item => item.id === tileId);
          if (keptView) keptRecordsRef.current.set(photoRecordKey(internal), { internal, view: keptView });
        }
        return true;
      } catch (error) {
        const quota = error instanceof StorageFullError ? error : storageFullErrorFor(error, STORAGE_FULL_OPERATION.keep, snapshotEstimate);
        const sizeLimited = error instanceof TextureLimitError || error instanceof Error && (/texture limit/i.test(error.message) || /device supports up to \d+ px per side/i.test(error.message));
        const message = quota?.message ?? (error instanceof Error && error.message === PROJECT_LINKED_COPY.full
          ? COPY.noteCapacityFull
          : error instanceof Error && (error.message === ASK_SET_COPY.changed || isPhotoWriteRefusalNote(error.message)) ? error.message
            : sizeLimited ? COPY.smallerVersionMeaning(COPY.deviceSizeLimit) : COPY.noteSaveFailed);
        if (isStillCurrent()) {
          if (quota) actions.showToast?.(quota.message, 'error', {
            label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage,
          });
          commitTiles(current =>
            current.map(item =>
              item.id === tileId
                ? { ...item, busyAction: null, note: message,
                    smallerVersionAvailable: sizeLimited && internal.projectId !== null }
                : item,
            ),
          );
          if (internal.revision !== keptRevision) internal.refreshEngineTile?.();
        }
        return false;
      } finally {
        if (!wasHubOpen && useEditorStore.getState().hubOpen) {
          useEditorStore.getState().leaveHubForAsk();
        } else if (wasHubOpen && !useEditorStore.getState().hubOpen) {
          useEditorStore.getState().setHubOpen(true);
        }
        if (
          originTabId
          && useDocumentTabsStore.getState().activeTabId !== originTabId
          && useDocumentTabsStore.getState().tabs.some(t => t.id === originTabId)
        ) {
          try {
            await actions.switchDocumentTab(originTabId);
          } catch {
            // Original tab remains accessible in the tab bar.
          }
        }
        releaseHubLease?.();
        transientLeaseDepthRef.current = Math.max(0, transientLeaseDepthRef.current - 1);
      }
    },
    [commitTiles, currentTargetProjectId, oldSetWritable, resolveLiveTileSource, retire],
  );

  const undoSingleTileInternal = useCallback(async (tileId: string, reviewRevision = reviewRevisionRef.current): Promise<boolean> => withEngineSourceGate(async () => {
    if (!oldSetWritable(reviewRevision)) return false;
    const actions = actionsRef.current;
    const internal = internalMapRef.current.get(tileId);
    const receipt = internal?.undoReceipt;
    if (!internal || !receipt) return false;
    if (!receipt.tabUndo && !receipt.projectRestore) {
      // Nothing recorded to revert: saying "undone" would turn the kept photo back into a draft that a
      // second Keep would apply on top of the first.
      commitTiles(current => current.map(item => (item.id === tileId ? { ...item, note: COPY.noteUndoUnavailable } : item)));
      return false;
    }

    commitTiles(current =>
      current.map(item => (item.id === tileId ? { ...item, busyAction: 'undoing' } : item)),
    );

    const originTabId = useDocumentTabsStore.getState().activeTabId;
    let linkChangedNote = null as string | null;
    try {
      let restoredDocument: ReturnType<typeof useEditorStore.getState>['document'] = null;
      let liveUndo: Readonly<{ apply: () => void; release: (commit: boolean) => void }> | undefined;
      const revert = receipt.projectRestore ? await import('./askSetProjectRevert') : null;
      if (receipt.tabUndo) {
        // Undo only the Keep's own command; a later edit on that photo makes this Undo refuse.
        const tabUndo = receipt.tabUndo;
        if (!actions || !useDocumentTabsStore.getState().tabs.some(t => t.id === tabUndo.tabId)) throw new Error(COPY.noteUndoRefused);
        await actions.switchDocumentTab(tabUndo.tabId);
        if (!oldSetWritable(reviewRevision)) throw new Error(COPY.noteUndoRefused);
        const command = tabUndo.command;
        const state = useEditorStore.getState();
        if (!command || !state.document || state.history.undoStack.at(-1) !== command
          || commandPublishedForDocument(state.document) !== command || hasPendingRasterCommit()
          || state.opacityDraft || state.effectDraft) throw new Error(COPY.noteUndoRefused);
        if (receipt.projectRestore) {
          // Load the exact replay before the project transaction, whose callback must run synchronously.
          if (command.spill?.needsHydration() && !await command.spill.hydrate()) throw new Error(COPY.noteUndoFailed);
          const current = useEditorStore.getState();
          if (current.document !== state.document || current.history !== state.history
            || current.documentReplacementEpoch !== state.documentReplacementEpoch || hasPendingRasterCommit()
            || current.opacityDraft || current.effectDraft) throw new Error(COPY.noteUndoRefused);
          const token = state.acquireDocumentIsolation(state.document.id);
          const transaction = deferProjectPhotoKeepHistory(token);
          liveUndo = {
            apply() {
              const cached = useEditorStore.getState();
              if (cached.document !== state.document || cached.history !== state.history) throw new Error(COPY.noteUndoRefused);
              cached.undo({ token, command });
              const undone = useEditorStore.getState();
              if (!undone.document || undone.history.redoStack.at(-1) !== command || !documentCommandHasUndoPreimage(command, undone.document)) throw new Error(COPY.noteUndoRefused);
              restoredDocument = undone.document;
            },
            release(commit) {
              try {
                if (!commit && useEditorStore.getState().history.redoStack.at(-1) === command) transaction.rollbackUndo(command);
              } finally {
                state.releaseDocumentIsolation(token, () => commit
                  ? restoredDocument !== null && useEditorStore.getState().document === restoredDocument
                  : useEditorStore.getState().document === state.document && useEditorStore.getState().history === state.history);
              }
            },
          };
        } else {
          const replay = state.undoExpectedCommand(command, { refusePendingEdits: true });
          const settled = replay.code === 'hydrating' ? await replay.settled : replay;
          if (settled.code !== 'undone') throw new Error(COPY.noteUndoRefused);
        }
      }

      if (receipt.projectRestore && revert) {
        const pr = receipt.projectRestore;
        const now = Date.now();
        const archivedHeadId = createId('library-doc-version');
        let refusal: string | null = null;
        let bytes: number | undefined;
        let committed = false;
        let result: Awaited<ReturnType<typeof mutateProjectTileReferences>>;
        try {
          // A linked photo goes back to its file only while that file still holds the bytes it was kept from.
          if (!await revert.askSetRevertLinkHoldsOriginal(pr)) throw new Error(linkChangedNote = revert.ASK_SET_REVERT_LINK_CHANGED_NOTE);
          // Undo moves the head too, so it is refused under an editor open in another tab like Keep.
          const locked = await withProjectPhotoWrite(pr.projectId, pr.refId, () => mutateProjectTileReferences(pr.projectId, fresh => {
            // The write point: a new set pending or committed since the Undo began refuses it, the stored photo untouched.
            if (!oldSetWritable(reviewRevision)) {
              refusal = 'superseded';
              return null;
            }
            const plan = revert.planAskSetProjectRevert(fresh, pr, archivedHeadId, now, MAX_DOCUMENT_VERSIONS);
            refusal = plan.refusal;
            if (plan.project) {
              bytes = projectMetadataBytes(plan.project);
              liveUndo?.apply();
            }
            return plan.project;
          }, 'version-eviction', now, undefined, undefined, saved => { committed = saved; }));
          if (typeof locked === 'string') throw new Error(photoWriteRefusalNote(locked, COPY.noteUndoRefused));
          result = locked;
        } catch (error) {
          throw storageFullErrorFor(error, STORAGE_FULL_OPERATION.undo, bytes) ?? error;
        } finally { liveUndo?.release(committed); }
        if (refusal === 'version-slots-full') throw new Error(COPY.noteUndoNoSlot);
        if (refusal !== null || result.status !== 'changed') throw new Error(COPY.noteUndoRefused);
        const ref = result.project.documents.find(item => item.id === pr.refId);
        if (restoredDocument && ref) recordProjectDocumentCommit(restoredDocument, result.project, ref, 'restore');
        useLibraryStore.setState(state => ({
          projects: state.projects.map(item =>
            item.id === pr.projectId && item.updatedAt <= result.project.updatedAt ? result.project : item,
          ),
        }));
      }

      internal.undoReceipt = null;
      internal.keptSeq = undefined;
      internal.originalProjectPhoto = undefined;
      internal.keptProjectLook = undefined;
      if (internal.engineController) {
        internal.engineController.dispose();
        engineControllersRef.current.delete(internal.engineController);
        internal.engineController = undefined;
        internal.engineAbort = undefined;
        internal.refreshEngineTile = undefined;
        internal.engineDispatchCurrent = undefined;
        internal.enginePresentedCandidateId = undefined;
        internal.enginePreviewPixels = undefined;
        internal.enginePresentedPixels = undefined;
      }
      internal.revision += 1;
      keptRecordsRef.current.delete(photoRecordKey(internal));
      try {
        internal.sourceStamp = (await resolveLiveTileSource(internal)).stamp;
      } catch {
        // Retain prior stamp when the reverted target cannot be re-queried immediately.
      }
      if (internalMapRef.current.get(tileId) === internal) {
        commitTiles(current =>
          current.map(item =>
            item.id === tileId
              ? {
                  ...item,
                  status: item.engineDraft ? 'undone' : 'ready',
                  checked: item.matteConfidence !== 'low' && !item.skipped,
                  busyAction: null,
                  canUndo: false,
                  note: COPY.noteUndone,
                }
              : item,
          ),
        );
      }
      return true;
    } catch (error) {
      const note = error instanceof StorageFullError ? error.message
        : error instanceof Error && (error.message === COPY.noteUndoRefused || error.message === COPY.noteUndoNoSlot
          || error.message === linkChangedNote || isPhotoWriteRefusalNote(error.message))
          ? error.message : COPY.noteUndoFailed;
      if (internalMapRef.current.get(tileId) === internal) {
        if (error instanceof StorageFullError) actions?.showToast?.(note, 'error', {
          label: OPEN_PROJECTS_FOR_STORAGE, run: openProjectsForStorage,
        });
        commitTiles(current =>
          current.map(item => (item.id === tileId ? { ...item, busyAction: null, note } : item)),
        );
      }
      return false;
    } finally {
      if (
        originTabId
        && actions
        && useDocumentTabsStore.getState().activeTabId !== originTabId
        && useDocumentTabsStore.getState().tabs.some(t => t.id === originTabId)
      ) {
        try {
          await actions.switchDocumentTab(originTabId);
        } catch {
          // Best-effort restore of previous active tab.
        }
      }
    }
  }), [commitTiles, oldSetWritable, resolveLiveTileSource, withEngineSourceGate]);

  const savedPhotosForTiles = useCallback((ids: readonly string[]): readonly StoredAskSavedPhoto[] =>
    tilesRef.current.flatMap(tile => ids.includes(tile.id) && tile.status === 'kept' && tile.projectId && tile.projectRefId
      ? [{ projectId: tile.projectId, photoId: tile.projectRefId }] : []), []);

  const keepTile = useCallback(
    async (tileId: string) => {
      const internal = internalMapRef.current.get(tileId);
      const tile = tilesRef.current.find(t => t.id === tileId);
      if (!intent || refuseWhileBusy(Boolean(tile?.engineDraft))) return;
      if (!internal || !tile) return;
      const capturedReviewRevision = reviewRevisionRef.current;
      const tileRevision = internal.revision;
      followUpStateRef.current = {
        ...followUpStateRef.current,
        lastFocusedOrdinals: [tile.ordinal],
      };
      const actionReply = captureReply();
      if (
        await withEngineSourceGate(() => keepSingleTileInternal(tileId, intent, fidelity, Boolean(tile.smallerVersionAvailable), {
          reviewRevision: capturedReviewRevision,
          internal,
          tileRevision,
        }))
        && reviewRevisionRef.current === capturedReviewRevision
      ) {
        followUpStateRef.current = { ...followUpStateRef.current, lastChangedOrdinals: [tile.ordinal] };
        internal.keptSeq = reserveSetFollowUpSeq(followUpLogRef.current);
        if (tile.engineDraft) clearPendingEngineReply();
        actionReply?.(COPY.replyKeptSet(1, 1), false, createId('ask-set'), savedPhotosForTiles([tileId]));
      }
    },
    [captureReply, clearPendingEngineReply, fidelity, intent, keepSingleTileInternal, refuseWhileBusy, savedPhotosForTiles, withEngineSourceGate],
  );

  /** Keep All itself; `keepAll` (a click) and "keep it" (a typed message, already the change in progress) call it. */
  const keepAllNow = useCallback(async () => {
    if (!intent || keepingAll || preparingRef.current || keepAbortRef.current || newSetPendingRef.current) return;
    if (scopeRef.current !== 'tabs') {
      const boundProjectId = sessionProjectIdRef.current;
      if (!boundProjectId || currentTargetProjectId() !== boundProjectId) {
        retire();
        return;
      }
    }
    const batchReviewRevision = reviewRevisionRef.current;
    const batchIntent = intent;
    const batchFidelity = fidelity;
    const batchSnapshots = tilesRef.current.flatMap(tile => {
      if (!canKeepSetTileInBatch(tile)) {
        return [];
      }
      const internal = internalMapRef.current.get(tile.id);
      return internal ? [{ tile, internal, tileRevision: internal.revision }] : [];
    });
    if (batchSnapshots.length === 0) return;

    const actionId = createId('ask-set');
    const actionReply = captureReply();
    const reply: AskSetReplyHandler = (text, drafted) => actionReply?.(text, drafted, actionId);
    const controller = new AbortController();
    keepAbortRef.current = controller;
    setKeepingAll(true);
    setKeepProgress({ done: 0, total: batchSnapshots.length });

    try {
      const targets = batchSnapshots.map(({ tile, internal }) => {
        const project = useLibraryStore.getState().projects.find(item => item.id === tile.projectId);
        return {
          ref: project?.documents.find(item => item.id === tile.projectRefId) ?? null,
          backgroundFill: Boolean(batchIntent.backgroundFill),
          hasOperations: Boolean(internal.operations.length),
        };
      });
      const { projectSnapshotStorageHeadroom } = await loadProjectDocuments();
      const available = targets.some(target => target.ref) ? await projectSnapshotStorageHeadroom() : Infinity;
      if (controller.signal.aborted || reviewRevisionRef.current !== batchReviewRevision) return;
      const fits = available === null ? 0 : askSetStorageFit(targets, batchFidelity, available);
      if (available === null || fits < batchSnapshots.length) {
        const notice = available === null ? COPY.storageUnavailable : COPY.storageBeforeKeep(fits, batchSnapshots.length);
        setStorageNotice(notice);
        reply(notice, false);
        return;
      }
      setStorageNotice(null);
      const keptOrdinals: number[] = [];
      reply(COPY.keepingAll(0, batchSnapshots.length), false);
      for (let i = 0; i < batchSnapshots.length; i += 1) {
        if (controller.signal.aborted || reviewRevisionRef.current !== batchReviewRevision) break;
        const snap = batchSnapshots[i]!;
        const kept = await withEngineSourceGate(() => keepSingleTileInternal(snap.tile.id, batchIntent, batchFidelity, false, {
          reviewRevision: batchReviewRevision,
          internal: snap.internal,
          tileRevision: snap.tileRevision,
        }));
        if (kept) {
          keptOrdinals.push(snap.tile.ordinal);
          if (snap.tile.engineDraft && reviewRevisionRef.current === batchReviewRevision) clearPendingEngineReply();
        }
        if (controller.signal.aborted || reviewRevisionRef.current !== batchReviewRevision) break;
        setKeepProgress({ done: i + 1, total: batchSnapshots.length });
        reply(COPY.keepingAll(i + 1, batchSnapshots.length), false);
        await new Promise<void>(resolve => setTimeout(resolve, 0));
      }
      // The photos this Keep All kept share one place in the log's order, a Stop part-way included.
      if (reviewRevisionRef.current === batchReviewRevision && keptOrdinals.length > 0) {
        const keptSeq = reserveSetFollowUpSeq(followUpLogRef.current);
        for (const { tile } of batchSnapshots) {
          const kept = keptOrdinals.includes(tile.ordinal) ? internalMapRef.current.get(tile.id) : undefined;
          if (kept) kept.keptSeq = keptSeq;
        }
      }
      if (!controller.signal.aborted && reviewRevisionRef.current === batchReviewRevision) {
        if (keptOrdinals.length > 0) {
          followUpStateRef.current = { ...followUpStateRef.current, lastChangedOrdinals: keptOrdinals };
        }
        actionReply?.(
          COPY.replyKeptSet(keptOrdinals.length, batchSnapshots.length),
          false,
          actionId,
          savedPhotosForTiles(batchSnapshots.map(({ tile }) => tile.id)),
        );
      }
    } finally {
      if (keepAbortRef.current === controller) {
        keepAbortRef.current = null;
        setKeepingAll(false);
        setKeepProgress(null);
      }
    }
  }, [captureReply, clearPendingEngineReply, currentTargetProjectId, fidelity, intent, keepSingleTileInternal, keepingAll, retire, savedPhotosForTiles,
    withEngineSourceGate]);
  const keepAll = useCallback(async () => {
    if (!intent || refuseWhileBusy()) return;
    await keepAllNow();
  }, [intent, keepAllNow, refuseWhileBusy]);

  const undoTile = useCallback(
    async (tileId: string) => {
      if (refuseWhileBusy()) return;
      const tile = tilesRef.current.find(t => t.id === tileId);
      if (tile) {
        followUpStateRef.current = {
          ...followUpStateRef.current,
          lastFocusedOrdinals: [tile.ordinal],
        };
      }
      const actionReply = captureReply();
      if (await undoSingleTileInternal(tileId)) {
        if (tile) actionReply?.(COPY.replyUndoneTiles([tile.ordinal]), false, createId('ask-set'));
      }
    },
    [captureReply, refuseWhileBusy, undoSingleTileInternal],
  );

  /**
   * The one way a skipped photo comes back into the set: a click, a typed include, words given to it by its number,
   * and a failure reported on a photo a message named all go through here.
   * - A kept (keeping, undoing) photo, or a queued photo while a run dispatches or its task is open, stays as it is.
   * - A skipped photo waiting for the image engine goes back in the paid engine queue only when the person includes
   *   it (`by: 'include'`); the bar then offers Run again. Words (`by: 'words'`) never put it back: it stays skipped,
   *   and the caller's reply says so and how to include it.
   * - Any other photo is included with its error, queue or draft note; `checkedFor` decides its Keep All box.
   */
  const unskipTiles = useCallback((
    tileIds: readonly string[],
    by: 'include' | 'words',
    checkedFor: (tile: AskSetTileView) => boolean,
  ): AskSetUnskipResult => {
    const included: number[] = [];
    const requeued: number[] = [];
    const held: number[] = [];
    const engineSkipped: number[] = [];
    const admitted = new Set<string>();
    for (const tile of tilesRef.current) {
      if (!tileIds.includes(tile.id) || !tile.skipped) continue;
      const engineLocked = tile.status === 'needs-engine'
        && (engineRunActiveRef.current || Boolean(internalMapRef.current.get(tile.id)?.engineController));
      if (isTileFrozen(tile.id) || engineLocked) held.push(tile.ordinal);
      else if (engineHeld(tile) && by === 'words') engineSkipped.push(tile.ordinal);
      else {
        (tile.status === 'needs-engine' ? requeued : included).push(tile.ordinal);
        admitted.add(tile.id);
      }
    }
    if (admitted.size > 0) {
      commitTiles(current => current.map(tile => admitted.has(tile.id) ? {
        ...tile, skipped: false, checked: checkedFor({ ...tile, skipped: false }), note: includedTileNote(tile, internalMapRef.current.get(tile.id)),
      } : tile));
    }
    if (requeued.length > 0) setEngineStarted(false);
    return { included, requeued, held, engineSkipped };
  }, [commitTiles, engineHeld, isTileFrozen]);

  const toggleChecked = useCallback((tileId: string, checked: boolean) => {
    if (refuseWhileBusy()) return;
    const before = tilesRef.current.find(tile => tile.id === tileId);
    if (checked && before?.skipped && !isTileFrozen(tileId) && canKeepSetTile({ ...before, skipped: false })) {
      followUpStateRef.current = { ...followUpStateRef.current, lastFocusedOrdinals: [before.ordinal] };
      const internal = internalMapRef.current.get(tileId);
      if (internal) internal.personChecked = true;
      unskipTiles([tileId], 'include', () => true);
      return;
    }
    commitTiles(current =>
      current.map(tile => {
        // A skipped photo is ticked back in through unskipTiles above, never here.
        if (tile.id !== tileId || isTileFrozen(tile.id) || (checked && (tile.skipped || !canKeepSetTile(tile)))) return tile;
        followUpStateRef.current = {
          ...followUpStateRef.current,
          lastFocusedOrdinals: [tile.ordinal],
        };
        const internal = internalMapRef.current.get(tile.id);
        if (internal) internal.personChecked = checked;
        return { ...tile, checked };
      }),
    );
  }, [commitTiles, isTileFrozen, refuseWhileBusy, unskipTiles]);

  const toggleSkipTile = useCallback((tileId: string) => {
    if (refuseWhileBusy()) return;
    const before = tilesRef.current.find(tile => tile.id === tileId);
    if (!before || isTileFrozen(tileId)) return;
    // A photo queued for the engine can leave or rejoin the queue before the run, not while a run or its task is open.
    if (before.status === 'needs-engine' && (engineRunActiveRef.current || internalMapRef.current.get(tileId)?.engineController)) return;
    // A click is newer than the typed message running now, if any: that message never overwrites it.
    recordSkipToggle(tileId, before.skipped, ++followUpSeqRef.current);
    followUpStateRef.current = { ...followUpStateRef.current, lastFocusedOrdinals: [before.ordinal] };
    if (before.skipped) {
      // Including a skipped queued photo puts it back in the engine queue (the one un-skip rule).
      unskipTiles([tileId], 'include',
        tile => tile.status === 'ready' && Boolean(tile.afterUrl) && !needsSetProductChoice(tile) && tile.matteConfidence !== 'low');
      return;
    }
    const internal = internalMapRef.current.get(tileId);
    if (before.status === 'needs-engine' && internal) internal.queuedNote = before.note;
    commitTiles(current => current.map(tile => tile.id === tileId ? { ...tile, skipped: true, checked: false, note: COPY.noteSkippedManual } : tile));
  }, [commitTiles, isTileFrozen, recordSkipToggle, refuseWhileBusy, unskipTiles]);

  /** Puts one photo back in the engine queue: its stopped task is closed and the person runs the engine again. */
  const queueTileForEngine = useCallback((tileId: string, admit: (tile: AskSetTileView, internal: InternalTileData) => boolean) => {
    const internal = internalMapRef.current.get(tileId);
    const tile = tilesRef.current.find(item => item.id === tileId);
    if (!internal || !tile || !intent || preparingRef.current || newSetPendingRef.current || keepAbortRef.current || engineRunActiveRef.current
      || isTileFrozen(tileId) || tile.busyAction !== null || tile.skipped || !admit(tile, internal)) return false;
    if (internal.engineController) {
      internal.engineController.dispose();
      engineControllersRef.current.delete(internal.engineController);
      internal.engineController = undefined;
      internal.engineAbort = undefined;
      internal.refreshEngineTile = undefined;
      internal.engineDispatchCurrent = undefined;
      internal.enginePresentedCandidateId = undefined;
      internal.enginePreviewPixels = undefined;
      internal.enginePresentedPixels = undefined;
      internal.engineEverReady = undefined;
    }
    internal.engineFailed = false;
    internal.errorNote = undefined;
    internal.queuedNote = undefined;
    internal.revision += 1;
    commitTiles(current => current.map(item => item.id === tileId ? {
      ...item, status: 'needs-engine', checked: false, afterUrl: null, engineDraft: false,
      engineRetry: false, engineTaskOpen: false, engineQuestion: undefined, engineWholePhotoQuestion: undefined, enginePreviewCandidateId: undefined,
      subjectReview: null, matteConfidence: 'none', note: COPY.noteWaitingForEngine,
    } : item));
    // The engine bar offers Run again; spending is confirmed again for this run. What the set already spent
    // stays on the bar: the next run counts against the same assignment.
    setEngineStarted(false);
    setEngineSpendUnavailable(false);
    return true;
  }, [commitTiles, intent, isTileFrozen]);

  /** Prepares one photo again on this device after its preview failed; the rest of the set stays as it is. */
  const retryPreparedTile = useCallback((tileId: string): boolean => {
    const internal = internalMapRef.current.get(tileId);
    const tile = tilesRef.current.find(item => item.id === tileId);
    const ctx = prepContextRef.current;
    const entry = ctx?.targets.find(target => target.id === tileId);
    // The context must belong to the set on screen; a Stop that ended its run (or the work after it) does not matter
    // here. A new set's context replaces it only when that set's tiles show; until then Retry is refused.
    if (!internal || !tile || !ctx || !entry || newSetPendingRef.current
      || preparingRef.current || keepAbortRef.current || engineRunActiveRef.current || isTileFrozen(tileId)
      || tile.status !== 'error' || tile.skipped || tile.busyAction !== null) return false;
    const retry = new AbortController();
    prepRetryAbortsRef.current.add(retry);
    latestPrepRetryRef.current.set(tileId, retry);
    internal.revision += 1;
    commitTiles(current => current.map(item => item.id === tileId ? {
      ...item, status: 'preparing', prepRetry: false, checked: false, note: COPY.notePreparing,
    } : item));
    // A skip typed or clicked while the photo prepares is the person's choice: however the retry ends (drafted,
    // failed, or needing a product choice), the photo stays skipped with its skip note.
    // The copy carries the context's generation, so it reads the set's settled judgement (setJudgementRef) as the
    // context itself does.
    const retryCtx = (): AskSetPrepContext => ({
      ...ctx,
      patchTile: (id, updater) => ctx.patchTile(id, prev => {
        const next = updater(prev);
        return prev.skipped ? { ...next, skipped: true, checked: false, note: prev.note } : next;
      }),
    });
    const isCurrent = () => internalMapRef.current.get(tileId) === internal && latestPrepRetryRef.current.get(tileId) === retry;
    const showError = () => {
      if (!isCurrent()) return;
      internal.errorNote = ASK_SET_COPY.previewFailed;
      commitTiles(current => current.map(item => item.id === tileId && item.status === 'preparing' ? {
        ...item, status: 'error', checked: false, prepRetry: true, note: item.skipped ? item.note : ASK_SET_COPY.previewFailed,
      } : item));
    };
    // Stop (or closing) puts the photo back to its error with Retry at once; a read still running ends unheard,
    // since every patch of prepareSetTile waits behind the signal.
    retry.signal.addEventListener('abort', showError, { once: true });
    void (async () => {
      let outcome: AskSetPrepOutcome = 'failed';
      try {
        // A Retry that comes before the run loaded its inputs (Stop during the warm-up) loads them itself.
        const inputs = ctx.inputs ?? await ctx.loadInputs(retry.signal);
        // The set's judgement first (settled once, if Stop came before the run settled it), then this photo.
        const settled = inputs !== null && !retry.signal.aborted && await settleRetryJudgement(ctx, inputs, retry.signal);
        outcome = inputs && settled && !retry.signal.aborted ? await prepareSetTile(entry, retryCtx(), inputs, retry.signal, 'retry') : 'aborted';
      } catch {
        outcome = 'dropped';
      } finally {
        prepRetryAbortsRef.current.delete(retry);
      }
      if (!isCurrent()) return;
      // Stopped (Stop or closing): the photo goes back to its error with Retry, never a spinner left running.
      if (retry.signal.aborted || outcome === 'aborted' || outcome === 'dropped') {
        showError();
        return;
      }
      // A ready outcome already went through settleTilePrepared (flags cleared, the set's blur check).
      latestPrepRetryRef.current.delete(tileId);
    })();
    return true;
  }, [commitTiles, isTileFrozen, prepareSetTile, settleRetryJudgement]);

  const retryTile = useCallback((tileId: string) => {
    if (refuseWhileBusy()) return false;
    return internalMapRef.current.get(tileId)?.prepFailed
      ? retryPreparedTile(tileId)
      : queueTileForEngine(tileId, (tile, internal) => tile.status === 'error' && internal.engineFailed === true);
  }, [queueTileForEngine, refuseWhileBusy, retryPreparedTile]);

  /** Sends a photo pointing cannot fix (no product isolated on a busy background) to the engine. */
  const sendTileToEngine = useCallback((tileId: string) => !refuseWhileBusy() && queueTileForEngine(tileId,
    tile => isSendableToEngine(tile)),
  [queueTileForEngine, refuseWhileBusy]);

  // ── 5. 100% Inspection & Point Fix ─────────────────────────────────────────

  const inspectTile100 = useCallback(
    async (tileId: string) => {
      const actions = actionsRef.current;
      const internal = internalMapRef.current.get(tileId);
      const tile = tilesRef.current.find(t => t.id === tileId);
      if (!actions?.inspectAskSetFullSize || !internal || !tile || !intent) return;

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
      });

      const originalOnly = !tile.afterUrl;
      const inspectReq = {
        label: intent.summaryLabel,
        operations: originalOnly ? [] : internal.operations,
        backgroundFill: originalOnly ? null : intent.backgroundFill,
        toneAdjustment: !originalOnly && (internal.toneAdjustment?.regional || (intent.backgroundFill && internal.cutout))
          ? internal.toneAdjustment : null,
        cutout: originalOnly ? null : internal.cutout,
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
            { isolateDocument: true },
          );
        } else {
          pair = await actions.withTransientImageDocument(
            resolved.file,
            async () => {
              const doc = useEditorStore.getState().document;
              if (!doc) throw new Error('Photo unavailable.');
              return actions.inspectAskSetFullSize!(doc, inspectReq);
            },
            { isolateDocument: true },
          );
        }

        const { askSetInspectionRegions } = await import('./askSetInspectionRegions');
        const regions = askSetInspectionRegions(internal.cutout, intent.backgroundFill);
        const beforeUrl = makePngUrl(pair.beforePng);
        const afterUrl = originalOnly ? null : makePngUrl(pair.afterPng);
        setInspection(current =>
          current?.tileId === tile.id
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
        setInspection(current =>
          current?.tileId === tile.id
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
    [intent, makePngUrl, resolveLiveTileSource],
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
        if ((cut.hasFace && !faceOverridden) || activeIntent.subjectFilter === 'portrait') return;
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
        if (!cut.seed || analyzed.matteConfidence === 'low') return;
        // The set's judgement first, as a Retry settles it (settleRetryJudgement): after a Stop that came before the
        // run's settle pass, the fix is planned against the settled tone pool, never the run's partial one.
        const prepCtx = prepContextRef.current;
        if (prepCtx && isCurrentPrep(prepCtx)) {
          const inputs = prepCtx.inputs ?? await prepCtx.loadInputs(signal);
          if (!isCurrent()) return;
          if (inputs && !await settleRetryJudgement(prepCtx, inputs, signal)) return;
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
        if (rendered.framingIssue) return;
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
        // A thrown step (the cutout runtime included) reads the same as a miss below; the earlier draft stays.
      } finally {
        if (!fixed && workerFailed && isCurrent()) {
          markDraftNotUpdated(tileId, ASK_SET_COPY.previewFailed);
        } else if (!fixed && internalMapRef.current.get(tileId) === internal) {
          patch({
            busyAction: null,
            note: signal.aborted ? internal.defaultNote : sourceChanged ? ASK_SET_COPY.changed : COPY.notePointNotFixed,
          });
        }
        // Words given or undone while the photo was being fixed reach it now, whether the fix landed, missed, was
        // refused or stopped (every early return passes here): the follow-ups skipped it while it was busy. A
        // newer review is left alone.
        void syncTileWords(tileId, activeIntent, fixReviewRevision, () => ({}));
      }
      if (fixed && inspectionTileRef.current === tileId) void inspectTile100(tileId);
    },
    [commitTiles, inspectTile100, intent, isCurrentPrep, isTileFrozen, makePngUrl, markDraftNotUpdated, refuseWhileBusy, resolveLiveTileSource,
      settleRetryJudgement, syncTileWords],
  );

  // ── 6. Follow-ups by Tile Number ───────────────────────────────────────────

  /**
   * Skips or includes photos. Both only change whether a photo is in the set, never the log. A skip click made
   * while a typed message runs is newer than it: that message reads each photo's skip state as it was when it was
   * sent, and never overwrites the click (see `skippedAsSent`, `toggledSince`).
   */
  const applySkipInclude = useCallback(
    (ordinals: readonly number[], action: SetFollowUpAction & { readonly type: 'skip' | 'include' }, reply: AskSetReplyHandler | undefined, seq: number) => {
      const ordSet = new Set(ordinals);
      const matchedTiles = tilesRef.current.filter(t => ordSet.has(t.ordinal));
      // Same rule as toggleSkipTile: a queued photo cannot leave or rejoin the queue while a run dispatches or its task is open.
      const engineLocked = (tile: AskSetTileView) =>
        tile.status === 'needs-engine' && (engineRunActiveRef.current || Boolean(internalMapRef.current.get(tile.id)?.engineController));
      const canToggle = (tile: AskSetTileView) => !isTileFrozen(tile.id) && !engineLocked(tile);
      const mutable = matchedTiles.filter(canToggle).map(tile => tile.ordinal);
      const held = matchedTiles.filter(tile => !canToggle(tile)).map(tile => tile.ordinal);
      for (const tile of matchedTiles) if (canToggle(tile)) recordSkipToggle(tile.id, tile.skipped, seq);

      if (action.type === 'skip') {
        if (mutable.length > 0) {
          commitTiles(current =>
            current.map(tile => {
              if (!ordSet.has(tile.ordinal) || !canToggle(tile)) return tile;
              const internal = internalMapRef.current.get(tile.id);
              if (!tile.skipped && tile.status === 'needs-engine' && internal) internal.queuedNote = tile.note;
              return {
                ...tile,
                skipped: true,
                checked: false,
                note: action.reasonNote ?? COPY.noteSkippedManual,
              };
            }),
          );
        }
        const parts = [
          ...(mutable.length > 0 ? [COPY.replySkippedTiles(mutable)] : []),
          ...(held.length > 0 ? [COPY.replyKeptUnchanged(held)] : []),
        ];
        reply?.(parts.join(' '), mutable.length > 0);
        return;
      }

      // The one un-skip rule: a skipped queued photo goes back in the engine queue (the bar offers Run again) and
      // the reply says so. A photo already in the set gets its Keep All box ticked where it can be kept.
      const unskipped = unskipTiles(matchedTiles.filter(tile => canToggle(tile) && tile.skipped).map(tile => tile.id), 'include', canKeepSetTile);
      if (mutable.length > 0) {
        commitTiles(current => current.map(tile => ordSet.has(tile.ordinal) && canToggle(tile) && !tile.skipped
          ? { ...tile, checked: canKeepSetTile(tile) } : tile));
      }
      const included = tilesRef.current.filter(tile => mutable.includes(tile.ordinal) && canKeepSetTile(tile)).map(tile => tile.ordinal);
      const pending = mutable.filter(ordinal => !included.includes(ordinal) && !unskipped.requeued.includes(ordinal));
      const heldAll = [...new Set([...held, ...unskipped.held])].sort((a, b) => a - b);
      const parts = [
        ...(included.length > 0 ? [COPY.replyIncludedTiles(included)] : []),
        ...(unskipped.requeued.length > 0 ? [COPY.replyRequeuedTiles(unskipped.requeued)] : []),
        ...(pending.length > 0 ? [COPY.replyNeedsSubject(pending)] : []),
        ...(heldAll.length > 0 ? [COPY.replyKeptUnchanged(heldAll)] : []),
      ];
      reply?.(parts.join(' '), mutable.length > 0);
    },
    [commitTiles, isTileFrozen, recordSkipToggle, unskipTiles],
  );

  /** The skip state a message saw when it was sent: a toggle sent after it does not change what it reads. */
  const skippedAsSent = useCallback((tile: AskSetTileView, seq: number) =>
    skipTogglesRef.current.get(tile.id)?.find(toggle => toggle.seq > seq)?.skippedBefore ?? tile.skipped, []);
  /** Whether a skip toggle was sent after message `seq`. */
  const toggledSince = useCallback((tileId: string, seq: number) =>
    skipTogglesRef.current.get(tileId)?.some(toggle => toggle.seq > seq) ?? false, []);
  const describeTiles = useCallback((seq: number): AskSetTileDescriptor[] => tilesRef.current.map(tile => ({
    ordinal: tile.ordinal,
    id: tile.id,
    name: tile.name,
    hasFace: tile.hasFace,
    isBlurry: tile.isBlurry,
    matteConfidence: tile.matteConfidence,
    warmthScore: tile.warmthScore,
    brightnessScore: tile.brightnessScore,
    colorRangeFractions: tile.colorRangeFractions,
    skipped: skippedAsSent(tile, seq),
    kept: tile.status === 'kept',
  })), [skippedAsSent]);

  /**
   * Runs one accepted message. `seq` is its place in the order sent, so a skip toggle clicked while it runs is never
   * overwritten or read back by it. `signal` is Stop: a draft it has not landed yet never lands.
   */
  const runFollowUp = useCallback(
    async (text: string, reply: AskSetReplyHandler | undefined, seq: number, signal: AbortSignal): Promise<void> => {
      if (!open || !intent || isEngineOnlySetIntent(intent) || tilesRef.current.length === 0) return;
      if (isAskKeepConfirmation(text)) {
        if (preparingRef.current || engineStarted || tilesRef.current.some(tile => tile.engineDraft) || !tilesRef.current.some(canKeepSetTileInBatch)) {
          reply?.(COPY.replyKeepUnavailable, false);
        } else await keepAllNow();
        return;
      }

      const pendingReference = pendingReferenceRef.current;
      if (pendingReference?.referenceLook) {
        const ordinalReply = REFERENCE_ORDINAL_REPLY.exec(text.trim());
        if (!ordinalReply) return;
        const ordinal = Number(ordinalReply[1]);
        if (ordinal < 1 || ordinal > tilesRef.current.length) {
          reply?.(COPY.replyOutOfRange(ordinal, tilesRef.current.length), false);
          return;
        }
        await runPreparation(
          { ...pendingReference, referenceLook: { ...pendingReference.referenceLook, target: { ordinal } } },
          scope === 'photo' ? undefined : scope,
          reply,
        );
        return;
      }

      const descriptors = describeTiles(seq);
      // "undo that" names the newest change still in effect, read from live state, never from a snapshot: of the
      // newest Keep whose photos are still kept and the newest words still in effect on some photo (an "undo that",
      // "undo #N" on every photo, or an Undo of a Keep moves them on), whichever came last in the log's order; else,
      // with no Keep and no words in effect, the set's own request on every unkept photo.
      const keptNow = tilesRef.current.flatMap(tile => {
        const keptSeq = tile.status === 'kept' ? internalMapRef.current.get(tile.id)?.keptSeq : undefined;
        return keptSeq === undefined ? [] : [{ ordinal: tile.ordinal, keptSeq }];
      });
      const newestKeepSeq = keptNow.length > 0 ? Math.max(...keptNow.map(item => item.keptSeq)) : null;
      const newestWords = newestLiveSetFollowUp(followUpLogRef.current, tilesRef.current.length);
      const undoTargets = newestKeepSeq !== null && (!newestWords || newestKeepSeq > newestWords.seq)
        ? keptNow.filter(item => item.keptSeq === newestKeepSeq).map(item => item.ordinal)
        : newestWords?.ordinals;
      const resolved = resolveSetFollowUp(text, descriptors, { ...followUpStateRef.current, lastChangedOrdinals: undoTargets });
      // Accepted when it was sent; if the set moved so far that it no longer reads as a set message, it does nothing.
      if (!resolved) return;

      if (resolved.kind === 'photo-area') {
        reply?.(COPY.replyAreaOnOnePhoto, false);
        return;
      }

      if (resolved.kind === 'clarify-once') {
        followUpStateRef.current = {
          ...followUpStateRef.current,
          pendingClarification: resolved.pending,
        };
        reply?.(
          COPY.replyClarifyOnce(resolved.targetPhrase, resolved.candidateOrdinals, descriptors.length),
          false,
        );
        return;
      }

      if (resolved.kind === 'no-matching-tiles') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        const msg = resolved.reason === 'none-blurry'
          ? COPY.replyNoneBlurry(resolved.maxOrdinal)
          : resolved.reason === 'none-uncertain'
            ? COPY.replyNoneUncertain
            : COPY.replyNoPriorFocus(resolved.maxOrdinal);
        reply?.(msg, false);
        return;
      }

      if (resolved.kind === 'out-of-range') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        reply?.(COPY.replyOutOfRange(resolved.requestedOrdinal, resolved.maxOrdinal), false);
        return;
      }

      const activeReviewRevision = reviewRevisionRef.current;
      const log = followUpLogRef.current;
      /** A skip toggle sent after this message wins: its draft still changes, its skip state and note do not. */
      const guarded = (
        patchView: (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView) => Partial<AskSetTileView>,
      ) => (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView): Partial<AskSetTileView> => {
        const patch = patchView(internal, effectiveWords, prev);
        if (!toggledSince(prev.id, seq)) return patch;
        const { skipped: _skipped, checked: _checked, note: _note, ...rest } = patch;
        return rest;
      };
      /** Photos the worker could not redraft this time (they now show their error with Retry), unskipped ones only. */
      const notUpdated: number[] = [];
      /** Redrafts every photo whose words in effect changed; returns the photos whose draft changed. */
      const syncAll = async (
        patchView: (internal: InternalTileData, effectiveWords: readonly string[], prev: AskSetTileView) => Partial<AskSetTileView>,
        only?: ReadonlySet<string>,
        named?: ReadonlySet<string>,
      ) => {
        const changed: AskSetTileView[] = [];
        for (const tile of tilesRef.current) {
          if (only && !only.has(tile.id)) continue;
          if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) break;
          const outcome = await syncTileWords(tile.id, intent, activeReviewRevision, guarded(patchView), signal);
          if (outcome === 'updated') changed.push(tilesRef.current.find(item => item.id === tile.id) ?? tile);
          // A photo the message named by its number reports its failure even while skipped, and shows its error
          // with Retry (a skip clicked after the message still wins).
          if (outcome === 'failed' && named?.has(tile.id) && !toggledSince(tile.id, seq)) {
            notUpdated.push(tile.ordinal);
            const live = tilesRef.current.find(item => item.id === tile.id);
            if (live?.skipped && live.status === 'error') unskipTiles([tile.id], 'words', () => false);
          } else if (outcome === 'failed' && !skippedAsSent(tile, seq)) notUpdated.push(tile.ordinal);
        }
        return changed;
      };
      /** The reply, plus one line for photos the worker could not update. */
      const replyWith = (text: string, drafted: boolean) => {
        const failedNow = [...new Set(notUpdated)].sort((a, b) => a - b);
        reply?.([text, ...(failedNow.length > 0 ? [COPY.replyNotUpdated(failedNow)] : [])].filter(Boolean).join(' '), drafted);
      };

      if (resolved.kind === 'whole-set-adjust') {
        followUpStateRef.current = { ...followUpStateRef.current, pendingClarification: null };
        // The words go on the log before the first render, so a Retry landing while the siblings render drafts
        // with them. Kept photos never take them. A logged entry stays in effect until Undo marks it: what the
        // renders showed never withdraws it, so a failed photo takes the words when its Retry lands.
        // Which photos the words reach is decided once (setWordsReach): the log excludes every other photo, and only
        // these are redrafted, so "undo that" and the next Retry see exactly the photos the words were given to.
        const { words } = resolved;
        const reached = tilesRef.current.filter(setWordsReach);
        if (reached.length === 0) {
          const keptOrdinals = tilesRef.current.filter(tile => isTileFrozen(tile.id)).map(tile => tile.ordinal);
          reply?.(keptOrdinals.length === tilesRef.current.length ? COPY.replyKeptUnchanged(keptOrdinals) : COPY.replyNoAdjustments, false);
          return;
        }
        const reachedIds = new Set(reached.map(tile => tile.id));
        appendSetFollowUpWords(log, 'all', words, tilesRef.current.filter(tile => !reachedIds.has(tile.id)).map(tile => tile.ordinal));
        // "undo that" next takes these words back from every photo they apply to and that is still in the set.
        followUpStateRef.current = { ...followUpStateRef.current, lastChangedOrdinals: reached.map(tile => tile.ordinal) };
        const failedOrdinals = reached.filter(isAwaitingRetry).map(tile => tile.ordinal);
        const changed = await syncAll((_internal, _effective, item) => (item.noChange ? { checked: true, note: words } : {}), reachedIds);
        if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
        const updatedOrdinals = [...new Set([...changed.map(tile => tile.ordinal), ...failedOrdinals])]
          .sort((a, b) => a - b);
        replyWith(updatedOrdinals.length > 0 ? COPY.replyAdjustedTiles(updatedOrdinals, words) : notUpdated.length > 0 ? '' : COPY.replyNoAdjustments,
          updatedOrdinals.length > 0);
        return;
      }

      // `resolved.kind === 'resolved'`
      followUpStateRef.current = {
        ...followUpStateRef.current,
        lastFocusedOrdinals: resolved.focusOrdinals,
        pendingClarification: null,
      };
      const ordSet = new Set(resolved.ordinals);
      const matchedTiles = tilesRef.current.filter(t => ordSet.has(t.ordinal));
      const { action } = resolved;

      if (action.type === 'skip' || action.type === 'include') {
        applySkipInclude(resolved.ordinals, action, reply, seq);
        return;
      }

      if (action.type === 'adjust') {
        const { words } = action;
        const heldOrdinals = matchedTiles.filter(tile => isTileFrozen(tile.id)).map(tile => tile.ordinal);
        // A skipped photo that belongs to the image engine (engineHeld) never takes words: they would put it back in the paid queue
        // (unskipTiles). It stays skipped, and the reply says so and how to include it.
        const waitsSkipped = (tile: AskSetTileView) => tile.skipped && engineHeld(tile);
        const engineSkipped = matchedTiles.filter(tile => !isTileFrozen(tile.id) && waitsSkipped(tile)).map(tile => tile.ordinal);
        // The one predicate whole-set words use (setWordsReach), for the photo as the words would leave it: numbered
        // words bring a skipped photo back (unskipTiles), so its own skip does not count, but nothing else is
        // relaxed. A photo the words cannot reach (the reference, a scene, an auto-skipped portrait, an engine photo)
        // is neither logged nor brought back, so "undo that" next reaches the words that did change a photo.
        const openTiles = matchedTiles.filter(tile => {
          const live = tilesRef.current.find(item => item.id === tile.id) ?? tile;
          return !isTileFrozen(tile.id) && !waitsSkipped(live) && setWordsReach(live.skipped ? { ...live, skipped: false } : live);
        });
        // A photo whose preview failed takes the words through the log; its Retry drafts with them.
        const failedOrdinals = openTiles.filter(tile => {
          const live = tilesRef.current.find(item => item.id === tile.id);
          return live !== undefined && isAwaitingRetry(live);
        }).map(tile => tile.ordinal);
        // Words that apply to no open photo are never logged; logged words stay in effect until Undo marks them.
        const entry = openTiles.length > 0 ? appendSetFollowUpWords(log, openTiles.map(tile => tile.ordinal), words) : null;
        // Words given to a photo by its number bring it back into the set (unskipTiles), as a draft or as its error
        // with Retry: a photo that could not take them (a failed preview, a worker failure now) says so rather than
        // hiding behind its skip, and "undo that" next reaches it. A skip clicked after the message still wins.
        if (entry) {
          const unskipped = unskipTiles(openTiles.filter(tile => !toggledSince(tile.id, seq)).map(tile => tile.id), 'words', () => false);
          engineSkipped.push(...unskipped.engineSkipped);
        }
        if (entry) {
          followUpStateRef.current = { ...followUpStateRef.current, lastChangedOrdinals: openTiles.map(tile => tile.ordinal) };
        }
        const changed = entry ? await syncAll((internal, _words, item) => ({
          checked: item.matteConfidence !== 'low' ? true : item.checked,
          note: draftNote(internal),
        }), new Set(openTiles.map(tile => tile.id))) : [];
        if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
        for (const tile of openTiles) {
          if (isTileFrozen(tile.id) && !heldOrdinals.includes(tile.ordinal)) heldOrdinals.push(tile.ordinal);
        }
        const updatedOrdinals = [...new Set([...changed.map(tile => tile.ordinal), ...failedOrdinals])].sort((a, b) => a - b);
        const parts = [
          ...(updatedOrdinals.length > 0 ? [COPY.replyAdjustedTiles(updatedOrdinals, words)] : []),
          ...(heldOrdinals.length > 0 ? [COPY.replyKeptUnchanged(heldOrdinals.sort((a, b) => a - b))] : []),
          ...(engineSkipped.length > 0 ? [COPY.replySkippedForEngine([...new Set(engineSkipped)].sort((a, b) => a - b))] : []),
        ];
        replyWith(parts.join(' ') || (notUpdated.length > 0 ? '' : COPY.replyNoAdjustments), updatedOrdinals.length > 0);
        return;
      }

      if (action.type === 'undo') {
        let refusedNote: string | null = null;
        const undoneOrdinals: number[] = [];
        const isFailed = isAwaitingRetry;
        // "undo that" when every photo it named is skipped or gone: nothing is undone and the log is left alone.
        if (action.last && matchedTiles.length === 0) {
          reply?.(COPY.replyNothingToUndo, false);
          return;
        }
        // Undo marks the log before anything awaits, so a Retry or render landing during the Undo drafts without
        // the words. "undo that" takes back the newest words wherever they apply; "undo #N" takes the newest words
        // in effect on N off N alone. A Keep is undone on the photo itself and never touches the log.
        const wordsBefore = new Map(tilesRef.current.map(tile => [tile.id, wordsFor(tile.ordinal, log)]));
        const unmarked: AskSetTileView[] = [];
        if (action.last) {
          if (!matchedTiles.some(tile => tile.status === 'kept') && !undoNewestSetFollowUp(log, tilesRef.current.length)) unmarked.push(...matchedTiles);
        } else {
          for (const tile of matchedTiles) {
            const live = tilesRef.current.find(item => item.id === tile.id) ?? tile;
            if (live.status === 'kept' || isTileFrozen(tile.id) || live.busyAction !== null) continue;
            if (!undoNewestSetFollowUpFor(log, tile.ordinal, tilesRef.current.length)) unmarked.push(live);
          }
        }
        const wordsChanged = new Set(tilesRef.current
          .filter(tile => !sameWords(wordsBefore.get(tile.id) ?? [], wordsFor(tile.ordinal, log)))
          .map(tile => tile.id));

        for (const tile of matchedTiles) {
          // Stop ends the Undo between photos: at most the write already in flight completes.
          if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
          const live = tilesRef.current.find(item => item.id === tile.id);
          if (live?.status !== 'kept') continue;
          if (await undoSingleTileInternal(tile.id)) {
            undoneOrdinals.push(live.ordinal);
          } else {
            refusedNote = tilesRef.current.find(item => item.id === tile.id)?.note ?? COPY.noteUndoRefused;
          }
        }
        // A photo with no words in effect to take back goes back to its state before the request: it is skipped.
        for (const tile of unmarked) {
          // Stop ends the Undo here too: nothing reached after Stop changes.
          if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
          const live = tilesRef.current.find(item => item.id === tile.id);
          const internal = internalMapRef.current.get(tile.id);
          if (!live || !internal || live.status === 'kept' || isTileFrozen(tile.id) || live.busyAction !== null || toggledSince(tile.id, seq)) continue;
          internal.revision += 1;
          undoneOrdinals.push(live.ordinal);
          commitTiles(current => current.map(item =>
            item.id === tile.id && !isTileFrozen(tile.id) ? { ...item, skipped: true, checked: false, note: COPY.noteUndone } : item));
        }
        // A photo the words reach without a draft to render now (a failed preview's Retry, a product choice) has its
        // words taken back through the log alone; it counts as undone, the same photos setWordsReach logged them on.
        const wordsOnlyThroughLog = (tile: AskSetTileView) => isFailed(tile)
          || (setWordsReach(tile) && !internalMapRef.current.get(tile.id)?.drafted);
        for (const tile of tilesRef.current) {
          if (wordsChanged.has(tile.id) && wordsOnlyThroughLog(tile) && (!action.last || !skippedAsSent(tile, seq))) undoneOrdinals.push(tile.ordinal);
        }
        const changed = await syncAll((internal, effective) => {
          const lastWords = effective.at(-1);
          return { note: lastWords ? `${internal.defaultNote} · ${lastWords}` : internal.defaultNote };
        }, wordsChanged, action.last ? undefined : new Set(matchedTiles.map(tile => tile.id)));
        if (reviewRevisionRef.current !== activeReviewRevision || signal.aborted) return;
        undoneOrdinals.push(...changed.filter(tile => !skippedAsSent(tile, seq) || matchedTiles.some(item => item.id === tile.id)).map(tile => tile.ordinal));
        // A refused Undo says so; it never reports a revert that did not happen.
        if (refusedNote !== null) {
          replyWith(refusedNote, false);
        } else if (undoneOrdinals.length > 0 || notUpdated.length > 0) {
          replyWith(undoneOrdinals.length > 0 ? COPY.replyUndoneTiles([...new Set(undoneOrdinals)].sort((a, b) => a - b)) : '', undoneOrdinals.length > 0);
        }
        return;
      }

    },
    [applySkipInclude, commitTiles, describeTiles, draftNote, engineHeld, engineStarted, intent, isAwaitingRetry, isTileFrozen, keepAllNow, open, runPreparation, scope, setWordsReach, skippedAsSent,
      syncTileWords, toggledSince, undoSingleTileInternal, unskipTiles],
  );
  /**
   * Sorts a message the moment it is sent, against the set as the person sees it: not a set message (the host
   * handles it), silently swallowed (a non-number while a reference photo is awaited), or a set message to run.
   */
  const classifyFollowUp = useCallback(
    (text: string): 'unhandled' | 'silent' | 'run' => {
      if (!open || !intent || isEngineOnlySetIntent(intent) || tilesRef.current.length === 0) return 'unhandled';
      if (isAskKeepConfirmation(text)) return 'run';
      if (pendingReferenceRef.current?.referenceLook) return REFERENCE_ORDINAL_REPLY.test(text.trim()) ? 'run' : 'silent';
      return resolveSetFollowUp(text, describeTiles(Number.POSITIVE_INFINITY), followUpStateRef.current) ? 'run' : 'unhandled';
    },
    [describeTiles, intent, open],
  );
  const runFollowUpRef = useRef(runFollowUp);
  runFollowUpRef.current = runFollowUp;
  const classifyFollowUpRef = useRef(classifyFollowUp);
  classifyFollowUpRef.current = classifyFollowUp;
  /**
   * One change at a time. A set message sent while a change is in progress (setBusy: a new set or the set itself
   * preparing included) is refused at once with one line and never recorded: `onAccepted` is not called, so the
   * composer keeps the text and the person sends it again once the change finishes. Otherwise `onAccepted` records
   * the message and clears the composer, and it runs at once. A handled message resolves true, so the host never
   * starts a new set from it.
   */
  const handleFollowUp = useCallback(
    (text: string, onAccepted?: () => AskSetReplyHandler | void): Promise<boolean> => {
      const sorted = classifyFollowUpRef.current(text);
      if (sorted === 'unhandled') return Promise.resolve(false);
      // A new set or scope is being prepared: the tiles on screen are the old set's, and so are the ordinals the
      // person read. The message is refused, never applied to the old tiles nor held for the new set.
      if (setBusy() === 'new-set') return Promise.resolve(refuseWhileBusy());
      if (sorted === 'silent') return Promise.resolve(true);
      if (refuseWhileBusy()) return Promise.resolve(true);
      const reply = onAccepted?.() ?? captureReply();
      const seq = ++followUpSeqRef.current;
      const turn = new AbortController();
      followUpTurnRef.current = turn;
      const finish = () => {
        if (followUpTurnRef.current === turn) followUpTurnRef.current = null;
      };
      return runFollowUpRef.current(text, reply, seq, turn.signal).then(() => {
        finish();
        return true;
      }, (error: unknown) => {
        finish();
        throw error;
      });
    },
    [captureReply, refuseWhileBusy, setBusy],
  );
  /** A new set; runPreparation calls beginSetLifecycleEvent, as every path into it does. */
  const startSetDraft = runPreparation;
  const [gridHold, setGridHold] = useState(false);
  const startSetDraftHeld = useCallback((...args: Parameters<typeof runPreparation>) => {
    setGridHold(true);
    return startSetDraft(...args);
  }, [startSetDraft]);

  /**
   * A scope change is a set-changing action like Keep or Undo: refused while any change runs (refuseWhileBusy).
   * It carries the kept photos over (preserveKept), so it must never start while a Keep or Undo is between its
   * stored write and its kept record: the rescoped set would read a stored edit as unkept and draft it again.
   */
  const changeScope = useCallback(
    (nextScope: AskSetResolvedScope) => {
      if (!intent || refuseWhileBusy()) return;
      void runPreparation(intent, nextScope, undefined, { preserveKept: true });
    },
    [intent, refuseWhileBusy, runPreparation],
  );

  /**
   * Ask's after-Keep repeat (askProjectRepeatFix): the kept words drafted as a new set on exactly the plan's photos
   * of its project. Nothing is kept until the person keeps. A device plan drafts on the device and returns to the
   * project. An engine plan only queues its photos for the engine and stays in Ask: nothing is sent until the person
   * accepts the set's own sharing choice and spend prompt (startEngine), which counts those photos and their total.
   * Null when nothing started (busy, no such photos, words the set cannot read, stopped before its photos showed);
   * every null is said in words, and none leaves the new-set window open.
   */
  const repeatKeptFix = useCallback(
    async (plan: AskProjectRepeatPlan, requestReply?: AskSetReplyHandler): Promise<{ readonly count: number; readonly needsConsent: boolean } | null> => {
      if (refuseWhileBusy()) return null;
      const project = useLibraryStore.getState().projects.find(item => item.id === plan.projectId);
      const refIds = plan.refIds.filter(id => project?.documents.some(ref => ref.id === id && ref.source.kind !== 'placeholder'));
      const read = readAskSetRequest(plan.words, { hasOpenDocument: false, availableSetCount: Math.max(2, refIds.length) });
      if (!project || refIds.length === 0 || !read) {
        // Said in words: the offer the person pressed would otherwise just go quiet.
        (requestReply ?? captureReply())?.(!project || refIds.length === 0 ? COPY.replyRepeatNoPhotos : COPY.replyRepeatUnreadable, false);
        return null;
      }
      // The kept fix was the engine's: the repeat is the engine's too, never a different on-device guess at it.
      const compiled: AskSetCompiledIntent = plan.needsConsent ? Object.freeze({
        ...read, engineStepWords: read.engineStepWords ?? plan.words, backgroundFill: null, toneMatch: 'none' as const,
        referenceLook: null, directAdjustmentWords: null, reusedOperations: undefined, reuseCurrentLook: false,
      }) : read;
      // runPreparation can end before it replaces the set (Stop, a newer request), leaving the earlier set's tiles for
      // these same photos: only a set this call published (its teardown moved the revision) is counted.
      const revisionBefore = reviewRevisionRef.current;
      const say = (text: string) => { (requestReply ?? captureReply())?.(text, false); };
      try {
        await runPreparation(compiled, 'selection', requestReply, { only: { projectId: plan.projectId, refIds } });
      } catch {
        // Nothing may stay pending after a press: an unexpected failure ends the window it opened and is said.
        if (newSetPendingRef.current !== null) { prepAbortRef.current?.abort(); endNewSetWindow(); }
        markPreparing(false);
        say(COPY.replyRepeatNotStarted);
        return null;
      }
      // Unmounted meanwhile: Ask is gone, so nothing is said and the hub is not opened.
      if (!liveRef.current) return null;
      if (reviewRevisionRef.current === revisionBefore) {
        // Ended before its photos showed. A newer request owns the window and speaks for itself; otherwise this one
        // was stopped (Stop, close, leaving the project), and a window an abort left open is ended here.
        const superseded = prepAbortRef.current !== null && !prepAbortRef.current.signal.aborted;
        if (!superseded) {
          if (newSetPendingRef.current !== null) endNewSetWindow();
          say(COPY.replyRepeatNotStarted);
        }
        return null;
      }
      const drafted = tilesRef.current.filter(tile => tile.projectId === plan.projectId && tile.projectRefId !== null && refIds.includes(tile.projectRefId));
      if (drafted.length === 0) { say(COPY.replyRepeatNoPhotos); return null; }
      if (!plan.needsConsent) openProjectHub({ section: 'projects', projectId: plan.projectId });
      return { count: drafted.length, needsConsent: plan.needsConsent };
    },
    [captureReply, endNewSetWindow, markPreparing, refuseWhileBusy, runPreparation],
  );

  /**
   * Stop ends every change in progress, a typed message included, and keeps the set on screen. Nothing is left
   * half-done: a photo the stopped message had not redrafted yet (its draft lacks words the log now gives it) and a
   * photo the set run had not prepared yet both show their error with Retry, never a draft that differs from its
   * words nor a spinner left running. The words stay on the log, so Retry drafts with them.
   */
  const stop = useCallback(() => {
    // Stop means one thing whether or not a new set is pending: every running change ends, the paid engine calls
    // included, and then the pending new set (if any) is cancelled. The old set's spend line, its one assignment and
    // its Retry context stay; only a new set's tiles replacing it tear those down.
    const pendingBinding = newSetPendingRef.current ? bindingBeforeNewSetRef.current : null;
    const turnRunning = followUpTurnRef.current !== null;
    beginSetLifecycleEvent('stop');
    stopEngineWork();
    // This also aborts the pending new set's preparation (it holds prepAbortRef while it reads).
    haltSetChanges(turnRunning);
    if (pendingBinding) {
      sessionProjectIdRef.current = pendingBinding.projectId;
      sessionStartedInProjectRef.current = pendingBinding.startedInProjectScope;
      repeatBesideDocRef.current = pendingBinding.besideDocId;
      const exists = useLibraryStore.getState().projects.some(item => item.id === pendingBinding.projectId && item.deletedAt === undefined);
      if (pendingBinding.projectId !== null && (currentTargetProjectId() !== pendingBinding.projectId || !exists)) retire();
    }
  }, [beginSetLifecycleEvent, currentTargetProjectId, haltSetChanges, retire, stopEngineWork]);

  const resumeEnginePhoto = async (
    tileId: string,
    reply: { readonly kind: 'answer'; readonly question: NonNullable<AskSetTileView['engineQuestion']>; readonly answer: string }
      | { readonly kind: 'whole-photo'; readonly question: NonNullable<AskSetTileView['engineWholePhotoQuestion']> },
  ) => {
    // An answer is a change like any other: refused while a new set is pending or another change runs (one
    // exception, as for Keep: the engine run that asked may still be dispatching other photos).
    if (refuseWhileBusy(true)) return;
    // One answer per photo at a time: a second click while the first is waiting or sending does nothing.
    if (engineRepliesWaitingRef.current.has(tileId) || engineRepliesInFlightRef.current.has(tileId)) return;
    const internal = internalMapRef.current.get(tileId);
    const controller = internal?.engineController;
    // The question belongs to the run that opened this task, not to whichever run started last.
    const signal = internal?.engineAbort?.signal;
    const engineEpoch = engineValidityEpochRef.current;
    if (!internal || !controller || !signal || signal.aborted) return;
    const requested = controller.getSnapshot();
    const question = requested.question;
    if (requested.phase !== 'needs-input' || !question || requested.intentRevision !== reply.question.intentRevision) return;
    const answer = reply.kind === 'answer' ? reply.answer.trim() : null;
    if (reply.kind === 'answer' ? question.canAuthorizeWholePhoto || question.text !== reply.question.text || !answer
      : !question.canAuthorizeWholePhoto || requested.taskId !== reply.question.taskId) return;
    setEngineRepliesRunning(count => count + 1);
    engineRepliesRunningRef.current += 1;
    // Until the answer is sent it only waits: Stop or a new set's lifecycle moment cancels it (endEngineTasks) and
    // keeps the task idle on its question. It is in flight only from the moment it is handed to the task.
    const waiting = new AbortController();
    const forwardAbort = () => waiting.abort();
    signal.addEventListener('abort', forwardAbort, { once: true });
    engineRepliesWaitingRef.current.set(tileId, waiting);
    let sending = false;
    let release: (() => void) | null = null;
    try {
      const { acquireGeneralImageActiveItemSlot } = await import('@/automationRuntime/generalImage/generalImageActiveItemSlots');
      release = await acquireGeneralImageActiveItemSlot(waiting.signal);
      if (!release || waiting.signal.aborted || !await internal.engineDispatchCurrent?.() || waiting.signal.aborted || newSetPendingRef.current
        || engineValidityEpochRef.current !== engineEpoch
        || internalMapRef.current.get(tileId) !== internal || internal.engineController !== controller) return;
      const latest = controller.getSnapshot();
      if (latest.phase !== 'needs-input' || latest.taskId !== requested.taskId || latest.intentRevision !== requested.intentRevision
        || latest.question?.text !== question.text || Boolean(latest.question.canAuthorizeWholePhoto) !== Boolean(question.canAuthorizeWholePhoto)) return;
      // The answer is a paid call on the set's assignment: the spend line follows it until the task settles.
      engineRepliesWaitingRef.current.delete(tileId);
      engineRepliesInFlightRef.current.add(tileId);
      sending = true;
      ensureEngineSpendPoll();
      if (answer !== null) await controller.answer(answer);
      else await controller.authorizeWholePhoto?.();
    } catch {
      if (!signal.aborted && (sending || !waiting.signal.aborted) && internalMapRef.current.get(tileId) === internal) {
        commitTiles(tiles => tiles.map(tile => tile.id === tileId ? { ...tile, note: COPY.engineBatchUnavailable } : tile));
      }
    } finally {
      release?.();
      signal.removeEventListener('abort', forwardAbort);
      if (engineRepliesWaitingRef.current.get(tileId) === waiting) engineRepliesWaitingRef.current.delete(tileId);
      if (sending) engineRepliesInFlightRef.current.delete(tileId);
      engineRepliesRunningRef.current -= 1;
      setEngineRepliesRunning(count => count - 1);
    }
  };

  const close = useCallback(() => {
    beginSetLifecycleEvent('close');
    engineValidityEpochRef.current += 1;
    enginePollFenceRef.current += 1;
    abortEngineRuns(engineAbortsRef.current);
    for (const controller of engineControllersRef.current) controller.dispose();
    engineControllersRef.current.clear();
    prepAbortRef.current?.abort();
    abortPrepRetries();
    keepAbortRef.current?.abort();
    fixAbortRef.current?.abort();
    keptRecordsRef.current.clear();
    reviewRevisionRef.current += 1;
    // The closed set leaves nothing behind, as retire does: no tile stays preparing, and Retry has nothing to run.
    prepContextRef.current = null;
    internalMapRef.current.clear();
    commitTiles([]);
    revokeAllUrls();
    markPreparing(false);
    setKeepingAll(false);
    setKeepProgress(null);
    setOpen(false);
    setInspection(null);
  }, [abortPrepRetries, beginSetLifecycleEvent, commitTiles, markPreparing, revokeAllUrls]);

  const observedScopeId = useEffectiveAskProjectScopeId();
  const observedDocId = useEditorStore(state => state.document?.id ?? null);
  const observedHubOpen = useEditorStore(state => state.hubOpen);
  const observedIsolated = useEditorStore(state => state.automationDocumentIsolationActive);
  const observedHubAskTransient = useAgentWorkspaceStore(state => state.hubAskTransientLeaseCount > 0);
  const observedHubProjectId = useLibraryStore(state => state.hubProjectId);
  const observedProjects = useLibraryStore(state => state.projects);
  useLayoutEffect(() => {
    const transient = transientLeaseDepthRef.current > 0 || observedIsolated || observedHubAskTransient;
    if (!transient) {
      stableLinkedProjectIdRef.current = observedDocId ? getProjectDocumentLink(observedDocId)?.projectId ?? null : null;
    }
    const boundProjectId = sessionProjectIdRef.current;
    const besideDocId = repeatBesideDocRef.current;
    if (boundProjectId !== null && !transient && besideDocId !== null && !observedHubOpen && observedDocId !== null
      && observedDocId !== besideDocId && getProjectDocumentLink(observedDocId)?.projectId !== boundProjectId) {
      retire();
    } else if (boundProjectId !== null) {
      const targetId = resolveLiveSetProjectId({
        hubOpen: transient ? true : observedHubOpen,
        hasOpenPhoto: !transient && observedDocId !== null,
        explicitProjectScopeId: observedScopeId,
        linkedProjectId: stableLinkedProjectIdRef.current,
        hubProjectId: observedHubProjectId,
        startedInProjectScope: sessionStartedInProjectRef.current,
      });
      const exists = observedProjects.some(item => item.id === boundProjectId && item.deletedAt === undefined);
      if (targetId !== boundProjectId || !exists) {
        retire();
      }
    } else if (scopeRef.current === 'tabs' && intent !== null && observedScopeId !== null) {
      retire();
    } else if (!open && intent === null && !transient) {
      const idleScope = resolveAskScope({
        hasOpenPhoto: observedDocId !== null,
        hubOpen: observedHubOpen,
        projectScopeId: observedScopeId,
        hubProjectId: observedHubProjectId,
      });
      if (scopeRef.current !== idleScope) {
        scopeRef.current = idleScope;
        setScope(idleScope);
      }
    }
  }, [intent, observedDocId, observedHubAskTransient, observedHubOpen, observedHubProjectId, observedIsolated, observedProjects, observedScopeId, open, retire]);

  const projectObj = useLibraryStore(state =>
    projectId ? state.projects.find(item => item.id === projectId) ?? null : null,
  );
  const multipleTabs = useDocumentTabsStore(
    state => state.tabs.filter(t => t.kind === 'document').length > 1,
  );
  useSyncExternalStore(subscribeProjectPhotoSelection, projectPhotoSelectionRevision, projectPhotoSelectionRevision);
  const hasSelection = Boolean(projectObj && projectPhotoSelection(projectObj.id).length > 0);

  let projectLook: AskSetProjectLookOffer | undefined;
  if (open && projectObj && scope !== 'tabs' && !preparing && !keepingAll && !tiles.some(tile => tile.busyAction !== null)) {
    const kept = tiles.filter(tile => tile.status === 'kept');
    const records = kept.map(tile => internalMapRef.current.get(tile.id));
    const settings = records[0]?.keptProjectLook;
    if (settings && records.every(record => record?.keptProjectLook && sameAskSetProjectLookSettings(settings, record.keptProjectLook))) {
      const originals = new Map<string, AskSetProjectLookSample>();
      for (const { internal } of keptRecordsRef.current.values()) {
        if (internal.projectId === projectObj.id && internal.originalProjectPhoto) {
          originals.set(internal.originalProjectPhoto.photo.id, internal.originalProjectPhoto);
        }
      }
      const candidates = askSetProjectLookCandidates(projectObj, originals);
      const samples = askSetProjectLookSamples(projectObj, originals);
      const revision = reviewRevisionRef.current;
      const preparation = prepAbortRef.current;
      if (samples.length === 3) projectLook = {
        project: projectObj, settings, samples, candidates,
        isCurrent: () => {
          const liveProject = useLibraryStore.getState().projects.find(project => project.id === projectObj.id);
          return liveProject?.createdAt === projectObj.createdAt && liveProject.updatedAt === projectObj.updatedAt
            && liveProject.deletedAt === undefined && currentTargetProjectId() === projectObj.id
            && revision === reviewRevisionRef.current && preparation === prepAbortRef.current
            && kept.every((tile, i) => internalMapRef.current.get(tile.id) === records[i] && Boolean(records[i]?.keptProjectLook))
            && !tilesRef.current.some(tile => tile.busyAction !== null);
        },
      };
    }
  }

  // A project set whose grid is on screen paints its drafts there (askSetGridResults) instead of in Ask's review:
  // `view.onGrid` hides the review, so the panel keeps the thread and the composer in place, while `view.open` stays
  // true so Ask's words still reach the set. The image engine, a product
  // to point at and the 100% view still need the review. `gridHold` keeps a new set off the grid for one commit, so
  // the deferred host, which marked it live and off the grid when the request started, hears the change.
  const gridBridge = useSyncExternalStore(subscribeAskSetGrid, askSetGridSnapshot, askSetGridSnapshot);
  const onGrid = open && !gridHold && scope !== 'tabs' && intent !== null && askSetGridHosted(projectId, gridBridge)
    && !askSetNeedsPanel({ tiles, inspection, engineRunning: engineRunning || engineRepliesRunning > 0, engineStarted });
  useLayoutEffect(() => { if (gridHold && open) setGridHold(false); }, [gridHold, open]);
  const gridLabel = intent?.summaryLabel ?? '';
  const publication = useMemo<AskSetGridPublication | null>(() => onGrid && projectId ? {
    projectId, label: gridLabel, tiles, preparing, preparedCount, keepingAll, keepProgress,
    onToggle: toggleChecked, onKeepAll: () => { void keepAll(); }, onDiscard: close, onStop: stop,
  } : null, [onGrid, projectId, gridLabel, tiles, preparing, preparedCount, keepingAll, keepProgress, toggleChecked, keepAll, close, stop]);
  const publishedRef = useRef<AskSetGridPublication | null>(null);
  useLayoutEffect(() => {
    if (publication) publishAskSetGrid(publication);
    else if (publishedRef.current && askSetGridSnapshot().publication === publishedRef.current) publishAskSetGrid(null);
    publishedRef.current = publication;
  }, [publication]);
  useEffect(() => () => {
    if (publishedRef.current && askSetGridSnapshot().publication === publishedRef.current) publishAskSetGrid(null);
  }, []);

  const view: AskSetSessionView = {
    open,
    onGrid,
    intent,
    scope,
    projectId,
    projectName: projectObj?.name ?? null,
    hasProject: Boolean(projectObj && projectObj.documents.length > 0),
    hasSelection,
    hasMultipleTabs: multipleTabs,
    fidelity,
    preparing,
    preparedCount,
    storageNotice,
    keepingAll,
    keepProgress,
    firstPreviewMs,
    allPreviewsMs,
    toneReviewLine: askSetToneSummary(tiles),
    tiles,
    inspection,
    engineRunning: engineRunning || engineRepliesRunning > 0,
    engineStarted,
    ...(projectLook ? { projectLook } : {}),
    engineSpend,
    engineSpendUnavailable,
  };

  return {
    view,
    startSetDraft: startSetDraftHeld,
    startEngine,
    markEnginePreviewPresented: (tileId: string, url: string, candidateId: string) => {
      const internal = internalMapRef.current.get(tileId);
      const tile = tilesRef.current.find(item => item.id === tileId);
      const task = internal?.engineController?.getSnapshot();
      if (!internal || !task || !tile || tile.afterUrl !== url || tile.enginePreviewCandidateId !== candidateId
        || task.selectedCandidateId !== candidateId) return;
      const candidate = task.candidates.find(item => item.id === candidateId);
      if (!candidate || candidate.pixels.rgbaBase64 !== internal.enginePreviewPixels) return;
      internal.enginePresentedCandidateId = candidate.id;
      internal.enginePresentedPixels = candidate.pixels.rgbaBase64;
      internal.refreshEngineTile?.();
    },
    authorizeEngineWholePhoto: (tileId: string, question: NonNullable<AskSetTileView['engineWholePhotoQuestion']>) =>
      resumeEnginePhoto(tileId, { kind: 'whole-photo', question }),
    answerEngineQuestion: (tileId: string, question: NonNullable<AskSetTileView['engineQuestion']>, answer: string) =>
      resumeEnginePhoto(tileId, { kind: 'answer', question, answer }),
    handleFollowUp,
    keepTile,
    keepAll,
    undoTile,
    toggleChecked,
    toggleSkipTile,
    retryTile,
    sendTileToEngine,
    inspectTile100,
    fixTileAtPoint,
    closeInspection: () => setInspection(null),
    changeScope,
    repeatKeptFix,
    setFidelity,
    stop,
    close,
    retire,
  };
}
