import {
  proposalStrengthContinuousEligibleV2,
  type ProposalPreviewableRequestV1,
} from '@/automationRuntime/proposalPreviewCoordinator';
import type { AgentPlanStepV1, AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';
import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentRunPlanStateV1, AgentRunPlanViewV1 } from '@/lib/automation/agent/run/agentRunPlan';
import type { Document as EditorDocument } from '@/model/Document';
import { agentProposalStrengthOperationClassV1 } from '@/ui/automation/agentRun/proposal/agentProposalStrengthSession';
import { proposalPreviewableRequest } from '@/ui/automation/agentRun/proposal/proposalReview';
import {
  AGENT_CANVAS_REPLY_FALLBACK_TARGET,
  AGENT_CANVAS_REPLY_FALLBACK_TITLE,
} from '@/ui/automation/agentRun/workspace/copy';
import type { AgentPresetPlanResolutionV1 } from './presetPlanAdmission';

/**
 * CR2b — everything the canvas needs to stage a pending plan's after-state.
 *
 * It is built once, beside the plan card's own admitted resolutions, and it
 * carries no authority: the requests are the closed previewable shapes the
 * review card already builds, and the document is the observed source the
 * Canvas fences its lease against. Non-null only for a keyless plan whose
 * EVERY mutating step resolves to a shipped-preset act in a previewable
 * family — anything else keeps `null` and behaves exactly as it does today.
 */
export interface PendingPlanCanvasStagingV1 {
  readonly actionId: string;
  readonly document: EditorDocument;
  readonly requests: readonly ProposalPreviewableRequestV1[];
  /** Closed local copy for the chip and the live sentence; never model text. */
  readonly title: string;
  readonly target: string;
  /**
   * CR3c — the one scrubbable step, or `null`.
   *
   * Non-null only for a plan with EXACTLY ONE mutating step whose preset-born
   * act lands in one of the three scalar previewable families. More than one
   * mutating step keeps `null`: the rail is a single-value control, and a
   * handle that silently scaled one step of several would misdescribe what
   * `Approve Plan` grants. The composite recipes stay out for the same reason
   * they stay out of the frame — their act mapping is private to the ghost
   * planner.
   */
  readonly strength: PendingPlanStrengthSeatV1 | null;
}

/** CR3c — everything the plan-seat rail binds to, gathered before review. */
export interface PendingPlanStrengthSeatV1 {
  /** Index into `requests`; also the plan-step index, since one step mutates. */
  readonly requestIndex: number;
  readonly stepIndex: number;
  /** The exact frozen step object of the admitted, still-proposed plan. */
  readonly step: AgentPlanStepV1;
  /** The card the operator is looking at: `proposed`, cursor 0. */
  readonly planProposed: AgentRunPlanStateV1;
  readonly operationClass: AgentOperationClassV1;
}

/**
 * CR3c — the plan rail's seat rule, stated once so it can be falsified once.
 *
 * The rail is a single-value control, so it seats only on a plan with EXACTLY
 * ONE mutating step: a handle that silently scaled one step of several would
 * misdescribe what `Approve Plan` grants, and there is no second rail to say
 * which step moved. Returns that step's plan-step index, or `-1` for no seat.
 *
 * Pure, and it grants nothing. It reads only the two index-aligned lists the
 * staging builder has already gathered from the admitted resolutions, and its
 * whole output is one index the caller uses to look a frozen step up.
 */
export function agentPlanRailSeatStepIndexV1(
  requests: readonly ProposalPreviewableRequestV1[],
  mutatingStepIndices: readonly number[],
): number {
  return requests.length === 1 ? mutatingStepIndices[0] ?? -1 : -1;
}

/**
 * CR2b — builds a pending plan's canvas staging from the same admitted preset
 * resolutions the card renders, or refuses with null.
 *
 * Fail-closed, and deliberately all-or-nothing. A mutating step whose act is
 * not a shipped-preset constant has no reviewable act before approval, and one
 * whose act must name the observed active-layer handle
 * (`actArgsNeedActiveLayer`) is run-time observation state rather than a
 * shipped value. Staging only the steps that happen to resolve would show the
 * operator fewer edits than `Approve Plan` grants — a worse surface than no
 * frame at all — so one unstageable mutating step refuses the whole frame.
 *
 * Read-only steps contribute nothing: they are absent from the request list,
 * which is exactly how the fold treats them.
 */
export function agentPlanCanvasStagingV1(
  actionId: string,
  view: AgentRunPlanViewV1,
  resolutions: readonly (AgentPresetPlanResolutionV1 | null)[],
  document: EditorDocument | null,
  // CR3c — the admitted, still-proposed plan state. The rail's release is
  // sealed to this exact object and to one of its exact frozen steps.
  planProposed: AgentRunPlanStateV1 | null,
): PendingPlanCanvasStagingV1 | null {
  if (!document) return null;
  const requests: ProposalPreviewableRequestV1[] = [];
  const mutatingStepIndices: number[] = [];
  const families: (string | null)[] = [];
  let title: string | null = null;
  let target: string | null = null;
  for (const step of view.steps) {
    if (!step.mutates) continue;
    const resolution = resolutions[step.index] ?? null;
    if (!resolution || resolution.actArgsNeedActiveLayer) return null;
    const request = proposalPreviewableRequest(
      {
        kind: 'tool-call',
        tool: resolution.act.tool,
        args: resolution.act.args,
      } as AgentProposalV1,
      document,
    );
    if (!request) return null;
    requests.push(request);
    mutatingStepIndices.push(step.index);
    families.push(request.family);
    // The first mutating step names the frame, exactly as the proposal route
    // names it from the closed local humanization.
    title ??= step.preset?.label ?? null;
    target ??= step.targetLabel;
  }
  if (requests.length === 0) return null;
  // The continuous handle needs one scalable edit and the exact reviewed step.
  const seatStepIndex = agentPlanRailSeatStepIndexV1(requests, mutatingStepIndices);
  const seatClass = seatStepIndex >= 0 && proposalStrengthContinuousEligibleV2(requests[0])
    ? agentProposalStrengthOperationClassV1(families[0])
    : null;
  const seatStep = planProposed && seatStepIndex >= 0
    ? planProposed.steps[seatStepIndex] ?? null
    : null;
  return Object.freeze({
    actionId,
    document,
    requests: Object.freeze(requests),
    title: title ?? AGENT_CANVAS_REPLY_FALLBACK_TITLE,
    target: target ?? AGENT_CANVAS_REPLY_FALLBACK_TARGET,
    strength: planProposed && seatStep && seatClass
      ? Object.freeze({
        requestIndex: 0,
        stepIndex: seatStepIndex,
        step: seatStep,
        planProposed,
        operationClass: seatClass,
      })
      : null,
  });
}
