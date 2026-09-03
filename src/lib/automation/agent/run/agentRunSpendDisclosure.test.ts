import { describe, expect, it } from 'vitest';

import { MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1 } from '@/lib/automation/agent/agentProviderTurn';
import { AGENT_RUN_DEFAULT_BUDGET_V1 } from '@/lib/automation/agent/agentRunProtocol';
import { projectAgentRunSpendDisclosureV1 } from './agentRunSpendDisclosure';

/**
 * AX8 — the pre-run spend disclosure stays derived and stays figure-free.
 *
 * Every expectation below is rebuilt from the modules that own the numbers,
 * never restated as a literal (the `agentRunBurndown.test.ts` idiom): a change
 * to the per-turn request cap must flow through to this projection, or the
 * consent copy it feeds goes quietly false.
 */
describe('projectAgentRunSpendDisclosureV1', () => {
  it('derives the run request ceiling from the per-turn cap, never a literal', () => {
    const projection = projectAgentRunSpendDisclosureV1(
      AGENT_RUN_DEFAULT_BUDGET_V1,
    );
    expect(projection.maxTurns).toBe(AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns);
    expect(projection.maxProviderRequestsPerTurn).toBe(
      MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
    );
    expect(projection.maxProviderRequests).toBe(
      AGENT_RUN_DEFAULT_BUDGET_V1.maxTurns *
        MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
    );
  });

  it('scales with the granted turn budget, not the default one', () => {
    for (const maxTurns of [1, 8, 20]) {
      const projection = projectAgentRunSpendDisclosureV1({ maxTurns });
      expect(projection.maxTurns).toBe(maxTurns);
      expect(projection.maxProviderRequests).toBe(
        maxTurns * MAX_AGENT_PROVIDER_REQUESTS_PER_TURN_V1,
      );
    }
  });

  it('returns a frozen projection', () => {
    expect(
      Object.isFrozen(projectAgentRunSpendDisclosureV1({ maxTurns: 8 })),
    ).toBe(true);
  });

  /**
   * Guard A (`agentRunBurndown.test.ts` "carries no cost, price, token, or
   * quota figure anywhere in the projection") extended, not weakened, to the
   * new projection: the same serialized-shape pins over the same vocabulary.
   * The word "cost" may appear only as ADR 0025's budget *kind* — here it must
   * not appear at all, and no money or quota vocabulary may either.
   */
  it('carries no cost, price, token, or quota figure anywhere in the projection', () => {
    const serialized = JSON.stringify(
      projectAgentRunSpendDisclosureV1(AGENT_RUN_DEFAULT_BUDGET_V1),
    );
    expect(serialized).not.toMatch(/price|token|quota|usd|\$/i);
    expect(serialized).not.toMatch(/cost/i);
    expect(serialized).not.toMatch(/billing|estimate|dollar|[$€£]/i);
  });
});
