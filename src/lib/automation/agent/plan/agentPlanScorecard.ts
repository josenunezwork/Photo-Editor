/**
 * AX26 — the plan prediction scorecard: predicted direction vs measured delta.
 *
 * The plan card shows closed directional predictions before approval
 * (`AgentRunPlanPredictionTemplateV1`), and the commit-time outcome evaluator
 * already measures the same closed `{metric}` vocabulary after each graded
 * mutation (`AgentOutcomeEvaluationV1`). Until this module, nothing ever
 * joined the two — a prediction was shown, a measurement was taken, and both
 * were thrown away separately. The scorecard is that join and **nothing
 * more**: one row per predicted metric, answered by the evaluator's own
 * per-assertion result, found by metric id.
 *
 * What this module deliberately does NOT do:
 *
 * - **No new measurement.** It never inspects pixels, never recomputes a
 *   delta, and carries `deltaBp` verbatim from the evaluator (null for
 *   diff-sourced metrics by construction — a valid row, not a corrupt one).
 * - **No guessing.** A null evaluation, a metric the evaluator did not
 *   measure, or an `unverifiable` result is `'unmeasured'` — the harness
 *   failing to look is never scored as the agent being wrong.
 * - **No score.** Held/missed/unmeasured are directional bookkeeping for
 *   review, not a quality judgement, an accuracy figure, or a percentage.
 * - **No authority.** {@link agentPlanScorecardActionV1} can emit exactly one
 *   decision — revoke the standing session grant — or nothing. It can never
 *   grant, extend, or re-issue one, and it fires only while at least one
 *   class is actively allowlisted: a revocation of nothing would announce an
 *   authority change that never happened.
 *
 * Pure and synchronous: no React, no store, no clock, no I/O. Everything
 * returned is frozen.
 */
import type {
  AgentOutcomeEvaluationV1,
  AgentOutcomeMetricV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import type { AgentOperationClassV1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentRunPlanPredictionTemplateV1 } from '@/lib/automation/agent/run/agentRunPlan';

export const AGENT_PLAN_SCORECARD_VERSION = 'agent-plan-scorecard-v1' as const;

/**
 * Row cap: 8 plan steps × 6 assertions per expectation ceiling. The cap
 * drops the OLDEST rows first; the counts are always recomputed from the
 * retained rows so a count can never disagree with the list it summarises.
 */
export const MAX_AGENT_PLAN_SCORECARD_ROWS = 48;

export type AgentPlanPredictionResultV1 = 'held' | 'missed' | 'unmeasured';

export interface AgentPlanScorecardRowV1 {
  readonly stepIndex: number;
  readonly metric: AgentOutcomeMetricV1;
  readonly predicted: 'increase' | 'decrease';
  readonly result: AgentPlanPredictionResultV1;
  /** Signed basis-point delta the evaluator measured, or null when unmeasured. */
  readonly deltaBp: number | null;
}

export interface AgentPlanScorecardV1 {
  readonly version: typeof AGENT_PLAN_SCORECARD_VERSION;
  readonly rows: readonly AgentPlanScorecardRowV1[];
  readonly heldCount: number;
  readonly missedCount: number;
  readonly unmeasuredCount: number;
}

const EMPTY_SCORECARD: AgentPlanScorecardV1 = Object.freeze({
  version: AGENT_PLAN_SCORECARD_VERSION,
  rows: Object.freeze([]),
  heldCount: 0,
  missedCount: 0,
  unmeasuredCount: 0,
});

export function emptyAgentPlanScorecardV1(): AgentPlanScorecardV1 {
  return EMPTY_SCORECARD;
}

/**
 * Scores one committed plan step: for each `{metric, sign}` the card showed
 * for that step, find the evaluator's result for the same metric.
 *
 * - no evaluation, no matching result, or `unverifiable` → `'unmeasured'`,
 *   `deltaBp: null` — never a miss;
 * - otherwise the evaluator's own `ok` decides `'held'` vs `'missed'`, and
 *   its `deltaBp` rides verbatim.
 */
export function scoreAgentPlanStepV1(
  stepIndex: number,
  templates: readonly AgentRunPlanPredictionTemplateV1[],
  evaluation: AgentOutcomeEvaluationV1 | null,
): readonly AgentPlanScorecardRowV1[] {
  const rows: AgentPlanScorecardRowV1[] = [];
  for (const template of templates) {
    const measured =
      evaluation?.perAssertion.find((candidate) => candidate.metric === template.metric) ?? null;
    const unmeasured = measured === null || measured.unverifiable === true;
    rows.push(
      Object.freeze({
        stepIndex,
        metric: template.metric,
        predicted: template.sign > 0 ? ('increase' as const) : ('decrease' as const),
        result: unmeasured ? ('unmeasured' as const) : measured.ok ? ('held' as const) : ('missed' as const),
        deltaBp: unmeasured ? null : measured.deltaBp,
      }),
    );
  }
  return Object.freeze(rows);
}

/**
 * Appends rows, keeping at most {@link MAX_AGENT_PLAN_SCORECARD_ROWS} by
 * dropping the oldest first, and recomputes every count from the retained
 * rows. Appending nothing returns the previous scorecard `Object.is`-unchanged.
 */
export function appendAgentPlanScorecardV1(
  previous: AgentPlanScorecardV1,
  rows: readonly AgentPlanScorecardRowV1[],
): AgentPlanScorecardV1 {
  if (rows.length === 0) return previous;
  const combined = [...previous.rows, ...rows];
  const retained = combined.slice(Math.max(0, combined.length - MAX_AGENT_PLAN_SCORECARD_ROWS));
  let heldCount = 0;
  let missedCount = 0;
  let unmeasuredCount = 0;
  for (const row of retained) {
    if (row.result === 'held') heldCount += 1;
    else if (row.result === 'missed') missedCount += 1;
    else unmeasuredCount += 1;
  }
  return Object.freeze({
    version: AGENT_PLAN_SCORECARD_VERSION,
    rows: Object.freeze(retained),
    heldCount,
    missedCount,
    unmeasuredCount,
  });
}

export type AgentPlanScorecardActionV1 =
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'revoke-standing-grant';
      classes: readonly AgentOperationClassV1[];
      reasonCode: 'plan-prediction-missed';
    }>;

const NO_ACTION: AgentPlanScorecardActionV1 = Object.freeze({ kind: 'none' as const });

/**
 * The one automatic authority change this module may propose, and it only
 * ever TIGHTENS: a measured miss against the plan's own stated direction,
 * while at least one class holds an active standing session grant, revokes
 * every active class and returns the run to per-edit review. The premise of
 * a standing grant is "this class is behaving predictably"; one measured
 * contradiction of the plan's own prediction falsifies exactly that premise.
 *
 * An `unmeasured` row never triggers it — revoking on a missing inspection
 * would be noise, not safety — and an empty class list yields `none`: there
 * is no standing authority to withdraw, and announcing a revocation that
 * changed nothing would make the run feel broken for no protection.
 */
export function agentPlanScorecardActionV1(
  scorecard: AgentPlanScorecardV1,
  activeAllowlistClasses: readonly AgentOperationClassV1[],
): AgentPlanScorecardActionV1 {
  if (scorecard.missedCount === 0) return NO_ACTION;
  if (activeAllowlistClasses.length === 0) return NO_ACTION;
  return Object.freeze({
    kind: 'revoke-standing-grant' as const,
    classes: Object.freeze([...activeAllowlistClasses]),
    reasonCode: 'plan-prediction-missed' as const,
  });
}
