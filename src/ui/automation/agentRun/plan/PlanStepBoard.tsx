import { AGENT_PLAN_MIN_STEPS_V1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  withAgentPlanKeptStepCountV1,
  withAgentPlanStepPostureV1,
  type AgentPlanEditV1,
} from '@/lib/automation/agent/plan/agentPlanEdit';
import { AGENT_PLAN_DROPPED_STEP_COPY } from '@/ui/automation/agentRun/workspace/copy';
import { AGENT_PLAN_APPROVE_THROUGH_COPY, AGENT_PLAN_EXACT_REVIEW_COPY } from './agentPlanReviewCandidateCopy';

/**
 * AX26 — the per-step plan-editing controls.
 *
 * Exactly two gestures exist, both tighten-only (`agentPlanEdit.ts` proves the
 * algebra; this component only ever calls its builders, never assembles a
 * plan or an edit by hand):
 *
 * - **"Review this step exactly"** — a checkbox, offered only when this step
 *   both mutates and is still inside the kept prefix. A non-mutating step
 *   already reviews every proposal exactly (`evaluateAgentRunPlanProposalV1`
 *   always returns `'review-now'` timing for it), so a control here would
 *   claim to do something it cannot.
 * - **"Approve through this step"** — one shared boundary choice, offered
 *   on every step from `AGENT_PLAN_MIN_STEPS_V1 - 1` to the last step. This
 *   is a native radio group spanning every mounted `PlanStepBoard` sibling
 *   that shares the group's `name`, so exactly one boundary can be selected
 *   across the whole storyboard at a time.
 *
 * Excluded steps retain their boundary control so the operator can extend
 * the prefix back toward the original proposal. Copy identifies exclusion.
 *
 * Pure presentation: every edit derives from `agentPlanEdit.ts`'s builders,
 * which are the only place a posture or a boundary is ever assembled, and
 * every builder already refuses silently rather than repairing an
 * out-of-range gesture — this component never needs its own bounds checks.
 */
export function PlanStepBoard({
  edit,
  index,
  mutates,
  onEditChange,
  stepCount,
  stepId,
}: {
  readonly edit: AgentPlanEditV1;
  readonly index: number;
  readonly mutates: boolean;
  readonly onEditChange: (edit: AgentPlanEditV1) => void;
  readonly stepCount: number;
  readonly stepId: string;
}) {
  const kept = index < edit.keptStepCount;
  const showPosture = mutates && kept;
  const offersBoundary = index >= AGENT_PLAN_MIN_STEPS_V1 - 1 && index <= stepCount - 1;

  if (!showPosture && !offersBoundary && kept) return null;

  return (
    <div
      className="mt-1.5 flex flex-col gap-1.5 border-t border-border pt-1.5"
      data-agent-plan-step-board="true"
      data-testid="agent-run-plan-step-board"
    >
      {showPosture ? (
        <label className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded border border-border bg-panel px-2 py-2 text-[12px] leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-hover has-[:checked]:border-action-border has-[:checked]:bg-accent-surface has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent motion-reduce:transition-none">
          <input
            aria-labelledby={`${stepId}-exact ${stepId}-heading`}
            aria-describedby={`${stepId}-target`}
            checked={edit.postures[index] === 'review-now'}
            className="focus-ring h-4 w-4 shrink-0 accent-accent"
            data-testid="agent-run-plan-step-posture"
            onChange={(event) =>
              onEditChange(
                withAgentPlanStepPostureV1(
                  edit,
                  index,
                  event.currentTarget.checked ? 'review-now' : 'plan-timing',
                ),
              )
            }
            type="checkbox"
          />
          <span id={`${stepId}-exact`}>{AGENT_PLAN_EXACT_REVIEW_COPY}</span>
        </label>
      ) : null}
      {offersBoundary ? (
        <label className="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded border border-border bg-panel px-2 py-2 text-[12px] leading-4 text-primary transition-colors duration-150 ease-pro hover:bg-hover has-[:checked]:border-action-border has-[:checked]:bg-accent-surface has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent motion-reduce:transition-none">
          <input
            aria-labelledby={`${stepId}-through ${stepId}-heading`}
            aria-describedby={`${stepId}-target`}
            checked={edit.keptStepCount === index + 1}
            className="focus-ring h-4 w-4 shrink-0 accent-accent"
            data-testid="agent-run-plan-step-stop-after"
            name="agent-run-plan-stop-after"
            onChange={(event) => {
              if (!event.currentTarget.checked) return;
              onEditChange(withAgentPlanKeptStepCountV1(edit, index + 1));
            }}
            type="radio"
          />
          <span id={`${stepId}-through`}>{AGENT_PLAN_APPROVE_THROUGH_COPY}</span>
        </label>
      ) : null}
      {!kept ? (
        <p className="text-[11px] leading-4 text-muted" data-testid="agent-run-plan-step-dropped">
          {AGENT_PLAN_DROPPED_STEP_COPY}
        </p>
      ) : null}
    </div>
  );
}
