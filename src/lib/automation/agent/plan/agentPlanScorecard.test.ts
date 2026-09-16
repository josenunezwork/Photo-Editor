import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { codeOnly } from '@/test/sourceText';

import {
  AGENT_OUTCOME_EVALUATION_V1,
  type AgentOutcomeAssertionResultV1,
  type AgentOutcomeEvaluationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  MAX_AGENT_PLAN_SCORECARD_ROWS,
  agentPlanScorecardActionV1,
  appendAgentPlanScorecardV1,
  emptyAgentPlanScorecardV1,
  scoreAgentPlanStepV1,
  type AgentPlanScorecardRowV1,
} from './agentPlanScorecard';

function assertionResult(
  overrides: Partial<AgentOutcomeAssertionResultV1> = {},
): AgentOutcomeAssertionResultV1 {
  return Object.freeze({
    metric: 'luminance-p50' as const,
    expected: Object.freeze({ comparator: 'increase' as const, rangeBp: [300, 1200] as const }),
    observed: Object.freeze({ beforeBp: 4_000, afterBp: 4_500 }),
    deltaBp: 500,
    ok: true,
    unverifiable: false,
    ...overrides,
  });
}

function evaluation(perAssertion: readonly AgentOutcomeAssertionResultV1[]): AgentOutcomeEvaluationV1 {
  const anyUnverifiable = perAssertion.some((row) => row.unverifiable);
  const anyMissed = perAssertion.some((row) => !row.ok && !row.unverifiable);
  const verdict = anyUnverifiable ? ('unverifiable' as const) : anyMissed ? ('fail' as const) : ('pass' as const);
  return Object.freeze({
    version: AGENT_OUTCOME_EVALUATION_V1,
    verdict,
    perAssertion: Object.freeze([...perAssertion]),
    copyCode: ('outcome-' + verdict) as AgentOutcomeEvaluationV1['copyCode'],
  });
}

const INCREASE_LUMINANCE = Object.freeze([
  Object.freeze({ metric: 'luminance-p50' as const, sign: 1 as const }),
]);

describe('scoreAgentPlanStepV1', () => {
  it('scores a measured held prediction with the delta carried verbatim', () => {
    const rows = scoreAgentPlanStepV1(2, INCREASE_LUMINANCE, evaluation([assertionResult()]));
    expect(rows).toEqual([
      {
        stepIndex: 2,
        metric: 'luminance-p50',
        predicted: 'increase',
        result: 'held',
        deltaBp: 500,
      },
    ]);
    expect(Object.isFrozen(rows)).toBe(true);
    expect(Object.isFrozen(rows[0])).toBe(true);
  });

  it('scores a measured out-of-range prediction as missed', () => {
    const rows = scoreAgentPlanStepV1(
      0,
      [{ metric: 'luminance-p50', sign: -1 }],
      evaluation([assertionResult({ ok: false, deltaBp: -40 })]),
    );
    expect(rows[0]?.predicted).toBe('decrease');
    expect(rows[0]?.result).toBe('missed');
    expect(rows[0]?.deltaBp).toBe(-40);
  });

  it('never invents a measurement: null, missing-metric, and unverifiable are all unmeasured', () => {
    // Acceptance criterion 8. The harness failing to look is not the agent
    // being wrong; each of these yields 'unmeasured' with a null delta.
    const nullEvaluation = scoreAgentPlanStepV1(1, INCREASE_LUMINANCE, null);
    const missingMetric = scoreAgentPlanStepV1(
      1,
      INCREASE_LUMINANCE,
      evaluation([assertionResult({ metric: 'channel-mean-red' })]),
    );
    const unverifiable = scoreAgentPlanStepV1(
      1,
      INCREASE_LUMINANCE,
      evaluation([
        assertionResult({
          ok: false,
          unverifiable: true,
          deltaBp: null,
          observed: Object.freeze({ beforeBp: null, afterBp: null }),
        }),
      ]),
    );
    for (const rows of [nullEvaluation, missingMetric, unverifiable]) {
      expect(rows).toHaveLength(1);
      expect(rows[0]?.result).toBe('unmeasured');
      expect(rows[0]?.deltaBp).toBeNull();
    }
  });

  it('returns no rows for a step that predicted nothing', () => {
    expect(scoreAgentPlanStepV1(0, [], evaluation([assertionResult()]))).toEqual([]);
  });

  it('carries a diff-metric null delta verbatim on a held row', () => {
    // Checkpoint-diff metrics have deltaBp null by construction; that is a
    // valid measured row, not an unmeasured one.
    const rows = scoreAgentPlanStepV1(
      0,
      [{ metric: 'diff-mean-delta-e', sign: 1 }],
      evaluation([
        assertionResult({
          metric: 'diff-mean-delta-e',
          expected: Object.freeze({ comparator: 'within' as const, rangeBp: [1, 800] as const }),
          observed: Object.freeze({ beforeBp: null, afterBp: 120 }),
          deltaBp: null,
        }),
      ]),
    );
    expect(rows[0]?.result).toBe('held');
    expect(rows[0]?.deltaBp).toBeNull();
  });
});

describe('appendAgentPlanScorecardV1', () => {
  it('recomputes every count from the retained rows', () => {
    const scorecard = appendAgentPlanScorecardV1(emptyAgentPlanScorecardV1(), [
      ...scoreAgentPlanStepV1(0, INCREASE_LUMINANCE, evaluation([assertionResult()])),
      ...scoreAgentPlanStepV1(
        1,
        [{ metric: 'channel-mean-red', sign: 1 }],
        evaluation([assertionResult({ metric: 'channel-mean-red', ok: false })]),
      ),
      ...scoreAgentPlanStepV1(2, INCREASE_LUMINANCE, null),
    ]);
    expect(scorecard.rows).toHaveLength(3);
    expect(scorecard.heldCount).toBe(1);
    expect(scorecard.missedCount).toBe(1);
    expect(scorecard.unmeasuredCount).toBe(1);
    expect(Object.isFrozen(scorecard)).toBe(true);
  });

  it('is Object.is-stable when appending nothing', () => {
    const scorecard = emptyAgentPlanScorecardV1();
    expect(appendAgentPlanScorecardV1(scorecard, [])).toBe(scorecard);
  });

  it('caps the rows by dropping the oldest first, with counts matching the retained list', () => {
    const held: AgentPlanScorecardRowV1 = Object.freeze({
      stepIndex: 0,
      metric: 'luminance-p50' as const,
      predicted: 'increase' as const,
      result: 'held' as const,
      deltaBp: 10,
    });
    const missed: AgentPlanScorecardRowV1 = Object.freeze({ ...held, result: 'missed' as const });
    const full = appendAgentPlanScorecardV1(
      emptyAgentPlanScorecardV1(),
      new Array(MAX_AGENT_PLAN_SCORECARD_ROWS).fill(held),
    );
    const overflowed = appendAgentPlanScorecardV1(full, [missed, missed]);
    expect(overflowed.rows).toHaveLength(MAX_AGENT_PLAN_SCORECARD_ROWS);
    // The two newest (missed) rows survived at the end; two oldest held rows fell off.
    expect(overflowed.rows[MAX_AGENT_PLAN_SCORECARD_ROWS - 1]?.result).toBe('missed');
    expect(overflowed.heldCount).toBe(MAX_AGENT_PLAN_SCORECARD_ROWS - 2);
    expect(overflowed.missedCount).toBe(2);
    expect(overflowed.heldCount + overflowed.missedCount + overflowed.unmeasuredCount).toBe(
      overflowed.rows.length,
    );
  });
});

describe('agentPlanScorecardActionV1', () => {
  const missedScorecard = appendAgentPlanScorecardV1(emptyAgentPlanScorecardV1(), [
    Object.freeze({
      stepIndex: 0,
      metric: 'luminance-p50' as const,
      predicted: 'increase' as const,
      result: 'missed' as const,
      deltaBp: -300,
    }),
  ]);

  it('revokes every active class on the first measured miss', () => {
    const action = agentPlanScorecardActionV1(missedScorecard, [
      'non-destructive-effects',
      'layer-properties',
    ]);
    expect(action).toEqual({
      kind: 'revoke-standing-grant',
      classes: ['non-destructive-effects', 'layer-properties'],
      reasonCode: 'plan-prediction-missed',
    });
  });

  it('does nothing without an active standing grant — a revocation of nothing announces a lie', () => {
    expect(agentPlanScorecardActionV1(missedScorecard, [])).toEqual({ kind: 'none' });
  });

  it('never fires on held or unmeasured rows', () => {
    const unmeasuredOnly = appendAgentPlanScorecardV1(emptyAgentPlanScorecardV1(), [
      Object.freeze({
        stepIndex: 0,
        metric: 'luminance-p50' as const,
        predicted: 'increase' as const,
        result: 'unmeasured' as const,
        deltaBp: null,
      }),
    ]);
    expect(agentPlanScorecardActionV1(unmeasuredOnly, ['layer-properties'])).toEqual({
      kind: 'none',
    });
    const heldOnly = appendAgentPlanScorecardV1(emptyAgentPlanScorecardV1(), [
      Object.freeze({
        stepIndex: 0,
        metric: 'luminance-p50' as const,
        predicted: 'increase' as const,
        result: 'held' as const,
        deltaBp: 200,
      }),
    ]);
    expect(agentPlanScorecardActionV1(heldOnly, ['layer-properties'])).toEqual({ kind: 'none' });
    expect(agentPlanScorecardActionV1(emptyAgentPlanScorecardV1(), ['layer-properties'])).toEqual({
      kind: 'none',
    });
  });
});

describe('module discipline', () => {
  it('recomputes no delta and names no cost-shaped figure', () => {
    // Comments are exempt: the module explains why it names no cost, and a
    // rule nobody may write about is a rule nobody explains. The bans are on
    // code — a `token` in a string literal still fires.
    const source = codeOnly(readFileSync(join(import.meta.dirname, 'agentPlanScorecard.ts'), 'utf8'));
    // The delta rides verbatim from the evaluator; any subtraction here would
    // be a second measurement pipeline (acceptance criterion 8).
    expect(source).not.toMatch(/afterBp\s*-\s*beforeBp/u);
    expect(source).not.toMatch(/price|token|quota|usd/iu);
  });
});
