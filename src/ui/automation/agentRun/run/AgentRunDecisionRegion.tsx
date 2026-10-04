import {
  lazy,
  useCallback,
  useMemo,
  useRef,
  useState,
  type MutableRefObject,
} from 'react';

import { proposalStrengthFixedEligibleV1 } from '@/automationRuntime/proposalPreviewCoordinator';
import type { AgentConversationInputV1 } from '@/lib/automation/agent/run/agentConversation';
import type { AgentOperationAllowlistStateV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentOutcomeEvaluationV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET,
  type AgentRepairFailureContextEntryV1,
} from '@/lib/automation/agent/review/agentRepairLoop';
import type { AgentAcceptedMutationLedgerV1 } from '@/lib/automation/agent/run/agentRunProcedureRecorder';
import {
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  type AgentRunRollbackOutcomeV1,
  type AgentRunRollbackPlanV1,
  type AgentRunRollbackRefusalCodeV1,
} from '@/lib/automation/agent/run/agentRunRollback';
import type { AgentTrustModeV1 } from '@/lib/automation/agent/trust/agentTrustPolicy';
import type { LibraryProject } from '@/lib/library/types';
import type { AgentRunRecipeHandoffBinding, AgentRunRecipeProjectHandler } from '@/ui/automation/agentRun/workspace/agentRunRecipeHandoffTypes';

import type {
  AgentRepairOfferV1,
  PendingPlanReview,
  ProposalOptionComparison,
} from '@/ui/automation/agentRun/AgentRunWorkspace';
import { AgentRepairOfferCard } from '@/ui/automation/agentRun/repair/AgentRepairOfferCard';
import { useAgentRunCore } from './agentRunCoreContext';
import { AgentRunDeferredSurface } from './AgentRunDeferredSurface';
import {
  AgentPlanningExampleOptIn,
  AgentRepairPreauthorizationOptIn,
  ProposalConfidenceChip,
  ProposalExpectationNotice,
  ProposalReviewDetailsBody,
  RevertedAttemptShortfall,
} from './AgentRunDecisionPresentation';
import {
  deriveProposalConfidenceV1,
  proposalConfidenceOutcomeCopyContextV1,
} from '@/ui/automation/agentRun/proposal/proposalConfidence';
import {
  AgentCanvasReplyControls,
  type AgentCanvasReplyFrameGroup,
  type AgentCanvasReplyStatus,
} from '@/ui/automation/agentRun/proposal/AgentCanvasReplyControls';
import type { CanvasReplyMeasuredFrameV1 } from '@/ui/automation/agentRun/workspace/CriticFrameVoices';
import {
  AGENT_CANVAS_REPLY_APPROVE_COPY,
  AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY,
  AGENT_CANVAS_REPLY_FRAME_GROUP_LABEL_COPY,
  AGENT_CANVAS_REPLY_FRAME_PROPOSAL_COPY,
  AGENT_CANVAS_REPLY_PLAN_APPROVE_COPY,
  AGENT_CANVAS_REPLY_PLAN_FRAME_GROUP_LABEL_COPY,
  AGENT_CANVAS_REPLY_PLAN_FRAME_STAGED_COPY,
  AGENT_CANVAS_REPLY_VERB_KEEP_COPY,
  AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY,
  AGENT_INSTANT_EXIT_ACTION_COPY,
  agentCanvasReplyAccessibleNameV1,
  agentInstantCanvasReplyAccessibleNameV1,
  agentRunProviderRecipientLabelV1,
} from '@/ui/automation/agentRun/workspace/copy';
import { AgentRunRegion } from './AgentRunRegion';
import { useAgentRunDecisionDepartureFocus } from './useAgentRunDecisionDepartureFocus';
import { scheduleAgentRunStrengthCancelFocus } from './scheduleAgentRunStrengthCancelFocus';
import { OutcomeVerdictBadge } from '@/ui/automation/agentRun/workspace/OutcomeVerdictBadge';
import { PlanReviewCard } from '@/ui/automation/agentRun/plan/PlanReviewCard';
import { ProposalOutcomeMemoryNote } from '@/ui/automation/agentRun/proposal/ProposalOutcomeMemoryNote';
import type { ProposalOutcomeMemoryPresentationV1 } from '@/ui/automation/agentRun/workspace/outcomeProjection';
import type { AvailableRunRollbackPlan } from './RunRollbackControl';
import type { RunCheckpointOfferV1 } from './RunCheckpointList';
import type { RunRollbackWorkspaceContext } from './runRollback';
import { StepExplanationCard } from '@/ui/automation/agentRun/workspace/StepExplanationCard';
import { AGENT_RUN_DECISION_REGION_SUMMARY_COPY } from '@/ui/automation/agentRun/workspace/copy';
import type {
  DeferredMilestoneResult,
  PendingProposalReview,
  ProposalDecision,
  ProposalFeedbackReviewIdentity,
  ResultDiffPresentation,
} from '@/ui/automation/agentRun/workspace/types';
import type { ProposalStrengthVariantEntryV1 } from '@/automationRuntime/proposalPreviewCoordinator';
import type { AgentProposalStrengthPresentationV1 } from '@/ui/automation/agentRun/proposal/AgentProposalStrengthRail';
import type { AgentProposalStrengthBindingV1 } from '@/ui/automation/agentRun/proposal/agentProposalStrengthSession';
import type { ProposalFeedbackDraftBinding } from '@/ui/automation/agentRun/proposal/useProposalFeedbackDraft';

const AgentConversationThread = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/AgentConversationThread')).AgentConversationThread,
}));
const DeferredMilestoneReview = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/workspace/DeferredMilestoneReview')).DeferredMilestoneReview,
}));
const ProposalPreviewControls = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/proposal/ProposalPreviewControls')).ProposalPreviewControls,
}));
const ProposalOptionsSheet = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/proposal/ProposalPreviewControls')).ProposalOptionsSheet,
}));
/**
 * CR3 — the strength rail. Reached only when an eligible keyless proposal is
 * under review, so its module, the per-mille derivation, the release token, and
 * the taste ledger stay out of every other graph.
 */
const AgentProposalStrengthRail = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/proposal/AgentProposalStrengthRail')).AgentProposalStrengthRail,
}));
const RunRollbackControl = lazy(async () => ({
  default: (await import('./RunRollbackControl')).RunRollbackControl,
}));
const RunCheckpointList = lazy(async () => ({
  default: (await import('./RunCheckpointList')).RunCheckpointList,
}));
const SaveRunAsProcedure = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/autopilot/steps/SaveRunAsProcedure')).SaveRunAsProcedure,
}));
const ApplyRunToProject = lazy(async () => ({
  default: (await import('@/ui/automation/agentRun/workspace/ApplyRunToProject')).ApplyRunToProject,
}));

/**
 * CR1 — the canvas reply, in whichever of the two shapes is live.
 *
 * `kind` says which review card owns the frame. It is never inferred from
 * what happens to be mounted: the workspace derives it from the one offer, and
 * a plan card and a proposal review are never pending at the same time.
 */
export interface AgentRunCanvasReplyPresentation {
  readonly kind: 'proposal' | 'plan';
  readonly status: AgentCanvasReplyStatus;
  readonly frame: 'proposal' | 'committed';
  readonly title: string;
  readonly target: string;
}

/**
 * CR1's single on-canvas chip-and-listbox host, mounted beside whichever card
 * owns the frame.
 *
 * CR2b adds the plan seat by supplying a different frame group and a different
 * commit verb, not a second host: §5.2 makes this a composition contract with
 * one listbox program-wide, and the strip's caller-supplied primary label is
 * exactly the slot a caller is meant to fill. The plan seat's group is labelled
 * `Plan` rather than borrowing CR1's `This proposal`, which names something
 * that does not exist while a plan is pending; it carries the fixed
 * `Committed canvas` option itself, because this is the only group registered
 * on that card and the release frame must stay reachable from the one listbox.
 *
 * The primary control renders in effective phone peek only (the host's own
 * rule), so neither card gains a second approval control on the desktop column.
 */
function AgentCanvasReplyHost({
  canvasReply,
  frameMeasurements,
  instantFrameGroup,
  instantSelectedFrameId,
  onApprove,
  onSelectCommittedFrame,
  onSelectProposalFrame,
  strength,
}: {
  readonly canvasReply: AgentRunCanvasReplyPresentation;
  /**
   * CR8a-feed — the workspace's reading of whichever speculative frame the
   * Canvas is presenting, keyed by CR1's own frame id.
   *
   * It is forwarded and nothing else: this region derives no evidence, holds no
   * inspection port, and cannot tell a reading from any other prop. The host
   * renders readings only for the frame it is displaying, so a group whose
   * frames carry no measurement — the run-history group below, whose evidence
   * would have to be predecessor-bound — simply shows none.
   */
  readonly frameMeasurements?: readonly CanvasReplyMeasuredFrameV1[];
  /**
   * CR4 — the run-history filmstrip, appended as one more GROUP inside the
   * single listbox. It is never a second chip: the host's trigger, listbox and
   * accessible name are unchanged, and this group's own callbacks only preview
   * or select (AX33 § 3.5).
   */
  readonly instantFrameGroup?: AgentCanvasReplyFrameGroup | null;
  /** CR4's selected rewind target, when it holds the listbox's selection. */
  readonly instantSelectedFrameId?: string | null;
  readonly onApprove: () => void;
  readonly onSelectCommittedFrame: () => void;
  readonly onSelectProposalFrame: () => void;
  /**
   * CR3 — the live rail's published group and primary label, or `null`. It is
   * appended as a second GROUP inside the one listbox, and it replaces the
   * strip's caller-supplied primary label with one that carries the value.
   * There is still exactly one chip and one listbox program-wide.
   */
  readonly strength?: AgentProposalStrengthPresentationV1 | null;
}) {
  const staged = canvasReply.kind === 'plan';
  return (
    <AgentCanvasReplyControls
      {...(frameMeasurements === undefined ? {} : { frameMeasurements })}
      frameGroups={[
        {
          id: staged ? 'canvas-reply-plan' : 'canvas-reply',
          label: staged
            ? AGENT_CANVAS_REPLY_PLAN_FRAME_GROUP_LABEL_COPY
            : AGENT_CANVAS_REPLY_FRAME_GROUP_LABEL_COPY,
          frames: [
            {
              id: 'proposal',
              label: staged
                ? AGENT_CANVAS_REPLY_PLAN_FRAME_STAGED_COPY
                : AGENT_CANVAS_REPLY_FRAME_PROPOSAL_COPY,
              onCommit: onSelectProposalFrame,
            },
            {
              id: 'committed',
              label: AGENT_CANVAS_REPLY_FRAME_COMMITTED_COPY,
              onCommit: onSelectCommittedFrame,
            },
          ],
        },
        ...(strength ? [strength.frameGroup] : []),
        ...(instantFrameGroup ? [instantFrameGroup] : []),
      ]}
      onReturnToReview={onSelectCommittedFrame}
      // CR3c — a published `null` label means the rail has nothing to apply
      // right now, so the caller's own primary stands. On the plan seat that
      // is `Approve Plan`, which is still the only control that approves a
      // plan at any width.
      primaryAction={strength && strength.primaryLabel !== null && strength.onPrimary !== null
        ? { label: strength.primaryLabel, onActivate: strength.onPrimary }
        : {
          label: staged
            ? AGENT_CANVAS_REPLY_PLAN_APPROVE_COPY
            : AGENT_CANVAS_REPLY_APPROVE_COPY,
          onActivate: onApprove,
        }}
      selectedFrameId={instantSelectedFrameId ?? canvasReply.frame}
      status={canvasReply.status}
      triggerAccessibleName={agentCanvasReplyAccessibleNameV1(
        canvasReply.title,
        canvasReply.target,
      )}
    />
  );
}

/**
 * CR4-mount — whether the one host has a run-history group and nothing else to
 * show, and the two values it needs when it does (north-star § 11.21).
 *
 * cr1's host renders while `canvasReply !== null` — while something is pending
 * review — and an admitted Instant window is exactly the state where nothing
 * is. Rather than a second chip, the same host renders for the run-history
 * group alone; this is that rule, written once, as a function so it can be
 * falsified rather than read.
 *
 * Three facts have to hold, and every one of them is decided by the workspace,
 * where the window lives:
 *
 * 1. cr1 is not already rendering. A pending review with a canvas frame owns
 *    the host, keeps its own `Approve` primary, and appends this group itself.
 * 2. There is a group. A window with zero witnessed edits publishes none —
 *    there is nothing to keep, compare, or rewind.
 * 3. `keep` is non-null. The workspace supplies it only for a PROVEN keyless
 *    seat with a live grant, the same proof Half A's posture is gated on, so a
 *    provider intake never grows a keyless control for the length of a probe.
 */
export function agentInstantCanvasReplyHostV1(input: {
  readonly canvasReply: AgentRunCanvasReplyPresentation | null;
  readonly instantFrameGroup: AgentCanvasReplyFrameGroup | null;
  readonly instantKeep: (() => void) | null;
}): Readonly<{ group: AgentCanvasReplyFrameGroup; keep: () => void }> | null {
  const { canvasReply, instantFrameGroup, instantKeep } = input;
  if (canvasReply !== null) return null;
  if (instantFrameGroup === null || instantKeep === null) return null;
  return Object.freeze({ group: instantFrameGroup, keep: instantKeep });
}

/**
 * The one host again, on the seat where the run-history group is all there is.
 *
 * It is the same component, the same trigger, and the same listbox: the only
 * differences are the ones the state forces. The strip's primary is **Keep**,
 * the post-commit verb (§ 3.6's verb table) wired to Half A's one settlement
 * path; the fixed `Back to Review` is absent unless a review is actually
 * pending; the optional third control is Half A's always-visible exit; and the
 * desktop sentence is the caller's, because cr1's says an applied edit is an
 * uncommitted view that Approve still has to resolve.
 *
 * The primary and the third control stay behind the host's own effective-peek
 * gate, unchanged. On the desktop column this is the chip, the group's summary
 * line, the listbox, and the group's own `Rewind to This Point…` action.
 */
function AgentInstantCanvasReplyHost({
  exit,
  frameMeasurements,
  group,
  keep,
  onReturnToReview,
  selectedFrameId,
}: {
  readonly exit: (() => void) | null;
  // ── cr8-evidence seam (orchestrator edit on main, 2026-09-05): the ordinary
  // Instant seat is the one `agentInstantCanvasReplyHostV1` selects when nothing
  // is pending review, so the critics' readings for history frames reach it
  // only through its own optional prop — the same forward the pending-review
  // host already carries. Additive; absent means no readings.
  readonly frameMeasurements?: readonly CanvasReplyMeasuredFrameV1[];
  readonly group: AgentCanvasReplyFrameGroup;
  readonly keep: () => void;
  readonly onReturnToReview: (() => void) | null;
  readonly selectedFrameId: string | null;
}) {
  return (
    <AgentCanvasReplyControls
      {...(frameMeasurements === undefined ? {} : { frameMeasurements })}
      detail={AGENT_INSTANT_CANVAS_REPLY_DETAIL_COPY}
      frameGroups={[group]}
      // § 4.2's identity/summary slot: the group's own singular/plural label,
      // so the summary is legible before the listbox is ever opened.
      identity={group.label}
      onReturnToReview={onReturnToReview}
      primaryAction={{ label: AGENT_CANVAS_REPLY_VERB_KEEP_COPY, onActivate: keep }}
      // The listbox always has a selected option; with no rewind target chosen
      // that is this group's own first frame, never cr1's `committed`, which
      // is not one of these frames.
      selectedFrameId={selectedFrameId ?? group.frames[0]?.id ?? ''}
      status="idle"
      triggerAccessibleName={agentInstantCanvasReplyAccessibleNameV1(group.label)}
      {...(exit === null
        ? {}
        : { secondaryAction: { label: AGENT_INSTANT_EXIT_ACTION_COPY, onActivate: exit } })}
    />
  );
}

export interface AgentRunDecisionRegionProps {
  readonly acceptRepairOffer: () => void;
  readonly acceptedMutationLedger: AgentAcceptedMutationLedgerV1;
  readonly allowlistStateRef: MutableRefObject<AgentOperationAllowlistStateV1 | null>;
  readonly compareProposalOptions: () => Promise<void>;
  readonly declineRepairOffer: () => void;
  readonly deferredResults: readonly DeferredMilestoneResult[];
  readonly discardProposalOptions: () => void;
  readonly feedbackNotice: string | null;
  readonly proposalFeedbackDraft: ProposalFeedbackDraftBinding | null;
  readonly handoffBusy: boolean;
  readonly hasRunReceipt: boolean;
  /*
   * ── CR9b — the two seam values the rollout branch is gated on ────────────
   *
   * Both optional and both defaulting to the refusing value, so every seat
   * that does not supply them — and every existing test — renders the ADR
   * 0028 bridge exactly as it renders today. Neither carries authority: they
   * decide what may be OFFERED, and the offer still ends in a counted grant.
   */
  /**
   * CR9 § 3B condition 2 — a witness for an EXPLICIT Keep verdict on this run,
   * or `null`. Never an Instant admission, never a timer: the workspace
   * derives it from the run's own status code, so an undo, a rewind, a
   * rollback, a Stop, or any further turn clears it on the same render.
   */
  readonly keptCanaryWitness?: string | null;
  /**
   * CR9 § 3B condition 3 — which Assignment this run was drafted from, read at
   * call time because the binding moves between two refs at the receipt's
   * one-shot close. Ids only; the record's scope, lifecycle and digest are
   * parsed by the branch from the operator's own store.
   */
  readonly readAssignmentIdentity?: () =>
    | Readonly<{ assignmentId: string; segmentId: string }>
    | null;
  // ── end CR9b seam ────────────────────────────────────────────────────────
  readonly keepDeferredResult: (card: DeferredMilestoneResult) => void;
  readonly keepReviewedResult: () => Promise<void>;
  readonly resultSettlementBusy?: boolean;
  readonly libraryProjects: LibraryProject[];
  readonly mutations: number;
  /**
   * AX25 / ADR 0062 — the pre-authorization seam, all four optional so the
   * workspace compiles unchanged until its lane wires them. Absent handler →
   * the opt-in renders nothing; the two gate props default fail-closed.
   */
  readonly onPreauthorizeRepairChange?: (checked: boolean) => void;
  readonly onRewind: (
    plan: AvailableRunRollbackPlan,
    targetCheckpointIndex: number,
  ) => Promise<AgentRunRollbackOutcomeV1>;
  readonly onRollback: (
    plan: AvailableRunRollbackPlan,
  ) => Promise<AgentRunRollbackOutcomeV1>;
  readonly openAutomateProjectForMintedRecipe: AgentRunRecipeProjectHandler;
  readonly navigateAutomateProjectForMintedRecipe: AgentRunRecipeProjectHandler;
  readonly isRecipeHandoffCurrent: (binding: AgentRunRecipeHandoffBinding) => boolean;
  readonly openProcedureSetup: () => void;
  readonly changePlanPreviewSharing: (expected: PendingPlanReview, checked: boolean) => void;
  readonly planUnservedClausesRef: MutableRefObject<
    readonly { text: string; reason: string }[] | null
  >;
  readonly preauthorizeRepairChecked?: boolean;
  readonly preauthorizeRepairDeferredToMilestone?: boolean;
  readonly preauthorizeRepairRetryEligible?: boolean;
  /**
   * CR1 — the local-planner canvas reply. Non-null only for a keyless run with
   * a previewable proposal, or (CR2b) a keyless plan card whose every mutating
   * step stages; provider seats keep `null` and the disposable branch, so their
   * Preview/Compare surface is byte-identical.
   */
  readonly canvasReply: AgentRunCanvasReplyPresentation | null;
  readonly canvasReplyApprove: () => void;
  /**
   * CR8a-feed — the workspace's reading of the displayed speculative frame.
   *
   * Empty until the Canvas has actually presented a frame and both halves of
   * its before/after pair have been read; the workspace withdraws it the
   * instant the frame moves. This region only forwards it.
   */
  readonly canvasReplyFrameMeasurements?: readonly CanvasReplyMeasuredFrameV1[];
  /** CR4 — the run-history group, or `null` outside an Instant session. */
  readonly instantFrameGroup?: AgentCanvasReplyFrameGroup | null;
  /** CR4 — its selected rewind target's frame id, or `null`. */
  readonly instantSelectedFrameId?: string | null;
  /**
   * CR4-mount — Keep, for the seat where the run-history group is the only
   * group the host has. Non-null ONLY for a proven keyless seat with a live
   * grant and at least one witnessed edit; it settles this window's marks
   * through Half A's one Keep path and closes the window.
   */
  readonly instantKeep?: (() => void) | null;
  /** CR4-mount — Half A's always-visible exit, as the strip's third control. */
  readonly instantExit?: (() => void) | null;
  readonly canvasReplySelectCommittedFrame: () => void;
  readonly canvasReplySelectProposalFrame: () => void;
  readonly previewPendingProposal: () => Promise<void>;
  readonly proposalOptionComparison: ProposalOptionComparison | null;
  readonly onProposalOptionInitialAttachment?: (
    comparison: ProposalOptionComparison,
    node: HTMLInputElement | null,
    ticket: object,
  ) => void;
  readonly proposalOutcomeMemory: ProposalOutcomeMemoryPresentationV1 | null;
  readonly proposalPreviewBusy: boolean;
  readonly proposalPreviewImage: Readonly<{
    dataUrl: string;
    width: number;
    height: number;
  }> | null;
  readonly proposalPreviewNotice: string | null;
  readonly rememberKeptResult: boolean;
  readonly renderedResultConversation: AgentConversationInputV1 | null;
  readonly repairOffer: AgentRepairOfferV1 | null;
  readonly repairShortfall: readonly AgentRepairFailureContextEntryV1[];
  readonly resolvePendingPlanReview: (
    decision: 'approve' | 'decline',
    expected?: PendingPlanReview | null,
  ) => void;
  readonly resolvePendingProposalReview: (
    decision: ProposalDecision,
    expected?: ProposalFeedbackReviewIdentity,
  ) => void;
  readonly resultDiff: ResultDiffPresentation | null;
  readonly resultVerdict: AgentOutcomeEvaluationV1 | null;
  readonly rewindOffers: readonly RunCheckpointOfferV1[];
  readonly rewindRehydrationRefusal: AgentRunRollbackRefusalCodeV1 | null;
  readonly rollbackContext: RunRollbackWorkspaceContext | null;
  readonly rollbackPlan: AgentRunRollbackPlanV1;
  readonly selectStrengthVariant: (
    variant: ProposalStrengthVariantEntryV1,
  ) => void;
  /**
   * CR3 — the strength rail's binding, or `null`. Non-null only for a keyless
   * run whose pending proposal is previewable, scalar, and inside the device
   * fuse; every provider seat and every fallback keeps `null` and therefore
   * keeps today's Preview / Compare Options surface byte-for-byte.
   */
  readonly strengthBinding: AgentProposalStrengthBindingV1 | null;
  /**
   * CR3c — the plan card seat's rail binding, or `null` for every plan the
   * handle may not touch: a provider seat, a plan with more than one mutating
   * step, a step whose act is not a preset-born previewable one, or a family
   * outside the three scalar previewable families.
   */
  readonly planStrengthBinding: AgentProposalStrengthBindingV1 | null;
  /** CR3c — the released row the plan card re-displays, or `null`. */
  readonly planReleasedStrength: Readonly<{
    stepIndex: number;
    values: readonly { name: string; value: string }[];
    percentText: string;
  }> | null;
  readonly setRememberKeptResult: (remember: boolean) => void;
  readonly stopOrClear: () => void;
  readonly submitOperatorFeedback: (text: string, expected: ProposalFeedbackReviewIdentity) => void;
  readonly terminalStage: boolean;
  readonly trustDialModeRef: MutableRefObject<AgentTrustModeV1>;
  readonly undoDeferredResult: (card: DeferredMilestoneResult) => void;
  readonly undoReviewedResult: () => void;
}

export function agentRunDecisionVisibleV1(input: Readonly<{
  controllerPresent: boolean;
  deferredResults: readonly DeferredMilestoneResult[];
  hasRunReceipt: boolean;
  instantHostPresent: boolean;
  pendingPlanReview: PendingPlanReview | null;
  pendingProposalReview: PendingProposalReview | null;
  renderedResultConversation: AgentConversationInputV1 | null;
  repairOffer: AgentRepairOfferV1 | null;
  repairShortfall: readonly AgentRepairFailureContextEntryV1[];
  rewindRehydrationRefusal: AgentRunRollbackRefusalCodeV1 | null;
  rollbackContext: RunRollbackWorkspaceContext | null;
}>): boolean {
  return input.pendingPlanReview !== null ||
    input.pendingProposalReview !== null ||
    input.instantHostPresent ||
    (input.renderedResultConversation !== null && input.pendingProposalReview === null) ||
    (input.deferredResults.length > 0 && !input.controllerPresent) ||
    (input.repairOffer !== null && !input.controllerPresent) ||
    (input.repairOffer === null && input.repairShortfall.length > 0) ||
    input.hasRunReceipt ||
    input.rollbackContext !== null ||
    (!input.hasRunReceipt &&
      input.rollbackContext === null &&
      input.rewindRehydrationRefusal !== null);
}

export function AgentRunDecisionRegion({
  acceptRepairOffer,
  acceptedMutationLedger,
  allowlistStateRef,
  canvasReply,
  canvasReplyApprove,
  canvasReplyFrameMeasurements,
  canvasReplySelectCommittedFrame,
  canvasReplySelectProposalFrame,
  instantFrameGroup = null,
  instantSelectedFrameId = null,
  instantKeep = null,
  instantExit = null,
  compareProposalOptions,
  declineRepairOffer,
  deferredResults,
  discardProposalOptions,
  feedbackNotice,
  proposalFeedbackDraft,
  handoffBusy,
  hasRunReceipt,
  // ── CR9b seam ────────────────────────────────────────────────────────────
  keptCanaryWitness = null,
  readAssignmentIdentity,
  // ── end CR9b seam ────────────────────────────────────────────────────────
  keepDeferredResult,
  keepReviewedResult,
  resultSettlementBusy = false,
  libraryProjects,
  mutations,
  onPreauthorizeRepairChange,
  onRewind,
  onRollback,
  openAutomateProjectForMintedRecipe,
  navigateAutomateProjectForMintedRecipe,
  isRecipeHandoffCurrent,
  openProcedureSetup,
  changePlanPreviewSharing,
  planReleasedStrength,
  planStrengthBinding,
  planUnservedClausesRef,
  preauthorizeRepairChecked,
  preauthorizeRepairDeferredToMilestone,
  preauthorizeRepairRetryEligible,
  previewPendingProposal,
  proposalOptionComparison,
  onProposalOptionInitialAttachment,
  proposalOutcomeMemory,
  proposalPreviewBusy,
  proposalPreviewImage,
  proposalPreviewNotice,
  rememberKeptResult,
  renderedResultConversation,
  repairOffer,
  repairShortfall,
  resolvePendingPlanReview,
  resolvePendingProposalReview,
  resultDiff,
  resultVerdict,
  rewindOffers,
  rewindRehydrationRefusal,
  rollbackContext,
  rollbackPlan,
  selectStrengthVariant,
  strengthBinding,
  setRememberKeptResult,
  stopOrClear,
  submitOperatorFeedback,
  terminalStage,
  trustDialModeRef,
  undoDeferredResult,
  undoReviewedResult,
}: AgentRunDecisionRegionProps) {
  const {
    activeRunSource,
    controllerRef,
    focus,
    pendingPlanReview,
    pendingProposalReview,
    rendererRecoveryRequired,
    runIdRef,
    stage,
    statusCode,
  } = useAgentRunCore();
  /**
   * CR3 — what the live rail publishes for CR1's one chip host and the phone
   * strip. The rail owns the value; this region only relays it, so there is
   * still exactly one chip, one listbox, and one primary control.
   */
  const [strengthPresentation, setStrengthPresentation] =
    useState<AgentProposalStrengthPresentationV1 | null>(null);
  const proposalOptionInitialRegistry = focus.bind<HTMLInputElement>(
    'proposalOptionInitial',
  );
  const proposalOptionInitialRegistration = useMemo(
    () => Object.freeze({
      comparison: proposalOptionComparison,
      onAttachment: onProposalOptionInitialAttachment,
      registry: proposalOptionInitialRegistry,
    }),
    [
      onProposalOptionInitialAttachment,
      proposalOptionComparison,
      proposalOptionInitialRegistry,
    ],
  );
  const proposalOptionInitialAttachmentRef = useRef<Readonly<{
    registration: object;
    ticket: object;
  }> | null>(null);
  const bindProposalOptionInitial = useCallback(
    (node: HTMLInputElement | null) => {
      const current = proposalOptionInitialAttachmentRef.current;
      if (node === null) {
        if (
          current === null ||
          current.registration !== proposalOptionInitialRegistration
        )
          return;
        proposalOptionInitialRegistry(null);
        proposalOptionInitialAttachmentRef.current = null;
        onProposalOptionInitialAttachment?.(
          proposalOptionComparison!,
          null,
          current.ticket,
        );
        return;
      }
      const ticket = Object.freeze({});
      proposalOptionInitialRegistry(node);
      proposalOptionInitialAttachmentRef.current = Object.freeze({
        registration: proposalOptionInitialRegistration,
        ticket,
      });
      onProposalOptionInitialAttachment?.(
        proposalOptionComparison!,
        node,
        ticket,
      );
    },
    [
      onProposalOptionInitialAttachment,
      proposalOptionComparison,
      proposalOptionInitialRegistration,
      proposalOptionInitialRegistry,
    ],
  );
  /**
   * CR4-mount — the one host's second occupant, when cr1 has no frame to show.
   * `null` in every other state, including every provider seat, so nothing
   * outside a proven keyless Instant window can reach this mount.
   */
  const instantHost = agentInstantCanvasReplyHostV1({
    canvasReply,
    instantFrameGroup,
    instantKeep,
  });
  const visible = agentRunDecisionVisibleV1({
    controllerPresent: controllerRef.current !== null,
    deferredResults,
    hasRunReceipt,
    instantHostPresent: instantHost !== null,
    pendingPlanReview,
    pendingProposalReview,
    renderedResultConversation,
    repairOffer,
    repairShortfall,
    rewindRehydrationRefusal,
    rollbackContext,
  });
  const decisionRegionRef = useAgentRunDecisionDepartureFocus({
    focus,
    streamHeading: 'streamHeading',
    visible,
  });
  if (!visible) return null;
  return (
    <AgentRunRegion
      region="decision"
      regionRef={decisionRegionRef}
      headingRef={focus.bind('decisionHeading')}
      summary={AGENT_RUN_DECISION_REGION_SUMMARY_COPY}
    >
      {pendingPlanReview ? (
        <>
        <PlanReviewCard
          candidate={pendingPlanReview.candidate}
          edit={pendingPlanReview.candidate?.edit}
          headingRef={focus.bind('planReviewHeading')}
          onEditChange={pendingPlanReview.onEditChange}
          onApprove={() => resolvePendingPlanReview('approve', pendingPlanReview)}
          onDecline={() => resolvePendingPlanReview('decline')}
          onSharePreviewsChange={(checked) => changePlanPreviewSharing(pendingPlanReview, checked)}
          releasedStrength={planReleasedStrength}
          runSource={activeRunSource}
          sharePreviews={pendingPlanReview.sharePreviews}
          unservedClauses={pendingPlanReview.unservedClauses ?? undefined}
          view={pendingPlanReview.view}
        />
        {/*
          CR2b — the hookup CR2 refused. A keyless preset plan's staged
          after-state is already on the canvas when this card mounts, so the
          accessible twin belongs beside the card, exactly as it does beside a
          proposal review. The card's own `Approve Plan` and `Decline Plan`
          remain the only decision controls on the desktop column.
        */}
        {/*
          CR3c — the handle, on the seat that actually produces the program's
          headline moment. cr2's preset-born steps merge click-free after
          `Approve Plan` (ADR 0021 Decision 4), so this card IS the review at
          which a magnitude can still be authored. The rail mounts beside it
          under the ADR 0034 second amendment; releasing stages a value and
          re-displays it on the step row, and the card's own `Approve Plan`
          remains the only thing that approves anything.
        */}
        {planStrengthBinding === null ? null : (
          <AgentRunDeferredSurface>
            <AgentProposalStrengthRail
              binding={planStrengthBinding}
              onKeyboardCancel={(origin, isCurrent) => scheduleAgentRunStrengthCancelFocus({
                focus, isCurrent, origin, targets: ['planReviewHeading'],
              })}
              onPublish={setStrengthPresentation}
            />
          </AgentRunDeferredSurface>
        )}
        {canvasReply?.kind === 'plan' ? (
          <AgentCanvasReplyHost
            canvasReply={canvasReply}
            frameMeasurements={canvasReplyFrameMeasurements}
            instantFrameGroup={instantFrameGroup}
            instantSelectedFrameId={instantSelectedFrameId}
            onApprove={canvasReplyApprove}
            onSelectCommittedFrame={canvasReplySelectCommittedFrame}
            onSelectProposalFrame={canvasReplySelectProposalFrame}
            strength={strengthPresentation}
          />
        ) : null}
        </>
      ) : null}
      {pendingProposalReview ? (
        <>
          {pendingProposalReview.details ? (
            <section
              aria-label="Exact proposal review details"
              className="mt-2 rounded border border-accent bg-accent-surface p-3"
            >
              <h3
                className="focus-ring rounded text-[12px] font-medium text-primary"
                data-agent-run-sheet-focus-target="true"
                ref={focus.bind('proposalDetailsHeading')}
                tabIndex={-1}
              >
                {pendingProposalReview.details.title}
              </h3>
              <ProposalReviewDetailsBody
                details={pendingProposalReview.details}
              />
            </section>
          ) : null}
          <ProposalOutcomeMemoryNote presentation={proposalOutcomeMemory} />
          {pendingProposalReview.expectation ? (
            <>
              <ProposalExpectationNotice
                expectation={pendingProposalReview.expectation}
              />
              {/* AX25 / ADR 0062 — the pre-authorization opt-in sits right
                  beside the displayed prediction it is conditioned on. It
                  renders nothing until the workspace lane wires
                  `onPreauthorizeRepairChange` and the two gate props. */}
              <AgentRepairPreauthorizationOptIn
                checked={preauthorizeRepairChecked ?? false}
                deferredToMilestone={preauthorizeRepairDeferredToMilestone ?? true}
                expectationPresent={true}
                onPreauthorizeRepairChange={onPreauthorizeRepairChange}
                retryEligible={preauthorizeRepairRetryEligible ?? false}
              />
            </>
          ) : null}
          {proposalOptionComparison ? (
            <AgentRunDeferredSurface>
              <ProposalOptionsSheet
                autoFocusInitial={
                  onProposalOptionInitialAttachment === undefined
                }
                initialOptionRef={bindProposalOptionInitial}
                key={proposalOptionComparison.generation}
                onDiscard={discardProposalOptions}
                onSelectVariant={selectStrengthVariant}
                planRelation={pendingProposalReview.planRelation}
                target={pendingProposalReview.details?.target ?? null}
                variants={proposalOptionComparison.set.variants}
              />
            </AgentRunDeferredSurface>
          ) : (
            <>
              {/* Eligible local proposals use the rail; other requests retain only applicable preview controls. */}
              {pendingProposalReview.previewRequest && strengthBinding === null ? (
                <AgentRunDeferredSurface>
                  <ProposalPreviewControls
                    busy={proposalPreviewBusy}
                    compareOptionsRef={focus.bind('compareOptionsButton')}
                    image={proposalPreviewImage}
                    localCanvasRoute={canvasReply !== null}
                    comparisonAvailable={proposalStrengthFixedEligibleV1(pendingProposalReview.previewRequest)}
                    notice={proposalPreviewNotice}
                    onCompareOptions={compareProposalOptions}
                    onPreview={previewPendingProposal}
                  />
                </AgentRunDeferredSurface>
              ) : null}
              {strengthBinding === null ? null : (
                <AgentRunDeferredSurface>
                  <AgentProposalStrengthRail
                    binding={strengthBinding}
                    onKeyboardCancel={(origin, isCurrent) => scheduleAgentRunStrengthCancelFocus({
                      focus, isCurrent, origin, targets: ['proposalDetailsHeading', 'decisionHeading'],
                    })}
                    onPublish={setStrengthPresentation}
                  />
                </AgentRunDeferredSurface>
              )}
              {canvasReply?.kind === 'proposal' ? (
                <AgentCanvasReplyHost
                  canvasReply={canvasReply}
                  frameMeasurements={canvasReplyFrameMeasurements}
                  instantFrameGroup={instantFrameGroup}
                  instantSelectedFrameId={instantSelectedFrameId}
                  onApprove={canvasReplyApprove}
                  onSelectCommittedFrame={canvasReplySelectCommittedFrame}
                  onSelectProposalFrame={canvasReplySelectProposalFrame}
                  strength={strengthPresentation}
                />
              ) : null}
              <ProposalConfidenceChip
                copyContext={proposalConfidenceOutcomeCopyContextV1({
                  activeRunSource,
                  expectation: pendingProposalReview.expectation,
                  proposal: pendingProposalReview.proposal,
                })}
                confidence={deriveProposalConfidenceV1({
                  planRelation: pendingProposalReview.planRelation,
                  expectationOk:
                    pendingProposalReview.expectation?.ok === true,
                  shortfallEntries: repairShortfall.length,
                  deferredVerdicts: deferredResults
                    .map((card) => card.verdict?.verdict)
                    .filter(
                      (verdict): verdict is 'pass' | 'fail' | 'unverifiable' =>
                        verdict !== undefined,
                    ),
                  keptThisKindBefore: proposalOutcomeMemory !== null,
                  // Both are outside this region (intake-side preflight; a
                  // workspace ref with no prop) and stay null until the
                  // workspace lane supplies them. Never inferred locally.
                  preflightScore: null,
                  repeatedPolicyRejections: null,
                })}
              />
              <StepExplanationCard
                allowlist={allowlistStateRef.current}
                documentId={pendingProposalReview.document.id}
                expectation={pendingProposalReview.expectation}
                proposal={pendingProposalReview.proposal}
                runId={runIdRef.current ?? ''}
                trustMode={trustDialModeRef.current}
              />
            </>
          )}
          {/* Inspection hides the conversation without replacing its native feedback field. */}
          <div hidden={proposalOptionComparison !== null || proposalPreviewBusy}>
            <AgentRunDeferredSurface>
              <AgentConversationThread
                conversation={pendingProposalReview.conversation}
                feedbackDraft={proposalFeedbackDraft}
                feedbackFieldRef={proposalOptionComparison !== null || proposalPreviewBusy ? undefined : focus.bind('feedbackField')}
                feedbackNotice={feedbackNotice}
                feedbackRecipientLabel={agentRunProviderRecipientLabelV1(
                  activeRunSource,
                )}
                proposalActionId={pendingProposalReview.actionId}
                onApprove={() => {
                  if (proposalFeedbackDraft?.canInspect()) resolvePendingProposalReview('approve', pendingProposalReview);
                }}
                onRevise={() => {
                  if (proposalFeedbackDraft?.canInspect()) resolvePendingProposalReview('revise', pendingProposalReview);
                }}
                onSendFeedback={activeRunSource === 'local-planner' ? undefined : (text) => submitOperatorFeedback(text, pendingProposalReview)}
                onStop={stopOrClear}
              />
            </AgentRunDeferredSurface>
          </div>
        </>
      ) : null}
      {/*
        CR4-mount — the same host, for a live run-history group (north-star
        § 11.21). It renders only where cr1's does not: an admitted Instant
        window is the state in which nothing is pending review, and without
        this mount the hold-to-compare, the filmstrip and the two-press rewind
        have no host on screen during ordinary Instant work.
      */}
      {instantHost === null ? null : (
        <AgentInstantCanvasReplyHost
          exit={instantExit}
          frameMeasurements={canvasReplyFrameMeasurements}
          group={instantHost.group}
          keep={instantHost.keep}
          // Back to Review only when there IS a review to go back to; on the
          // ordinary Instant seat there is none, and the fixed control is
          // absent rather than returning to nowhere.
          onReturnToReview={
            pendingPlanReview || pendingProposalReview
              ? canvasReplySelectCommittedFrame
              : null
          }
          selectedFrameId={instantSelectedFrameId}
        />
      )}
      {renderedResultConversation && !pendingProposalReview ? (
        <>
          <AgentRunDeferredSurface>
            <AgentConversationThread
              conversation={renderedResultConversation}
              milestoneDiff={resultDiff}
              onKeepResult={() => {
                void keepReviewedResult();
              }}
              onStop={stopOrClear}
              onUndo={undoReviewedResult}
              resultSettlementBusy={resultSettlementBusy}
            />
          </AgentRunDeferredSurface>
          {resultVerdict ? (
            <OutcomeVerdictBadge evaluation={resultVerdict} />
          ) : null}
        </>
      ) : null}
      {renderedResultConversation && !pendingProposalReview ? (
        <AgentPlanningExampleOptIn
          checked={rememberKeptResult}
          disabled={resultSettlementBusy}
          onCheckedChange={setRememberKeptResult}
        />
      ) : null}
      {deferredResults.length > 0 && !controllerRef.current ? (
        <AgentRunDeferredSurface>
          <DeferredMilestoneReview
            onKeep={keepDeferredResult}
            onUndo={undoDeferredResult}
            results={deferredResults}
          />
        </AgentRunDeferredSurface>
      ) : null}
      {repairOffer && !controllerRef.current ? (
        <AgentRepairOfferCard
          attemptsUsed={repairOffer.attemptsUsed}
          distanceBp={repairOffer.distanceBp}
          maxAttempts={MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET}
          onKeepReviewing={declineRepairOffer}
          onUndoAndRetry={acceptRepairOffer}
          previousDistanceBp={repairOffer.previousDistanceBp}
          shortfall={repairOffer.shortfall}
        />
      ) : null}
      {!repairOffer && repairShortfall.length > 0 ? (
        <RevertedAttemptShortfall shortfall={repairShortfall} />
      ) : null}
      {hasRunReceipt || rollbackContext !== null ? (
        <>
          <AgentRunDeferredSurface>
            <RunRollbackControl
              key={rollbackContext?.firstMutationActionId ?? 'no-proven-run'}
              onRollback={onRollback}
              plan={rollbackPlan}
            />
          </AgentRunDeferredSurface>
          <AgentRunDeferredSurface>
            <RunCheckpointList
              key={
                (rollbackContext?.firstMutationActionId ?? 'no-proven-run') +
                '-checkpoints'
              }
              offers={rewindOffers}
              onRewind={onRewind}
            />
          </AgentRunDeferredSurface>
        </>
      ) : null}
      {!hasRunReceipt &&
      rollbackContext === null &&
      rewindRehydrationRefusal !== null ? (
        <p
          className="mt-2 text-[10px] leading-4 text-muted"
          data-testid="agent-run-rewind-rehydration-refusal"
        >
          {'Rewind unavailable: ' +
            AGENT_RUN_ROLLBACK_REFUSAL_COPY[rewindRehydrationRefusal]}
        </p>
      ) : null}
      {terminalStage && hasRunReceipt && deferredResults.length === 0 ? (
        <AgentRunDeferredSurface>
          <SaveRunAsProcedure
            allowLocalSkillSave={
              stage === 'finished' &&
              (statusCode === 'agent-completed' ||
                statusCode === 'local-agent-completed') &&
              !rendererRecoveryRequired &&
              planUnservedClausesRef.current === null
            }
            ledger={acceptedMutationLedger}
            mutationsUsed={mutations}
            onOpenProcedureWorkspace={openProcedureSetup}
            visible
          />
        </AgentRunDeferredSurface>
      ) : null}
      {terminalStage && hasRunReceipt && deferredResults.length === 0 ? (
        <AgentRunDeferredSurface>
          <ApplyRunToProject
            busy={handoffBusy}
            /*
              CR9b — CR9 § 3B's reachable branch, gated inside the control on
              five values this region already holds or now relays. Every one of
              them is optional there and defaults to the refusing answer, so a
              provider seat, an un-kept run, or a run with no Assignment renders
              the ADR 0028 bridge byte-for-byte and fetches nothing new.
            */
            keptCanaryWitness={keptCanaryWitness}
            planUnservedClausesRef={planUnservedClausesRef}
            readAssignmentIdentity={readAssignmentIdentity}
            runId={runIdRef.current}
            runSource={activeRunSource}
            ledger={acceptedMutationLedger}
            mutationsUsed={mutations}
            onOpenAutomateProject={openAutomateProjectForMintedRecipe}
            onNavigateAutomateProject={navigateAutomateProjectForMintedRecipe}
            isRecipeHandoffCurrent={isRecipeHandoffCurrent}
            projects={libraryProjects}
            visible
          />
        </AgentRunDeferredSurface>
      ) : null}
      {/*
        AX11 note: the post-run Refine card (`RunRefineCard`, proven in
        isolation in AgentRunDecisionPresentation) is deliberately NOT mounted
        yet — by owner decision it ships zero bytes until the workspace lane
        supplies its `onRefine` consumer and the verbatim prior goal, at which
        point the mount lands here beside the two terminal-stage surfaces
        above, under the same gate plus the card's own ledger gates.
      */}
    </AgentRunRegion>
  );
}
