import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_COMPARISON_AXIS_COPY,
  AGENT_RUN_COMPARISON_CAVEAT_COPY,
  AGENT_RUN_COMPARISON_REASON_COPY,
  AGENT_RUN_COMPARISON_REFUSAL_COPY,
  AGENT_RUN_COMPARISON_VERDICT_COPY,
  AGENT_RUN_COMPARISON_VERSION,
  MAX_AGENT_RUN_COMPARISON_ALIGNMENT_CELLS,
  MAX_AGENT_RUN_COMPARISON_METRIC_KEYS,
  compareAgentRuns,
  type AgentRunComparisonAxisId,
  type AgentRunComparisonAxisRowV1,
  type AgentRunComparisonV1,
} from './agentRunComparison';
import type { AgentRunHistoryEntryV1 } from './agentRunHistoryStore';
import {
  currentSixReceiptCorpus,
  legacyFourReceipt,
} from './persistedAgentRunReceipt.testFixtures';

type JournalRow = AgentRunHistoryEntryV1['receipt']['journal'][number];
type InspectionRow = AgentRunHistoryEntryV1['receipt']['inspections'][number];

interface EntryOverrides {
  readonly id?: string;
  readonly terminalStatus?: string;
  readonly turns?: number;
  readonly provenMutations?: number;
  readonly mutationAuthorityConsumed?: number;
  readonly visualObservations?: number;
  readonly elapsedMs?: number;
  readonly requestCount?: number;
  readonly totalLatencyMs?: number;
  readonly maxLatencyMs?: number;
  readonly journal?: readonly JournalRow[];
  readonly inspections?: readonly InspectionRow[];
  readonly goalText?: string;
}

function journalRow(overrides: Partial<JournalRow> = {}): JournalRow {
  return {
    turn: 1,
    kind: 'execution',
    tool: 'gimpshop.set_layer_properties',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 3,
    revisionAfter: 4,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  } as JournalRow;
}

function inspectionRow(overrides: Partial<InspectionRow> = {}): InspectionRow {
  return {
    documentRevision: 4,
    scope: 'document',
    sampleCount: 4_096,
    metrics: { meanLuma: 5_000 },
    ...overrides,
  } as InspectionRow;
}

function journalForCounts(
  provenMutations: number,
  mutationAuthorityConsumed: number,
): readonly JournalRow[] {
  const rows: JournalRow[] = [];
  for (let index = 0; index < provenMutations; index += 1) {
    const revisionBefore = 3 + index;
    rows.push(journalRow({ turn: index + 1, revisionBefore, revisionAfter: revisionBefore + 1 }));
  }
  for (let index = provenMutations; index < mutationAuthorityConsumed; index += 1) {
    const revision = 3 + provenMutations;
    rows.push(journalRow({ turn: index + 1, outcome: 'failed', revisionBefore: revision, revisionAfter: revision }));
  }
  return rows;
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

/** A protocol-shaped stored entry. Every field is bounded, plain, local data. */
function entry(overrides: EntryOverrides = {}): AgentRunHistoryEntryV1 {
  const terminalStatus = overrides.terminalStatus ?? 'agent-completed';
  const requestCount = overrides.requestCount ?? 3;
  const maxLatencyMs = requestCount === 0 ? 0 : (overrides.maxLatencyMs ?? 1_200);
  const suppliedJournal = overrides.journal;
  const successfulMutations = suppliedJournal?.filter(
    (row) => row.outcome === 'ok' && row.sideEffect === 'mutation',
  ).length;
  const mutationRows = suppliedJournal?.filter(
    (row) => row.sideEffect === 'mutation',
  ).length;
  const highestTurn = suppliedJournal?.reduce(
    (highest, row) => Math.max(highest, row.turn),
    0,
  );
  const provenMutations = overrides.provenMutations ?? successfulMutations ?? 2;
  const mutationAuthorityConsumed = overrides.mutationAuthorityConsumed ?? mutationRows ?? 2;
  return {
    schemaVersion: 1,
    id: overrides.id ?? 'run-left',
    endedAt: 1_750_000_000_000,
    terminalStatus,
    goalText: overrides.goalText ?? 'Brighten the sky over the harbour',
    receipt: {
      version: 'agent-run-receipt-v1',
      model: 'gemini-3.6-flash',
      profile: 'agentic-reasoning-v1',
      budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
      counts: {
        turns: overrides.turns ?? highestTurn ?? 4,
        provenMutations,
        mutationAuthorityConsumed,
        visualObservations: overrides.visualObservations ?? 1,
      },
      terminal: { stage: receiptStageForStatus(terminalStatus), status: terminalStatus },
      journal: suppliedJournal ?? journalForCounts(provenMutations, mutationAuthorityConsumed),
      inspections: overrides.inspections ?? [inspectionRow()],
    },
    telemetry: {
      version: 'agent-run-telemetry-summary-v1',
      elapsedMs: overrides.elapsedMs ?? 65_000,
      provider: {
        requestCount,
        totalLatencyMs: overrides.totalLatencyMs ?? 2_400,
        maxLatencyMs,
        lastLatencyMs: requestCount === 0 ? null : maxLatencyMs,
        recentLatenciesMs: requestCount === 0 ? [] : [maxLatencyMs],
      },
      turns: { used: overrides.turns ?? highestTurn ?? 4, cap: 8 },
      // Telemetry's own invariant: proven mutations never exceed the authority used.
      mutationAuthority: {
        used: Math.max(provenMutations, mutationAuthorityConsumed),
        cap: 4,
      },
      provenMutations,
      visualObservations: { used: overrides.visualObservations ?? 1, cap: 5 },
    },
  } as unknown as AgentRunHistoryEntryV1;
}

function corpusEntry(
  id: string,
  receipt: unknown,
): AgentRunHistoryEntryV1 {
  const record = receipt as Readonly<Record<string, unknown>>;
  const terminal = record.terminal as Readonly<Record<string, unknown>>;
  return {
    ...entry({
      id,
      terminalStatus:
        typeof terminal.status === 'string' ? terminal.status : 'agent-completed',
    }),
    receipt: receipt as AgentRunHistoryEntryV1['receipt'],
  };
}

function compared(
  left: AgentRunHistoryEntryV1,
  right: AgentRunHistoryEntryV1,
  options?: { maxAlignmentCells?: number },
): AgentRunComparisonV1 {
  const result = compareAgentRuns(left, right, options);
  if (result.status !== 'compared') {
    throw new Error(`expected a comparison, got ${result.reason}`);
  }
  return result.comparison;
}

function axis(
  comparison: AgentRunComparisonV1,
  id: AgentRunComparisonAxisId,
): AgentRunComparisonAxisRowV1 {
  const row = comparison.axes.find((candidate) => candidate.axis === id);
  if (!row) throw new Error(`missing axis ${id}`);
  return row;
}

const EXPECTED_AXIS_ORDER: readonly AgentRunComparisonAxisId[] = [
  'terminal-status',
  'turns-used',
  'proven-mutations',
  'mutation-authority-consumed',
  'visual-observations',
  'elapsed-ms',
  'provider-request-count',
  'mean-provider-latency-ms',
  'max-provider-latency-ms',
];

describe('agentRunComparison — shape and determinism', () => {
  it('compares the shared builder-current and historical receipt corpus', () => {
    const corpus = [
      { name: 'historical legacy-four', receipt: legacyFourReceipt() },
      ...currentSixReceiptCorpus(),
    ];
    for (const [index, fixture] of corpus.entries()) {
      const result = compareAgentRuns(
        corpusEntry(`run-left-${index.toString()}`, fixture.receipt),
        corpusEntry(`run-right-${index.toString()}`, fixture.receipt),
      );
      expect(result.status, fixture.name).toBe('compared');
    }
  });

  it('emits every axis, in contract order, with local enum-driven copy', () => {
    const comparison = compared(entry({ id: 'run-left' }), entry({ id: 'run-right' }));
    expect(comparison.version).toBe(AGENT_RUN_COMPARISON_VERSION);
    expect(comparison.leftId).toBe('run-left');
    expect(comparison.rightId).toBe('run-right');
    expect(comparison.axes.map((row) => row.axis)).toEqual(EXPECTED_AXIS_ORDER);
    for (const row of comparison.axes) {
      const copy = AGENT_RUN_COMPARISON_AXIS_COPY[row.axis];
      expect(row.label).toBe(copy.label);
      expect(row.meaning).toBe(copy.meaning);
      expect(AGENT_RUN_COMPARISON_REASON_COPY[row.verdictReason].length).toBeGreaterThan(0);
      expect(AGENT_RUN_COMPARISON_VERDICT_COPY[row.verdict].length).toBeGreaterThan(0);
    }
  });

  it('freezes the whole returned view-model', () => {
    const result = compareAgentRuns(entry({ id: 'run-left' }), entry({ id: 'run-right' }));
    expect(Object.isFrozen(result)).toBe(true);
    const comparison = compared(entry({ id: 'run-left' }), entry({ id: 'run-right' }));
    expect(Object.isFrozen(comparison)).toBe(true);
    expect(Object.isFrozen(comparison.axes)).toBe(true);
    expect(Object.isFrozen(comparison.axes[0])).toBe(true);
    expect(Object.isFrozen(comparison.journal)).toBe(true);
    expect(Object.isFrozen(comparison.inspection)).toBe(true);
    expect(Object.isFrozen(comparison.caveats)).toBe(true);
  });

  it('is deterministic: identical inputs produce a deep-equal result', () => {
    const left = entry({ id: 'run-left', journal: [journalRow(), journalRow({ turn: 2 })] });
    const right = entry({
      id: 'run-right',
      journal: [journalRow({ turn: 2 }), journalRow({ turn: 3 })],
    });
    expect(compareAgentRuns(left, right)).toEqual(compareAgentRuns(left, right));
  });

  it('always carries the no-document-identity caveat because receipts have no document identity', () => {
    const comparison = compared(entry({ id: 'run-left' }), entry({ id: 'run-right' }));
    expect(comparison.caveats).toContain('no-document-identity');
    expect(AGENT_RUN_COMPARISON_CAVEAT_COPY['no-document-identity']).toMatch(
      /cannot show that they worked on the same image/,
    );
  });

  it('never reads or surfaces the stored goal text', () => {
    const comparison = compared(
      entry({ id: 'run-left', goalText: 'SECRET-GOAL-LEFT' }),
      entry({ id: 'run-right', goalText: 'SECRET-GOAL-RIGHT' }),
    );
    const serialized = JSON.stringify(comparison);
    expect(serialized).not.toContain('SECRET-GOAL-LEFT');
    expect(serialized).not.toContain('SECRET-GOAL-RIGHT');
  });
});

describe('agentRunComparison — per-axis direction rules', () => {
  it('treats terminal status as categorical: equal when identical, never ranked', () => {
    const same = axis(
      compared(entry({ id: 'run-left' }), entry({ id: 'run-right' })),
      'terminal-status',
    );
    expect(same.verdict).toBe('equal');
    expect(same.verdictReason).toBe('same-terminal-status');
    expect(same.leftCode).toBe('agent-completed');
    expect(same.rightCode).toBe('agent-completed');
    expect(same.left).toBeNull();
    expect(same.delta).toBeNull();

    const differing = axis(
      compared(
        entry({ id: 'run-left' }),
        entry({ id: 'run-right', terminalStatus: 'run-stopped' }),
      ),
      'terminal-status',
    );
    expect(differing.verdict).toBe('not-comparable');
    expect(differing.verdictReason).toBe('different-terminal-status');
  });

  it('ranks turns only between two completed runs', () => {
    const bothCompleted = axis(
      compared(
        entry({ id: 'run-left', turns: 3 }),
        entry({ id: 'run-right', turns: 5 }),
      ),
      'turns-used',
    );
    expect(bothCompleted.left).toBe(3);
    expect(bothCompleted.right).toBe(5);
    expect(bothCompleted.delta).toBe(2);
    expect(bothCompleted.verdict).toBe('left-better');
    expect(bothCompleted.verdictReason).toBe('lower-is-cheaper');

    const rightFewer = axis(
      compared(
        entry({ id: 'run-left', turns: 6 }),
        entry({ id: 'run-right', turns: 2 }),
      ),
      'turns-used',
    );
    expect(rightFewer.verdict).toBe('right-better');
    expect(rightFewer.delta).toBe(-4);
  });

  it('refuses to rank turns when both runs merely share a non-completed status', () => {
    const row = axis(
      compared(
        entry({ id: 'run-left', terminalStatus: 'run-stopped', turns: 2 }),
        entry({ id: 'run-right', terminalStatus: 'run-stopped', turns: 6 }),
      ),
      'turns-used',
    );
    expect(row.verdict).toBe('not-comparable');
    expect(row.verdictReason).toBe('needs-two-completed-runs');
  });

  it('refuses to rank turns across different terminal statuses', () => {
    const row = axis(
      compared(
        entry({ id: 'run-left', turns: 2 }),
        entry({ id: 'run-right', terminalStatus: 'run-stopped', turns: 6 }),
      ),
      'turns-used',
    );
    expect(row.verdict).toBe('not-comparable');
    expect(row.verdictReason).toBe('needs-two-completed-runs');
  });

  it('reports identical values as equal even when the direction gate would refuse', () => {
    const row = axis(
      compared(
        entry({ id: 'run-left', terminalStatus: 'run-stopped', turns: 4 }),
        entry({ id: 'run-right', terminalStatus: 'agent-no-safe-action', turns: 4 }),
      ),
      'turns-used',
    );
    expect(row.verdict).toBe('equal');
    expect(row.verdictReason).toBe('identical-value');
    expect(row.delta).toBe(0);
  });

  it.each([
    [
      'proven-mutations',
      { provenMutations: 1, mutationAuthorityConsumed: 1 },
      { provenMutations: 3, mutationAuthorityConsumed: 3 },
    ] as const,
    [
      'mutation-authority-consumed',
      { provenMutations: 1, mutationAuthorityConsumed: 1 },
      { provenMutations: 3, mutationAuthorityConsumed: 3 },
    ] as const,
    ['visual-observations', { visualObservations: 1 }, { visualObservations: 3 }] as const,
    ['elapsed-ms', { elapsedMs: 1_000 }, { elapsedMs: 9_000 }] as const,
    ['provider-request-count', { requestCount: 1 }, { requestCount: 3 }] as const,
  ])(
    'ranks %s only when both runs ended the same way',
    (axisId, leftOverrides, rightOverrides) => {
      const sameStatus = axis(
        compared(
          entry({ id: 'run-left', ...leftOverrides }),
          entry({ id: 'run-right', ...rightOverrides }),
        ),
        axisId as AgentRunComparisonAxisId,
      );
      expect(sameStatus.verdict).toBe('left-better');
      expect(sameStatus.verdictReason).toBe('lower-is-cheaper');

      const differentStatus = axis(
        compared(
          entry({ id: 'run-left', ...leftOverrides }),
          entry({ id: 'run-right', terminalStatus: 'run-stopped', ...rightOverrides }),
        ),
        axisId as AgentRunComparisonAxisId,
      );
      expect(differentStatus.verdict).toBe('not-comparable');
      expect(differentStatus.verdictReason).toBe('needs-same-terminal-status');
    },
  );

  it('computes provider latency with integer mean math and ranks it as speed, not quality', () => {
    const comparison = compared(
      entry({ id: 'run-left', requestCount: 2, totalLatencyMs: 5, maxLatencyMs: 4 }),
      entry({ id: 'run-right', requestCount: 4, totalLatencyMs: 400, maxLatencyMs: 150 }),
    );
    const mean = axis(comparison, 'mean-provider-latency-ms');
    // 5 / 2 rounds to 3; 400 / 4 is exactly 100.
    expect(mean.left).toBe(3);
    expect(mean.right).toBe(100);
    expect(mean.delta).toBe(97);
    expect(mean.verdict).toBe('left-better');
    expect(mean.verdictReason).toBe('lower-is-faster');

    const worst = axis(comparison, 'max-provider-latency-ms');
    expect(worst.left).toBe(4);
    expect(worst.right).toBe(150);
    expect(worst.verdict).toBe('left-better');
  });

  it('ranks provider latency across different terminal statuses (it measures the provider, not the run)', () => {
    const row = axis(
      compared(
        entry({ id: 'run-left', requestCount: 2, totalLatencyMs: 100, maxLatencyMs: 60 }),
        entry({
          id: 'run-right',
          terminalStatus: 'run-stopped',
          requestCount: 2,
          totalLatencyMs: 400,
          maxLatencyMs: 300,
        }),
      ),
      'mean-provider-latency-ms',
    );
    expect(row.verdict).toBe('left-better');
    expect(row.verdictReason).toBe('lower-is-faster');
  });

  it.each(['mean-provider-latency-ms', 'max-provider-latency-ms'] as const)(
    'reports %s as not-comparable with null values when a run settled no provider request',
    (axisId) => {
      const row = axis(
        compared(
          entry({ id: 'run-left', requestCount: 0, totalLatencyMs: 0 }),
          entry({ id: 'run-right', requestCount: 2, totalLatencyMs: 200 }),
        ),
        axisId,
      );
      expect(row.left).toBeNull();
      expect(row.right).not.toBeNull();
      expect(row.delta).toBeNull();
      expect(row.verdict).toBe('not-comparable');
      expect(row.verdictReason).toBe('needs-a-settled-provider-request');
    },
  );

  it('does not read two zero-request runs as an equal latency', () => {
    const row = axis(
      compared(
        entry({ id: 'run-left', requestCount: 0, totalLatencyMs: 0 }),
        entry({ id: 'run-right', requestCount: 0, totalLatencyMs: 0 }),
      ),
      'mean-provider-latency-ms',
    );
    expect(row.verdict).toBe('not-comparable');
    expect(row.verdictReason).toBe('needs-a-settled-provider-request');
  });

  it('adds the different-terminal-status caveat when the two runs ended differently', () => {
    const comparison = compared(
      entry({ id: 'run-left' }),
      entry({ id: 'run-right', terminalStatus: 'run-stopped' }),
    );
    expect(comparison.caveats).toContain('different-terminal-status');
  });
});

describe('agentRunComparison — journal alignment', () => {
  it('pairs matching steps and marks outcome and error-code differences', () => {
    const comparison = compared(
      entry({
        id: 'run-left',
        journal: [
          journalRow({ turn: 1, tool: 'gimpshop.get_status', sideEffect: 'none', kind: 'execution', revisionAfter: 3 }),
          journalRow({ turn: 2, outcome: 'ok', errorCode: null }),
        ],
      }),
      entry({
        id: 'run-right',
        journal: [
          journalRow({ turn: 1, tool: 'gimpshop.get_status', sideEffect: 'none', kind: 'execution', revisionAfter: 3 }),
          journalRow({ turn: 2, outcome: 'failed', errorCode: 'execution-failed' }),
        ],
      }),
    );
    if (comparison.journal.status !== 'aligned') throw new Error('expected an aligned journal');
    expect(comparison.journal.rows.map((row) => row.kind)).toEqual(['same', 'changed']);
    const changedRow = comparison.journal.rows[1];
    expect(changedRow?.differences).toEqual(['outcome', 'error-code']);
    expect(changedRow?.left?.outcome).toBe('ok');
    expect(changedRow?.right?.outcome).toBe('failed');
    expect(changedRow?.right?.errorCode).toBe('execution-failed');
    expect(comparison.journal.counts).toEqual({
      same: 1,
      changed: 1,
      onlyLeft: 0,
      onlyRight: 0,
    });
  });

  it('reports only-left and only-right gaps rather than forcing a pairing', () => {
    const comparison = compared(
      entry({
        id: 'run-left',
        journal: [
          journalRow({ turn: 1, tool: 'gimpshop.add_adjustment' }),
          journalRow({ turn: 2, tool: 'gimpshop.set_layer_properties', revisionBefore: 4, revisionAfter: 5 }),
        ],
      }),
      entry({
        id: 'run-right',
        journal: [
          journalRow({ turn: 2, tool: 'gimpshop.set_layer_properties' }),
          journalRow({ turn: 3, tool: 'gimpshop.transform_layer', revisionBefore: 4, revisionAfter: 5 }),
        ],
      }),
    );
    if (comparison.journal.status !== 'aligned') throw new Error('expected an aligned journal');
    expect(comparison.journal.rows.map((row) => row.kind)).toEqual([
      'only-left',
      'same',
      'only-right',
    ]);
    expect(comparison.journal.rows[0]?.right).toBeNull();
    expect(comparison.journal.rows[0]?.key.tool).toBe('gimpshop.add_adjustment');
    expect(comparison.journal.rows[2]?.left).toBeNull();
    expect(comparison.journal.rows[2]?.key.tool).toBe('gimpshop.transform_layer');
    expect(comparison.journal.counts).toEqual({
      same: 1,
      changed: 0,
      onlyLeft: 1,
      onlyRight: 1,
    });
  });

  it('keys the alignment on turn, tool, and side effect together', () => {
    const comparison = compared(
      entry({ id: 'run-left', journal: [journalRow({ sideEffect: 'mutation' })] }),
      entry({
        id: 'run-right',
        journal: [journalRow({ sideEffect: 'none', kind: 'observation', tool: 'none', summaryCode: 'observed', revisionAfter: 3 })],
      }),
    );
    if (comparison.journal.status !== 'aligned') throw new Error('expected an aligned journal');
    expect(comparison.journal.rows.map((row) => row.kind)).toEqual([
      'only-left',
      'only-right',
    ]);
  });

  it('aligns two empty journals to zero rows', () => {
    const comparison = compared(
      entry({ id: 'run-left', journal: [] }),
      entry({ id: 'run-right', journal: [] }),
    );
    if (comparison.journal.status !== 'aligned') throw new Error('expected an aligned journal');
    expect(comparison.journal.rows).toEqual([]);
    expect(comparison.journal.counts).toEqual({ same: 0, changed: 0, onlyLeft: 0, onlyRight: 0 });
  });

  it('degrades to not-comparable exactly one cell past the alignment cap', () => {
    const journal = [journalRow({ turn: 1 }), journalRow({ turn: 2, revisionBefore: 4, revisionAfter: 5 })];
    const left = entry({ id: 'run-left', journal });
    const right = entry({ id: 'run-right', journal });
    // Two 2-entry journals need (2 + 1) × (2 + 1) = 9 cells.
    const atCap = compared(left, right, { maxAlignmentCells: 9 });
    expect(atCap.journal.status).toBe('aligned');
    expect(atCap.caveats).not.toContain('journal-alignment-capped');

    const overCap = compared(left, right, { maxAlignmentCells: 8 });
    if (overCap.journal.status !== 'not-comparable') throw new Error('expected a capped journal');
    expect(overCap.journal.reason).toBe('alignment-cell-cap-exceeded');
    expect(overCap.journal.cells).toBe(9);
    expect(overCap.journal.maxCells).toBe(8);
    expect(overCap.caveats).toContain('journal-alignment-capped');
    // The cap only degrades the alignment; the axes are unaffected.
    expect(overCap.axes.map((row) => row.axis)).toEqual(EXPECTED_AXIS_ORDER);
  });

  it('caps even a pair of empty journals when the caller asks for zero cells', () => {
    const overCap = compared(
      entry({ id: 'run-left', journal: [] }),
      entry({ id: 'run-right', journal: [] }),
      { maxAlignmentCells: 0 },
    );
    if (overCap.journal.status !== 'not-comparable') throw new Error('expected a capped journal');
    expect(overCap.journal.cells).toBe(1);
  });

  it('ignores an out-of-range alignment cap and falls back to the default bound', () => {
    const journal = [journalRow({ turn: 1 }), journalRow({ turn: 2, revisionBefore: 4, revisionAfter: 5 })];
    const left = entry({ id: 'run-left', journal });
    const right = entry({ id: 'run-right', journal });
    for (const maxAlignmentCells of [-1, 1.5, Number.NaN]) {
      const comparison = compared(left, right, { maxAlignmentCells });
      expect(comparison.journal.status).toBe('aligned');
    }
  });

  it('aligns the protocol-worst-case journal pair inside the default bound', () => {
    const journal = Array.from({ length: 24 }, (_unused, index) =>
      journalRow({
        turn: Math.floor(index / 3) + 1,
        kind: 'execution',
        tool: 'gimpshop.get_status',
        sideEffect: 'none',
        revisionBefore: 3,
        revisionAfter: 3,
      }),
    );
    expect((journal.length + 1) ** 2).toBeLessThanOrEqual(
      MAX_AGENT_RUN_COMPARISON_ALIGNMENT_CELLS,
    );
    const comparison = compared(
      entry({ id: 'run-left', journal }),
      entry({ id: 'run-right', journal }),
    );
    if (comparison.journal.status !== 'aligned') throw new Error('expected an aligned journal');
    expect(comparison.journal.counts.same).toBe(24);
  });
});

describe('agentRunComparison — whole-image inspection metrics', () => {
  it('reports signed basis-point deltas for shared metrics and skips one-sided keys', () => {
    const comparison = compared(
      entry({
        id: 'run-left',
        inspections: [
          inspectionRow({
            sampleCount: 4_096,
            metrics: { meanLuma: 4_000, contrast: 2_000, onlyLeftKey: 10 },
          }),
        ],
      }),
      entry({
        id: 'run-right',
        inspections: [
          inspectionRow({
            sampleCount: 8_192,
            metrics: { meanLuma: 4_500, contrast: 1_800, onlyRightKey: 20 },
          }),
        ],
      }),
    );
    if (comparison.inspection.status !== 'compared') throw new Error('expected a comparison');
    expect(comparison.inspection.leftSampleCount).toBe(4_096);
    expect(comparison.inspection.rightSampleCount).toBe(8_192);
    expect(comparison.inspection.metrics).toEqual([
      { key: 'contrast', leftBps: 2_000, rightBps: 1_800, deltaBps: -200 },
      { key: 'meanLuma', leftBps: 4_000, rightBps: 4_500, deltaBps: 500 },
    ]);
    expect(comparison.inspection.skippedKeys).toEqual(['onlyLeftKey', 'onlyRightKey']);
  });

  it('flattens one nested metric group into dotted keys', () => {
    const comparison = compared(
      entry({
        id: 'run-left',
        inspections: [inspectionRow({ metrics: { luminance: { p01: 100, p99: 9_000 } } })],
      }),
      entry({
        id: 'run-right',
        inspections: [inspectionRow({ metrics: { luminance: { p01: 250, p99: 9_000 } } })],
      }),
    );
    if (comparison.inspection.status !== 'compared') throw new Error('expected a comparison');
    expect(comparison.inspection.metrics).toEqual([
      { key: 'luminance.p01', leftBps: 100, rightBps: 250, deltaBps: 150 },
      { key: 'luminance.p99', leftBps: 9_000, rightBps: 9_000, deltaBps: 0 },
    ]);
  });

  it('uses the last whole-image inspection and ignores rect and layer scopes', () => {
    const comparison = compared(
      entry({
        id: 'run-left',
        inspections: [
          inspectionRow({ metrics: { meanLuma: 1_000 } }),
          inspectionRow({ scope: 'rect', metrics: { meanLuma: 9_999 } }),
          inspectionRow({ documentRevision: 5, metrics: { meanLuma: 3_000 } }),
        ],
      }),
      entry({
        id: 'run-right',
        inspections: [
          inspectionRow({ scope: 'active-layer', metrics: { meanLuma: 8_888 } }),
          inspectionRow({ metrics: { meanLuma: 3_400 } }),
        ],
      }),
    );
    if (comparison.inspection.status !== 'compared') throw new Error('expected a comparison');
    expect(comparison.inspection.metrics).toEqual([
      { key: 'meanLuma', leftBps: 3_000, rightBps: 3_400, deltaBps: 400 },
    ]);
  });

  it('is unavailable when either run made no whole-image inspection', () => {
    const comparison = compared(
      entry({ id: 'run-left', inspections: [] }),
      entry({ id: 'run-right' }),
    );
    expect(comparison.inspection).toEqual({
      status: 'unavailable',
      reason: 'no-whole-image-inspection',
    });
    expect(comparison.caveats).not.toContain('no-shared-inspection-metrics');
  });

  it('is unavailable, and caveated, when the two runs share no metric key', () => {
    const comparison = compared(
      entry({ id: 'run-left', inspections: [inspectionRow({ metrics: { alphaCoverage: 10 } })] }),
      entry({ id: 'run-right', inspections: [inspectionRow({ metrics: { noise: 20 } })] }),
    );
    expect(comparison.inspection).toEqual({
      status: 'unavailable',
      reason: 'no-shared-metrics',
    });
    expect(comparison.caveats).toContain('no-shared-inspection-metrics');
  });

  it('compares exactly at the flattened metric-key cap and degrades one key past it', () => {
    const group = (count: number): Record<string, number> =>
      Object.fromEntries(Array.from({ length: count }, (_unused, index) => [`p${index}`, 100]));
    const metricsAtCap = {
      a: group(7),
      b: group(7),
      c: group(7),
      d: group(7),
      e: group(4),
    };
    const metricsOverCap = { ...metricsAtCap, e: group(5) };

    const atCap = compared(
      entry({ id: 'run-left', inspections: [inspectionRow({ metrics: metricsAtCap })] }),
      entry({ id: 'run-right', inspections: [inspectionRow({ metrics: metricsAtCap })] }),
    );
    if (atCap.inspection.status !== 'compared') throw new Error('expected a comparison');
    expect(atCap.inspection.metrics).toHaveLength(MAX_AGENT_RUN_COMPARISON_METRIC_KEYS);

    const overCap = compared(
      entry({ id: 'run-left', inspections: [inspectionRow({ metrics: metricsOverCap })] }),
      entry({ id: 'run-right', inspections: [inspectionRow({ metrics: metricsAtCap })] }),
    );
    expect(overCap.inspection).toEqual({
      status: 'unavailable',
      reason: 'metric-key-cap-exceeded',
    });
  });
});

describe('agentRunComparison — coded refusals', () => {
  it('refuses an entry whose history schema version it does not read', () => {
    const stale = { ...entry({ id: 'run-left' }), schemaVersion: 2 } as unknown as AgentRunHistoryEntryV1;
    expect(compareAgentRuns(stale, entry({ id: 'run-right' }))).toEqual({
      status: 'not-comparable',
      reason: 'entry-schema-version-mismatch',
    });
    expect(compareAgentRuns(entry({ id: 'run-left' }), stale)).toEqual({
      status: 'not-comparable',
      reason: 'entry-schema-version-mismatch',
    });
  });

  it('refuses an entry whose receipt version it does not read', () => {
    const base = entry({ id: 'run-right' });
    const future = {
      ...base,
      receipt: { ...base.receipt, version: 'agent-run-receipt-v2' },
    } as unknown as AgentRunHistoryEntryV1;
    expect(compareAgentRuns(entry({ id: 'run-left' }), future)).toEqual({
      status: 'not-comparable',
      reason: 'receipt-version-mismatch',
    });
  });

  it.each([
    ['a non-record entry', null],
    ['an entry with extra own keys', { ...entry({ id: 'run-x' }), extra: 1 }],
    ['an entry missing goalText', (() => {
      const { goalText: _goalText, ...rest } = entry({ id: 'run-x' });
      return rest;
    })()],
  ])('refuses %s on the left', (_label, value) => {
    expect(
      compareAgentRuns(value as unknown as AgentRunHistoryEntryV1, entry({ id: 'run-right' })),
    ).toEqual({ status: 'not-comparable', reason: 'undecodable-left-entry' });
  });

  it('names the right entry when the right entry is the undecodable one', () => {
    expect(
      compareAgentRuns(entry({ id: 'run-left' }), null as unknown as AgentRunHistoryEntryV1),
    ).toEqual({ status: 'not-comparable', reason: 'undecodable-right-entry' });
  });

  it('refuses a journal entry carrying an unknown enum value', () => {
    for (const bad of [
      { kind: 'daydreaming' },
      { tool: 'gimpshop.launch_missiles' },
      { outcome: 'maybe' },
      { sideEffect: 'teleport' },
      { summaryCode: 'vibes' },
      { errorCode: 'unknown-error' },
    ]) {
      const broken = entry({ id: 'run-left', journal: [journalRow(bad as Partial<JournalRow>)] });
      expect(compareAgentRuns(broken, entry({ id: 'run-right' }))).toEqual({
        status: 'not-comparable',
        reason: 'undecodable-left-entry',
      });
    }
  });

  it('refuses a turn outside the protocol range', () => {
    const broken = entry({ id: 'run-left', journal: [journalRow({ turn: 0 })] });
    expect(compareAgentRuns(broken, entry({ id: 'run-right' })).status).toBe('not-comparable');
    // ADR 0025 raised the wire turn ceiling to 32; 33 is the first out-of-range turn.
    const tooHigh = entry({ id: 'run-left', journal: [journalRow({ turn: 33 })] });
    expect(compareAgentRuns(tooHigh, entry({ id: 'run-right' })).status).toBe('not-comparable');
  });

  it('refuses a row whose mirrored terminal status disagrees with its receipt', () => {
    const base = entry({ id: 'run-left' });
    const divergent = {
      ...base,
      terminalStatus: 'run-stopped',
    } as unknown as AgentRunHistoryEntryV1;
    expect(compareAgentRuns(divergent, entry({ id: 'run-right' }))).toEqual({
      status: 'not-comparable',
      reason: 'undecodable-left-entry',
    });
  });

  it('refuses a metric value that is not a basis-point integer', () => {
    for (const metrics of [
      { meanLuma: 10_001 },
      { meanLuma: -1 },
      { meanLuma: 1.5 },
      { meanLuma: '5000' },
      { meanLuma: { deep: { deeper: 1 } } },
      {},
    ]) {
      const broken = entry({ id: 'run-left', inspections: [inspectionRow({ metrics })] });
      expect(compareAgentRuns(broken, entry({ id: 'run-right' }))).toEqual({
        status: 'not-comparable',
        reason: 'undecodable-left-entry',
      });
    }
  });

  it('refuses a comparison of one entry with itself', () => {
    const only = entry({ id: 'run-left' });
    expect(compareAgentRuns(only, only)).toEqual({
      status: 'not-comparable',
      reason: 'same-entry',
    });
    expect(compareAgentRuns(only, entry({ id: 'run-left', turns: 7 }))).toEqual({
      status: 'not-comparable',
      reason: 'same-entry',
    });
  });

  it('has one local copy string for every refusal code', () => {
    for (const code of Object.keys(AGENT_RUN_COMPARISON_REFUSAL_COPY)) {
      expect(
        AGENT_RUN_COMPARISON_REFUSAL_COPY[code as keyof typeof AGENT_RUN_COMPARISON_REFUSAL_COPY]
          .length,
      ).toBeGreaterThan(0);
    }
  });
});
