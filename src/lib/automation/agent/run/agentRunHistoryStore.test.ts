import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, describe, expect, it } from 'vitest';

import {
  AGENT_RUN_HISTORY_DB_NAME,
  AGENT_RUN_HISTORY_DB_VERSION,
  AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET,
  AGENT_RUN_HISTORY_STORE,
  AgentRunHistoryStore,
  MAX_AGENT_RUN_HISTORY_ENTRIES,
  MAX_AGENT_RUN_HISTORY_ENTRY_BYTES,
  defaultAgentRunHistoryStore,
  type AgentRunHistoryAppendInputV1,
} from './agentRunHistoryStore';
import {
  AGENT_RUN_RESTORE_POINT_VERSION,
  type AgentRunRestorePointV1,
} from './agentRunRestorePoint';
import { canonicalStableJson } from '@/lib/automation/core/index';
import {
  AGENT_OUTCOME_EXPECTATION_V1,
  evaluateAgentOutcomeExpectationV1,
  parseAgentOutcomeExpectationV1,
} from '@/lib/automation/agent/agentOutcomeAssertion';
import { agentOutcomeRecordV1, type AgentOutcomeRecordV1 } from '@/lib/automation/agent/review/agentOutcomeRecord';
import {
  AGENT_PLAN_BOARD_RECORD_V1,
  type AgentPlanBoardRecordV1,
} from '@/lib/automation/agent/plan/agentPlanBoardRecord';
import type { AgentImageInspectionV1 } from '@/lib/automation/agent/agentImageInspection';
import {
  buildAgentRunRewindLedgerV1,
  truncateAgentRunRewindLedgerV1,
  type AgentRunRewindCheckpointV1,
  type AgentRunRewindLedgerV1,
} from './agentRunRewindLedger';
import { createAgentRunTelemetry } from './agentRunTelemetry';
import type { AgentRunReceiptV1 } from './agentRunReceipt';
import {
  currentSixReceiptCorpus,
  legacyFourReceipt,
} from './persistedAgentRunReceipt.testFixtures';
import type { AgentAutopilotSettlementV1 } from './agentAutopilotSettlement';

// `budget` and `counts` are part of the fixture because the store's guard now
// proves them: every reader of a stored row dereferences them unguarded.
function makeReceipt(overrides: Record<string, unknown> = {}): AgentRunReceiptV1 {
  return {
    version: 'agent-run-receipt-v1',
    model: 'local-model',
    profile: 'agent-run-profile-v1',
    budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
    counts: {
      turns: 2,
      provenMutations: 1,
      mutationAuthorityConsumed: 1,
      visualObservations: 1,
      attemptsReverted: 0,
      mutationAuthorityRefunded: 0,
    },
    terminal: { stage: 'finished', status: 'agent-completed' },
    journal: [],
    inspections: [],
    ...overrides,
  } as unknown as AgentRunReceiptV1;
}

function makeTelemetry() {
  let tick = 0;
  const telemetry = createAgentRunTelemetry({ now: () => (tick += 10) });
  return telemetry.summary();
}

function makeAutopilotSettlement(
  overrides: Partial<AgentAutopilotSettlementV1> = {},
): AgentAutopilotSettlementV1 {
  return {
    version: 'agent-autopilot-settlement-v1',
    authorizationBasis: 'autopilot-initial-submit',
    outputDocumentId: 'autopilot-output-1',
    outcome: 'created',
    counts: {
      elapsedMs: 4_000,
      mutationAttempts: 2,
      provenMutationSuccesses: 1,
      providerRequestsObserved: 3,
      providerRequestsUpperBound: 4,
      turns: 2,
      visualObservations: 2,
    },
    finalEvidence: 'completed-verified',
    ...overrides,
  };
}

function makeAutopilotReceipt(): AgentRunReceiptV1 {
  return makeReceipt({
    model: 'gemini-2.5-pro',
    budget: { maxTurns: 24, maxMutations: 8, maxVisualObservations: 12 },
    counts: {
      turns: 2,
      provenMutations: 0,
      mutationAuthorityConsumed: 2,
      visualObservations: 2,
      attemptsReverted: 0,
      mutationAuthorityRefunded: 0,
    },
    journal: [],
    inspections: [],
  });
}

function makeAutopilotTelemetry() {
  return {
    version: 'agent-run-telemetry-summary-v1',
    elapsedMs: 4_100,
    provider: {
      requestCount: 3,
      totalLatencyMs: 1_200,
      maxLatencyMs: 500,
      lastLatencyMs: 400,
      recentLatenciesMs: [300, 500, 400],
    },
    turns: { used: 2, cap: 24 },
    mutationAuthority: { used: 2, cap: 8 },
    provenMutations: 1,
    visualObservations: { used: 2, cap: 12 },
  } as const;
}

function makeAutopilotInput(
  ordinal: number,
  overrides: Partial<AgentRunHistoryAppendInputV1> = {},
): AgentRunHistoryAppendInputV1 {
  return makeInput(ordinal, {
    receipt: makeAutopilotReceipt(),
    goalText: '',
    telemetry: makeAutopilotTelemetry(),
    autopilot: makeAutopilotSettlement(),
    ...overrides,
  });
}

function makeInput(
  ordinal: number,
  overrides: Partial<AgentRunHistoryAppendInputV1> = {},
): AgentRunHistoryAppendInputV1 {
  return {
    id: `run-${ordinal}`,
    endedAt: ordinal,
    terminalStatus: 'agent-completed',
    receipt: makeReceipt(),
    goalText: `Warm up photo ${ordinal}`,
    telemetry: makeTelemetry(),
    ...overrides,
  };
}

async function putRawRow(factory: IDBFactory, row: unknown): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = factory.open(AGENT_RUN_HISTORY_DB_NAME);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(AGENT_RUN_HISTORY_STORE, 'readwrite');
    tx.objectStore(AGENT_RUN_HISTORY_STORE).put(row);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

describe('agentRunHistoryStore', () => {
  let factory: IDBFactory;
  let store: AgentRunHistoryStore;

  beforeEach(() => {
    factory = new IDBFactory();
    store = new AgentRunHistoryStore({ indexedDb: factory });
  });

  it('stores an entry and lists it back with goalText and the receipt intact', async () => {
    const input = makeInput(1, { goalText: 'Brighten the “sunset” shot' });
    const appended = await store.append(input);
    expect(appended.status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries).toHaveLength(1);
    const entry = listed.entries[0]!;
    expect(entry.id).toBe('run-1');
    expect(entry.endedAt).toBe(1);
    expect(entry.terminalStatus).toBe('agent-completed');
    expect(entry.goalText).toBe('Brighten the “sunset” shot');
    expect(entry.receipt).toEqual(makeReceipt());
    expect(entry.telemetry.version).toBe('agent-run-telemetry-summary-v1');
  });

  it('round-trips a strict counts-only Autopilot sibling without changing the database version', async () => {
    expect(AGENT_RUN_HISTORY_DB_VERSION).toBe(1);
    const appended = await store.append(makeAutopilotInput(1));
    expect(appended.status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries).toHaveLength(1);
    expect(listed.entries[0]).toMatchObject({
      goalText: '',
      autopilot: {
        version: 'agent-autopilot-settlement-v1',
        authorizationBasis: 'autopilot-initial-submit',
        outputDocumentId: 'autopilot-output-1',
        outcome: 'created',
      },
    });
    expect(Object.isFrozen(listed.entries[0]!.autopilot)).toBe(true);
  });

  it('rejects malformed or privacy-expanding Autopilot rows instead of storing partial data', async () => {
    const malformed = {
      ...makeAutopilotSettlement(),
      counts: { ...makeAutopilotSettlement().counts, mutationAttempts: 9 },
    } as AgentAutopilotSettlementV1;
    expect(
      (await store.append(makeAutopilotInput(1, { autopilot: malformed }))).status,
    ).toBe('invalid');

    const receiptWithPrompt = {
      ...makeAutopilotReceipt(),
      prompt: 'Retained task text',
    } as unknown as AgentRunReceiptV1;
    expect(
      (
        await store.append(
          makeAutopilotInput(2, { receipt: receiptWithPrompt }),
        )
      ).status,
    ).toBe('invalid');

    const receiptWithTranscript = makeAutopilotReceipt();
    (receiptWithTranscript as unknown as { journal: unknown[] }).journal = [
      { providerResponse: 'hidden' },
    ];
    expect(
      (
        await store.append(
          makeAutopilotInput(3, { receipt: receiptWithTranscript }),
        )
      ).status,
    ).toBe('invalid');

    expect(
      (
        await store.append(
          makeAutopilotInput(4, {
            receipt: makeReceipt({
              ...makeAutopilotReceipt(),
              counts: {
                ...makeAutopilotReceipt().counts,
                mutationAuthorityConsumed: 3,
              },
            }),
          }),
        )
      ).status,
    ).toBe('invalid');

    expect(
      (
        await store.append(
          makeAutopilotInput(5, {
            telemetry: {
              ...makeAutopilotTelemetry(),
              provenMutations: 2,
            },
          }),
        )
      ).status,
    ).toBe('invalid');

    const ordinaryArtifacts: Partial<AgentRunHistoryAppendInputV1>[] = [
      { goalText: 'Retained prompt' },
      { rewind: {} as AgentRunHistoryAppendInputV1['rewind'] },
      { outcome: {} as AgentRunHistoryAppendInputV1['outcome'] },
      { restorePoint: {} as AgentRunHistoryAppendInputV1['restorePoint'] },
      { planBoard: {} as AgentRunHistoryAppendInputV1['planBoard'] },
    ];
    for (const [index, artifact] of ordinaryArtifacts.entries()) {
      expect(
        (
          await store.append(
            makeAutopilotInput(index + 6, artifact),
          )
        ).status,
      ).toBe('invalid');
    }
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries).toHaveLength(0);
  });

  it('reads an out-of-band malformed Autopilot sibling as corrupt', async () => {
    expect((await store.append(makeAutopilotInput(1))).status).toBe('stored');
    const stored = await store.list();
    if (stored.status !== 'listed') throw new Error('expected listed');
    const row = stored.entries[0]!;
    await putRawRow(factory, {
      ...row,
      autopilot: { ...row.autopilot, providerKey: 'secret' },
    });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(1);
    expect(listed.entries).toHaveLength(0);
  });

  it('preserves every own key and canonical byte of the shared persisted receipt corpus', async () => {
    const corpus = [
      { name: 'historical legacy-four', receipt: legacyFourReceipt() },
      ...currentSixReceiptCorpus(),
    ];
    const before = new Map<string, { json: string; keys: readonly string[] }>();
    for (const [index, fixture] of corpus.entries()) {
      const id = `run-corpus-${index.toString()}`;
      before.set(id, {
        json: canonicalStableJson(fixture.receipt, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET),
        keys: Object.keys(fixture.receipt),
      });
      expect(
        (await store.append(makeInput(index + 1, {
          id,
          receipt: fixture.receipt as unknown as AgentRunReceiptV1,
        }))).status,
        fixture.name,
      ).toBe('stored');
    }

    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    for (const storedEntry of listed.entries) {
      const expected = before.get(storedEntry.id);
      if (!expected) throw new Error('unexpected corpus entry');
      expect(Object.keys(storedEntry.receipt)).toEqual(expected.keys);
      expect(
        canonicalStableJson(
          storedEntry.receipt,
          AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET,
        ),
      ).toBe(expected.json);
    }
  });

  it('evicts the oldest entries beyond the cap, in LRU order', async () => {
    for (let ordinal = 1; ordinal <= MAX_AGENT_RUN_HISTORY_ENTRIES; ordinal += 1) {
      const result = await store.append(makeInput(ordinal));
      expect(result.status).toBe('stored');
      if (result.status === 'stored') expect(result.evictedIds).toEqual([]);
    }
    const fiftyFirst = await store.append(makeInput(MAX_AGENT_RUN_HISTORY_ENTRIES + 1));
    if (fiftyFirst.status !== 'stored') throw new Error('expected stored');
    expect(fiftyFirst.evictedIds).toEqual(['run-1']);
    const fiftySecond = await store.append(makeInput(MAX_AGENT_RUN_HISTORY_ENTRIES + 2));
    if (fiftySecond.status !== 'stored') throw new Error('expected stored');
    expect(fiftySecond.evictedIds).toEqual(['run-2']);
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries).toHaveLength(MAX_AGENT_RUN_HISTORY_ENTRIES);
    expect(listed.entries[0]!.id).toBe(`run-${MAX_AGENT_RUN_HISTORY_ENTRIES + 2}`);
    expect(listed.entries[listed.entries.length - 1]!.id).toBe('run-3');
    expect(listed.entries.some((entry) => entry.id === 'run-1')).toBe(false);
    expect(listed.entries.some((entry) => entry.id === 'run-2')).toBe(false);
  });

  it('orders the list newest-first by endedAt', async () => {
    await store.append(makeInput(1, { id: 'run-mid', endedAt: 200 }));
    await store.append(makeInput(2, { id: 'run-old', endedAt: 100 }));
    await store.append(makeInput(3, { id: 'run-new', endedAt: 300 }));
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries.map((entry) => entry.id)).toEqual(['run-new', 'run-mid', 'run-old']);
  });

  it('rejects a duplicate id without touching the stored entry', async () => {
    await store.append(makeInput(1));
    const duplicate = await store.append(makeInput(2, { id: 'run-1' }));
    expect(duplicate).toEqual({ status: 'duplicate', id: 'run-1' });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries).toHaveLength(1);
    expect(listed.entries[0]!.endedAt).toBe(1);
  });

  it('rejects an oversized entry outright instead of truncating it', async () => {
    const oversized = await store.append(
      makeInput(1, { receipt: makeReceipt({ padding: 'x'.repeat(70_000) }) }),
    );
    expect(oversized).toEqual({
      status: 'rejected-oversized',
      maxBytes: MAX_AGENT_RUN_HISTORY_ENTRY_BYTES,
    });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries).toHaveLength(0);
  });

  it('enforces the entry byte cap inclusively on canonical UTF-8 bytes', async () => {
    const paddedInput = (ordinal: number, padding: string) =>
      makeInput(ordinal, { receipt: makeReceipt({ padding }) });
    const canonicalBytes = (input: AgentRunHistoryAppendInputV1) =>
      new TextEncoder().encode(
        canonicalStableJson(
          {
            schemaVersion: 1,
            id: input.id,
            endedAt: input.endedAt,
            terminalStatus: input.terminalStatus,
            receipt: input.receipt,
            goalText: input.goalText,
            telemetry: input.telemetry,
          },
          AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET,
        ),
      ).byteLength;
    const slack = MAX_AGENT_RUN_HISTORY_ENTRY_BYTES - canonicalBytes(paddedInput(1, ''));
    const exact = paddedInput(1, 'x'.repeat(slack));
    expect(canonicalBytes(exact)).toBe(MAX_AGENT_RUN_HISTORY_ENTRY_BYTES);
    expect((await store.append(exact)).status).toBe('stored');
    // One byte beyond the cap must be rejected, never truncated.
    expect(await store.append(paddedInput(2, 'x'.repeat(slack + 1)))).toEqual({
      status: 'rejected-oversized',
      maxBytes: MAX_AGENT_RUN_HISTORY_ENTRY_BYTES,
    });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries.map((entry) => entry.id)).toEqual(['run-1']);
  });

  it('rejects invalid inputs with typed reasons', async () => {
    const badId = await store.append(makeInput(1, { id: ' bad id' }));
    expect(badId.status).toBe('invalid');
    const badStatus = await store.append(makeInput(1, { terminalStatus: 'Agent-Completed' }));
    expect(badStatus.status).toBe('invalid');
    const badEndedAt = await store.append(makeInput(1, { endedAt: 1.5 }));
    expect(badEndedAt.status).toBe('invalid');
    const bidiGoal = await store.append(makeInput(1, { goalText: 'goal\u202etext' }));
    expect(bidiGoal.status).toBe('invalid');
    const badTelemetry = await store.append(
      makeInput(1, { telemetry: {} as AgentRunHistoryAppendInputV1['telemetry'] }),
    );
    expect(badTelemetry.status).toBe('invalid');
    const badReceipt = await store.append(
      makeInput(1, { receipt: makeReceipt({ callback: () => 0 }) }),
    );
    expect(badReceipt.status).toBe('invalid');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries).toHaveLength(0);
  });

  // The guard has to prove what readers dereference, not merely that the
  // receipt is versioned data. A row missing `counts` used to append and list
  // cleanly, then throw a TypeError inside the history panel's render.
  it('refuses a receipt missing the counts and budget every reader dereferences', async () => {
    const missingCounts = makeReceipt();
    delete (missingCounts as unknown as Record<string, unknown>).counts;
    expect((await store.append(makeInput(1, { receipt: missingCounts }))).status).toBe('invalid');

    const missingBudget = makeReceipt();
    delete (missingBudget as unknown as Record<string, unknown>).budget;
    expect((await store.append(makeInput(2, { receipt: missingBudget }))).status).toBe('invalid');

    expect(
      (await store.append(makeInput(3, { receipt: makeReceipt({ counts: { turns: 1 } }) }))).status,
    ).toBe('invalid');
    expect(
      (
        await store.append(
          makeInput(4, {
            receipt: makeReceipt({
              counts: {
                turns: 1,
                provenMutations: -1,
                mutationAuthorityConsumed: 1,
                visualObservations: 0,
              },
            }),
          }),
        )
      ).status,
    ).toBe('invalid');
    expect((await store.append(makeInput(5, { receipt: makeReceipt({ journal: {} }) }))).status).toBe(
      'invalid',
    );
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries).toHaveLength(0);
  });

  // ADR 0026 added the two repair counts without a receipt version bump, so a
  // row written before it carries four counts and must keep decoding.
  it('still accepts a pre-ADR-0026 receipt carrying no repair counts', async () => {
    const legacy = makeReceipt({
      counts: {
        turns: 2,
        provenMutations: 1,
        mutationAuthorityConsumed: 1,
        visualObservations: 1,
      },
    });
    expect((await store.append(makeInput(1, { receipt: legacy }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries[0]!.receipt).toEqual(legacy);
  });

  // A row edited out-of-band is corrupt, not a render-time exception.
  it('reads a stored row whose receipt lost its counts as corrupt', async () => {
    await store.append(makeInput(1));
    const stored = await store.list();
    if (stored.status !== 'listed') throw new Error('expected listed');
    const row = stored.entries[0]!;
    const receipt = { ...(row.receipt as unknown as Record<string, unknown>) };
    delete receipt.counts;
    await putRawRow(factory, { ...row, receipt });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(1);
    expect(listed.entries).toHaveLength(0);
  });

  it('deletes a single entry and reports missing thereafter', async () => {
    await store.append(makeInput(1));
    await store.append(makeInput(2));
    expect(await store.deleteEntry('run-1')).toEqual({ status: 'deleted' });
    expect(await store.deleteEntry('run-1')).toEqual({ status: 'missing' });
    expect(await store.deleteEntry('not a valid id')).toEqual({ status: 'missing' });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries.map((entry) => entry.id)).toEqual(['run-2']);
  });

  it('clears all entries permanently', async () => {
    await store.append(makeInput(1));
    await store.append(makeInput(2));
    expect(await store.clearAll()).toEqual({ status: 'cleared', deleted: 2 });
    expect(await store.clearAll()).toEqual({ status: 'cleared', deleted: 0 });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries).toHaveLength(0);
  });

  it('counts undecodable rows on list and evicts them past the cap without decoding them', async () => {
    await store.append(makeInput(1));
    await putRawRow(factory, { id: 'corrupt-row', endedAt: 0, junk: true });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(1);
    expect(listed.entries).toHaveLength(1);
    // Below the cap, appends leave the row alone; list keeps reporting it.
    const appended = await store.append(makeInput(2));
    if (appended.status !== 'stored') throw new Error('expected stored');
    expect(appended.evictedIds).toEqual([]);
    const relisted = await store.list();
    if (relisted.status !== 'listed') throw new Error('expected listed');
    expect(relisted.corruptCount).toBe(1);
    expect(relisted.entries).toHaveLength(2);
    for (let ordinal = 3; ordinal < MAX_AGENT_RUN_HISTORY_ENTRIES; ordinal += 1) {
      const filled = await store.append(makeInput(ordinal));
      if (filled.status !== 'stored') throw new Error('expected stored');
      expect(filled.evictedIds).toEqual([]);
    }
    // 49 decodable entries plus the corrupt row hold the cap; the next append
    // crosses it and the oldest row — the undecodable one — is deleted first.
    const overflow = await store.append(makeInput(MAX_AGENT_RUN_HISTORY_ENTRIES));
    if (overflow.status !== 'stored') throw new Error('expected stored');
    expect(overflow.evictedIds).toEqual(['corrupt-row']);
    const swept = await store.list();
    if (swept.status !== 'listed') throw new Error('expected listed');
    expect(swept.corruptCount).toBe(0);
    expect(swept.entries).toHaveLength(MAX_AGENT_RUN_HISTORY_ENTRIES);
  });

  it('exposes one lazily created shared default store', () => {
    const first = defaultAgentRunHistoryStore();
    expect(first).toBeInstanceOf(AgentRunHistoryStore);
    expect(defaultAgentRunHistoryStore()).toBe(first);
  });

  it('fails closed as unavailable when IndexedDB is missing entirely', async () => {
    const noFactory = new AgentRunHistoryStore({});
    expect((await noFactory.append(makeInput(1))).status).toBe('unavailable');
    expect((await noFactory.list()).status).toBe('unavailable');
    expect((await noFactory.deleteEntry('run-1')).status).toBe('unavailable');
    expect((await noFactory.clearAll()).status).toBe('unavailable');
  });

  it('fails closed as unavailable when opening the database throws', async () => {
    const throwing = new AgentRunHistoryStore({
      openDatabase: () => {
        throw new Error('open exploded');
      },
    });
    const appended = await throwing.append(makeInput(1));
    expect(appended).toEqual({ status: 'unavailable', reason: 'open exploded' });
    expect((await throwing.list()).status).toBe('unavailable');
  });

  it('fails closed as unavailable when the open request never settles', async () => {
    const hanging = new AgentRunHistoryStore({
      openTimeoutMs: 10,
      openDatabase: () => ({}) as IDBOpenDBRequest,
    });
    const listed = await hanging.list();
    if (listed.status !== 'unavailable') throw new Error('expected unavailable');
    expect(listed.reason).toContain('Timed out');
  });
});

// IMP18 lane D — the optional checkpoint rewind ledger.
describe('agentRunHistoryStore rewind ledger', () => {
  let factory: IDBFactory;
  let store: AgentRunHistoryStore;

  const SESSION = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';

  function makeLedger(count = 3): AgentRunRewindLedgerV1 {
    const checkpoints: AgentRunRewindCheckpointV1[] = [];
    for (let index = 0; index < count; index += 1) {
      checkpoints.push({
        actionId: `action-${index}`,
        tool: 'gimpshop.add_adjustment',
        revisionBefore: 5 + index,
        revisionAfter: 6 + index,
        undoCommandId: `agent-history-${index + 1}`,
      });
    }
    const built = buildAgentRunRewindLedgerV1({
      pageSessionId: SESSION,
      documentId: 'doc-1',
      generation: 0,
      checkpoints,
      undoDepthAfterFirstMutation: 4,
    });
    if (!built) throw new Error('expected a ledger');
    return built;
  }

  beforeEach(() => {
    factory = new IDBFactory();
    store = new AgentRunHistoryStore({ indexedDb: factory });
  });

  it('decodes a row written without a rewind ledger, unchanged', async () => {
    expect((await store.append(makeInput(1))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    const entry = listed.entries[0]!;
    expect(entry.rewind).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(entry, 'rewind')).toBe(false);
  });

  it('round-trips a row that carries one', async () => {
    const rewind = makeLedger(4);
    expect((await store.append(makeInput(1, { rewind }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries[0]!.rewind).toEqual(rewind);
    expect(listed.entries[0]!.goalText).toBe(makeInput(1).goalText);
  });

  it('drops an unparseable ledger at append rather than storing it', async () => {
    const appended = await store.append(
      makeInput(1, { rewind: { version: 'nope' } as unknown as AgentRunRewindLedgerV1 }),
    );
    expect(appended.status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.rewind).toBeUndefined();
  });

  it('reads a row whose stored ledger was edited out-of-band as corrupt, never repaired', async () => {
    expect((await store.append(makeInput(1, { rewind: makeLedger(2) }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    const good = listed.entries[0]!;
    await putRawRow(factory, { ...good, rewind: { ...good.rewind, generation: -1 } });
    const after = await store.list();
    if (after.status !== 'listed') throw new Error('expected listed');
    expect(after.entries).toHaveLength(0);
    expect(after.corruptCount).toBe(1);
  });

  it('rejects an oversized row carrying a ledger, never truncating it', async () => {
    const oversized = await store.append(
      makeInput(1, {
        rewind: makeLedger(4),
        receipt: makeReceipt({
          journal: [{ summaryCode: 'x'.repeat(MAX_AGENT_RUN_HISTORY_ENTRY_BYTES) }],
        }),
      }),
    );
    expect(oversized).toEqual({
      status: 'rejected-oversized',
      maxBytes: MAX_AGENT_RUN_HISTORY_ENTRY_BYTES,
    });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries).toHaveLength(0);
  });

  it('replaces and removes only the ledger, and refuses a missing or invalid one', async () => {
    expect((await store.append(makeInput(1, { rewind: makeLedger(3) }))).status).toBe('stored');
    const truncated = truncateAgentRunRewindLedgerV1(makeLedger(3), 2)!;
    expect(await store.setRewindLedger('run-1', truncated)).toEqual({ status: 'updated' });
    let listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.rewind).toEqual(truncated);
    expect(listed.entries[0]!.goalText).toBe(makeInput(1).goalText);
    expect(listed.entries[0]!.receipt).toEqual(makeReceipt());

    expect(await store.setRewindLedger('run-1', null)).toEqual({ status: 'updated' });
    listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.rewind).toBeUndefined();

    expect(await store.setRewindLedger('run-404', truncated)).toEqual({ status: 'missing' });
    expect(await store.setRewindLedger('not a valid id', truncated)).toEqual({ status: 'missing' });
    const invalid = await store.setRewindLedger('run-1', {
      version: 'nope',
    } as unknown as AgentRunRewindLedgerV1);
    expect(invalid.status).toBe('invalid');
  });

  it('never rewrites a row it could not already read', async () => {
    expect((await store.append(makeInput(1))).status).toBe('stored');
    await putRawRow(factory, { id: 'run-9', schemaVersion: 1, endedAt: 9 });
    const result = await store.setRewindLedger('run-9', makeLedger(1));
    expect(result).toEqual({ status: 'invalid', reason: 'stored entry is undecodable' });
  });

  it('surfaces an unavailable database instead of throwing', async () => {
    const throwing = new AgentRunHistoryStore({
      openDatabase: () => {
        throw new Error('open exploded');
      },
    });
    expect(await throwing.setRewindLedger('run-1', makeLedger(1))).toEqual({
      status: 'unavailable',
      reason: 'open exploded',
    });
  });
});

// IMP30 lane R0-P2 — the optional outcome record, a SIBLING of the receipt.
describe('agentRunHistoryStore outcome record', () => {
  let factory: IDBFactory;
  let store: AgentRunHistoryStore;

  const METRICS = [
    'luminance-p01',
    'luminance-p50',
    'luminance-p99',
    'channel-mean-red',
    'channel-mean-green',
    'channel-mean-blue',
  ] as const;

  function inspection(value: number): AgentImageInspectionV1 {
    return {
      version: 'agent-image-inspection-v1',
      scope: 'document',
      sampleCount: 4096,
      metrics: {
        'luminance-percentiles': { p01: value, p50: value, p99: value },
        'channel-means': { red: value, green: value, blue: value },
      },
      digest: 'a'.repeat(64),
    } as unknown as AgentImageInspectionV1;
  }

  /** A real evaluation, so the fixture can never drift from the evaluator. */
  function makeOutcome(count = 2): AgentOutcomeRecordV1 {
    const assertions = METRICS.slice(0, count).map((metric) => ({
      metric,
      comparator: 'increase',
      rangeBp: [500, 2_000],
    }));
    const parsed = parseAgentOutcomeExpectationV1(
      JSON.stringify({ version: AGENT_OUTCOME_EXPECTATION_V1, scope: 'whole-image', assertions }),
    );
    if (!parsed.ok) throw new Error(`expected an expectation, got ${parsed.reasonCode}`);
    return agentOutcomeRecordV1(
      evaluateAgentOutcomeExpectationV1(inspection(3_000), inspection(4_000), null, parsed.expectation),
    );
  }

  beforeEach(() => {
    factory = new IDBFactory();
    store = new AgentRunHistoryStore({ indexedDb: factory });
  });

  it('round-trips a row that carries an outcome record', async () => {
    const outcome = makeOutcome(3);
    expect(outcome.verdict).toBe('pass');
    expect((await store.append(makeInput(1, { outcome }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries[0]!.outcome).toEqual(outcome);
    // The record is a sibling: the receipt is stored byte-for-byte as before.
    expect(listed.entries[0]!.receipt).toEqual(makeReceipt());
    expect(listed.entries[0]!.goalText).toBe(makeInput(1).goalText);
  });

  it('decodes a row written without one, unchanged', async () => {
    expect((await store.append(makeInput(1))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    const entry = listed.entries[0]!;
    expect(entry.outcome).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(entry, 'outcome')).toBe(false);
  });

  it('decodes a pre-IMP30 seven-name row read straight from the database', async () => {
    // An append first, only so the object store exists for the raw write.
    expect((await store.append(makeInput(1, { outcome: makeOutcome(2) }))).status).toBe('stored');
    // Byte-identical to what every already-stored run holds today.
    await putRawRow(factory, {
      schemaVersion: 1,
      id: 'run-legacy',
      endedAt: 7,
      terminalStatus: 'agent-completed',
      receipt: makeReceipt(),
      goalText: 'Warm up an old photo',
      telemetry: makeTelemetry(),
    });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries.map((entry) => entry.id)).toEqual(['run-legacy', 'run-1']);
    expect(listed.entries[0]!.outcome).toBeUndefined();
    expect(listed.entries[1]!.outcome).toBeDefined();
  });

  it('drops an unparseable record at append rather than storing it', async () => {
    const appended = await store.append(
      makeInput(1, { outcome: { version: 'nope' } as unknown as AgentOutcomeRecordV1 }),
    );
    expect(appended.status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.outcome).toBeUndefined();
  });

  it('reads a row whose stored record was edited out-of-band as corrupt, never repaired', async () => {
    expect((await store.append(makeInput(1, { outcome: makeOutcome(2) }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    const good = listed.entries[0]!;
    // Flipping the verdict alone: the assertions still say "pass".
    await putRawRow(factory, { ...good, outcome: { ...good.outcome, verdict: 'fail' } });
    const after = await store.list();
    if (after.status !== 'listed') throw new Error('expected listed');
    expect(after.entries).toHaveLength(0);
    expect(after.corruptCount).toBe(1);
  });

  it('keeps a six-assertion record far inside the entry byte cap', async () => {
    const outcome = makeOutcome(6);
    expect(outcome.assertions).toHaveLength(6);
    const bytes = new TextEncoder().encode(
      canonicalStableJson(outcome, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET),
    ).byteLength;
    expect(bytes).toBeLessThan(1_024);
    const appended = await store.append(makeInput(1, { outcome }));
    expect(appended.status).toBe('stored');
    if (appended.status !== 'stored') throw new Error('expected stored');
    const entryBytes = new TextEncoder().encode(
      canonicalStableJson(appended.entry, AGENT_RUN_HISTORY_ENTRY_CANONICAL_BUDGET),
    ).byteLength;
    expect(entryBytes).toBeLessThan(MAX_AGENT_RUN_HISTORY_ENTRY_BYTES);
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.outcome).toEqual(outcome);
  });

  it('survives a rewind-ledger write alongside it, untouched', async () => {
    const outcome = makeOutcome(2);
    const rewind = buildAgentRunRewindLedgerV1({
      pageSessionId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      documentId: 'doc-1',
      generation: 0,
      checkpoints: [
        {
          actionId: 'action-0',
          tool: 'gimpshop.add_adjustment',
          revisionBefore: 5,
          revisionAfter: 6,
          undoCommandId: 'agent-history-1',
        },
      ],
      undoDepthAfterFirstMutation: 4,
    })!;
    expect((await store.append(makeInput(1, { outcome, rewind }))).status).toBe('stored');
    expect(await store.setRewindLedger('run-1', null)).toEqual({ status: 'updated' });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.rewind).toBeUndefined();
    expect(listed.entries[0]!.outcome).toEqual(outcome);
  });
});

// AX21 — the optional Library restore point, a sibling of rewind and outcome.
describe('agentRunHistoryStore restore point', () => {
  let factory: IDBFactory;
  let store: AgentRunHistoryStore;

  function makePoint(overrides: Partial<AgentRunRestorePointV1> = {}): AgentRunRestorePointV1 {
    return {
      version: AGENT_RUN_RESTORE_POINT_VERSION,
      projectId: 'library-project-7f5a2c9e-1b2d-4c3e-9f10-abcdefabcdef',
      refId: 'library-doc-ref-11111111-2222-3333-4444-555555555555',
      tileDocumentId: 'library-doc-aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      capturedAt: 1_724_800_000_000,
      revisionAtCapture: 42,
      fidelity: 'editable',
      ...overrides,
    };
  }

  beforeEach(() => {
    factory = new IDBFactory();
    store = new AgentRunHistoryStore({ indexedDb: factory });
  });

  it('keeps the database at version 1 — the field is additive-optional', () => {
    expect(AGENT_RUN_HISTORY_DB_VERSION).toBe(1);
  });

  it('round-trips a row that carries a restore point, receipt untouched', async () => {
    const restorePoint = makePoint();
    expect((await store.append(makeInput(1, { restorePoint }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries[0]!.restorePoint).toEqual(restorePoint);
    expect(listed.entries[0]!.receipt).toEqual(makeReceipt());
    expect(listed.entries[0]!.goalText).toBe(makeInput(1).goalText);
  });

  it('decodes a row written without one, unchanged and without the own name', async () => {
    expect((await store.append(makeInput(1))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    const entry = listed.entries[0]!;
    expect(entry.restorePoint).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(entry, 'restorePoint')).toBe(false);
  });

  it('decodes a pre-AX21 seven-name row read straight from the database', async () => {
    // An append first, only so the object store exists for the raw write.
    expect((await store.append(makeInput(1, { restorePoint: makePoint() }))).status).toBe('stored');
    // Byte-identical to what every already-stored run holds today.
    await putRawRow(factory, {
      schemaVersion: 1,
      id: 'run-legacy',
      endedAt: 7,
      terminalStatus: 'agent-completed',
      receipt: makeReceipt(),
      goalText: 'Warm up an old photo',
      telemetry: makeTelemetry(),
    });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries.map((entry) => entry.id)).toEqual(['run-legacy', 'run-1']);
    expect(listed.entries[0]!.restorePoint).toBeUndefined();
    expect(listed.entries[1]!.restorePoint).toBeDefined();
  });

  it('drops an unparseable restore point at append rather than storing it', async () => {
    const appended = await store.append(
      makeInput(1, {
        restorePoint: { version: 'nope' } as unknown as AgentRunRestorePointV1,
      }),
    );
    expect(appended.status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.restorePoint).toBeUndefined();
  });

  it('reads a row whose stored restore point was edited out-of-band as corrupt, never repaired by dropping the field', async () => {
    expect((await store.append(makeInput(1, { restorePoint: makePoint() }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    const good = listed.entries[0]!;
    // A negative revision cannot come from any capture; the pointer is unprovable.
    await putRawRow(factory, {
      ...good,
      restorePoint: { ...good.restorePoint, revisionAtCapture: -1 },
    });
    const after = await store.list();
    if (after.status !== 'listed') throw new Error('expected listed');
    expect(after.entries).toHaveLength(0);
    expect(after.corruptCount).toBe(1);
  });

  it('setRestorePoint repairs an already-appended row, replaces, and removes', async () => {
    expect((await store.append(makeInput(1))).status).toBe('stored');
    const point = makePoint();
    expect(await store.setRestorePoint('run-1', point)).toEqual({ status: 'updated' });
    let listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.restorePoint).toEqual(point);
    expect(listed.entries[0]!.goalText).toBe(makeInput(1).goalText);
    expect(listed.entries[0]!.receipt).toEqual(makeReceipt());

    const replaced = makePoint({ revisionAtCapture: 43 });
    expect(await store.setRestorePoint('run-1', replaced)).toEqual({ status: 'updated' });
    listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.restorePoint).toEqual(replaced);

    expect(await store.setRestorePoint('run-1', null)).toEqual({ status: 'updated' });
    listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.restorePoint).toBeUndefined();
  });

  it('setRestorePoint refuses a missing row, a bad id, and an invalid point', async () => {
    expect((await store.append(makeInput(1))).status).toBe('stored');
    expect(await store.setRestorePoint('run-404', makePoint())).toEqual({ status: 'missing' });
    expect(await store.setRestorePoint('not a valid id', makePoint())).toEqual({ status: 'missing' });
    const invalid = await store.setRestorePoint('run-1', {
      version: 'nope',
    } as unknown as AgentRunRestorePointV1);
    expect(invalid).toEqual({ status: 'invalid', reason: 'restore point is invalid' });
  });

  it('setRestorePoint never rewrites a row it could not already read', async () => {
    expect((await store.append(makeInput(1))).status).toBe('stored');
    await putRawRow(factory, { id: 'run-9', schemaVersion: 1, endedAt: 9 });
    const result = await store.setRestorePoint('run-9', makePoint());
    expect(result).toEqual({ status: 'invalid', reason: 'stored entry is undecodable' });
  });

  it('setRestorePoint surfaces an unavailable database instead of throwing', async () => {
    const throwing = new AgentRunHistoryStore({
      openDatabase: () => {
        throw new Error('open exploded');
      },
    });
    expect(await throwing.setRestorePoint('run-1', makePoint())).toEqual({
      status: 'unavailable',
      reason: 'open exploded',
    });
  });

  it('leaves the sibling rewind ledger and outcome untouched when it writes', async () => {
    const rewind = buildAgentRunRewindLedgerV1({
      pageSessionId: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',
      documentId: 'doc-1',
      generation: 0,
      checkpoints: [
        {
          actionId: 'action-0',
          tool: 'gimpshop.add_adjustment',
          revisionBefore: 5,
          revisionAfter: 6,
          undoCommandId: 'agent-history-1',
        },
      ],
      undoDepthAfterFirstMutation: 4,
    })!;
    expect((await store.append(makeInput(1, { rewind }))).status).toBe('stored');
    expect(await store.setRestorePoint('run-1', makePoint())).toEqual({ status: 'updated' });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.rewind).toEqual(rewind);
    expect(listed.entries[0]!.restorePoint).toEqual(makePoint());
  });
});

// AX26 — the optional plan-board tally, a sibling of rewind, outcome, and
// restorePoint. Only new cases here; no existing case in this file changes.
describe('agentRunHistoryStore plan-board tally', () => {
  let factory: IDBFactory;
  let store: AgentRunHistoryStore;

  function makeTally(overrides: Partial<AgentPlanBoardRecordV1> = {}): AgentPlanBoardRecordV1 {
    return {
      version: AGENT_PLAN_BOARD_RECORD_V1,
      heldCount: 3,
      missedCount: 1,
      unmeasuredCount: 1,
      revoked: true,
      ...overrides,
    };
  }

  beforeEach(() => {
    factory = new IDBFactory();
    store = new AgentRunHistoryStore({ indexedDb: factory });
  });

  it('keeps the database at version 1 — the field is additive-optional', () => {
    expect(AGENT_RUN_HISTORY_DB_VERSION).toBe(1);
  });

  it('round-trips a row that carries a plan-board tally, receipt untouched', async () => {
    const planBoard = makeTally();
    expect((await store.append(makeInput(1, { planBoard }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries[0]!.planBoard).toEqual(planBoard);
    expect(listed.entries[0]!.receipt).toEqual(makeReceipt());
    expect(listed.entries[0]!.goalText).toBe(makeInput(1).goalText);
  });

  it('decodes a row written without one, unchanged and without the own name', async () => {
    expect((await store.append(makeInput(1))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    const entry = listed.entries[0]!;
    expect(entry.planBoard).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(entry, 'planBoard')).toBe(false);
  });

  it('decodes a pre-AX26 row read straight from the database', async () => {
    // An append first, only so the object store exists for the raw write.
    expect((await store.append(makeInput(1, { planBoard: makeTally() }))).status).toBe('stored');
    // Byte-identical to what every already-stored run holds today.
    await putRawRow(factory, {
      schemaVersion: 1,
      id: 'run-legacy',
      endedAt: 7,
      terminalStatus: 'agent-completed',
      receipt: makeReceipt(),
      goalText: 'Warm up an old photo',
      telemetry: makeTelemetry(),
    });
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.corruptCount).toBe(0);
    expect(listed.entries.map((entry) => entry.id)).toEqual(['run-legacy', 'run-1']);
    expect(listed.entries[0]!.planBoard).toBeUndefined();
    expect(listed.entries[1]!.planBoard).toBeDefined();
  });

  it('drops an unparseable plan-board tally at append rather than storing it', async () => {
    const appended = await store.append(
      makeInput(1, {
        planBoard: { version: 'nope' } as unknown as AgentPlanBoardRecordV1,
      }),
    );
    expect(appended.status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.planBoard).toBeUndefined();
  });

  it('reads a row whose stored plan-board tally was edited out-of-band as corrupt, never repaired by dropping the field', async () => {
    expect((await store.append(makeInput(1, { planBoard: makeTally() }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    const good = listed.entries[0]!;
    // A negative count cannot come from any live scorecard; the tally is unprovable.
    await putRawRow(factory, {
      ...good,
      planBoard: { ...good.planBoard, missedCount: -1 },
    });
    const after = await store.list();
    if (after.status !== 'listed') throw new Error('expected listed');
    expect(after.entries).toHaveLength(0);
    expect(after.corruptCount).toBe(1);
  });

  it('leaves the sibling rewind, outcome, and restore point untouched alongside a plan-board tally', async () => {
    const outcome = agentOutcomeRecordV1(
      evaluateAgentOutcomeExpectationV1(
        {
          version: 'agent-image-inspection-v1',
          scope: 'document',
          sampleCount: 4096,
          metrics: { 'luminance-percentiles': { p01: 1, p50: 1, p99: 1 } },
          digest: 'a'.repeat(64),
        } as unknown as AgentImageInspectionV1,
        {
          version: 'agent-image-inspection-v1',
          scope: 'document',
          sampleCount: 4096,
          metrics: { 'luminance-percentiles': { p01: 2, p50: 2, p99: 2 } },
          digest: 'b'.repeat(64),
        } as unknown as AgentImageInspectionV1,
        null,
        (() => {
          const parsed = parseAgentOutcomeExpectationV1(
            JSON.stringify({
              version: AGENT_OUTCOME_EXPECTATION_V1,
              scope: 'whole-image',
              assertions: [{ metric: 'luminance-p50', comparator: 'increase', rangeBp: [1, 5_000] }],
            }),
          );
          if (!parsed.ok) throw new Error(`expected an expectation, got ${parsed.reasonCode}`);
          return parsed.expectation;
        })(),
      ),
    );
    const planBoard = makeTally();
    expect((await store.append(makeInput(1, { outcome, planBoard }))).status).toBe('stored');
    const listed = await store.list();
    if (listed.status !== 'listed') throw new Error('expected listed');
    expect(listed.entries[0]!.outcome).toEqual(outcome);
    expect(listed.entries[0]!.planBoard).toEqual(planBoard);
    expect(listed.entries[0]!.rewind).toBeUndefined();
    expect(listed.entries[0]!.restorePoint).toBeUndefined();
  });
});
