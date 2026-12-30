import type { FirstThreePhoto } from '@/lib/automation/agent/creativePartner/chooseFirstThree';
import type { SetCropPlacement } from '@/lib/automation/agent/creativePartner/setPhotoGeometry';
import type { AskSetTileAnalyzeOutput } from '@/ui/canvas/agent/partner/askSetWorkerOps';
import type { AskSetReplyHandler } from './askSetReplies';
import type { AskSetHeldFix } from './askSetHeldFix';
import type { AskSetEngineSpend } from './askSetEngineAllowance';
import type { AskSetInspectionRegion } from './askSetInspectionRegions';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { ReferenceLookProfile } from '@/lib/automation/agent/creativePartner/referenceLookDerivation';
import type { AskSetCompiledIntent } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import type { AskSetProjectRevertReceipt } from './askSetProjectRevert';
import type { LibraryDocumentRef, LibraryProject, SnapshotFidelity } from '@/lib/library/types';
import type { ImageToneAdjustment, ProductToneSample, ToneTarget } from '@/lib/marketplace/toneMatch';
import type { Document } from '@/model/Document';
import type { DocumentMutationOptions } from '@/state/editorStore';
import type { Command } from '@/state/history';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { AskSetWorkingCutoutSeed } from '@/ui/canvas/agent/partner/askSetFullSizeKeep';
import type { GeneralImageAsset, GeneralImagePixels, GeneralImagePublication, GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import type { AskSetProjectLookOffer, AskSetProjectLookSample, AskSetProjectLookSettings } from './askSetToProjectLook';
import type { AskActiveScope } from './askSetProjectScope';
export type AskSetResolvedScope = 'project' | 'selection' | 'tabs';

/** A request tried on the first photo it covers. The whole set it stands for was resolved then and does not move with the grid's selection. */
export interface AskSetSample {
  /** Null for the open photos; `refIds` are then their tabs. */
  readonly projectId: string | null;
  readonly scope: AskSetResolvedScope;
  /** The three a large set is shown on first; without it the sample is the first of `refIds`. */
  readonly three?: readonly FirstThreePhoto[];
  /** Every photo the request covers, the sample first unless `three` names it. */
  readonly refIds: readonly string[];
  readonly intent: AskSetCompiledIntent;
  /** The request's own reply line: finishing the sample is the same turn, so its result replaces the sample's words. */
  readonly reply: AskSetReplyHandler;
  /** How many photos the reply last said the request covers; absent until the sample is drafted and said so. */
  readonly saidTotal?: number;
}

/** The sample as Ask's scope line shows it. */
export interface AskSetSampleView {
  readonly name: string;
  readonly total: number;
  /** The sample shows a result the rest can follow; false while it drafts, when it failed, and while it is left out. */
  readonly ready: boolean;
  /** The person picked the product by hand and has not kept it: drafting the set again would lose the pick. */
  readonly keepFirst: boolean;
  /** Set where three were chosen and the review asks whether to go on. */
  readonly three?: { readonly photos: readonly FirstThreePhoto[]; readonly rest: number };
}

export type AskSetTileStatus = 'preparing' | 'ready' | 'needs-engine' | 'kept' | 'undone' | 'error';

export interface AskSetUndoReceipt {
  readonly tabUndo?: {
    readonly tabId: string;
    /** The History command the Keep added; Undo refuses once another command sits above it. */
    readonly command: Command | null;
  };
  readonly projectRestore?: AskSetProjectRevertReceipt;
}

export type AskSetSubjectReview = 'choose-product' | 'check-edges' | 'scene-photo';

/** An engine draft whose task has finished a round: what the person judges it by, and what a correction of it builds on. */
export interface AskSetEngineResult {
  /** Which finished draft of its task this is, from 1. A round that ended on the same picture leaves the number as it was. */
  readonly draft: number;
  /** The words this draft was made with: the ones the photo was sent with, then every correction its task held by then. */
  readonly words: string;
  /** Every word of the person's its task holds now: more than `words` after a round that gave nothing new. */
  readonly told: string;
  /** Its task also holds the person's answer to a question it asked. */
  readonly answered?: boolean;
  /** Null when the engine passed it as ready. Otherwise the engine's own note on what to check, '' when it left none a person can use. */
  readonly toCheck: string | null;
  /** Until when (epoch ms) its open task takes a correction; null once that task is over and only sending the photo again changes it. */
  readonly correctUntil: number | null;
  /** The tasks this photo's cost is recorded under, and the rounds they made. */
  readonly taskIds: readonly string[];
  readonly rounds: number;
}

/**
 * What ended a press before anything it was for had gone: Stop, another set in this one's place ('replaced'), or a
 * connection, limit or allowance ('limit') other than the one it was given for.
 */
export type AskSetPressEnd = 'stopped' | 'replaced' | 'limit';

/**
 * 'closed': the photo's task takes no more corrections, so nothing left. 'changed': the photo is not the version Before
 * showed, so nothing left and Before shows it now. 'not-sent': nothing left, and it can be tried again. A press that
 * ended sent nothing either.
 */
export type AskSetCorrectionOutcome = 'sent' | 'closed' | 'changed' | 'not-sent' | AskSetPressEnd;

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
  /** Why the cutout check doubts this photo, in its own word (`askSetGridResults` puts it plainly); null or absent when it does not. */
  readonly doubtReason?: string | null;
  readonly productChosen?: boolean;
  readonly noChange?: boolean;
  /** Where the draft's crop sits, for the tile's caption; none on a draft without a crop. */
  readonly cropPlacement?: SetCropPlacement | null;
  /** A straighten found no line in this photo, so it has no draft. */
  readonly noLine?: boolean;
  readonly toneOutcome?: { readonly matched: boolean; readonly noPeers: boolean; readonly matchedGroup: string | null };
  /** A click can redo this draft's cutout: a plain backdrop and no person or pet. */
  readonly pointRepairable?: boolean;
  readonly warmthScore: number;
  readonly brightnessScore: number;
  readonly colorRangeFractions?: readonly number[];
  readonly note: string;
  /** Why Keep left this photo unkept; shown on the grid tile and in Keep's reply. */
  readonly keepNote?: string;
  readonly busyAction: 'keeping' | 'undoing' | 'fixing' | null;
  readonly canUndo: boolean;
  readonly smallerVersionAvailable?: boolean;
  readonly engineWholePhotoQuestion?: Readonly<{ taskId: string; intentRevision: number }>;
  readonly engineQuestion?: {
    readonly text: string;
    readonly intentRevision: number;
    readonly options?: readonly string[];
    readonly detail?: string;
  };
  readonly engineDraft?: boolean;
  readonly enginePreviewCandidateId?: string;
  /** The engine stopped on this photo; the tile offers Retry. */
  readonly engineRetry?: boolean;
  /** This device could not prepare the photo; the tile offers Retry, which prepares it again on device. */
  readonly prepRetry?: boolean;
  /** An engine task is open on this photo (drafting or asking); a new run leaves it alone. */
  readonly engineTaskOpen?: boolean;
  /** Absent without an engine draft, and until the task that makes it finishes its first round. */
  readonly engineResult?: AskSetEngineResult;
  /** The person's correction is out on this draft's task; the draft shown is still the one from before it. */
  readonly engineCorrecting?: boolean;
  /** Before was drawn again because the photo may have changed since it was last sent: a draft beside it was made from that version. */
  readonly enginePhotoChanged?: boolean;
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
  /**
   * The tile's draft preview (`AskSetTileView.afterUrl`) this view was opened against. Keep from the 100% view is
   * offered only while the tile still shows that draft: a redraft or a new engine candidate presented under the open
   * view would otherwise let Keep store a result other than the one on screen.
   */
  readonly draftUrl?: string | null;
}

export interface AskSetSessionView {
  /** Another number for every set. A project photo is the same tile in each set it is in, so what is held for a photo is held for one of these. */
  readonly setKey?: number;
  /** A set is live. Routing reads this: while it is true, Ask's words are the set's follow-ups, never a new set. */
  readonly open: boolean;
  /**
   * The live set paints on the project grid, so only Ask's in-panel review hides; `open` stays true. Absent means false.
   * Do not fold this back into `open`: a set "closed" for the panel lets follow-up words start a new set over it.
   */
  readonly onGrid?: boolean;
  /**
   * The review is not drawn: no set is bound, or the scope watcher (useAskSetScope) retires this set in this commit.
   * Absent means in scope. The runtime hides on it and decides nothing about scope itself.
   */
  readonly outOfScope?: boolean;
  /**
   * Every draft of this set was kept and no work remains: Undo All still stands on the project page, but opening a
   * single photo retires the set and any new wish starts fresh.
   */
  readonly settled?: boolean;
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
  readonly undoingAll?: boolean;
  readonly undoProgress?: { readonly done: number; readonly total: number } | null;
  readonly undoAllCount?: number;
  readonly firstPreviewMs: number | null;
  readonly allPreviewsMs: number | null;
  readonly toneReviewLine?: string | null;
  readonly tiles: readonly AskSetTileView[];
  readonly inspection: AskSetInspectionView | null;
  readonly engineRunning?: boolean;
  readonly engineSpend?: AskSetEngineSpend | null;
  readonly engineSpendUnavailable?: boolean;
  readonly engineStarted?: boolean;
  readonly projectLook?: AskSetProjectLookOffer;
  /** Set only while the live set is a sample of a larger one. */
  readonly sample?: AskSetSampleView;
}

/** A set photo's live source, as `resolveLiveTileSource` reads it. */
export type AskSetTileSource =
  | { readonly kind: 'document'; readonly stamp: string; readonly doc: Document }
  | { readonly kind: 'snapshot'; readonly stamp: string; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly tileDocumentId: string }
  | { readonly kind: 'handle'; readonly stamp: string; readonly project: LibraryProject; readonly ref: LibraryDocumentRef; readonly file: File; readonly byteHash: string | null };

export interface AskSetEngineRepublish {
  readonly available: () => boolean;
  /** Points the Keep at the photo as its Undo left it, or ends it when that is not the source the result was made from. */
  readonly refreshSource: (source: AskSetTileSource) => Promise<void>;
  readonly publish: (signal: AbortSignal) => Promise<GeneralImagePublication>;
}

export interface InternalTileData {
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
  /** The photo's full size, which a set crop is written in; the working copy's own size when it is not known. */
  sourceSize?: { readonly width: number; readonly height: number };
  /** What a crop or straighten reads from the photo; measured only for a set that asks for one. */
  geometry?: AskSetTileAnalyzeOutput['geometry'];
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
  /** The photo read for this draft is the version its measured correction (`intent.photoOperations`) was measured from. */
  measuredCurrent?: boolean;
  undoReceipt: AskSetUndoReceipt | null;
  /** The "fixed with Ask" record this photo's Keep wrote (it was held by a run), with the record it replaced; its Undo puts that back. */
  heldFix?: AskSetHeldFix;
  originalProjectPhoto?: AskSetProjectLookSample;
  keptProjectLook?: AskSetProjectLookSettings;
  /**
   * The person's own Keep All choice for this photo, set only by their click on its box (toggleChecked). `false` means
   * they unticked it: no other path (Retry, the set's settle pass, Undo, a follow-up, a point fix, the engine) may tick
   * it again; commitTiles holds every tile to it. Only a fresh set (new internals) clears it.
   */
  personChecked?: boolean;
  engineController?: GeneralImageTaskController;
  /** The engine tasks this photo was last sent as, and their allowance. Kept when Stop ends them; the person's Try Again clears it. */
  engineSent?: { readonly assignmentId: string; readonly taskIds: Set<string> };
  /** One of those calls may be charged and got no clear answer (askSetEngineOutcomes.ts). */
  engineOutcomeUnknown?: boolean;
  /** The words this photo is sent with when they are not the set's: a group's edited words, or its own corrected ones. */
  engineWords?: string;
  /** Every word of the person's its open task holds: the ones it was sent with, then each correction it took. */
  engineTold?: string;
  /** That task also holds the person's answer to its question. */
  engineAnswered?: boolean;
  /** The version of the photo Before shows (`AskSetTileSource.stamp`); undefined until Before is a picture of what was sent. */
  engineBeforeStamp?: string;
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
  /** The open task's way to publish its kept result again; Undo moves it to `engineKept`. */
  engineRepublish?: AskSetEngineRepublish;
  /**
   * An undone engine Keep whose result can be kept again from the pixels already received. Its task is disposed, so
   * nothing here can reach the engine; it stays through the next Keep, whose own Undo offers it once more.
   */
  engineKept?: Readonly<{ pixels: GeneralImagePixels; source: GeneralImageAsset | null; republish: AskSetEngineRepublish }>;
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
  /** The Keep All action id that kept this photo; absent for a single-photo Keep. */
  keepAllActionId?: string;
  defaultNote: string;
}

export interface AskSetPrepTarget {
  readonly id: string;
  readonly name: string;
  readonly projectId: string | null;
  readonly projectRefId: string | null;
  readonly tabId: string | null;
  readonly initialThumb: string | null;
}

/** The set's tone samples keyed by photo id, in the order the run reached the photos. */
export type AskSetTonePool = Map<string, ProductToneSample>;

/** What a set run loads before its first photo: the cutout runtime, the tone planner and the reference look. */
export interface AskSetPrepInputs {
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
export interface AskSetPrepContext {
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
export type AskSetPrepOutcome = 'aborted' | 'dropped' | 'set-aside' | 'choose' | 'drafted' | 'failed';

/** The set's settled judgement for one generation (setJudgementRef). */
export interface AskSetSettledJudgement {
  readonly generation: number;
  /** The sharpness median the set's blur check is judged on; null until a photo could be measured. */
  readonly median: number | null;
  /** The whole-set tone target (final plan): a Retry is matched to it, not to a new median. */
  readonly toneTarget: ToneTarget | null;
  /** The tone target is final: every reached sibling was rendered with it, so every Retry is matched to it. */
  readonly toneSettled: boolean;
}

/** What bringing skipped photos back into the set did, by ordinal. */
export interface AskSetUnskipResult {
  /** Back in the set, as a draft, a product choice or an error with Retry. */
  readonly included: readonly number[];
  /** Back in the paid engine queue: the bar offers Run again. */
  readonly requeued: readonly number[];
  /** Left as they are: kept (or keeping, undoing), or queued while a run dispatches or their task is open. */
  readonly held: readonly number[];
  /** Waiting for the image engine and skipped: words never put them back in the paid queue. */
  readonly engineSkipped: readonly number[];
}

export interface PreservedKeptRecord {
  readonly internal: InternalTileData;
  readonly view: AskSetTileView;
}

export type SubjectCutoutModule = typeof import('@/ui/projects/marketplace-batch-lazy/subjectCutout');
export type WorkingPixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };

/** What a click cut's face check reads: the faces the cut found, its own cut-out and the selfie model's person matte. */
export type ClickFaceEvidence = {
  readonly faces: readonly FaceConfidenceGridV1[];
  readonly clicked: Uint8Array | null;
  readonly personMatte: Uint8Array | null;
};

export type AskSetReplanTileData = Pick<
  InternalTileData,
  | 'workingWidth'
  | 'workingHeight'
  | 'workingRgba'
  | 'sourceSize'
  | 'geometry'
  | 'statsSample'
  | 'statistics'
  | 'cutout'
  | 'toneAdjustment'
  | 'operations'
  | 'undoDraftStack'
  | 'steerWords'
> & Partial<Pick<InternalTileData, 'projectRefId' | 'measuredCurrent'>>;
