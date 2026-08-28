import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';

import {
  AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1,
  AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1,
} from './benchmarkClaims';
import {
  AGENT_TASK_SUCCESS_SCOREBOARD_V1,
  canonicalAgentTaskSuccessScoreboardV1,
  parseAgentTaskSuccessScoreboardV1,
  type AgentTaskSuccessScoreboardV1,
} from './benchmarkScoreboard';
import {
  AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1,
  AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
  AGENT_BENCHMARK_SUITE_DIGEST_V1,
  AGENT_BENCHMARK_TASKS_V1,
} from './benchmarkTasks';

const DOCS_DIRECTORY = resolve(
  import.meta.dirname,
  '../../../../docs/benchmarks/agent-task-success',
);

function board(runsPerTask: 1 | 3 = 1): AgentTaskSuccessScoreboardV1 {
  return {
    version: AGENT_TASK_SUCCESS_SCOREBOARD_V1,
    suite: {
      taskCount: AGENT_BENCHMARK_TASKS_V1.length,
      maxPlannedMutations: AGENT_BENCHMARK_MAX_PLANNED_MUTATIONS_V1,
      ledgerMutationCeiling: AGENT_BENCHMARK_LEDGER_MUTATION_CEILING_V1,
    },
    claims: [...AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1],
    exclusions: [...AGENT_TASK_SUCCESS_CLAIM_EXCLUSIONS_V1],
    rows: [{
      modelId: 'agent-local-planner-v1',
      runsPerTask,
      profile: 'interactive-s',
      budget: { ...AGENT_RUN_DEFAULT_BUDGET_V1 },
      suiteDigest: AGENT_BENCHMARK_SUITE_DIGEST_V1,
      results: AGENT_BENCHMARK_TASKS_V1.map((task) => ({
        taskId: task.id,
        verdict: 'not-run' as const,
        runVerdicts: runsPerTask === 1
          ? ['not-run' as const]
          : ['not-run' as const, 'not-run' as const, 'not-run' as const],
        plannedMutations: task.plannedMutations,
        observedMutations: 0,
        refusalCode: null,
        runsAgree: runsPerTask === 1 ? null : true,
      })),
    }],
  };
}

function replaceFirstResult(
  source: AgentTaskSuccessScoreboardV1,
  replacement: Readonly<Record<string, unknown>>,
): unknown {
  const row = source.rows[0];
  if (!row) throw new Error('Expected the test scoreboard row.');
  return {
    ...source,
    rows: [{
      ...row,
      results: [{ ...row.results[0], ...replacement }, ...row.results.slice(1)],
    }],
  };
}

describe('agent task-success scoreboard', () => {
  it('round-trips one canonical, byte-stable V1 board', () => {
    const parsed = parseAgentTaskSuccessScoreboardV1(board());
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    const first = canonicalAgentTaskSuccessScoreboardV1(parsed);
    const reparsed = parseAgentTaskSuccessScoreboardV1(JSON.parse(first));
    expect(reparsed).not.toBeNull();
    expect(canonicalAgentTaskSuccessScoreboardV1(reparsed!)).toBe(first);
  });

  it('rejects unknown and duplicate task ids', () => {
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(board(), {
      taskId: 'not-in-the-suite',
    }))).toBeNull();
    const source = board();
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(source, {
      taskId: source.rows[0]?.results[1]?.taskId,
    }))).toBeNull();
  });

  it('rejects claims drift and malformed result truth', () => {
    const claimsDrift = board();
    expect(parseAgentTaskSuccessScoreboardV1({
      ...claimsDrift,
      claims: [`${claimsDrift.claims[0]}x`, ...claimsDrift.claims.slice(1)],
    })).toBeNull();
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(board(), {
      verdict: 'unexpected-verdict',
    }))).toBeNull();
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(board(), {
      plannedMutations: 5,
    }))).toBeNull();
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(board(), {
      runsAgree: true,
    }))).toBeNull();
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(board(), {
      runVerdicts: [],
    }))).toBeNull();
    const wrongDigest = board();
    expect(parseAgentTaskSuccessScoreboardV1({
      ...wrongDigest,
      rows: [{ ...wrongDigest.rows[0], suiteDigest: '1'.repeat(64) }],
    })).toBeNull();
  });

  it('retains every N=3 verdict and derives agreement instead of trusting it', () => {
    const threeRuns = board(3);
    const targetId = threeRuns.rows[0]?.results[0]?.taskId;
    expect(parseAgentTaskSuccessScoreboardV1(threeRuns)?.rows[0]?.results
      .find((result) => result.taskId === targetId))
      .toMatchObject({
        verdict: 'not-run',
        runVerdicts: ['not-run', 'not-run', 'not-run'],
        runsAgree: true,
      });
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(threeRuns, {
      runVerdicts: ['not-run', 'fail', 'not-run'],
      runsAgree: false,
    }))?.rows[0]?.results.find((result) => result.taskId === targetId)).toMatchObject({
      runVerdicts: ['not-run', 'fail', 'not-run'],
      runsAgree: false,
    });
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(threeRuns, {
      runVerdicts: ['not-run', 'fail', 'not-run'],
      runsAgree: true,
    }))).toBeNull();
    expect(parseAgentTaskSuccessScoreboardV1(replaceFirstResult(threeRuns, {
      verdict: 'fail',
    }))).toBeNull();
  });

  it('keeps the committed documentation set exact and the claims byte-identical', async () => {
    const files = (await readdir(DOCS_DIRECTORY)).sort();
    // AX30: the deterministic lexicon baseline row joined the Stage A pair.
    // Still an exact pin — a new file here must be added deliberately — and
    // the JSON loop below now actually parses the committed scoreboard.
    expect(files).toEqual(['README.md', 'schema.md', 'scoreboard.v1.json']);
    const readme = await readFile(resolve(DOCS_DIRECTORY, 'README.md'), 'utf8');
    for (const claim of AGENT_TASK_SUCCESS_CLAIMS_BLOCK_V1) expect(readme).toContain(claim);
    for (const file of files.filter((name) => name.endsWith('.json'))) {
      const parsed = parseAgentTaskSuccessScoreboardV1(
        JSON.parse(await readFile(resolve(DOCS_DIRECTORY, file), 'utf8')),
      );
      expect(parsed, file).not.toBeNull();
    }
  });

  // Deliberately no score assertions: this schema is a measurement contract, not a gate.
  it('accepts the honest Stage A empty-row state', () => {
    expect(parseAgentTaskSuccessScoreboardV1({ ...board(), rows: [] })?.rows).toEqual([]);
  });
});
