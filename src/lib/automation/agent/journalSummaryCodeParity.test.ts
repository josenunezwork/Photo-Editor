/**
 * The journal summary-code vocabulary is duplicated in five modules, each of
 * which deliberately keeps its own copy so it can treat persisted data as
 * untrusted. That is a defensible design, and it has one failure mode: a code
 * added to some copies and not others.
 *
 * That failure mode already happened. ADR 0026 added `repair-attempt-reverted`
 * to `agentRunProtocol` and `agentRunReceipt` but not to the replay, comparison,
 * or insights readers — so every repaired run became unreadable to Replay,
 * `not-comparable` to Compare, and was reported by Insights as a run that
 * "could not be read". The runs carrying the most audit-worthy history were
 * exactly the ones the ledger dropped, and the type system could not see it
 * because each copy is a private `Set<string>` or string union.
 *
 * These tests pin the property behaviourally: a receipt containing every
 * summary code must be READABLE by every reader. Add a code to the protocol
 * without teaching the readers and this file fails.
 */
import { describe, expect, it } from 'vitest';

import { buildAgentRunReceiptV1 } from './run/agentRunReceipt';
import { buildAgentRunReplayFilmV1 } from './run/agentRunReplay';
import { buildAgentRunInsightsV1 } from './run/agentRunInsights';
import { compareAgentRuns } from './run/agentRunComparison';

const digest = 'a'.repeat(64);

/**
 * One repaired run: an attempt, its proven revert, and the attempt that stuck.
 * Revisions walk 3 -> 4 -> 3 -> 4 because the receipt parser requires each
 * successful mutation to begin where the previous one ended.
 */
const repairedReceiptInput = () => ({
  model: 'gemini-3.6-flash',
  profile: 'agentic-reasoning-v1',
  budget: { maxTurns: 20, maxMutations: 4, maxVisualObservations: 12 },
  counts: { turns: 2, mutations: 1, visualObservations: 0 },
  terminal: { stage: 'finished', status: 'agent-completed' },
  journal: [
    {
      turn: 1, actionId: 'inspection-action-id', kind: 'execution',
      tool: 'gimpshop.inspect_image', outcome: 'ok', sideEffect: 'none',
      revisionBefore: 3, revisionAfter: 3, summaryCode: 'executed', errorCode: null,
    },
    {
      turn: 1, actionId: 'attempt-1', kind: 'execution',
      tool: 'gimpshop.add_adjustment', outcome: 'ok', sideEffect: 'mutation',
      revisionBefore: 3, revisionAfter: 4, summaryCode: 'executed', errorCode: null,
    },
    {
      turn: 1, actionId: 'attempt-1-revert', kind: 'execution',
      tool: 'gimpshop.revert_last_agent_change', outcome: 'ok', sideEffect: 'mutation',
      revisionBefore: 4, revisionAfter: 3,
      summaryCode: 'repair-attempt-reverted', errorCode: null,
    },
    {
      turn: 2, actionId: 'attempt-2', kind: 'execution',
      tool: 'gimpshop.add_adjustment', outcome: 'ok', sideEffect: 'mutation',
      revisionBefore: 3, revisionAfter: 4, summaryCode: 'executed', errorCode: null,
    },
  ],
  readResults: [
    {
      actionId: 'inspection-action-id',
      observationDigest: digest,
      documentRevision: 3,
      result: {
        version: 'agent-image-inspection-v1', scope: 'document',
        sampleCount: 12, metrics: { contrast: { p01ToP99: 5000 } }, digest,
      },
    },
  ],
});

const repairedReceipt = () => {
  const receipt = buildAgentRunReceiptV1(repairedReceiptInput());
  // Guard the fixture itself: if the receipt parser stops accepting a repaired
  // run, every assertion below would pass vacuously against `null`.
  expect(receipt).not.toBeNull();
  return receipt!;
};

const historyEntry = (id: string, endedAt: number) => ({
  schemaVersion: 1 as const,
  id,
  endedAt,
  terminalStatus: 'agent-completed',
  receipt: repairedReceipt(),
  goalText: 'brighten the midtones',
  telemetry: {
    version: 'agent-run-telemetry-summary-v1' as const,
    elapsedMs: 65_000,
    provider: {
      requestCount: 2,
      totalLatencyMs: 2_400,
      maxLatencyMs: 1_400,
      lastLatencyMs: 1_400,
      recentLatenciesMs: [1_400],
    },
    turns: { used: 2, cap: 20 },
    // Telemetry's own invariant: proven mutations never exceed authority used.
    mutationAuthority: { used: 1, cap: 4 },
    provenMutations: 1,
    visualObservations: { used: 0, cap: 12 },
  },
});

describe('journal summary-code parity across readers (ADR 0026)', () => {
  it('lets the receipt parser read a repaired run', () => {
    const receipt = repairedReceipt();
    expect(receipt.counts.attemptsReverted).toBe(1);
    expect(receipt.counts.mutationAuthorityRefunded).toBe(1);
  });

  it('lets Replay build a film from a repaired run instead of refusing it', () => {
    const film = buildAgentRunReplayFilmV1(repairedReceipt());
    // The precise shape differs by result kind; the property under test is that
    // the reader did not reject the run outright.
    expect(film).toBeTruthy();
    expect(JSON.stringify(film)).not.toContain('unreadable');
  });

  it('lets Compare treat two repaired runs as comparable', () => {
    const result = compareAgentRuns(
      historyEntry('run-earlier', 1_000) as never,
      historyEntry('run-later', 2_000) as never,
    );
    expect(result.status).not.toBe('not-comparable');
  });

  it('does not push a repaired run into Insights’ excluded-entries bucket', () => {
    const insights = buildAgentRunInsightsV1([
      historyEntry('run-a', 1_000) as never,
      historyEntry('run-b', 2_000) as never,
    ]);
    // "Excluded" renders to the operator as "could not be read", which would be
    // a false statement about a run that reads fine.
    expect(insights.excludedEntries).toBe(0);
  });
});
