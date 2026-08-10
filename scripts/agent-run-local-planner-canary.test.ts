import { describe, expect, it } from 'vitest';
import { isDirectLocalPlannerCanaryEntry, runKeylessAgentRunCanary } from './agent-run-local-planner-canary';

describe('keyless Agent Run canary', () => {
  it('has an inert direct-entry seam', () => {
    expect(isDirectLocalPlannerCanaryEntry('scripts/agent-run-local-planner-canary.ts', new URL('./agent-run-local-planner-canary.ts', import.meta.url).href)).toBe(true);
    expect(isDirectLocalPlannerCanaryEntry('vitest', new URL('./agent-run-local-planner-canary.ts', import.meta.url).href)).toBe(false);
  });
  it('drives the closed local loop with zero provider dispatches and a completed receipt', async () => {
    await expect(runKeylessAgentRunCanary()).resolves.toEqual({
      classification: 'keyless-agent-run-passed', providerDispatches: 0, terminalOutcome: 'completed', journalEntries: 4,
      receipt: { model: 'agent-local-planner-v1', terminalOutcome: 'completed' },
    });
  });
});
