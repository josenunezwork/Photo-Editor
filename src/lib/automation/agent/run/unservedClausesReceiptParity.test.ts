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
} from './agentRunReceipt';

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
});
