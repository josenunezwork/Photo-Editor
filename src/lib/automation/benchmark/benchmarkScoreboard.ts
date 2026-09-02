import {
  AGENT_LOCAL_PLANNER_REFUSAL_CODES,
  type AgentLocalPlannerRefusalCodeV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AUTOMATION_CORE_BUDGETS,
  canonicalStableJson,
  readDenseDataArray,
  readExactDataRecord,
} from '@/lib/automation/core';

import {
  AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1,
  AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1,
} from './benchmarkClaims';
import {
  AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1,
  AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
  AGENT_BENCHMARK_SUITE_DIGEST_V1,
  AGENT_BENCHMARK_TASK_IDS_V1,
  AGENT_BENCHMARK_TASKS_V1,
  agentBenchmarkTaskById,
} from './benchmarkTasks';

export const AGENT_TASK_SUCCESS_SCOREBOARD_V1 = 'agent-task-success-scoreboard-v1';
export const AGENT_TASK_SUCCESS_VERDICTS_V1 = Object.freeze([
  'pass',
  'fail',
  'refused',
  'unverifiable',
  'not-run',
] as const);
export type AgentTaskSuccessVerdictV1 = typeof AGENT_TASK_SUCCESS_VERDICTS_V1[number];

export interface AgentTaskSuccessTaskResultV1 {
  readonly taskId: string;
  readonly verdict: AgentTaskSuccessVerdictV1;
  readonly runVerdicts: readonly AgentTaskSuccessVerdictV1[];
  readonly plannedMutations: number;
  readonly observedMutations: number;
  readonly refusalCode: AgentLocalPlannerRefusalCodeV1 | null;
  readonly runsAgree: boolean | null;
}

export interface AgentTaskSuccessRowV1 {
  readonly modelId: string;
  readonly runsPerTask: number;
  readonly profile: 'interactive-s';
  readonly budget: Readonly<{
    maxTurns: number;
    maxMutations: number;
    maxVisualObservations: number;
  }>;
  readonly suiteDigest: string;
  readonly results: readonly AgentTaskSuccessTaskResultV1[];
}

export interface AgentTaskSuccessScoreboardV1 {
  readonly version: typeof AGENT_TASK_SUCCESS_SCOREBOARD_V1;
  readonly suite: Readonly<{
    taskCount: number;
    maxPlannedMutations: number;
    ledgerMutationCeiling: number;
  }>;
  readonly claims: readonly string[];
  readonly exclusions: readonly string[];
  readonly rows: readonly AgentTaskSuccessRowV1[];
}

// Three complete 28-task rows stay within AUTOMATION_CORE_BUDGETS.parser's
// 1,024-node canonicalization bound; four cannot be represented honestly.
const SCOREBOARD_MAX_ROWS = 3;

function compareStrings(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sameStrings(left: readonly unknown[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

function natural(value: unknown, maximum: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= maximum;
}

function parseTaskResult(
  input: unknown,
  runsPerTask: number,
): AgentTaskSuccessTaskResultV1 | null {
  const raw = readExactDataRecord(input, {
    required: [
      'taskId',
      'verdict',
      'runVerdicts',
      'plannedMutations',
      'observedMutations',
      'refusalCode',
      'runsAgree',
    ],
  });
  if (!raw || typeof raw.taskId !== 'string') return null;
  const task = agentBenchmarkTaskById(raw.taskId);
  if (!task || !AGENT_TASK_SUCCESS_VERDICTS_V1.includes(raw.verdict as AgentTaskSuccessVerdictV1)) return null;
  const rawRunVerdicts = readDenseDataArray(raw.runVerdicts, 3);
  if (!rawRunVerdicts || rawRunVerdicts.length !== runsPerTask
    || rawRunVerdicts.some((entry) => !AGENT_TASK_SUCCESS_VERDICTS_V1.includes(
      entry as AgentTaskSuccessVerdictV1,
    ))) return null;
  const runVerdicts = rawRunVerdicts as AgentTaskSuccessVerdictV1[];
  if (!natural(raw.plannedMutations, AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1)
    || raw.plannedMutations !== task.plannedMutations
    || !natural(raw.observedMutations, AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations)) return null;
  const refusalCode = raw.refusalCode;
  if (refusalCode !== null
    && (typeof refusalCode !== 'string'
      || !AGENT_LOCAL_PLANNER_REFUSAL_CODES.includes(refusalCode as AgentLocalPlannerRefusalCodeV1))) return null;
  const verdict = raw.verdict as AgentTaskSuccessVerdictV1;
  if (runVerdicts[0] !== verdict) return null;
  if ((verdict === 'refused') !== (refusalCode !== null)) return null;
  if (verdict === 'not-run' && raw.observedMutations !== 0) return null;
  const computedAgreement = runVerdicts.every((entry) => entry === runVerdicts[0]);
  if (runsPerTask === 1
    ? raw.runsAgree !== null
    : typeof raw.runsAgree !== 'boolean' || raw.runsAgree !== computedAgreement) return null;
  return Object.freeze({
    taskId: task.id,
    verdict,
    runVerdicts: Object.freeze([...runVerdicts]),
    plannedMutations: raw.plannedMutations,
    observedMutations: raw.observedMutations,
    refusalCode: refusalCode as AgentLocalPlannerRefusalCodeV1 | null,
    runsAgree: raw.runsAgree as boolean | null,
  });
}

function parseRow(input: unknown): AgentTaskSuccessRowV1 | null {
  const raw = readExactDataRecord(input, {
    required: ['modelId', 'runsPerTask', 'profile', 'budget', 'suiteDigest', 'results'],
  });
  if (!raw || typeof raw.modelId !== 'string' || raw.modelId.length < 1 || raw.modelId.length > 128
    || (raw.runsPerTask !== 1 && raw.runsPerTask !== 3)
    || raw.profile !== 'interactive-s'
    || raw.suiteDigest !== AGENT_BENCHMARK_SUITE_DIGEST_V1) return null;
  const budget = readExactDataRecord(raw.budget, {
    required: ['maxTurns', 'maxMutations', 'maxVisualObservations'],
  });
  if (!budget
    || budget.maxTurns !== AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns
    || budget.maxMutations !== AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations
    || budget.maxVisualObservations !== AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations) return null;
  const inputs = readDenseDataArray(raw.results, AGENT_BENCHMARK_TASKS_V1.length);
  if (!inputs || inputs.length !== AGENT_BENCHMARK_TASKS_V1.length) return null;
  const results: AgentTaskSuccessTaskResultV1[] = [];
  const seen = new Set<string>();
  for (const inputResult of inputs) {
    const parsed = parseTaskResult(inputResult, raw.runsPerTask);
    if (!parsed || seen.has(parsed.taskId)) return null;
    seen.add(parsed.taskId);
    results.push(parsed);
  }
  if (!sameStrings([...seen].sort(), AGENT_BENCHMARK_TASK_IDS_V1)) return null;
  results.sort((left, right) => compareStrings(left.taskId, right.taskId));
  return Object.freeze({
    modelId: raw.modelId,
    runsPerTask: raw.runsPerTask,
    profile: 'interactive-s',
    budget: Object.freeze({
      maxTurns: AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns,
      maxMutations: AGENT_RUN_DEFAULT_BUDGET_V1.maxMutations,
      maxVisualObservations: AGENT_RUN_DEFAULT_BUDGET_V1.maxVisualObservations,
    }),
    suiteDigest: raw.suiteDigest,
    results: Object.freeze(results),
  });
}

export function parseAgentTaskSuccessScoreboardV1(
  input: unknown,
): AgentTaskSuccessScoreboardV1 | null {
  const raw = readExactDataRecord(input, {
    required: ['version', 'suite', 'claims', 'exclusions', 'rows'],
  });
  if (!raw || raw.version !== AGENT_TASK_SUCCESS_SCOREBOARD_V1) return null;
  const suite = readExactDataRecord(raw.suite, {
    required: ['taskCount', 'maxPlannedMutations', 'ledgerMutationCeiling'],
  });
  if (!suite
    || suite.taskCount !== AGENT_BENCHMARK_TASKS_V1.length
    || suite.maxPlannedMutations !== AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1
    || suite.ledgerMutationCeiling !== AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1) return null;
  const claims = readDenseDataArray(raw.claims, AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1.length);
  const exclusions = readDenseDataArray(raw.exclusions, AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1.length);
  const rowInputs = readDenseDataArray(raw.rows, SCOREBOARD_MAX_ROWS);
  if (!claims || !sameStrings(claims, AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1)
    || !exclusions || !sameStrings(exclusions, AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1)
    || !rowInputs) return null;
  const rows: AgentTaskSuccessRowV1[] = [];
  const modelIds = new Set<string>();
  for (const rowInput of rowInputs) {
    const row = parseRow(rowInput);
    if (!row || modelIds.has(row.modelId)) return null;
    modelIds.add(row.modelId);
    rows.push(row);
  }
  rows.sort((left, right) => compareStrings(left.modelId, right.modelId));
  return Object.freeze({
    version: AGENT_TASK_SUCCESS_SCOREBOARD_V1,
    suite: Object.freeze({
      taskCount: AGENT_BENCHMARK_TASKS_V1.length,
      maxPlannedMutations: AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
      ledgerMutationCeiling: AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1,
    }),
    claims: Object.freeze([...AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1]),
    exclusions: Object.freeze([...AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1]),
    rows: Object.freeze(rows),
  });
}

export function canonicalAgentTaskSuccessScoreboardV1(
  board: AgentTaskSuccessScoreboardV1,
): string {
  const parsed = parseAgentTaskSuccessScoreboardV1(board);
  if (!parsed) throw new TypeError('Invalid agent task-success scoreboard.');
  return canonicalStableJson(parsed, AUTOMATION_CORE_BUDGETS.parser);
}
