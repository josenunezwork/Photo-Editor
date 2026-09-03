import type { AgentPlanScorecardV1 } from '@/lib/automation/agent/plan/agentPlanScorecard';
import { AGENT_PLAN_STANDING_APPROVAL_REVOKED_COPY } from '@/ui/automation/agentRun/workspace/copy';

/**
 * AX26 — the plan prediction scorecard chip.
 *
 * A join, rendered: the plan card shows a closed directional prediction
 * before approval, and this chip is the ONLY place the harness ever reports
 * whether one came true. It is directional bookkeeping for review, never a
 * quality judgement — no colour-only signal, no percentage, no score out of
 * ten, and no figure that could read as cost (ADR 0025; this chip is a
 * sibling of the budget HUD, never a new axis on it).
 *
 * Renders `null` when there is nothing to score — every hosted-provider run,
 * by written design (`AgentRunWorkspace.tsx`'s local-planner-only prediction
 * gate), and every local-planner run whose plan has not yet committed a
 * scored step. That emptiness is correct, not a bug.
 *
 * A revocation is announced in words, at the moment it happens, because a
 * silent authority change would make the run feel broken rather than safer.
 */
export function PlanScorecardChip({
  revoked,
  scorecard,
}: {
  /** Whether a measured miss on THIS run revoked a standing session grant. */
  readonly revoked: boolean;
  readonly scorecard: AgentPlanScorecardV1;
}) {
  if (scorecard.rows.length === 0) return null;
  return (
    <div
      className="mt-2 rounded border border-border bg-panel px-2 py-1.5 text-[11px] leading-4 text-secondary"
      data-testid="agent-run-plan-scorecard"
    >
      <p>
        Plan predictions: {scorecard.heldCount} held · {scorecard.missedCount}{' '}
        missed · {scorecard.unmeasuredCount} not measured
      </p>
      {revoked ? (
        <p className="mt-1 font-medium text-primary" data-testid="agent-run-plan-scorecard-revocation">
          {AGENT_PLAN_STANDING_APPROVAL_REVOKED_COPY}
        </p>
      ) : null}
    </div>
  );
}
