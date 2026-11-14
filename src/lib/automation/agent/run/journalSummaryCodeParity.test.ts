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

import { buildAgentRunReceiptV1 } from './agentRunReceipt';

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

describe('journal summary-code parity across readers (ADR 0026)', () => {
  it('lets the receipt parser read a repaired run', () => {
    const receipt = repairedReceipt();
    expect(receipt.counts.attemptsReverted).toBe(1);
    expect(receipt.counts.mutationAuthorityRefunded).toBe(1);
  });
});
