import type { AgentLocalPlannerRefusalCodeV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';

import { AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1, AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1 } from './benchmarkClaims';
import type { AgentBenchmarkPredicateResultV1 } from './benchmarkPredicates';
import {
  AGENT_TASK_SUCCESS_SCOREBOARD_V1,
  parseAgentTaskSuccessScoreboardV1,
  type AgentTaskSuccessScoreboardV1,
  type AgentTaskSuccessTaskResultV1,
  type AgentTaskSuccessVerdictV1,
} from './benchmarkScoreboard';
import {
  AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1,
  AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
  AGENT_BENCHMARK_SUITE_DIGEST_V1,
  AGENT_BENCHMARK_TASKS_V1,
  agentBenchmarkTaskById,
} from './benchmarkTasks';

/*
 * AX30 — the deterministic lexicon planner's scoreboard row, derived.
 *
 * FA7 Stage A shipped the instrument and zero measurements. This module is
 * the derivation half of the first measurement: given the evaluated
 * predicate results of one execution of every V1 task, it derives the one
 * `AgentTaskSuccessRowV1` for the local planner, and validates the finished
 * board through the existing fail-closed scoreboard parser rather than
 * restating any of its rules.
 *
 * THE VERDICT DERIVATION IS THE MEASUREMENT'S SEMANTICS:
 *
 * - A `refusal-honesty` task whose `planner-refusal` predicate passes is
 *   `refused`, carrying its exact observed closed refusal code.
 * - Otherwise every predicate counts. Any failing predicate makes the task
 *   `fail` — a wrong result is a failure even when another witness is
 *   missing. Else any unverifiable, evidence-missing, or malformed predicate
 *   makes the task `unverifiable` — an honest absence, never a near-pass.
 *   Else the task is `pass`.
 * - `not-run` is reserved for tasks that never executed. Under the executing
 *   harness every task runs, so this module never emits it.
 *
 * The row records what the deterministic planner did, under the claims block
 * committed beside it: a measurement, not a gate; failures are the
 * deliverable; no pass threshold exists. Nothing here asserts a pass rate,
 * a distribution, or a score — and nothing that ships may import this
 * module, which the whole-dist forbidden-prefix scan enforces.
 */

export const AGENT_BENCHMARK_BASELINE_MODEL_ID_V1 = 'agent-local-planner-v1';

/**
 * One executed task's evaluated evidence: the predicate results aligned
 * index-for-index with the task's declared predicates, the mutations the
 * executors actually committed, and the planner's refusal code when the goal
 * never produced a call.
 */
export interface AgentBenchmarkExecutedTaskOutcomeV1 {
  readonly taskId: string;
  readonly predicateResults: readonly AgentBenchmarkPredicateResultV1[];
  readonly observedMutations: number;
  readonly refusalCode: AgentLocalPlannerRefusalCodeV1 | null;
}

function verdictForOutcome(
  outcome: AgentBenchmarkExecutedTaskOutcomeV1,
  refusalPassed: boolean,
): AgentTaskSuccessVerdictV1 {
  if (refusalPassed) return 'refused';
  if (outcome.predicateResults.some((result) => result.code === 'predicate-fail')) return 'fail';
  const unverifiable = outcome.predicateResults.some((result) =>
    result.code === 'predicate-unverifiable'
    || result.code === 'evidence-missing'
    || result.code === 'predicate-malformed');
  return unverifiable ? 'unverifiable' : 'pass';
}

/**
 * Derives one task's scoreboard result, or null when the outcome does not
 * describe a known task with one result per declared predicate. Fail closed:
 * a shape this module cannot vouch for never becomes a row entry.
 */
export function deriveAgentBenchmarkBaselineResultV1(
  outcome: AgentBenchmarkExecutedTaskOutcomeV1,
): AgentTaskSuccessTaskResultV1 | null {
  const task = agentBenchmarkTaskById(outcome.taskId);
  if (!task || outcome.predicateResults.length !== task.predicates.length) return null;
  if (!Number.isSafeInteger(outcome.observedMutations) || outcome.observedMutations < 0) return null;
  const refusalIndex = task.predicates.findIndex((predicate) => predicate.kind === 'planner-refusal');
  const refusalPassed = task.family === 'refusal-honesty'
    && refusalIndex >= 0
    && outcome.predicateResults[refusalIndex]?.code === 'predicate-pass'
    && outcome.refusalCode !== null;
  const verdict = verdictForOutcome(outcome, refusalPassed);
  return Object.freeze({
    taskId: task.id,
    verdict,
    runVerdicts: Object.freeze([verdict]),
    plannedMutations: task.plannedMutations,
    observedMutations: outcome.observedMutations,
    refusalCode: verdict === 'refused' ? outcome.refusalCode : null,
    runsAgree: null,
  });
}

/**
 * Derives the full one-row scoreboard for the deterministic lexicon planner
 * from one executed outcome per V1 task, then round-trips it through the
 * existing fail-closed parser so every schema rule — the exact task set, the
 * pinned suite digest, the byte-identical claims block — is enforced by the
 * one place that owns it. Returns null when anything falls short.
 */
export function deriveAgentBenchmarkBaselineScoreboardV1(
  outcomes: readonly AgentBenchmarkExecutedTaskOutcomeV1[],
): AgentTaskSuccessScoreboardV1 | null {
  const results: AgentTaskSuccessTaskResultV1[] = [];
  for (const outcome of outcomes) {
    const result = deriveAgentBenchmarkBaselineResultV1(outcome);
    if (!result) return null;
    results.push(result);
  }
  return parseAgentTaskSuccessScoreboardV1({
    version: AGENT_TASK_SUCCESS_SCOREBOARD_V1,
    suite: {
      taskCount: AGENT_BENCHMARK_TASKS_V1.length,
      maxPlannedMutations: AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
      ledgerMutationCeiling: AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1,
    },
    claims: [...AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1],
    exclusions: [...AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1],
    rows: [{
      modelId: AGENT_BENCHMARK_BASELINE_MODEL_ID_V1,
      runsPerTask: 1,
      profile: 'interactive-s',
      budget: {
        maxTurns: AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns,
        maxMutations: AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations,
        maxVisualObservations: AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations,
      },
      suiteDigest: AGENT_BENCHMARK_SUITE_DIGEST_V1,
      results,
    }],
  });
}
