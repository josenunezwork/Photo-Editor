/**
 * ADR 0031 — the workspace-side builders for the model-facing feedback fields
 * `outcomeFeedback` and `policyFeedback`.
 *
 * Both builders are pure projections of harness-computed local facts onto the
 * pinned wire shapes, and both END by running the strict wire parser on their
 * own output: anything the parser would refuse is never staged for a turn
 * (fail closed, never repair). They are an information channel only — closed
 * vocabularies and bounded basis-point integers; nothing here executes,
 * grants, or refunds anything.
 */
import type { AgentExecutionPolicyCode } from '@/lib/automation/agent/agentExecutionPolicy';
import type {
  AgentOutcomeEvaluationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { agentPolicyFeedbackHintForCodeV1 } from '@/lib/automation/agent/agentPolicyFeedback';
import {
  agentOutcomeDistanceBpV1,
  type AgentRepairFailureContextEntryV1,
} from '@/lib/automation/agent/review/agentRepairLoop';
import {
  MAX_AGENT_OUTCOME_FEEDBACK_ROWS_V1,
  parseAgentOutcomeFeedbackV1,
  parseAgentPolicyFeedbackV1,
  type AgentOutcomeFeedbackV1,
  type AgentPolicyFeedbackV1,
  type AgentToolNameV1,
} from '@/lib/automation/agent/agentRunProtocol';

function clampBp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, Math.round(value)));
}

/**
 * Projects a local outcome evaluation (plus the already-computed signed repair
 * shortfall) onto the ADR 0031 `outcomeFeedback` wire shape. Returns null when
 * the projection would not survive the strict wire parser.
 */
export function buildAgentOutcomeFeedbackV1(
  evaluation: AgentOutcomeEvaluationV1,
  shortfall: readonly AgentRepairFailureContextEntryV1[],
): AgentOutcomeFeedbackV1 | null {
  const assertions = evaluation.perAssertion
    .slice(0, MAX_AGENT_OUTCOME_FEEDBACK_ROWS_V1)
    .map((result) => ({
      metric: result.metric,
      comparator: result.expected.comparator,
      targetLoBp: clampBp(result.expected.rangeBp[0] ?? 0, 0, 10_000),
      targetHiBp: clampBp(result.expected.rangeBp[1] ?? 0, 0, 10_000),
      beforeBp:
        result.observed.beforeBp === null
          ? null
          : clampBp(result.observed.beforeBp, 0, 10_000),
      afterBp:
        result.observed.afterBp === null
          ? null
          : clampBp(result.observed.afterBp, 0, 10_000),
      deltaBp:
        result.deltaBp === null ? null : clampBp(result.deltaBp, -10_000, 10_000),
      pass: result.ok,
    }));
  const shortfallRows = shortfall
    .filter((entry) => entry.observedBp !== null)
    .slice(0, MAX_AGENT_OUTCOME_FEEDBACK_ROWS_V1)
    .map((entry) => ({
      metric: entry.metric,
      comparator: entry.comparator,
      observedBp: clampBp(entry.observedBp ?? 0, 0, 10_000),
      targetLoBp: clampBp(entry.targetBp[0] ?? 0, 0, 10_000),
      targetHiBp: clampBp(entry.targetBp[1] ?? 0, 0, 10_000),
      shortfallBp: clampBp(entry.shortfallBp, -10_000, 10_000),
    }));
  const candidate = {
    verdict: evaluation.verdict,
    assertions,
    // An unmeasurable aggregate reads as 0; the `unverifiable` verdict beside
    // it states why, so a zero never masquerades as convergence.
    aggregateDistanceBp: clampBp(
      agentOutcomeDistanceBpV1(evaluation) ?? 0,
      0,
      60_000,
    ),
    // Absent-when-empty: no empty arrays on the wire.
    ...(shortfallRows.length > 0 ? { shortfall: shortfallRows } : {}),
  };
  return parseAgentOutcomeFeedbackV1(candidate);
}

/**
 * Projects one closed policy rejection onto the ADR 0031 `policyFeedback`
 * shape. The hint id is resolved from the exhaustive code→hint map, so the
 * pair is pinned by construction; codes that never produce feedback (allowed
 * dispositions, completion) and unknown codes return null.
 */
export function buildAgentPolicyFeedbackV1(
  tool: AgentToolNameV1,
  code: AgentExecutionPolicyCode | string,
): AgentPolicyFeedbackV1 | null {
  const hint = agentPolicyFeedbackHintForCodeV1(code);
  if (!hint) return null;
  return parseAgentPolicyFeedbackV1({ tool, code, hint });
}
