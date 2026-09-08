import { describe, expect, it } from 'vitest';

import { AGENT_OPERATION_CLASS_IDS_V1 } from '@/lib/automation/agent/operation/agentOperationAllowlist';
import type { AgentRunHistoryEntryV1 } from '@/lib/automation/agent/run/agentRunHistoryStore';
import { AGENT_RUN_RECEIPT_VERSION } from '@/lib/automation/agent/run/agentRunReceipt';
import { deriveAgentRunMutationAccountingV1 } from '@/lib/automation/agent/run/agentRunLimits';
import {
  currentSixReceiptCorpus,
  legacyFourReceipt,
} from '@/lib/automation/agent/run/persistedAgentRunReceipt.testFixtures';
import {
  AGENT_DELEGATION_TRACK_RECORD_VERSION,
  buildAgentDelegationTrackRecordV1,
  type AgentDelegationTrackRecordV1,
} from './agentDelegationTrackRecord';

interface JournalRowInput {
  turn?: number;
  kind?: string;
  tool?: string;
  outcome?: string;
  sideEffect?: string;
  revisionBefore?: number;
  revisionAfter?: number;
  summaryCode?: string;
  errorCode?: string | null;
}

function row(overrides: JournalRowInput = {}): Record<string, unknown> {
  return {
    turn: 1,
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 1,
    revisionAfter: 2,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

function receiptStageForStatus(
  status: string,
): 'active' | 'paused' | 'stopped' | 'finished' {
  if (status === 'provider-turn-requested') return 'active';
  if (
    status === 'pause-requested' ||
    status === 'paused-after-bounded-action' ||
    status === 'visual-check-required' ||
    status === 'local-region-review-required'
  )
    return 'paused';
  if (
    status === 'run-cleared' ||
    status === 'run-stopped' ||
    status === 'stop-requested' ||
    status === 'result-undone'
  )
    return 'stopped';
  return 'finished';
}

function entry(input: {
  id: string;
  endedAt: number;
  terminalStatus?: string;
  journal?: readonly Record<string, unknown>[];
  receipt?: unknown;
  rewind?: unknown;
  outcome?: unknown;
}): AgentRunHistoryEntryV1 {
  const journal = input.journal ?? [];
  const accounting = deriveAgentRunMutationAccountingV1(
    journal.map((journalRow) => ({
      mutation: journalRow.sideEffect === 'mutation',
      skipped: journalRow.outcome === 'skipped',
      provenSuccessfulMutation:
        journalRow.outcome === 'ok' &&
        journalRow.sideEffect === 'mutation' &&
        journalRow.errorCode === null &&
        typeof journalRow.revisionBefore === 'number' &&
        typeof journalRow.revisionAfter === 'number' &&
        (journalRow.tool === 'gimpshop.revert_last_agent_change'
          ? journalRow.revisionAfter === journalRow.revisionBefore - 1 ||
            journalRow.revisionAfter === journalRow.revisionBefore + 1
          : journalRow.revisionAfter === journalRow.revisionBefore + 1) &&
        (journalRow.summaryCode === 'executed' ||
          (journalRow.summaryCode === 'repair-attempt-reverted' &&
            journalRow.tool === 'gimpshop.revert_last_agent_change')),
      revert: journalRow.tool === 'gimpshop.revert_last_agent_change',
      repairMarker: journalRow.summaryCode === 'repair-attempt-reverted',
      uncertain: false,
      turn: typeof journalRow.turn === 'number' ? journalRow.turn : 0,
      revisionBefore:
        typeof journalRow.revisionBefore === 'number' ? journalRow.revisionBefore : 0,
      revisionAfter:
        typeof journalRow.revisionAfter === 'number' ? journalRow.revisionAfter : 0,
    })),
  );
  const currentSix = journal.some(
    (journalRow) => journalRow.summaryCode === 'repair-attempt-reverted',
  );
  const counts = {
    turns: journal.reduce(
      (highest, journalRow) =>
        Math.max(highest, typeof journalRow.turn === 'number' ? journalRow.turn : 0),
      0,
    ),
    provenMutations: accounting?.provenMutationReceipts ?? 0,
    mutationAuthorityConsumed: currentSix
      ? (accounting?.mutationAuthorityPeak ?? 0)
      : journal.filter((journalRow) => journalRow.sideEffect === 'mutation').length,
    visualObservations: journal.filter(
      (journalRow) =>
        journalRow.outcome === 'ok' && journalRow.sideEffect === 'visual-observation',
    ).length,
    ...(currentSix
      ? {
          attemptsReverted: accounting?.provenRepairReverts ?? 0,
          mutationAuthorityRefunded: accounting?.repairRefunds ?? 0,
        }
      : {}),
  };
  return {
    schemaVersion: 1,
    id: input.id,
    endedAt: input.endedAt,
    terminalStatus: input.terminalStatus ?? 'agent-completed',
    receipt: input.receipt ?? {
      version: AGENT_RUN_RECEIPT_VERSION,
      model: 'local-exact-planner',
      profile: 'agentic-reasoning-v1',
      budget: { maxTurns: 32, maxMutations: 8, maxVisualObservations: 24 },
      counts,
      terminal: {
        stage: receiptStageForStatus(input.terminalStatus ?? 'agent-completed'),
        status: input.terminalStatus ?? 'agent-completed',
      },
      journal,
      inspections: [],
    },
    goalText: '',
    telemetry: {},
    ...(input.rewind !== undefined ? { rewind: input.rewind } : {}),
    ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
  } as unknown as AgentRunHistoryEntryV1;
}

function classRow(record: AgentDelegationTrackRecordV1, operationClass: string) {
  const found = record.classes.find((candidate) => candidate.operationClass === operationClass);
  if (!found) throw new Error('expected a row for ' + operationClass);
  return found;
}

// The stored rewind-proof shape, spelled by value: importing anything from
// the rollback/rewind surface would put this file inside its fail-closed
// isolation suite's reference universe.
const REWOUND_LEDGER = {
  version: 'agent-run-rewind-ledger-v1',
  pageSessionId: 'session-aaaaaaaaaaaaaaaa',
  documentId: 'doc-1',
  generation: 0,
  checkpoints: [
    {
      actionId: 'action-1',
      tool: 'gimpshop.add_adjustment',
      revisionBefore: 1,
      revisionAfter: 2,
      undoCommandId: 'agent-history-1',
    },
  ],
  undoDepthAfterFirstMutation: 1,
  rewoundToIndex: 1,
};

describe('per-class rollup', () => {
  it('analyzes the shared builder-current and historical receipt corpus', () => {
    const corpus = [
      { name: 'historical legacy-four', receipt: legacyFourReceipt() },
      ...currentSixReceiptCorpus(),
    ];
    for (const [index, fixture] of corpus.entries()) {
      const record = buildAgentDelegationTrackRecordV1([
        entry({
          id: `run-corpus-${index.toString()}`,
          endedAt: index + 1,
          receipt: fixture.receipt,
        }),
      ]);
      expect(record.excludedEntries, fixture.name).toBe(0);
      expect(record.runsAnalyzed, fixture.name).toBe(1);
      if (fixture.name === 'nine repair pairs with eight refunds') {
        expect(classRow(record, 'non-destructive-effects').repairReverted).toBe(9);
        expect(record.unclassifiedMutationRows).toBe(9);
      }
    }
  });

  it('tallies attempts, outcomes, and runs per operation class from journal evidence', () => {
    const record = buildAgentDelegationTrackRecordV1([
      entry({
        id: 'run-a',
        endedAt: 1_000,
        journal: [
          row({
            kind: 'observation',
            tool: 'none',
            sideEffect: 'none',
            summaryCode: 'observed',
            revisionBefore: 1,
            revisionAfter: 1,
          }),
          row({ turn: 2, revisionBefore: 1, revisionAfter: 2 }),
          row({ turn: 3, outcome: 'failed', revisionBefore: 2, revisionAfter: 2 }),
          row({
            turn: 4,
            tool: 'gimpshop.manage_selection',
            revisionBefore: 2,
            revisionAfter: 3,
          }),
        ],
      }),
      entry({
        id: 'run-b',
        endedAt: 2_000,
        journal: [
          row({ turn: 1, revisionBefore: 4, revisionAfter: 5 }),
          row({
            turn: 2,
            tool: 'gimpshop.set_layer_properties',
            outcome: 'rejected',
            revisionBefore: 5,
            revisionAfter: 5,
          }),
          row({
            turn: 3,
            tool: 'gimpshop.apply_recipe',
            outcome: 'skipped',
            revisionBefore: 5,
            revisionAfter: 5,
          }),
        ],
      }),
    ]);

    expect(record.version).toBe(AGENT_DELEGATION_TRACK_RECORD_VERSION);
    expect(record.runsAnalyzed).toBe(2);
    expect(record.excludedEntries).toBe(0);

    const effects = classRow(record, 'non-destructive-effects');
    expect(effects).toMatchObject({
      mutationAttempts: 3,
      applied: 2,
      failed: 1,
      rejected: 0,
      skipped: 0,
      runs: 2,
    });
    expect(effects.appliedShareBp).toBe(6_667);

    expect(classRow(record, 'selection-algebra')).toMatchObject({
      mutationAttempts: 1,
      applied: 1,
      runs: 1,
      appliedShareBp: 10_000,
    });
    expect(classRow(record, 'layer-properties')).toMatchObject({
      mutationAttempts: 1,
      rejected: 1,
      applied: 0,
      runs: 1,
    });
    expect(classRow(record, 'photo-actions')).toMatchObject({
      mutationAttempts: 1,
      skipped: 1,
      applied: 0,
    });
    expect(classRow(record, 'canvas-size')).toMatchObject({ mutationAttempts: 0, runs: 0 });
  });

  it('emits every class in the fixed vocabulary order with the ADR 0010/0021 allowlistable FACT', () => {
    const record = buildAgentDelegationTrackRecordV1([]);
    expect(record.classes.map((entryRow) => entryRow.operationClass)).toEqual([
      ...AGENT_OPERATION_CLASS_IDS_V1,
    ]);
    // The library ceiling is the five-member ADR 0010/0021 vocabulary, not
    // the trust dial's two-entry UI copy.
    const allowlistable = record.classes
      .filter((entryRow) => entryRow.allowlistable)
      .map((entryRow) => entryRow.operationClass)
      .sort();
    expect(allowlistable).toEqual([
      'layer-mask-authoring',
      'layer-properties',
      'non-destructive-effects',
      'selection-algebra',
      'text-creation',
    ]);
    expect(classRow(record, 'crop-and-pixel-transform').allowlistable).toBe(false);
  });

  it('reports counts and shares only — no verdict, threshold, or eligibility surface', () => {
    const record = buildAgentDelegationTrackRecordV1([]);
    expect(Object.keys(record).sort()).toEqual([
      'classes',
      'excludedEntries',
      'humanUndoneRuns',
      'ignoredBeyondCap',
      'rewoundRuns',
      'runsAnalyzed',
      'unclassifiedMutationRows',
      'unpairedRepairReverts',
      'version',
    ]);
    expect(Object.keys(record.classes[0]!).sort()).toEqual([
      'allowlistable',
      'applied',
      'appliedShareBp',
      'failed',
      'mutationAttempts',
      'operationClass',
      'rejected',
      'repairReverted',
      'repairRevertedShareBp',
      'runs',
      'skipped',
    ]);
  });
});

describe('repair evidence (exact attempt/revert pairs)', () => {
  it('attributes a paired repair revert to the ATTEMPT row\'s class — a non-zero count from realistic rows', () => {
    const record = buildAgentDelegationTrackRecordV1([
      entry({
        id: 'run-repair',
        endedAt: 1_000,
        journal: [
          // The failed-expectation attempt: a proven successful mutation…
          row({
            turn: 4,
            tool: 'gimpshop.apply_recipe',
            revisionBefore: 5,
            revisionAfter: 6,
          }),
          // …a non-mutating observation may intervene without clearing it…
          row({
            turn: 4,
            kind: 'observation',
            tool: 'none',
            sideEffect: 'none',
            summaryCode: 'observed',
            revisionBefore: 6,
            revisionAfter: 6,
          }),
          // …then the system-proven revert carrying the ADR 0026 marker.
          row({
            turn: 4,
            tool: 'gimpshop.revert_last_agent_change',
            revisionBefore: 6,
            revisionAfter: 5,
            summaryCode: 'repair-attempt-reverted',
          }),
          // A marker revert with no standing attempt pairs with nothing.
          row({
            turn: 5,
            tool: 'gimpshop.revert_last_agent_change',
            revisionBefore: 5,
            revisionAfter: 4,
            summaryCode: 'repair-attempt-reverted',
          }),
        ],
      }),
    ]);
    const photoActions = classRow(record, 'photo-actions');
    expect(photoActions.repairReverted).toBe(1);
    expect(photoActions.repairReverted).toBeGreaterThan(0);
    expect(photoActions.repairRevertedShareBp).toBe(10_000);
    expect(record.unpairedRepairReverts).toBe(1);
    // Both revert rows are null-class mutation rows: counted, never folded.
    expect(record.unclassifiedMutationRows).toBe(2);
  });

  it('does not pair across an intervening mutation or a turn boundary', () => {
    const record = buildAgentDelegationTrackRecordV1([
      entry({
        id: 'run-cleared',
        endedAt: 1_000,
        journal: [
          row({ turn: 2, tool: 'gimpshop.apply_recipe', revisionBefore: 1, revisionAfter: 2 }),
          // Another non-skipped mutation clears the candidate…
          row({ turn: 3, outcome: 'failed', revisionBefore: 2, revisionAfter: 2 }),
          // …so a marker revert matching the FIRST attempt pairs with nothing.
          row({
            turn: 3,
            tool: 'gimpshop.revert_last_agent_change',
            revisionBefore: 2,
            revisionAfter: 1,
            summaryCode: 'repair-attempt-reverted',
          }),
        ],
      }),
      entry({
        id: 'run-turned',
        endedAt: 2_000,
        journal: [
          row({ turn: 2, tool: 'gimpshop.apply_recipe', revisionBefore: 1, revisionAfter: 2 }),
          // Same revision adjacency but a different turn: not the same attempt.
          row({
            turn: 3,
            tool: 'gimpshop.revert_last_agent_change',
            revisionBefore: 2,
            revisionAfter: 1,
            summaryCode: 'repair-attempt-reverted',
          }),
        ],
      }),
    ]);
    expect(classRow(record, 'photo-actions').repairReverted).toBe(0);
    expect(classRow(record, 'non-destructive-effects').repairReverted).toBe(0);
    expect(record.unpairedRepairReverts).toBe(2);
  });

  it('a plain operator-shaped revert without the marker is unclassified and never repair evidence', () => {
    const record = buildAgentDelegationTrackRecordV1([
      entry({
        id: 'run-undo',
        endedAt: 1_000,
        journal: [
          row({ turn: 2, revisionBefore: 1, revisionAfter: 2 }),
          row({
            turn: 2,
            tool: 'gimpshop.revert_last_agent_change',
            revisionBefore: 2,
            revisionAfter: 1,
            summaryCode: 'executed',
          }),
        ],
      }),
    ]);
    expect(classRow(record, 'non-destructive-effects').repairReverted).toBe(0);
    expect(record.unpairedRepairReverts).toBe(0);
    expect(record.unclassifiedMutationRows).toBe(1);
  });
});

describe('run-level facts', () => {
  it('counts rewound runs from the stored rewind proof and result-undone terminal statuses', () => {
    const record = buildAgentDelegationTrackRecordV1([
      entry({ id: 'run-kept', endedAt: 1_000, terminalStatus: 'result-kept' }),
      entry({ id: 'run-undone', endedAt: 2_000, terminalStatus: 'result-undone' }),
      entry({ id: 'run-rewound', endedAt: 3_000, rewind: REWOUND_LEDGER }),
      entry({
        id: 'run-unwound',
        endedAt: 4_000,
        rewind: { ...REWOUND_LEDGER, rewoundToIndex: null },
      }),
    ]);
    expect(record.runsAnalyzed).toBe(4);
    expect(record.humanUndoneRuns).toBe(1);
    expect(record.rewoundRuns).toBe(1);
  });
});

describe('fail-closed reading', () => {
  it('counts and excludes undecodable entries instead of repairing them', () => {
    const valid = entry({ id: 'run-good', endedAt: 5_000, journal: [row()] });
    const record = buildAgentDelegationTrackRecordV1([
      valid,
      42 as unknown as AgentRunHistoryEntryV1,
      entry({
        id: 'run-bad-outcome-enum',
        endedAt: 1_000,
        journal: [row({ outcome: 'exploded' })],
      }),
      entry({
        id: 'run-marker-forgery',
        endedAt: 2_000,
        // The ADR 0026 marker on a non-revert tool is minted repair evidence.
        journal: [row({ summaryCode: 'repair-attempt-reverted' })],
      }),
      entry({ id: 'run-bad-rewind', endedAt: 3_000, rewind: { rewound: true } }),
      entry({
        id: 'run-torn-rewind',
        endedAt: 3_500,
        // A settled index that is not the surviving-checkpoint count was
        // edited out of band; the whole row reads as corrupt.
        rewind: { ...REWOUND_LEDGER, rewoundToIndex: 0 },
      }),
      entry({ id: 'run-bad-outcome-record', endedAt: 4_000, outcome: { verdict: 'pass' } }),
      entry({
        id: 'run-incoherent-ok-mutation',
        endedAt: 4_500,
        // An ok mutation row naming a read-only tool is not applied evidence.
        journal: [row({ tool: 'gimpshop.get_status' })],
      }),
    ]);
    expect(record.excludedEntries).toBe(7);
    expect(record.runsAnalyzed).toBe(1);
    expect(classRow(record, 'non-destructive-effects').mutationAttempts).toBe(1);
    expect(classRow(record, 'inspect-document').mutationAttempts).toBe(0);
  });

  it('keeps only the newest retention window, counting the remainder', () => {
    const entries = Array.from({ length: 52 }, (_, index) =>
      entry({
        id: 'run-' + index.toString().padStart(2, '0'),
        endedAt: (index + 1) * 1_000,
        journal:
          index < 2
            ? [row({ tool: 'gimpshop.resize_canvas', revisionBefore: 1, revisionAfter: 2 })]
            : [],
      }),
    );
    const record = buildAgentDelegationTrackRecordV1(entries);
    expect(record.runsAnalyzed).toBe(50);
    expect(record.ignoredBeyondCap).toBe(2);
    // The two oldest entries — the only canvas-size evidence — fell outside
    // the window, so their rows contribute nothing.
    expect(classRow(record, 'canvas-size').mutationAttempts).toBe(0);
  });
});

describe('determinism', () => {
  it('produces a deeply equal frozen result for any input order, with an id tiebreak on equal endedAt', () => {
    const entries = [
      entry({ id: 'run-b', endedAt: 2_000, journal: [row()] }),
      entry({
        id: 'run-a',
        endedAt: 2_000,
        journal: [
          row({ tool: 'gimpshop.manage_selection', revisionBefore: 3, revisionAfter: 4 }),
        ],
      }),
      entry({ id: 'run-c', endedAt: 1_000, terminalStatus: 'result-undone' }),
    ];
    const forward = buildAgentDelegationTrackRecordV1(entries);
    const reversed = buildAgentDelegationTrackRecordV1([...entries].reverse());
    const shuffled = buildAgentDelegationTrackRecordV1([entries[1]!, entries[2]!, entries[0]!]);
    expect(reversed).toEqual(forward);
    expect(shuffled).toEqual(forward);
    expect(Object.isFrozen(forward)).toBe(true);
    expect(Object.isFrozen(forward.classes)).toBe(true);
    expect(Object.isFrozen(forward.classes[0])).toBe(true);
  });

  it('over-cap eviction is order-independent because the id tiebreak decides equal endedAt', () => {
    // Three ties straddle the cap boundary: exactly one survives, and WHICH
    // one is decided by the id tiebreak alone. Without the tiebreak, input
    // order would pick the survivor and reversal would change the counts.
    const entries = [
      ...Array.from({ length: 49 }, (_, index) =>
        entry({ id: 'run-late-' + index.toString().padStart(2, '0'), endedAt: 9_000 }),
      ),
      entry({ id: 'run-tie-a', endedAt: 1_000, journal: [row()] }),
      entry({
        id: 'run-tie-b',
        endedAt: 1_000,
        journal: [
          row({ tool: 'gimpshop.manage_selection', revisionBefore: 3, revisionAfter: 4 }),
        ],
      }),
      entry({
        id: 'run-tie-c',
        endedAt: 1_000,
        journal: [
          row({ tool: 'gimpshop.resize_canvas', revisionBefore: 5, revisionAfter: 6 }),
        ],
      }),
    ];
    const forward = buildAgentDelegationTrackRecordV1(entries);
    const reversed = buildAgentDelegationTrackRecordV1([...entries].reverse());
    expect(reversed).toEqual(forward);
    expect(forward.ignoredBeyondCap).toBe(2);
    // run-tie-a and run-tie-b sort first and fall outside the window; the
    // id tiebreak keeps run-tie-c regardless of input order.
    expect(classRow(forward, 'non-destructive-effects').mutationAttempts).toBe(0);
    expect(classRow(forward, 'selection-algebra').mutationAttempts).toBe(0);
    expect(classRow(forward, 'canvas-size').mutationAttempts).toBe(1);
  });
});
