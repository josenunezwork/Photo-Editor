import type { AgentConversationInputV1 } from '@/lib/automation/agent/run/agentConversation';
import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentObservationSnapshotInput } from '@/lib/automation/agent/review/agentObservation';
import type {
  AgentOutcomeEvaluationV1,
  AgentOutcomeExpectationParseV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { ProposalPreviewableRequestV1 } from '@/automationRuntime/proposalPreviewCoordinator';
import type { Document as EditorDocument } from '@/model/Document';
import type { AgentDiffViewerParameterDelta } from '@/ui/automation/agentRun/AgentDiffViewer';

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
export type AgentWorkspaceMode = 'gemini' | 'procedure';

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

export interface PendingProposalReview {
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
  readonly resolve: (decision: ProposalDecision) => void;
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
  readonly parameterDeltas: readonly AgentDiffViewerParameterDelta[];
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
