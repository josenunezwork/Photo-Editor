import type { AgentConversationInputV1 } from '@/lib/automation/agent/run/agentConversation';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentObservationSnapshotInput } from '@/lib/automation/agent/review/agentObservation';
import type {
  AgentOutcomeEvaluationV1,
  AgentOutcomeExpectationParseV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentPlanStepV1, AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentRepairFailureContextEntryV1 } from '@/lib/automation/agent/review/agentRepairLoop';
import type { AgentRunHistoryStore } from '@/lib/automation/agent/run/agentRunHistoryStore';
import type { AgentRunPlanStateV1, AgentRunPlanViewV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { AgentProposalStrengthReleaseV1 } from '@/lib/automation/agent/trust/agentProposalStrengthRelease';
import type {
  ProposalPreviewableRequestV1,
  ProposalStrengthVariantPreviewedV1,
} from '@/automationRuntime/proposalPreviewCoordinator';
import type { PendingPlanCanvasStagingV1 } from '@/ui/automation/agentRun/plan/agentPlanCanvasStaging';
import type { AgentPresetPlanDisplayValueV1 } from '@/ui/automation/agentRun/plan/presetPlanAdmission';
import type { AgentPlanEditV1 } from '@/lib/automation/agent/plan/agentPlanEdit';
import type { AgentPlanReviewCandidateV1, AgentPlanReviewResultV1 } from '@/ui/automation/agentRun/plan/agentPlanReviewCandidate';
import type { Document as EditorDocument } from '@/model/Document';
import type { AgentProposalParameterDelta } from '@/ui/automation/agentRun/agentProposalHumanization';

export type AgentRunStage =
  | 'idle'
  | 'preparing-preview'
  | 'awaiting-consent'
  | 'requesting'
  | 'executing'
  | 'paused'
  | 'finished'
  | 'stopped';

/**
 * Every nonterminal stage owns in-memory run state that closing the workspace
 * would discard. Keep this predicate shared by the run and its shell contract
 * so preview preparation and consent cannot fall through a narrower list.
 */
export function agentRunStageNeedsCloseGuard(stage: AgentRunStage): boolean {
  return stage !== 'idle' && stage !== 'finished' && stage !== 'stopped';
}
export type TimelineOutcome = 'ok' | 'rejected' | 'failed' | 'skipped';
export type CompanionState = 'checking' | 'ready' | 'unavailable' | 'incompatible';
export type PreviewTransferState =
  'awaiting-consent' | 'sent-or-may-have-been-sent' | 'local-only';
export type AgentExecutionOwner = 'gemini' | 'procedure' | null;

export interface TimelineEntry {
  readonly code: string;
  readonly detail?: string;
  readonly outcome: TimelineOutcome;
  readonly turn: number;
}

export interface PreparedPreview {
  /** Monotonic local authority; never included in a provider request. */
  readonly generation: number;
  /** Local-only consent fence for the planner/provider source shown at capture. */
  readonly runSource: AgentRunSourceV1;
  /** Local-only consent fence for the exact provider route, when any. */
  readonly providerTransportKind: 'companion' | 'hosted' | null;
  readonly input: AgentObservationSnapshotInput;
  readonly dataUrl: string;
  /** Local-only identity fence; this object is never included in provider requests. */
  readonly document: EditorDocument;
}

export type ProposalDecision = 'approve' | 'revise' | 'stop' | 'feedback';

/**
 * Exact relationship between the proposal under review and an approved plan.
 * `departed` means the review began as a matched plan step, but a locally
 * chosen exact option no longer carries that step's proof or allowance.
 */
export type ProposalPlanRelation = 'none' | 'matched' | 'departed';

export type AgentToolCallProposalV1 = Extract<AgentProposalV1, { kind: 'tool-call' }>;

/** UI-only identities; an action id survives a genuine proposal substitution. */
export interface ProposalFeedbackReviewIdentity {
  readonly reviewIdentity: symbol;
  readonly proposalVersion: symbol;
}

export interface PendingProposalReview extends ProposalFeedbackReviewIdentity {
  /** The turn's action id, carried so review UI can publish consent identity. Local-only. */
  readonly actionId: string;
  readonly conversation: AgentConversationInputV1;
  readonly details: ProposalReviewDetails | null;
  /** Parsed ADR 0009 outcome expectation for this proposal, when one arrived. */
  readonly expectation: AgentOutcomeExpectationParseV1 | null;
  /** The exact proposal object under review (possibly a chosen local option). */
  readonly proposal: AgentProposalV1;
  /** Local-only plan proof shown by Compare Options; never sent anywhere. */
  readonly planRelation: ProposalPlanRelation;
  /** Local-only identity fence for preview branches; never sent anywhere. */
  readonly document: EditorDocument;
  /**
   * Present only for the closed non-destructive previewable families; its
   * absence removes every Preview affordance from the review card.
   */
  readonly previewRequest: ProposalPreviewableRequestV1 | null;
  /** True only for the caller that settles this review first. */
  readonly resolve: (decision: ProposalDecision) => boolean;
}

/**
 * Locally derived visual-diff evidence for one before/after result review:
 * the checkpoint heatmap raster (when the revision-fenced capture→diff cycle
 * succeeded) plus validated scalar parameter deltas for the caption.
 */
export interface ResultDiffPresentation {
  readonly heatmapDataUrl: string | null;
  readonly width: number | null;
  readonly height: number | null;
  readonly parameterDeltas: readonly AgentProposalParameterDelta[];
}

export const EMPTY_RESULT_DIFF: ResultDiffPresentation = Object.freeze({
  heatmapDataUrl: null,
  width: null,
  height: null,
  parameterDeltas: Object.freeze([]),
});

/**
 * One milestone-deferred, already-committed reversible mutation awaiting its
 * exact human review (ADR 0010). The card carries only local display evidence
 * plus the exact-object fences its Keep/Undo decision must re-verify.
 */
export interface DeferredMilestoneResult {
  readonly key: string;
  readonly turn: number;
  readonly title: string;
  readonly beforeDataUrl: string | null;
  readonly afterDataUrl: string | null;
  /** Locally derived checkpoint heatmap + caption deltas for the diff viewer. */
  readonly diff: ResultDiffPresentation;
  readonly verdict: AgentOutcomeEvaluationV1 | null;
  readonly document: EditorDocument;
  readonly revisionAfter: number;
  readonly command: object;
}

export interface ProposalReviewDetails {
  readonly title: string;
  readonly target: string;
  readonly operation: string;
  readonly values: readonly Readonly<{
    readonly label: string;
    readonly value: string;
  }>[];
}

/*
 * SHAPE2 lane C (2026-09-16) — the workspace contracts that used to be declared
 * at the top of `AgentRunWorkspace.tsx`. ADR 0068 §4.4 admits module scope
 * outright, and these are the types its extracted regions already import from
 * it. They are re-exported from `AgentRunWorkspace.tsx` under the same names,
 * so every importer of that module is unchanged. Bodies and comments are the
 * parent’s, byte for byte; only the `export` keyword is new where a type was
 * module-private before.
 */

/** CR1's two frames. Later lanes append groups; they never rename these. */
export type AgentCanvasReplyFrameId = 'proposal' | 'committed';

/**
 * CR2b — the one canvas-reply offer, in its two review shapes.
 *
 * Written as an explicit discriminated union rather than inferred, because the
 * derivation below has to read `pending` or `plan` on the strength of `kind`
 * alone: an inferred shape collapses the two into one object with nullable
 * members and the compiler stops proving which surface owns the frame.
 *
 * There is still exactly ONE offer, one lease, one host, and one occupant of
 * CR1's single speculative source. A plan card and a proposal review are never
 * pending at the same time.
 */
/**
 * CR8a-feed — the unscrubbed frame's magnitude, as a share of the proposed one.
 *
 * cr3a calls 1,000 per mille the proposed position, so the frame CR1 admits
 * before any handle exists is that derivation at 100%. It is stated as a named
 * constant rather than a literal `100` inside a record, because the number is a
 * claim about which pixels were measured.
 */
export const CANVAS_REPLY_PROPOSED_SCALE_PERCENT_V1 = 100;

export type CanvasReplyOfferV1 =
  | Readonly<{
      kind: 'proposal';
      ownerToken: string;
      pending: PendingProposalReview;
      request: ProposalPreviewableRequestV1;
      plan: null;
      title: string;
      target: string;
    }>
  | Readonly<{
      kind: 'plan';
      ownerToken: string;
      pending: null;
      request: null;
      plan: PendingPlanCanvasStagingV1;
      title: string;
      target: string;
    }>;

/**
 * The read/append surface the workspace needs from the run-history ledger.
 * `AgentRunHistoryStore` satisfies it; tests inject a deterministic fake.
 * History is strictly best-effort: a store failure never affects a run.
 */
export type AgentRunWorkspaceHistoryStore = Pick<
  AgentRunHistoryStore,
  'append' | 'list' | 'deleteEntry' | 'clearAll'
> &
  // IMP18 lane D — optional so every existing injected fake stays valid; a
  // store without it simply keeps a stale ledger, which then fails its own
  // proof and refuses rather than acting.
  Partial<Pick<AgentRunHistoryStore, 'setRewindLedger'>>;

/**
 * Every element this workspace hands focus to when a surface opens, closes,
 * or swaps. Naming them keeps each handoff readable at its call site and puts
 * the "focus the surface once it has settled" rule in one tested helper
 * instead of a fleet of refs and hand-rolled animation frames.
 */
export type AgentRunFocusTarget =
  | 'candidateGenerateButton'
  | 'capabilityBrowserButton'
  | 'checkpointStatus'
  | 'compareOptionsButton'
  | 'continuationAction'
  | 'decisionHeading'
  // IMP15 lane H
  | 'feedbackField'
  | 'goalInput'
  | 'prepareButton'
  // IMP18 lane C
  | 'planReviewHeading'
  | 'projectLProfile'
  | 'proposalDetailsHeading'
  | 'rendererWarning'
  | 'reviewConsent'
  | 'reviewRequiredHeading'
  | 'streamHeading'
  // IMP35 (ux lens #3): the starters disclosure summary, so a refusal's
  // "Show What It Can Do" redirect can hand focus to the capability list.
  | 'startersSummary'
  // The pre-run Steps opener receives focus when its in-place workspace closes.
  | 'stepsIntakeButton'
  // OAS M4c (ruling 5c): the intake's Steps host, where the trust dial's
  // procedure setup and the skill-library handoff now land.
  | 'stepsHost'
  | 'proposalOptionInitial';

export interface ProposalOptionComparison {
  readonly generation: number;
  readonly review: PendingProposalReview;
  readonly set: ProposalStrengthVariantPreviewedV1;
}

/**
 * ADR 0026 default-posture offer state: everything the operator's click needs
 * to perform, prove, and account for a revert that has not happened yet. It
 * carries no authority — the revert is still fenced against the exact reviewed
 * history state at click time, exactly like the human Undo path it borrows.
 */
export interface AgentRepairOfferV1 {
  readonly attemptsUsed: number;
  readonly distanceBp: number | null;
  /** AX25 handoff H2 — the prior attempt's distance; null means no earlier attempt. */
  readonly previousDistanceBp: number | null;
  readonly shortfall: readonly AgentRepairFailureContextEntryV1[];
  readonly targetKey: string;
  readonly turn: number;
}

/**
 * Exact in-memory plan objects surrounding one matched mutation proposal.
 * Restoring this after an unchanged predecessor or a proven repair revert is not
 * a generic cursor rewind: object identity, run/document binding, and action
 * identity must all survive.
 */
export interface AgentRepairPlanCursorCheckpointV1 {
  readonly actionId: string;
  readonly before: AgentRunPlanStateV1;
  readonly after: AgentRunPlanStateV1;
  readonly documentId: string;
  readonly runId: string;
}

/**
 * CR3c — one released strength, staged against one proposed plan step.
 *
 * It carries no authority of its own: the authority is the one-use token, and
 * the token is validated and consumed by the run loop long after this record is
 * read. Everything else here is presentation (the card's released row) and
 * identity (which step, which plan) so the promotion can be proved rather than
 * assumed.
 */
export interface PlanStrengthReleaseV1 {
  /** The plan proposal's action id — the id the token is sealed to. */
  readonly actionId: string;
  readonly stepIndex: number;
  readonly step: AgentPlanStepV1;
  readonly planProposed: AgentRunPlanStateV1;
  readonly token: AgentProposalStrengthReleaseV1;
  /** The released family proposal: the tool-call args, parser-revalidated. */
  readonly proposal: unknown;
  readonly strengthPermille: number;
  readonly operationClass: AgentOperationClassV1;
  /** The rail's settled percentage readout, exactly as it was displayed. */
  readonly percentText: string;
  /** The released rows the card re-displays in place of the preset's. */
  readonly display: readonly AgentPresetPlanDisplayValueV1[];
}

export interface PendingPlanReview {
  readonly view: AgentRunPlanViewV1;
  readonly resolve: (decision: AgentPlanReviewResultV1) => void;
  readonly candidate: AgentPlanReviewCandidateV1 | null;
  readonly onEditChange?: (edit: AgentPlanEditV1) => void;
  readonly candidateRevision: number;
  readonly sharePreviews: boolean;
  /** ADR 0024 partition remainder: operator-authored clauses this plan does NOT serve. */
  readonly unservedClauses: readonly { text: string; reason: string }[] | null;
  /** CR2b — the staged canvas frame, or null; built by agentPlanCanvasStagingV1. */
  readonly canvas: PendingPlanCanvasStagingV1 | null;
}
