import type { SubjectBackgroundCapabilityV1 } from './regions/subjectBackgroundCapability';
import type { CreativeAssignmentLayerProgramV1 } from './assignmentProgram';
import type { Document } from '@/model/Document';
import type { CreativeAssignmentHostEventV1, CreativeAssignmentInputV1 } from './assignmentEvents';
import type { CreativeAssignmentViewV1 } from './assignmentView';
import type {
  CreativeAssignmentAllowanceV1, CreativeAssignmentAttemptV1, CreativeAssignmentBriefV1,
  CreativeAssignmentDraftV1, CreativeAssignmentEvaluationV1, CreativeAssignmentEvidenceV1,
  CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1, CreativeAssignmentRefusalV1, CreativeAssignmentRefusedV1,
  CreativeAssignmentRegionV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1, CreativeAssignmentInputContextV1, ProjectContextMaterialV1,
} from './assignmentTypes';

/**
 * The one native shape the private host may build. The W1 `raster-carrier-v1` strategy — a copied
 * full-resolution raster carrier per reviewed area — was retired once the masked row became the
 * process-wide strategy (R90): no producer selected it any more, so its branches were dormant code
 * that nothing could reach or re-prove. A single member is deliberate, not an oversight: it makes
 * re-introducing a second native shape a compile error until a registry row and its receipts exist.
 */
export type CreativeAssignmentNativeStrategyV1 = 'masked-adjustment-v1';
export interface CreativeAssignmentNativeEffectIdV1 { readonly instanceId: string; readonly effectId: string }
/** Native IDs are allocated locally. The strategy cannot be inferred from field presence,
 * and admitting a strategy requires the compiler and private native capability checks. */
export type CreativeAssignmentNativeIdsV1 = Readonly<{
  /** Source raster identity; does not by itself claim ownership of user raster metadata. */
  baseLayerId: string;
  /** Qualified whole-photo backdrop backend's locally allocated global adjustment ID. */
  adjustmentLayerId: string | null;
  globalEffects: readonly CreativeAssignmentNativeEffectIdV1[];
  strategy: CreativeAssignmentNativeStrategyV1;
  /** Ordered local stacks; each mask is applied once after its entire stack. */
  regionAdjustments: readonly Readonly<{ regionId: string; layerId: string; effects: readonly CreativeAssignmentNativeEffectIdV1[] }>[];
  /** Ordered local compounds create a backdrop layer for each consecutive run of steps. */
  orderedAdjustments?: readonly Readonly<{ regionId: string | null; layerId: string; effects: readonly CreativeAssignmentNativeEffectIdV1[] }>[];
  /** Optional last opaque frozen-reference raster, separately proven by the native owner. */
  protectionLayerId: string | null;
}>;
/** Finite private resource requests. No pixels, resource handles or arbitrary role documents. */
export type CreativeAssignmentResourcePlanEntryV1 =
  | Readonly<{ kind: 'mask-only'; targetLayerId: string; regionId: string }>
  | Readonly<{ kind: 'frozen-reference'; targetLayerId: string; regionId: string; referenceBranchId: string; referenceFrameId: string; referenceGraphDigest: string }>;
export interface CreativeAssignmentProofStageV1 { readonly regionId: string; readonly adjustmentLayerId: string }
export interface CreativeAssignmentCompileInputV1 {
  readonly subjectBackgroundCapability?: SubjectBackgroundCapabilityV1;
  readonly attemptOrigin?: CreativeAssignmentAttemptV1['origin'];
  readonly documentUnitInstanceIds?: readonly string[];
  readonly sourceDocument: Document;
  readonly anchorDocument: Document;
  readonly graph: CreativeAssignmentGraphV1;
  readonly ownedIds: CreativeAssignmentNativeIdsV1;
  readonly regions: readonly CreativeAssignmentRegionV1[];
}
export interface CreativeAssignmentCompiledV1 {
  readonly code: 'compiled';
  readonly strategy: CreativeAssignmentNativeStrategyV1;
  readonly program?: CreativeAssignmentLayerProgramV1;
  readonly document: Document;
  readonly resourcePlan: readonly CreativeAssignmentResourcePlanEntryV1[];
  /** Ordered stages are derived from this exact compiled graph. CP02 derives prefix and
   * unmasked-stage proof views itself; callers cannot supply arbitrary proof documents. */
  readonly proofStages: readonly CreativeAssignmentProofStageV1[];
  readonly affectedLayerIds: readonly string[];
  readonly affectedEffectIds: readonly string[];
  readonly nativeNodeCount: number;
  readonly proofRequirements: readonly ('whole-photo-exact' | 'preserve-complement' | 'protected-reference')[];
}
/** Trusted pure local compiler only; neither Document input is provider-supplied. */
export interface CreativeAssignmentCompilerPortV1 {
  compile(input: CreativeAssignmentCompileInputV1): CreativeAssignmentCompiledV1 | CreativeAssignmentRefusedV1;
  matchesPreparedGraph(preview: CreativeAssignmentCompiledV1, committed: CreativeAssignmentCompiledV1,
    remap: Readonly<{ from: CreativeAssignmentNativeIdsV1; to: CreativeAssignmentNativeIdsV1 }>): boolean;
}
export type CreativeAssignmentNativeResultV1 = Readonly<{
  code: 'draft-ready';
  draft: CreativeAssignmentDraftV1;
  frame: CreativeAssignmentFrameV1;
  evidence: readonly CreativeAssignmentEvidenceV1[];
}> | CreativeAssignmentRefusedV1;
/** Implementations retain private live tickets. Cloned returned data never revives them. */
export interface CreativeAssignmentNativePortV1 {
  prepare(attempt: CreativeAssignmentAttemptV1, draft: CreativeAssignmentDraftV1, signal: AbortSignal): Promise<CreativeAssignmentNativeResultV1>;
  show(attempt: CreativeAssignmentAttemptV1, branchId: string, signal: AbortSignal): Promise<CreativeAssignmentNativeResultV1>;
  /** Restore the live view without destroying retained draft tickets. */
  dismissPreview(): void;
  release(attempt: CreativeAssignmentAttemptV1): void;
  isCurrent(attempt: CreativeAssignmentAttemptV1): boolean;
}
export interface CreativeAssignmentStageRequestV1 {
  readonly subjectBackgroundCapability?: SubjectBackgroundCapabilityV1;
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly brief: CreativeAssignmentBriefV1;
  readonly graph: CreativeAssignmentGraphV1;
  readonly currentDraft: CreativeAssignmentDraftV1 | null;
  readonly scope: CreativeAssignmentScopeV1;
  /** Snapshot captured with the accepted intent; omission is the legacy no-context path. */
  readonly contextMaterial?: ProjectContextMaterialV1 | null;
}
export interface CreativeAssignmentStagePortsV1 {
  /** View-only native lookup; absent means retained alternatives are unqualified. Return the
   * actual displayed frame, which may differ from the caller's retained frame description. */
  showRetained?(request: CreativeAssignmentStageRequestV1 & Readonly<{ draft: CreativeAssignmentDraftV1; frame: CreativeAssignmentFrameV1 }>, signal: AbortSignal): Promise<CreativeAssignmentNativeResultV1>;
  observe(request: CreativeAssignmentStageRequestV1, signal: AbortSignal): Promise<Readonly<{ code: 'observed'; source: CreativeAssignmentSourceV1 }> | CreativeAssignmentRefusedV1>;
  interpret(request: CreativeAssignmentStageRequestV1 & Readonly<{ text: string }>, signal: AbortSignal): Promise<Readonly<{ code: 'interpreted'; brief: CreativeAssignmentBriefV1; graph: CreativeAssignmentGraphV1 }> | CreativeAssignmentRefusedV1>;
  propose(request: CreativeAssignmentStageRequestV1, signal: AbortSignal): Promise<Readonly<{ code: 'proposed'; drafts: readonly CreativeAssignmentDraftV1[] }> | CreativeAssignmentRefusedV1>;
  render(request: CreativeAssignmentStageRequestV1 & Readonly<{ draft: CreativeAssignmentDraftV1 }>, signal: AbortSignal): Promise<CreativeAssignmentNativeResultV1>;
  evaluate(request: CreativeAssignmentStageRequestV1 & Readonly<{ draft: CreativeAssignmentDraftV1; frame: CreativeAssignmentFrameV1; evidence: readonly CreativeAssignmentEvidenceV1[] }>, signal: AbortSignal): Promise<Readonly<{ code: 'evaluated'; evaluation: CreativeAssignmentEvaluationV1 }> | CreativeAssignmentRefusedV1>;
  /** Restore the live view without destroying retained draft tickets. */
  dismissPreview(): void;
  release(attempt: CreativeAssignmentAttemptV1): void;
}
export interface CreativeAssignmentCoveragePortV1 {
  getSnapshot(): CreativeAssignmentAllowanceV1;
  /** Non-spending scheduler preflight. Exact request dispatch admission stays private to CP07. */
  admit(attempt: CreativeAssignmentAttemptV1, stage: 'interpret' | 'propose' | 'evaluate'): Readonly<{ code: 'admitted' }> | CreativeAssignmentRefusedV1;
  /** Stop revokes live handles; the consumed ledger and reviewed agreement survive. */
  revoke(): void;
  /** Revalidate current coverage without replenishing its allowance. */
  continue(source: CreativeAssignmentSourceV1): Readonly<{ code: 'covered' }> | CreativeAssignmentRefusedV1;
}
export type CreativeAssignmentDispatchResultV1 = Readonly<{ code: 'accepted' | 'queued' }> | CreativeAssignmentRefusedV1;
export interface CreativeAssignmentReviewedRegionsV1 {
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly viewRevision: number;
  readonly source: CreativeAssignmentSourceV1 | null;
  readonly context: CreativeAssignmentInputContextV1 | null;
  readonly scope: CreativeAssignmentScopeV1;
  readonly regions: readonly CreativeAssignmentRegionV1[];
}
export interface CreativeAssignmentClientV1 {
  getView(): CreativeAssignmentViewV1;
  /** Detached current-graph metadata, including acceptance before the next draft exists. */
  getReviewedRegions(): CreativeAssignmentReviewedRegionsV1 | null;
  subscribe(listener: () => void): () => void;
  dispatch(input: CreativeAssignmentInputV1): CreativeAssignmentDispatchResultV1;
}
/** Why a synchronous context installation was refused. `invalid-input` is unparseable or
 * manifest-mismatched material, `cancelled` a disposed controller, `busy` an in-flight publication
 * attempt whose material is *not* deferred, and `stale-context` a receipt superseded before it
 * returned — including by a synchronous subscriber re-entering during the same notification. */
export type CreativeAssignmentContextInstallationRefusalV1 =
  Extract<CreativeAssignmentRefusalV1, 'invalid-input' | 'cancelled' | 'busy' | 'stale-context'>;
/** Explicit acknowledgment of a context installation. Only `installed` and `unchanged` are actual
 * outcomes: `unchanged` means the canonical selection was byte-equal and no view was produced, so a
 * host keeps its original private ticket. A host must never infer either from a generic view change. */
export type CreativeAssignmentContextInstallationResultV1 =
  | Readonly<{ code: 'installed' }>
  | Readonly<{ code: 'unchanged' }>
  | Readonly<{ code: 'refused'; reason: CreativeAssignmentContextInstallationRefusalV1 }>;

export interface CreativeAssignmentRestorableStepV1<Snapshot = CreativeAssignmentGraphV1> {
  readonly basis: Readonly<{
    readonly before: Snapshot;
    readonly after: Snapshot;
    readonly wordings: readonly string[];
  }>;
  readonly before: Snapshot;
  readonly reference: Snapshot;
  readonly after: Snapshot;
  readonly percent: number;
  readonly text: string;
  /** The request only took changes back, so it is no look to turn down. */
  readonly takesBack?: boolean;
}

export interface CreativeAssignmentRestorableKeepV1 {
  readonly width: number;
  readonly height: number;
  readonly graph: CreativeAssignmentGraphV1;
  readonly steps: readonly CreativeAssignmentRestorableStepV1[];
  readonly clauses: readonly CreativeAssignmentBriefV1['clauses'][number][];
  readonly originalText: string;
  readonly text: string;
}

export interface CreativeAssignmentControllerV1 {
  readonly client: CreativeAssignmentClientV1;
  /** Host composition reports facts. This channel is not passed to regular UI. */
  readonly host: Readonly<{
    notify(event: CreativeAssignmentHostEventV1): void;
    /** Optional acknowledging alternative to `notify` for `context-installed`. Absent on hosts that
     * predate the acknowledgment contract; those keep the fire-and-forget `notify` path. */
    installContext?(event: Extract<CreativeAssignmentHostEventV1, { type: 'context-installed' }>): CreativeAssignmentContextInstallationResultV1;
    /** Repositions an unkept whole-photo crop draft on the canvas without recording a chat message. */
    repositionCrop?(crop: Extract<CreativeAssignmentOperationValueV1, { kind: 'crop' }>): boolean;
    /**
     * The graph these words would leave the open draft with, read on this device. It draws, sends, records and changes
     * nothing. Null while Ask is busy, without an open draft, or when the words would not be read on the device.
     */
    previewLocalWords?(text: string): CreativeAssignmentGraphV1 | null;
    /** Whether these words ("undo that", "go back") refer to the newest Keep rather than to a draft step. */
    refersToKeep?(text: string): boolean;
    /** Immutable graph and draft steps captured by an unedited-baseline Keep so a tab switch can retain them with its Undo receipt. */
    peekRestorableKeep?(): CreativeAssignmentRestorableKeepV1 | null;
    /**
     * After the host has undone the newest Keep and admitted the restored photo, puts `snapshot` (taken from
     * `peekRestorableKeep` at that Keep) back as an unkept draft. False, changing nothing, when it is null or
     * cannot be drafted exactly on the restored photo.
     */
    restoreUndoneKeep?(snapshot: CreativeAssignmentRestorableKeepV1 | null): boolean;
    /**
     * Gives the interpreter what an earlier visit kept on this photo, read afresh for each request so it
     * reflects the photo as it is then. Null forgets it.
     */
    rememberEarlierKeep?(read: (() => import('./intentCompiler').CreativeAssignmentEarlierKeepV1 | null) | null): void;
    dispose(): void;
  }>;
}

/** Private host composition only; neither copied frames nor region descriptions grant adoption. */
export interface CreativeAssignmentRegionAdoptionPortV1 {
  isFrameCurrent(frame: CreativeAssignmentFrameV1): boolean;
  adoptRegion(input: Readonly<{ region: CreativeAssignmentRegionV1; alpha8: Uint8Array; frame: CreativeAssignmentFrameV1 }>, signal: AbortSignal): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1 }> | CreativeAssignmentRefusedV1>;
  releaseRegion(region: CreativeAssignmentRegionV1): void;
}
