/**
 * ADR 0024 amendment follow-up — the receipt carries the partition remainder
 * (`unservedClauses`), and every exact-shape reader over receipts must ADMIT
 * the optional field.
 *
 * This repo has shipped that landmine twice: ADR 0026 added derived counts to
 * the receipt without teaching the replay/comparison/insights readers (every
 * repaired run became unreadable), and IMP18/IMP30 grew the history row's
 * optional `rewind`/`outcome` fields without teaching Insights (the runs most
 * worth analyzing were silently excluded). The type system cannot see it,
 * because each reader keeps a deliberate private copy of the shape.
 *
 * These tests pin the property behaviourally, in the exact shape of
 * `journalSummaryCodeParity.test.ts`: a remainder-bearing receipt must be
 * READABLE by every reader. Add a receipt field without teaching the readers
 * and this file fails.
 */
import { describe, expect, it } from 'vitest';

import {
  agentRunReceiptMarkdownV1,
  buildAgentRunReceiptV1,
} from './run/agentRunReceipt';
import { buildAgentRunReplayFilmV1 } from './run/agentRunReplay';
import { buildAgentRunInsightsV1 } from './run/agentRunInsights';
import { compareAgentRuns } from './run/agentRunComparison';

const digest = 'a'.repeat(64);

const UNSERVED_CLAUSES = [
  { text: 'crop it square', reason: 'unsafe-term:crop' },
  { text: 'make it pop', reason: 'unmatched' },
] as const;

/**
 * One partitioned run: the supported clause's inspection + mutation, plus the
 * amendment's remainder for the clauses the plan did not serve.
 */
const partitionedReceiptInput = () => ({
  model: 'agent-local-planner-v1',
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
      turn: 2, actionId: 'supported-clause-edit', kind: 'execution',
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
  unservedClauses: UNSERVED_CLAUSES.map((clause) => ({ ...clause })) as { text: string; reason: string }[],
});

const partitionedReceipt = () => {
  const receipt = buildAgentRunReceiptV1(partitionedReceiptInput());
  // Guard the fixture itself: if the receipt parser stops accepting the
  // remainder, every assertion below would pass vacuously against `null`.
  expect(receipt).not.toBeNull();
  return receipt!;
};

const historyEntry = (id: string, endedAt: number) => ({
  schemaVersion: 1 as const,
  id,
  endedAt,
  terminalStatus: 'agent-completed',
  receipt: partitionedReceipt(),
  goalText: 'brighten the midtones, crop it square, make it pop',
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
    mutationAuthority: { used: 1, cap: 4 },
    provenMutations: 1,
    visualObservations: { used: 0, cap: 12 },
  },
});

describe('partition-remainder parity across receipt readers (ADR 0024 amendment)', () => {
  it('lets the receipt parser read a remainder-bearing run and carry it through', () => {
    const receipt = partitionedReceipt();
    expect(receipt.unservedClauses).toEqual(UNSERVED_CLAUSES);
    expect(Object.isFrozen(receipt.unservedClauses)).toBe(true);
    // The durable text export states the remainder too.
    const markdown = agentRunReceiptMarkdownV1(receipt);
    expect(markdown).toContain('Not Included (Unserved Clauses)');
    expect(markdown).toContain('“crop it square” · unsafe-term:crop');
  });

  it('builds a byte-identical receipt shape when no remainder exists', () => {
    const { unservedClauses: _omitted, ...withoutRemainder } = partitionedReceiptInput();
    const receipt = buildAgentRunReceiptV1(withoutRemainder);
    expect(receipt).not.toBeNull();
    // No `undefined`-valued own key — the exact-record readers and canonical
    // JSON must never have to reason about one.
    expect(Object.prototype.hasOwnProperty.call(receipt!, 'unservedClauses')).toBe(false);
  });

  it('refuses a remainder outside the closed grammar rather than admitting it', () => {
    const openReason = partitionedReceiptInput();
    openReason.unservedClauses = [{ text: 'crop it square', reason: 'model-said-no' }];
    expect(buildAgentRunReceiptV1(openReason)).toBeNull();

    const unboundedText = partitionedReceiptInput();
    unboundedText.unservedClauses = [{ text: 'x'.repeat(2_001), reason: 'unmatched' }];
    expect(buildAgentRunReceiptV1(unboundedText)).toBeNull();

    const controlText = partitionedReceiptInput();
    controlText.unservedClauses = [{ text: 'crop\u0007it', reason: 'unmatched' }];
    expect(buildAgentRunReceiptV1(controlText)).toBeNull();

    const emptyRemainder = partitionedReceiptInput();
    emptyRemainder.unservedClauses = [];
    expect(buildAgentRunReceiptV1(emptyRemainder)).toBeNull();
  });

  it('lets Replay build a film from a remainder-bearing run instead of refusing it', () => {
    const film = buildAgentRunReplayFilmV1(partitionedReceipt());
    expect(film).toBeTruthy();
    expect(JSON.stringify(film)).not.toContain('unreadable');
  });

  it('lets Compare treat two remainder-bearing runs as comparable', () => {
    const result = compareAgentRuns(
      historyEntry('run-earlier', 1_000) as never,
      historyEntry('run-later', 2_000) as never,
    );
    expect(result.status).not.toBe('not-comparable');
  });

  it('does not push a remainder-bearing run into Insights’ excluded-entries bucket', () => {
    const insights = buildAgentRunInsightsV1([
      historyEntry('run-a', 1_000) as never,
      historyEntry('run-b', 2_000) as never,
    ]);
    // "Excluded" renders to the operator as "could not be read", which would
    // be a false statement about a run that reads fine.
    expect(insights.excludedEntries).toBe(0);
  });
});
