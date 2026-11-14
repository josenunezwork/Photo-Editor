import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  CURRENT_SIX_GOLDEN,
  currentSixGoldenReceipt,
} from '@/lib/automation/agent/run/persistedAgentRunReceipt.testFixtures';
import {
  CURRENT_SIX_HISTORY_ENTRY_JSON,
  currentSixHistoryEntry,
} from '../tests/e2e/agent-colocation-history-fixture';
import {
  AgentRunHistoryStore,
  type AgentRunHistoryAppendInputV1,
} from '@/lib/automation/agent/run/agentRunHistoryStore';

describe('retained history fixture compatibility', () => {
  it('keeps the browser seed byte-identical to the current source receipt corpus', () => {
    expect(JSON.stringify(currentSixGoldenReceipt())).toBe(CURRENT_SIX_GOLDEN);
    const receipt = JSON.parse(CURRENT_SIX_GOLDEN) as Record<string, unknown>;
    expect(receipt.version).toBe('agent-run-receipt-v1');
    expect(receipt.terminal).toEqual({ stage: 'finished', status: 'agent-completed' });
  });

  it('accepts the exact browser history row through the shipped history schema', async () => {
    const store = new AgentRunHistoryStore({ indexedDb: new IDBFactory() });
    const entry = currentSixHistoryEntry() as unknown as AgentRunHistoryAppendInputV1;
    const result = await store.append(entry);
    expect(result.status).toBe('stored');
    if (result.status !== 'stored') return;
    expect(JSON.stringify(result.entry)).toBe(CURRENT_SIX_HISTORY_ENTRY_JSON);

    const listed = await store.list();
    expect(listed).toMatchObject({ status: 'listed', corruptCount: 0 });
    if (listed.status !== 'listed') return;
    expect(listed.entries).toHaveLength(1);
    expect(JSON.stringify(listed.entries[0])).toBe(CURRENT_SIX_HISTORY_ENTRY_JSON);
  });
});
