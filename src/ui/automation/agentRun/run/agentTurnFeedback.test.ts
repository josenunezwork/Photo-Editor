/**
 * ADR 0031 — the workspace builders that project local outcome evaluations and
 * policy rejections onto the pinned wire feedback shapes. Both must produce
 * values the strict wire parser accepts, and must fail closed (null) rather
 * than repair anything the parser would refuse.
 */
import { describe, expect, it } from 'vitest';

import type { AgentOutcomeEvaluationV1 } from '@/lib/automation/agent/agentOutcomeAssertion';
import {
  parseAgentOutcomeFeedbackV1,
  parseAgentPolicyFeedbackV1,
} from '@/lib/automation/agent/agentRunProtocol';
import {
  buildAgentOutcomeFeedbackV1,
  buildAgentPolicyFeedbackV1,
} from './agentTurnFeedback';

function evaluation(overrides: Partial<AgentOutcomeEvaluationV1> = {}): AgentOutcomeEvaluationV1 {
  return {
    version: 'agent-outcome-evaluation-v1',
    verdict: 'fail',
    copyCode: 'outcome-fail',
    perAssertion: [
      {
        metric: 'luminance-p50',
        expected: { comparator: 'increase', rangeBp: [100, 500] },
        observed: { beforeBp: 4000, afterBp: 5000 },
        deltaBp: 1000,
        ok: false,
        unverifiable: false,
      },
    ],
    ...overrides,
  };
}

describe('buildAgentOutcomeFeedbackV1', () => {
  it('projects verdict, per-assertion rows, aggregate distance, and the signed shortfall', () => {
    const feedback = buildAgentOutcomeFeedbackV1(evaluation(), [
      {
        metric: 'luminance-p50',
        comparator: 'increase',
        targetBp: [4100, 4500],
        observedBp: 5000,
        deltaBp: 1000,
        shortfallBp: -500,
      },
    ]);
    expect(feedback).not.toBeNull();
    expect(feedback!.verdict).toBe('fail');
    expect(feedback!.assertions).toEqual([
      {
        metric: 'luminance-p50',
        comparator: 'increase',
        targetLoBp: 100,
        targetHiBp: 500,
        beforeBp: 4000,
        afterBp: 5000,
        deltaBp: 1000,
        pass: false,
      },
    ]);
    expect(feedback!.shortfall).toEqual([
      {
        metric: 'luminance-p50',
        comparator: 'increase',
        observedBp: 5000,
        targetLoBp: 4100,
        targetHiBp: 4500,
        shortfallBp: -500,
      },
    ]);
    // The output is exactly what the strict wire parser admits.
    expect(parseAgentOutcomeFeedbackV1(feedback)).toEqual(feedback);
  });

  it('is absent-when-empty for the shortfall and reads unverifiable aggregates as zero', () => {
    const unverifiable = buildAgentOutcomeFeedbackV1(
      evaluation({
        verdict: 'unverifiable',
        copyCode: 'outcome-unverifiable',
        perAssertion: [
          {
            metric: 'luminance-p50',
            expected: { comparator: 'increase', rangeBp: [100, 500] },
            observed: { beforeBp: null, afterBp: null },
            deltaBp: null,
            ok: false,
            unverifiable: true,
          },
        ],
      }),
      [],
    );
    expect(unverifiable).not.toBeNull();
    expect(unverifiable!.verdict).toBe('unverifiable');
    expect(unverifiable!.aggregateDistanceBp).toBe(0);
    expect('shortfall' in unverifiable!).toBe(false);
    expect(parseAgentOutcomeFeedbackV1(unverifiable)).toEqual(unverifiable);
  });

  it('drops shortfall rows without an observed value instead of inventing one', () => {
    const feedback = buildAgentOutcomeFeedbackV1(evaluation(), [
      {
        metric: 'luminance-p50',
        comparator: 'increase',
        targetBp: [4100, 4500],
        observedBp: null,
        deltaBp: null,
        shortfallBp: 0,
      },
    ]);
    expect(feedback).not.toBeNull();
    expect('shortfall' in feedback!).toBe(false);
  });
});

describe('buildAgentPolicyFeedbackV1', () => {
  it('pins the hint id to the closed policy code', () => {
    const feedback = buildAgentPolicyFeedbackV1(
      'gimpshop.add_adjustment',
      'adjustment_goal_unproven',
    );
    expect(feedback).toEqual({
      tool: 'gimpshop.add_adjustment',
      code: 'adjustment_goal_unproven',
      hint: 'policy-hint-goal-unproven',
    });
    expect(parseAgentPolicyFeedbackV1(feedback)).toEqual(feedback);
  });

  it('returns null for allowed dispositions, completion, and unknown codes', () => {
    expect(buildAgentPolicyFeedbackV1('gimpshop.get_status', 'allowed_read')).toBeNull();
    expect(buildAgentPolicyFeedbackV1('gimpshop.get_status', 'completion')).toBeNull();
    expect(buildAgentPolicyFeedbackV1('gimpshop.get_status', 'not-a-code')).toBeNull();
  });
});
