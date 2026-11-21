import { CURRENT_SIX_GOLDEN } from '@/lib/automation/agent/run/persistedAgentRunReceipt.testFixtures';

/**
 * One complete row accepted by AgentRunHistoryStore. Keep this fixture in the
 * canary test surface so the browser seed and the Node-side store round-trip
 * consume the same serialized record.
 */
export const CURRENT_SIX_HISTORY_ENTRY_JSON = JSON.stringify({
  schemaVersion: 1,
  id: 'canary-current-six',
  endedAt: 1,
  terminalStatus: 'agent-completed',
  receipt: JSON.parse(CURRENT_SIX_GOLDEN) as Record<string, unknown>,
  goalText: 'Canonical current-six receipt replay',
  telemetry: {
    version: 'agent-run-telemetry-summary-v1',
    elapsedMs: 0,
    provider: {
      requestCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: null,
      recentLatenciesMs: [],
    },
    turns: { used: 1, cap: 8 },
    mutationAuthority: { used: 1, cap: 4 },
    provenMutations: 1,
    visualObservations: { used: 2, cap: 5 },
  },
});

export function currentSixHistoryEntry(): Record<string, unknown> {
  return JSON.parse(CURRENT_SIX_HISTORY_ENTRY_JSON) as Record<string, unknown>;
}
