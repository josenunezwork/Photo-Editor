import type {
  CreativeAssignmentAllowanceV1, CreativeAssignmentBriefV1, CreativeAssignmentDecisionV1,
  CreativeAssignmentDraftV1, CreativeAssignmentFrameV1, CreativeAssignmentInputContextV1,
  CreativeAssignmentInvolvementV1, CreativeAssignmentPublicationReviewV1, CreativeAssignmentRefusalV1,
  CreativeAssignmentScopeV1, CreativeAssignmentSourceV1,
} from './assignmentTypes';

export type CreativeAssignmentExecutionPhaseV1 = 'idle' | 'interpreting' | 'proposing' | 'rendering' | 'evaluating' | 'awaiting-choice' | 'pause-requested' | 'paused' | 'stopping' | 'stopped';
export type CreativeAssignmentPublicationPhaseV1 = 'none' | 'preparing-review' | 'committing' | 'committed' | 'refused' | 'uncertain';
export type CreativeAssignmentPresentationV1 = 'live-document' | 'progressive-draft' | 'exact-draft' | 'comparison';
export type CreativeAssignmentActionV1 = 'submit' | 'steer' | 'choose-direction' | 'accept-demonstration' | 'answer-taste' | 'start-taste' | 'view-taste' | 'finish-taste' | 'accept-region' | 'set-scope' | 'set-involvement' | 'dismiss-preview' | 'withdraw-clause' | 'pause' | 'continue' | 'stop' | 'reconcile-source' | 'keep';
export type CreativeAssignmentActionAvailabilityV1 = Readonly<{ enabled: true }> | Readonly<{ enabled: false; reason: CreativeAssignmentRefusalV1 }>;
export interface CreativeAssignmentViewV1 {
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly viewRevision: number;
  readonly brief: CreativeAssignmentBriefV1 | null;
  readonly source: CreativeAssignmentSourceV1 | null;
  readonly sourceStatus: 'current' | 'changed' | 'unavailable';
  readonly scope: CreativeAssignmentScopeV1;
  readonly execution: CreativeAssignmentExecutionPhaseV1;
  readonly publication: CreativeAssignmentPublicationPhaseV1;
  /** Last asynchronous refusal remains visible until a new input is accepted. */
  readonly refusal: CreativeAssignmentRefusalV1 | null;
  readonly presentation: CreativeAssignmentPresentationV1;
  readonly currentDraft: CreativeAssignmentDraftV1 | null;
  readonly retainedDrafts: readonly CreativeAssignmentDraftV1[];
  readonly displayedFrame: CreativeAssignmentFrameV1 | null;
  readonly publicationReview: CreativeAssignmentPublicationReviewV1 | null;
  readonly inputContext: CreativeAssignmentInputContextV1 | null;
  readonly decision: CreativeAssignmentDecisionV1 | null;
  readonly involvement: Readonly<{
    selected: CreativeAssignmentInvolvementV1;
    effective: CreativeAssignmentInvolvementV1;
    pending: CreativeAssignmentInvolvementV1 | null;
    revision: number;
    qualified: readonly CreativeAssignmentInvolvementV1[];
  }>;
  readonly actions: Readonly<Record<CreativeAssignmentActionV1, CreativeAssignmentActionAvailabilityV1>>;
  readonly successor: Readonly<{ text: string; context: CreativeAssignmentInputContextV1; status: 'queued' | 'blocked' }> | null;
  readonly allowance: CreativeAssignmentAllowanceV1;
  /** UI copy maps the closed state code; domain modules contain no product sentences. */
  readonly announcement: Readonly<{ id: string; code: 'idle' | 'working' | 'draft-ready' | 'choice-required' | 'paused' | 'stopped' | 'committed' | 'partial' | 'clause-withdrawn' | 'source-changed' | 'recovery-required' }> | null;
}
