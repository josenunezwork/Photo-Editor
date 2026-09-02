import { describe, expect, it } from 'vitest';
import {
  AGENT_REPAIR_TERMINAL_COPY,
  AGENT_REPAIR_TERMINAL_OUTCOMES,
  MAX_AGENT_REFUNDED_ATTEMPTS,
  MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET,
  agentAssertionDistanceBpV1,
  agentOutcomeDistanceBpV1,
  agentRepairDecisionV1,
  agentRepairFailureContextV1,
  type AgentRepairContextV1,
} from './agentRepairLoop';
import {
  AGENT_OUTCOME_EVALUATION_V1,
  type AgentOutcomeAssertionResultV1,
  type AgentOutcomeComparatorV1,
  type AgentOutcomeEvaluationV1,
  type AgentOutcomeMetricV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';

function result(overrides: {
  metric?: AgentOutcomeMetricV1;
  comparator: AgentOutcomeComparatorV1;
  rangeBp: readonly [number, number];
  beforeBp?: number | null;
  afterBp?: number | null;
  deltaBp?: number | null;
  ok?: boolean;
  unverifiable?: boolean;
}): AgentOutcomeAssertionResultV1 {
  const beforeBp = overrides.beforeBp ?? null;
  const afterBp = overrides.afterBp ?? null;
  return {
    metric: overrides.metric ?? 'alpha-nontransparent-coverage',
    expected: { comparator: overrides.comparator, rangeBp: overrides.rangeBp },
    observed: { beforeBp, afterBp },
    deltaBp: overrides.deltaBp ?? (beforeBp !== null && afterBp !== null ? afterBp - beforeBp : null),
    ok: overrides.ok ?? false,
    unverifiable: overrides.unverifiable ?? false,
  };
}

function evaluation(
  perAssertion: readonly AgentOutcomeAssertionResultV1[],
  verdict: AgentOutcomeEvaluationV1['verdict'] = 'fail',
): AgentOutcomeEvaluationV1 {
  return {
    version: AGENT_OUTCOME_EVALUATION_V1,
    verdict,
    perAssertion,
    copyCode: verdict === 'pass' ? 'outcome-pass' : verdict === 'fail' ? 'outcome-fail' : 'outcome-unverifiable',
  };
}

const base: AgentRepairContextV1 = {
  verdict: 'fail',
  distanceBp: 100,
  previousDistanceBp: null,
  attemptsUsed: 1,
  refundedThisRun: 0,
  retryEligible: true,
  revert: 'proven',
};

describe('agentRepairLoop distance', () => {
  it('returns zero for a satisfied assertion and null for an unmeasurable one', () => {
    expect(agentAssertionDistanceBpV1(result({ comparator: 'within', rangeBp: [0, 100], afterBp: 50, ok: true }))).toBe(0);
    expect(agentAssertionDistanceBpV1(result({ comparator: 'within', rangeBp: [0, 100], unverifiable: true }))).toBeNull();
  });

  it('measures each comparator against the value the evaluator actually tests', () => {
    // within: the observed value itself, 300 above the high bound.
    expect(agentAssertionDistanceBpV1(result({ comparator: 'within', rangeBp: [0, 1_000], afterBp: 1_300 }))).toBe(300);
    // increase: after - before must land in [500, 2000]; a rise of 100 is 400 short.
    expect(agentAssertionDistanceBpV1(result({ comparator: 'increase', rangeBp: [500, 2_000], beforeBp: 1_000, afterBp: 1_100 }))).toBe(400);
    // decrease: before - after must land in [500, 2000]; coverage that ROSE by
    // 200 is 700 away from a 500 fall. This is the background-removal case.
    expect(agentAssertionDistanceBpV1(result({ comparator: 'decrease', rangeBp: [500, 2_000], beforeBp: 4_000, afterBp: 4_200 }))).toBe(700);
    // unchanged: |delta| must be at most hi, and the band starts at zero.
    expect(agentAssertionDistanceBpV1(result({ comparator: 'unchanged', rangeBp: [0, 100], beforeBp: 1_000, afterBp: 1_450 }))).toBe(350);
  });

  it('treats a value below the band and above the band as equally missed', () => {
    expect(agentAssertionDistanceBpV1(result({ comparator: 'within', rangeBp: [400, 600], afterBp: 300 }))).toBe(100);
    expect(agentAssertionDistanceBpV1(result({ comparator: 'within', rangeBp: [400, 600], afterBp: 700 }))).toBe(100);
  });

  it('sums across assertions but reports null if any one is unmeasurable', () => {
    const measurable = evaluation([
      result({ comparator: 'within', rangeBp: [0, 100], afterBp: 250 }),
      result({ metric: 'luminance-p50', comparator: 'within', rangeBp: [0, 100], afterBp: 130 }),
    ]);
    expect(agentOutcomeDistanceBpV1(measurable)).toBe(180);

    const partly = evaluation([
      result({ comparator: 'within', rangeBp: [0, 100], afterBp: 250 }),
      result({ metric: 'luminance-p50', comparator: 'within', rangeBp: [0, 100], unverifiable: true }),
    ]);
    expect(agentOutcomeDistanceBpV1(partly)).toBeNull();
  });
});

describe('agentRepairLoop failure context', () => {
  it('signs the shortfall so the provider knows which way to move', () => {
    const context = agentRepairFailureContextV1(evaluation([
      // Observed below the band: must rise.
      result({ comparator: 'within', rangeBp: [4_000, 6_000], afterBp: 3_000 }),
      // Observed above the band: must fall.
      result({ metric: 'luminance-p50', comparator: 'within', rangeBp: [0, 1_000], afterBp: 1_800 }),
    ]));
    expect(context.map((entry) => entry.shortfallBp)).toEqual([1_000, -800]);
    expect(context[0]?.metric).toBe('alpha-nontransparent-coverage');
    expect(context[0]?.targetBp).toEqual([4_000, 6_000]);
  });

  it('omits satisfied and unmeasurable assertions, which carry no correction', () => {
    expect(agentRepairFailureContextV1(evaluation([
      result({ comparator: 'within', rangeBp: [0, 100], afterBp: 50, ok: true }),
      result({ metric: 'luminance-p50', comparator: 'within', rangeBp: [0, 100], unverifiable: true }),
    ]))).toEqual([]);
  });
});

describe('agentRepairLoop decision', () => {
  it('accepts a passing verdict and flags whether it took a repair', () => {
    expect(agentRepairDecisionV1({ ...base, verdict: 'pass' })).toEqual({ kind: 'accept', repaired: false });
    expect(agentRepairDecisionV1({ ...base, verdict: 'pass', attemptsUsed: 2 })).toEqual({ kind: 'accept', repaired: true });
  });

  it('retries with a refund on a proven revert', () => {
    expect(agentRepairDecisionV1(base)).toEqual({ kind: 'retry', refund: true });
  });

  it('never retries an ineligible step', () => {
    expect(agentRepairDecisionV1({ ...base, retryEligible: false })).toEqual({ kind: 'terminal', outcome: 'not-retry-eligible' });
  });

  it('refuses to repair what it cannot measure', () => {
    expect(agentRepairDecisionV1({ ...base, verdict: 'unverifiable', distanceBp: null })).toEqual({ kind: 'terminal', outcome: 'not-retry-eligible' });
  });

  it('stops at the per-target attempt limit', () => {
    expect(agentRepairDecisionV1({ ...base, attemptsUsed: MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET })).toEqual({ kind: 'terminal', outcome: 'retry-budget-exhausted' });
  });

  it('refunds nothing and stops when the revert was not proven', () => {
    expect(agentRepairDecisionV1({ ...base, revert: 'failed' })).toEqual({ kind: 'terminal', outcome: 'revert-failed' });
  });

  it('stops a loop that is not getting closer, including one that stalls exactly', () => {
    expect(agentRepairDecisionV1({ ...base, attemptsUsed: 2, previousDistanceBp: 100, distanceBp: 140 }))
      .toEqual({ kind: 'terminal', outcome: 'non-converging' });
    expect(agentRepairDecisionV1({ ...base, attemptsUsed: 2, previousDistanceBp: 100, distanceBp: 100 }))
      .toEqual({ kind: 'terminal', outcome: 'non-converging' });
    expect(agentRepairDecisionV1({ ...base, attemptsUsed: 2, previousDistanceBp: 100, distanceBp: 99 }))
      .toEqual({ kind: 'retry', refund: true });
  });

  it('stops at the per-run refund cap', () => {
    expect(agentRepairDecisionV1({ ...base, refundedThisRun: MAX_AGENT_REFUNDED_ATTEMPTS }))
      .toEqual({ kind: 'terminal', outcome: 'refund-cap-reached' });
  });

  it('pins the documented precedence between overlapping stops', () => {
    // Ineligible outranks every budget: it was never repairable.
    expect(agentRepairDecisionV1({
      ...base, retryEligible: false, attemptsUsed: MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET,
      refundedThisRun: MAX_AGENT_REFUNDED_ATTEMPTS, revert: 'failed',
    })).toEqual({ kind: 'terminal', outcome: 'not-retry-eligible' });
    // Attempt limit outranks revert proof: a run out of attempts should not
    // revert a result it means to keep.
    expect(agentRepairDecisionV1({ ...base, attemptsUsed: MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET, revert: 'failed' }))
      .toEqual({ kind: 'terminal', outcome: 'retry-budget-exhausted' });
    // Non-convergence outranks the refund cap: the more actionable report wins.
    expect(agentRepairDecisionV1({
      ...base, attemptsUsed: 2, previousDistanceBp: 100, distanceBp: 100,
      refundedThisRun: MAX_AGENT_REFUNDED_ATTEMPTS,
    })).toEqual({ kind: 'terminal', outcome: 'non-converging' });
  });

  it('keeps every terminal outcome distinct and covered by closed copy', () => {
    expect(new Set(AGENT_REPAIR_TERMINAL_OUTCOMES).size).toBe(AGENT_REPAIR_TERMINAL_OUTCOMES.length);
    for (const outcome of AGENT_REPAIR_TERMINAL_OUTCOMES) {
      expect(typeof AGENT_REPAIR_TERMINAL_COPY[outcome]).toBe('string');
      expect(AGENT_REPAIR_TERMINAL_COPY[outcome].length).toBeGreaterThan(0);
    }
    expect(Object.keys(AGENT_REPAIR_TERMINAL_COPY).sort()).toEqual([...AGENT_REPAIR_TERMINAL_OUTCOMES].sort());
  });

  it('never returns a retry without a refund, so authority cannot leak', () => {
    const contexts: AgentRepairContextV1[] = [];
    for (const attemptsUsed of [1, 2, 3]) {
      for (const refundedThisRun of [0, 4, MAX_AGENT_REFUNDED_ATTEMPTS]) {
        for (const revert of ['proven', 'failed'] as const) {
          for (const previousDistanceBp of [null, 50, 500]) {
            contexts.push({ ...base, attemptsUsed, refundedThisRun, revert, previousDistanceBp });
          }
        }
      }
    }
    for (const context of contexts) {
      const decision = agentRepairDecisionV1(context);
      if (decision.kind === 'retry') {
        expect(decision.refund).toBe(true);
        expect(context.revert).toBe('proven');
        expect(context.refundedThisRun).toBeLessThan(MAX_AGENT_REFUNDED_ATTEMPTS);
        expect(context.attemptsUsed).toBeLessThan(MAX_AGENT_REPAIR_ATTEMPTS_PER_TARGET);
      }
    }
  });
});
