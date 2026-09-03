import { describe, expect, it } from 'vitest';

import {
  AGENT_OUTCOME_EVALUATION_V1,
  type AgentOutcomeEvaluationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { createBlankDocument } from '@/model/Document';
import { planDeferredTriageV1 } from './deferredTriagePlan';
import { EMPTY_RESULT_DIFF, type DeferredMilestoneResult } from '@/ui/automation/agentRun/workspace/types';

function evaluation(
  verdict: AgentOutcomeEvaluationV1['verdict'],
): AgentOutcomeEvaluationV1 {
  return Object.freeze({
    version: AGENT_OUTCOME_EVALUATION_V1,
    verdict,
    perAssertion: Object.freeze([]),
    copyCode:
      verdict === 'pass'
        ? ('outcome-pass' as const)
        : verdict === 'fail'
          ? ('outcome-fail' as const)
          : ('outcome-unverifiable' as const),
  });
}

const document = createBlankDocument(16, 16);

function card(
  key: string,
  verdict: AgentOutcomeEvaluationV1 | null,
): DeferredMilestoneResult {
  return Object.freeze({
    key,
    turn: 1,
    title: 'Change Layer Properties',
    beforeDataUrl: null,
    afterDataUrl: null,
    diff: EMPTY_RESULT_DIFF,
    verdict,
    document,
    revisionAfter: 2,
    command: Object.freeze({}),
  });
}

/** `p` = passing card, `x` = non-passing (fail). Oldest first, as stored. */
function cards(pattern: string): DeferredMilestoneResult[] {
  return [...pattern].map((mark, index) =>
    card(`card-${index}`, mark === 'p' ? evaluation('pass') : evaluation('fail')),
  );
}

describe('planDeferredTriageV1 partition', () => {
  // Every verdict pattern of a 3-card list. `undoSuffix` is written in
  // EXECUTION order (newest first); `keepAll`/`blocked` in commit order.
  const table: readonly {
    readonly pattern: string;
    readonly keepAll: readonly string[];
    readonly undoSuffix: readonly string[];
    readonly blocked: readonly string[];
  }[] = [
    { pattern: 'ppp', keepAll: ['card-0', 'card-1', 'card-2'], undoSuffix: [], blocked: [] },
    { pattern: 'ppx', keepAll: ['card-0', 'card-1'], undoSuffix: ['card-2'], blocked: [] },
    { pattern: 'pxp', keepAll: ['card-0', 'card-2'], undoSuffix: [], blocked: ['card-1'] },
    { pattern: 'xpp', keepAll: ['card-1', 'card-2'], undoSuffix: [], blocked: ['card-0'] },
    { pattern: 'pxx', keepAll: ['card-0'], undoSuffix: ['card-2', 'card-1'], blocked: [] },
    { pattern: 'xpx', keepAll: ['card-1'], undoSuffix: ['card-2'], blocked: ['card-0'] },
    { pattern: 'xxp', keepAll: ['card-2'], undoSuffix: [], blocked: ['card-0', 'card-1'] },
    { pattern: 'xxx', keepAll: [], undoSuffix: ['card-2', 'card-1', 'card-0'], blocked: [] },
  ];

  for (const row of table) {
    it(`partitions ${row.pattern} exactly`, () => {
      const input = cards(row.pattern);
      const plan = planDeferredTriageV1(input);
      expect(plan.keepAll.map((c) => c.key)).toEqual(row.keepAll);
      expect(plan.undoSuffix.map((c) => c.key)).toEqual(row.undoSuffix);
      expect(plan.blocked.map((c) => c.key)).toEqual(row.blocked);

      // Pairwise disjoint, union exactly the input.
      const union = [...plan.keepAll, ...plan.undoSuffix, ...plan.blocked];
      expect(union).toHaveLength(input.length);
      expect(new Set(union.map((c) => c.key)).size).toBe(input.length);
      for (const inputCard of input) {
        expect(union).toContain(inputCard);
      }

      // roleByKey agrees with the lists.
      for (const kept of plan.keepAll)
        expect(plan.roleByKey[kept.key]).toBe('keepable');
      for (const undoable of plan.undoSuffix)
        expect(plan.roleByKey[undoable.key]).toBe('undoable-in-suffix');
      for (const blockedCard of plan.blocked)
        expect(plan.roleByKey[blockedCard.key]).toBe('blocked-below-keep');
      expect(Object.keys(plan.roleByKey)).toHaveLength(input.length);
    });
  }

  it('leaves the undo suffix empty when the newest card passes', () => {
    const plan = planDeferredTriageV1(cards('xxp'));
    expect(plan.undoSuffix).toEqual([]);
  });

  it('takes the whole list, newest first, when no card passes', () => {
    const plan = planDeferredTriageV1(cards('xxx'));
    expect(plan.undoSuffix.map((c) => c.key)).toEqual([
      'card-2',
      'card-1',
      'card-0',
    ]);
  });

  it('treats unverifiable and verdict-free cards as non-passing', () => {
    const input = [
      card('card-0', evaluation('pass')),
      card('card-1', evaluation('unverifiable')),
      card('card-2', null),
    ];
    const plan = planDeferredTriageV1(input);
    expect(plan.keepAll.map((c) => c.key)).toEqual(['card-0']);
    expect(plan.undoSuffix.map((c) => c.key)).toEqual(['card-2', 'card-1']);
    expect(plan.blocked).toEqual([]);
  });

  it('plans an empty list as three empty parts', () => {
    const plan = planDeferredTriageV1([]);
    expect(plan.keepAll).toEqual([]);
    expect(plan.undoSuffix).toEqual([]);
    expect(plan.blocked).toEqual([]);
    expect(plan.roleByKey).toEqual({});
  });
});
