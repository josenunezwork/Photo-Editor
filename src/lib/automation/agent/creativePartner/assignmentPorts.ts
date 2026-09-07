import type { Document } from '@/model/Document';
import type { CreativeAssignmentHostEventV1, CreativeAssignmentInputV1 } from './assignmentEvents';
import type { CreativeAssignmentViewV1 } from './assignmentView';
import type {
  CreativeAssignmentAllowanceV1, CreativeAssignmentAttemptV1, CreativeAssignmentBriefV1,
  CreativeAssignmentDraftV1, CreativeAssignmentEvaluationV1, CreativeAssignmentEvidenceV1,
  CreativeAssignmentFrameV1, CreativeAssignmentGraphV1, CreativeAssignmentRefusedV1,
  CreativeAssignmentRegionV1, CreativeAssignmentScopeV1, CreativeAssignmentSourceV1,
} from './assignmentTypes';

/** Native IDs are allocated locally, separately from stable semantic instance IDs. */
export interface CreativeAssignmentNativeIdsV1 {
  /** Source raster identity; does not by itself claim ownership of user raster metadata. */
  readonly baseLayerId: string;
  /** S0/S1/S2 null; qualified S3 whole-photo backend requires a locally allocated ID. */
  readonly adjustmentLayerId: string | null;
  readonly globalEffects: readonly Readonly<{ instanceId: string; effectId: string }>[];
  readonly regionCarriers: readonly Readonly<{
    regionId: string;
    layerId: string;
    inheritedEffects: readonly Readonly<{ instanceId: string; effectId: string }>[];
    localEffects: readonly Readonly<{ instanceId: string; effectId: string }>[];
  }>[];
}
export interface CreativeAssignmentCompileInputV1 {
  readonly sourceDocument: Document;
  readonly anchorDocument: Document;
  readonly graph: CreativeAssignmentGraphV1;
  readonly ownedIds: CreativeAssignmentNativeIdsV1;
  readonly regions: readonly CreativeAssignmentRegionV1[];
}
export interface CreativeAssignmentCompiledV1 {
  readonly code: 'compiled';
  readonly document: Document;
  readonly resourcePlan: readonly Readonly<{ kind: 'copy-region'; sourceLayerId: string; targetLayerId: string; regionId: string }>[];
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
  readonly attempt: CreativeAssignmentAttemptV1;
  readonly brief: CreativeAssignmentBriefV1;
  readonly graph: CreativeAssignmentGraphV1;
  readonly currentDraft: CreativeAssignmentDraftV1 | null;
  readonly scope: CreativeAssignmentScopeV1;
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
export interface CreativeAssignmentClientV1 {
  getView(): CreativeAssignmentViewV1;
  subscribe(listener: () => void): () => void;
  dispatch(input: CreativeAssignmentInputV1): CreativeAssignmentDispatchResultV1;
}
export interface CreativeAssignmentControllerV1 {
  readonly client: CreativeAssignmentClientV1;
  /** Host composition reports facts. This channel is not passed to regular UI. */
  readonly host: Readonly<{ notify(event: CreativeAssignmentHostEventV1): void; dispose(): void }>;
}

/** Private host composition only; neither copied frames nor region descriptions grant adoption. */
export interface CreativeAssignmentRegionAdoptionPortV1 {
  isFrameCurrent(frame: CreativeAssignmentFrameV1): boolean;
  adoptRegion(input: Readonly<{ region: CreativeAssignmentRegionV1; alpha8: Uint8Array; frame: CreativeAssignmentFrameV1 }>, signal: AbortSignal): Promise<Readonly<{ code: 'accepted'; region: CreativeAssignmentRegionV1 }> | CreativeAssignmentRefusedV1>;
  releaseRegion(region: CreativeAssignmentRegionV1): void;
}
