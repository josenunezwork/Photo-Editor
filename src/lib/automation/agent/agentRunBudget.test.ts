import { describe, expect, it, vi } from 'vitest';

import {
  AGENT_RUN_AUTHORITY_BUDGET,
  AGENT_RUN_COST_BUDGET,
  AGENT_RUN_DISPATCH_CANCELLED,
  AGENT_RUN_DISPATCH_MIN_INTERVAL_MS,
  AGENT_RUN_OPERATIONAL_BUDGET,
  agentRunBudgetForProposalV1,
  waitForAgentRunDispatchSlot,
} from './agentRunBudget';

describe('agentRunBudget', () => {
  it('merges frozen cost and authority projections into the exact three-key wire grant', () => {
    expect(AGENT_RUN_COST_BUDGET).toEqual({ maxTurns: 20, maxVisualObservations: 12 });
    expect(AGENT_RUN_AUTHORITY_BUDGET).toEqual({ maxMutations: 4 });
    expect(AGENT_RUN_OPERATIONAL_BUDGET).toEqual({ maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 });
    expect(Object.keys(AGENT_RUN_OPERATIONAL_BUDGET).sort()).toEqual([
      'maxMutations', 'maxTurns', 'maxVisualObservations',
    ]);
    expect(Object.isFrozen(AGENT_RUN_COST_BUDGET)).toBe(true);
    expect(Object.isFrozen(AGENT_RUN_AUTHORITY_BUDGET)).toBe(true);
    expect(Object.isFrozen(AGENT_RUN_OPERATIONAL_BUDGET)).toBe(true);
  });

  it('limits an unlisted post-plan proposal to the ordinary mutation allowance', () => {
    const expandedPlanBudget = Object.freeze({
      maxTurns: 8,
      maxMutations: 8,
      maxVisualObservations: 3,
    });
    expect(agentRunBudgetForProposalV1(expandedPlanBudget, true)).toBe(
      expandedPlanBudget,
    );
    expect(agentRunBudgetForProposalV1(expandedPlanBudget, false)).toBe(
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(
      agentRunBudgetForProposalV1(expandedPlanBudget, false).maxMutations,
    ).toBe(4);
  });

  it('rejects an already-aborted dispatch without creating a timer', async () => {
    vi.useFakeTimers();
    try {
      const controller = new AbortController();
      controller.abort();
      await expect(waitForAgentRunDispatchSlot(0, controller.signal)).rejects.toThrow(AGENT_RUN_DISPATCH_CANCELLED);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not wait when the named dispatch interval has already elapsed', async () => {
    await expect(waitForAgentRunDispatchSlot(10, new AbortController().signal, () => 10 + AGENT_RUN_DISPATCH_MIN_INTERVAL_MS)).resolves.toBeUndefined();
  });
});
