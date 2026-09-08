import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_INSIGHTS_VERSION,
  AGENT_RUN_STOP_REASON_LABELS,
  AGENT_RUN_TERMINAL_TONES,
  MAX_AGENT_RUN_INSIGHTS_ENTRIES,
  MAX_AGENT_RUN_INSIGHTS_OBSERVATIONS,
  MIN_AGENT_RUN_INSIGHTS_RUN_SAMPLE,
  MIN_AGENT_RUN_INSIGHTS_TOOL_SAMPLE,
  agentRunTerminalTone,
  buildAgentRunInsightsV1,
  formatAgentRunInsightsScaled,
} from './agentRunInsights';
import type { AgentRunHistoryEntryV1 } from './agentRunHistoryStore';
import { AGENT_RUN_PROFILE, MAX_AGENT_JOURNAL_ENTRIES } from '@/lib/automation/agent/agentRunProtocol';
import {
  currentSixReceiptCorpus,
  legacyFourReceipt,
} from './persistedAgentRunReceipt.testFixtures';

/** Deliberately hostile stored rows are only reachable through one cast. */
function stored(value: unknown): AgentRunHistoryEntryV1 {
  return value as AgentRunHistoryEntryV1;
}

function journalRow(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    turn: 1,
    kind: 'execution',
    tool: 'gimpshop.apply_recipe',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 1,
    revisionAfter: 2,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

function telemetry(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  return {
    version: 'agent-run-telemetry-summary-v1',
    elapsedMs: 5_000,
    provider: {
      requestCount: 2,
      totalLatencyMs: 600,
      maxLatencyMs: 400,
      lastLatencyMs: 200,
      recentLatenciesMs: [400, 200],
    },
    turns: { used: 2, cap: 8 },
    mutationAuthority: { used: 1, cap: 4 },
    provenMutations: 1,
    visualObservations: { used: 0, cap: 5 },
    ...overrides,
  };
}

function providerFreeTelemetry(): Record<string, unknown> {
  return telemetry({
    provider: {
      requestCount: 0,
      totalLatencyMs: 0,
      maxLatencyMs: 0,
      lastLatencyMs: null,
      recentLatenciesMs: [],
    },
  });
}

function receipt(
  overrides: Readonly<Record<string, unknown>> = {},
): Record<string, unknown> {
  const suppliedCounts = overrides.counts as Readonly<Record<string, unknown>> | undefined;
  const generatedJournal = suppliedCounts
    ? Array.from(
        { length: typeof suppliedCounts.provenMutations === 'number' ? suppliedCounts.provenMutations : 0 },
        (_unused, index) => journalRow({
          turn: index + 1,
          revisionBefore: index + 1,
          revisionAfter: index + 2,
        }),
      )
    : [journalRow()];
  const journal = overrides.journal ?? generatedJournal;
  const journalRows = Array.isArray(journal)
    ? (journal as readonly Record<string, unknown>[])
    : [];
  const counts = suppliedCounts ?? (overrides.journal === undefined
    ? {
        turns: 2,
        provenMutations: 1,
        mutationAuthorityConsumed: 1,
        visualObservations: 0,
      }
    : {
        turns: journalRows.reduce(
          (highest, row) => Math.max(highest, typeof row.turn === 'number' ? row.turn : 0),
          0,
        ),
        provenMutations: journalRows.filter(
          (row) => row.outcome === 'ok' && row.sideEffect === 'mutation',
        ).length,
        mutationAuthorityConsumed: journalRows.filter(
          (row) => row.sideEffect === 'mutation',
        ).length,
        visualObservations: journalRows.filter(
          (row) => row.outcome === 'ok' && row.sideEffect === 'visual-observation',
        ).length,
      });
  return {
    version: 'agent-run-receipt-v1',
    model: 'gemini-3.6-flash',
    profile: AGENT_RUN_PROFILE,
    budget: { maxTurns: 8, maxMutations: 4, maxVisualObservations: 5 },
    counts,
    terminal: { stage: 'finished', status: 'agent-completed' },
    journal,
    inspections: [],
    ...overrides,
  };
}

function entry(
  overrides: Readonly<Record<string, unknown>> = {},
): AgentRunHistoryEntryV1 {
  return stored({
    schemaVersion: 1,
    id: 'run-1',
    endedAt: 1_000,
    terminalStatus: 'agent-completed',
    receipt: receipt(),
    goalText: 'brighten the sky',
    telemetry: telemetry(),
    ...overrides,
  });
}

describe('agentRunTerminalTone', () => {
  it('classifies each closed tone group and defaults unknown codes to update', () => {
    expect(agentRunTerminalTone('agent-completed')).toBe('completed');
    expect(agentRunTerminalTone('run-stopped')).toBe('stopped');
    expect(agentRunTerminalTone('local-inspection-unavailable')).toBe('stopped');
    expect(agentRunTerminalTone('capability-gap-unsupported-command')).toBe(
      'stopped',
    );
    expect(agentRunTerminalTone('commit-state-uncertain')).toBe('attention');
    expect(agentRunTerminalTone('some-future-code')).toBe('update');
  });
});

describe('buildAgentRunInsightsV1 — empty and single-entry inputs', () => {
  it('analyzes the shared builder-current and historical receipt corpus', () => {
    const corpus = [
      { name: 'historical legacy-four', receipt: legacyFourReceipt() },
      ...currentSixReceiptCorpus(),
    ];
    for (const [index, fixture] of corpus.entries()) {
      const insights = buildAgentRunInsightsV1([
        entry({
          id: `run-corpus-${index.toString()}`,
          receipt: fixture.receipt,
        }),
      ]);
      expect(insights.excludedEntries, fixture.name).toBe(0);
      expect(insights.runsAnalyzed, fixture.name).toBe(1);
      if (fixture.name === 'nine repair pairs with eight refunds')
        expect(insights.effort.totalProvenMutations).toBe(18);
    }
  });

  it('treats empty input as a first-class case with a frozen, zeroed model', () => {
    const insights = buildAgentRunInsightsV1([]);

    expect(insights.version).toBe(AGENT_RUN_INSIGHTS_VERSION);
    expect(insights.runsAnalyzed).toBe(0);
    expect(insights.excludedEntries).toBe(0);
    expect(insights.ignoredBeyondCap).toBe(0);
    expect(insights.toneDistribution).toHaveLength(
      AGENT_RUN_TERMINAL_TONES.length,
    );
    expect(insights.toneDistribution.every((row) => row.runs === 0)).toBe(true);
    expect(insights.toneDistribution.every((row) => row.shareBp === 0)).toBe(true);
    expect(insights.statusDistribution).toEqual([]);
    expect(insights.tools).toEqual([]);
    expect(insights.stopReasons).toEqual([]);
    expect(insights.effort.meanTurnsScaled).toBe(0);
    expect(insights.effort.medianTurnsScaled).toBe(0);
    expect(insights.effort.turnHistogram).toHaveLength(32);
    expect(insights.latency.meanOfRunMeanLatencyMs).toBeNull();
    expect(insights.latency.worstMaxLatencyMs).toBeNull();
    expect(insights.trend.turnsPerRun).toEqual([]);
    expect(insights.observations.map((row) => row.code)).toEqual([
      'no-finished-runs',
    ]);

    expect(Object.isFrozen(insights)).toBe(true);
    expect(Object.isFrozen(insights.effort)).toBe(true);
    expect(Object.isFrozen(insights.toneDistribution)).toBe(true);
    expect(Object.isFrozen(insights.observations)).toBe(true);
  });

  it('reports a single stored run without emitting aggregate observations', () => {
    const insights = buildAgentRunInsightsV1([entry()]);

    expect(insights.runsAnalyzed).toBe(1);
    expect(insights.effort.meanTurnsScaled).toBe(200);
    expect(insights.effort.medianTurnsScaled).toBe(200);
    expect(insights.trend.turnsPerRun).toEqual([2]);
    expect(insights.observations.map((row) => row.code)).toEqual([
      'sample-too-small',
    ]);
    expect(insights.observations[0]?.text).toContain('start at 3');
  });

  it('never reads the stored goal text into any aggregate', () => {
    const insights = buildAgentRunInsightsV1([
      entry({ goalText: 'a-very-private-goal-string' }),
    ]);
    expect(JSON.stringify(insights)).not.toContain('a-very-private-goal-string');
  });
});

describe('buildAgentRunInsightsV1 — distributions', () => {
  const runs = [
    entry({ id: 'run-a', endedAt: 1, terminalStatus: 'agent-completed' }),
    entry({ id: 'run-b', endedAt: 2, terminalStatus: 'agent-completed' }),
    entry({ id: 'run-c', endedAt: 3, terminalStatus: 'run-stopped' }),
    entry({ id: 'run-d', endedAt: 4, terminalStatus: 'commit-state-uncertain' }),
  ];

  it('buckets terminal statuses by the shared tone grouping', () => {
    const insights = buildAgentRunInsightsV1(runs);
    const byTone = new Map(
      insights.toneDistribution.map((row) => [row.tone, row]),
    );

    expect(insights.toneDistribution.map((row) => row.tone)).toEqual([
      ...AGENT_RUN_TERMINAL_TONES,
    ]);
    expect(byTone.get('completed')?.runs).toBe(2);
    expect(byTone.get('completed')?.shareBp).toBe(5_000);
    expect(byTone.get('stopped')?.runs).toBe(1);
    expect(byTone.get('attention')?.runs).toBe(1);
    expect(byTone.get('update')?.runs).toBe(0);
    expect(byTone.get('completed')?.label).toBe('Completed');
  });

  it('orders the status distribution by count with a status-code tiebreak', () => {
    const insights = buildAgentRunInsightsV1(runs);
    expect(
      insights.statusDistribution.map((row) => [row.status, row.runs]),
    ).toEqual([
      ['agent-completed', 2],
      ['commit-state-uncertain', 1],
      ['run-stopped', 1],
    ]);
    expect(insights.statusDistribution[1]?.tone).toBe('attention');
  });
});

describe('buildAgentRunInsightsV1 — per-tool table', () => {
  it('counts every outcome, proven mutations, and distinct runs per tool', () => {
    const insights = buildAgentRunInsightsV1([
      entry({
        id: 'run-a',
        endedAt: 1,
        receipt: receipt({
          journal: [
            journalRow(),
            journalRow({ outcome: 'rejected', sideEffect: 'none' }),
            journalRow({
              tool: 'gimpshop.inspect_image',
              sideEffect: 'none',
              outcome: 'ok',
              revisionBefore: 2,
              revisionAfter: 2,
            }),
          ],
        }),
      }),
      entry({
        id: 'run-b',
        endedAt: 2,
        receipt: receipt({
          journal: [
            journalRow({ outcome: 'failed', sideEffect: 'none' }),
            journalRow({ outcome: 'skipped', sideEffect: 'none' }),
            // A toolless observation row is never a tool table row.
            journalRow({ tool: 'none', kind: 'observation', sideEffect: 'none', summaryCode: 'observed', revisionAfter: 1 }),
          ],
        }),
      }),
    ]);

    expect(insights.tools.map((row) => row.tool)).toEqual([
      'gimpshop.apply_recipe',
      'gimpshop.inspect_image',
    ]);
    const applyRecipe = insights.tools[0]!;
    expect(applyRecipe.ok).toBe(1);
    expect(applyRecipe.rejected).toBe(1);
    expect(applyRecipe.failed).toBe(1);
    expect(applyRecipe.skipped).toBe(1);
    expect(applyRecipe.calls).toBe(4);
    expect(applyRecipe.provenMutations).toBe(1);
    expect(applyRecipe.runs).toBe(2);
    expect(applyRecipe.okShareBp).toBe(2_500);
    expect(insights.tools.some((row) => row.tool === 'none')).toBe(false);
  });

  it('breaks equal call counts by tool name, ascending', () => {
    const insights = buildAgentRunInsightsV1([
      entry({
        receipt: receipt({
          journal: [
            journalRow({ tool: 'gimpshop.resize_canvas' }),
            journalRow({ tool: 'gimpshop.add_text_layer', revisionBefore: 2, revisionAfter: 3 }),
          ],
        }),
      }),
    ]);
    expect(insights.tools.map((row) => row.tool)).toEqual([
      'gimpshop.add_text_layer',
      'gimpshop.resize_canvas',
    ]);
  });
});

describe('buildAgentRunInsightsV1 — stop reasons', () => {
  it('ranks journal error codes with the closed enum copy and a code tiebreak', () => {
    const insights = buildAgentRunInsightsV1([
      entry({
        id: 'run-a',
        endedAt: 1,
        receipt: receipt({
          journal: [
            journalRow({ outcome: 'failed', sideEffect: 'none', errorCode: 'execution-failed' }),
            journalRow({ outcome: 'failed', sideEffect: 'none', errorCode: 'execution-failed' }),
            journalRow({ outcome: 'rejected', sideEffect: 'none', errorCode: 'validation-failed' }),
          ],
        }),
      }),
      entry({
        id: 'run-b',
        endedAt: 2,
        receipt: receipt({
          journal: [
            journalRow({ outcome: 'rejected', sideEffect: 'none', errorCode: 'budget-exhausted' }),
          ],
        }),
      }),
    ]);

    expect(
      insights.stopReasons.map((row) => [row.errorCode, row.occurrences, row.runs]),
    ).toEqual([
      ['execution-failed', 2, 1],
      ['budget-exhausted', 1, 1],
      ['validation-failed', 1, 1],
    ]);
    expect(insights.stopReasons[0]?.label).toBe(
      AGENT_RUN_STOP_REASON_LABELS['execution-failed'],
    );
    expect(insights.stopReasons[0]?.shareBp).toBe(5_000);
  });
});

describe('buildAgentRunInsightsV1 — effort', () => {
  it('computes fixed-point means and medians without floats', () => {
    const insights = buildAgentRunInsightsV1([
      entry({ id: 'run-a', endedAt: 1, receipt: receipt({ counts: { turns: 1, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 1 } }) }),
      entry({ id: 'run-b', endedAt: 2, receipt: receipt({ counts: { turns: 2, provenMutations: 1, mutationAuthorityConsumed: 1, visualObservations: 0 } }) }),
      entry({ id: 'run-c', endedAt: 3, receipt: receipt({ counts: { turns: 2, provenMutations: 2, mutationAuthorityConsumed: 2, visualObservations: 0 } }) }),
    ]);

    // 5 / 3 turns → 1.67 at the fixed-point scale, half-up.
    expect(insights.effort.meanTurnsScaled).toBe(167);
    expect(insights.effort.medianTurnsScaled).toBe(200);
    expect(insights.effort.meanProvenMutationsScaled).toBe(100);
    expect(insights.effort.meanVisualObservationsScaled).toBe(33);
    expect(insights.effort.totalProvenMutations).toBe(3);
    expect(
      Object.values(insights.effort).every(
        (value) => typeof value !== 'number' || Number.isInteger(value),
      ),
    ).toBe(true);
    expect(formatAgentRunInsightsScaled(167)).toBe('1.67');
    expect(formatAgentRunInsightsScaled(200)).toBe('2.00');
    expect(formatAgentRunInsightsScaled(33)).toBe('0.33');
  });

  it('takes the midpoint of an even sample and keeps the half-step exact', () => {
    const insights = buildAgentRunInsightsV1([
      entry({ id: 'run-a', endedAt: 1, receipt: receipt({ counts: { turns: 2, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) }),
      entry({ id: 'run-b', endedAt: 2, receipt: receipt({ counts: { turns: 3, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) }),
    ]);
    expect(insights.effort.medianTurnsScaled).toBe(250);
    expect(insights.effort.meanTurnsScaled).toBe(250);
  });

  it('histograms 1..32 turns and counts turnless runs outside that range', () => {
    const insights = buildAgentRunInsightsV1([
      entry({ id: 'run-a', endedAt: 1, receipt: receipt({ counts: { turns: 0, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) }),
      entry({ id: 'run-b', endedAt: 2, receipt: receipt({ counts: { turns: 8, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) }),
      entry({ id: 'run-c', endedAt: 3, receipt: receipt({ counts: { turns: 8, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) }),
    ]);

    // ADR 0025 raises the cost ceiling to 32 turns, so the histogram spans them.
    expect(insights.effort.turnHistogram.map((bucket) => bucket.turns)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
      17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32,
    ]);
    expect(insights.effort.turnHistogram[7]).toEqual({ turns: 8, runs: 2 });
    expect(insights.effort.runsWithoutTurns).toBe(1);
    // Only the runs that reached their own maxTurns count as budget pressure.
    expect(insights.effort.runsAtTurnBudget).toBe(2);
  });
});

describe('buildAgentRunInsightsV1 — provider latency', () => {
  it('averages per-run means and ignores runs that made no provider request', () => {
    const insights = buildAgentRunInsightsV1([
      entry({ id: 'run-a', endedAt: 1 }),
      entry({
        id: 'run-b',
        endedAt: 2,
        telemetry: telemetry({
          provider: {
            requestCount: 4,
            totalLatencyMs: 1_000,
            maxLatencyMs: 900,
            lastLatencyMs: 100,
            recentLatenciesMs: [900, 100],
          },
        }),
      }),
      entry({ id: 'run-c', endedAt: 3, telemetry: providerFreeTelemetry() }),
    ]);

    // Run means are 300 and 250; their mean is 275. The provider-free run is out.
    expect(insights.latency.runsWithProviderRequests).toBe(2);
    expect(insights.latency.runsWithoutProviderRequests).toBe(1);
    expect(insights.latency.meanOfRunMeanLatencyMs).toBe(275);
    expect(insights.latency.worstMaxLatencyMs).toBe(900);
    expect(insights.trend.providerMeanLatencyMs).toEqual([300, 250]);
  });

  it('reports null latency when every run was provider-free', () => {
    const insights = buildAgentRunInsightsV1([
      entry({ id: 'run-a', endedAt: 1, telemetry: providerFreeTelemetry() }),
      entry({ id: 'run-b', endedAt: 2, telemetry: providerFreeTelemetry() }),
    ]);
    expect(insights.latency.meanOfRunMeanLatencyMs).toBeNull();
    expect(insights.latency.worstMaxLatencyMs).toBeNull();
    expect(insights.trend.providerMeanLatencyMs).toEqual([]);
    expect(insights.latency.runsWithoutProviderRequests).toBe(2);
  });
});

describe('buildAgentRunInsightsV1 — ordering, cap, and determinism', () => {
  it('orders the trend oldest to newest with an id tiebreak, whatever the input order', () => {
    const built = (order: readonly AgentRunHistoryEntryV1[]) =>
      buildAgentRunInsightsV1(order);
    const a = entry({ id: 'run-a', endedAt: 10, receipt: receipt({ counts: { turns: 1, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) });
    const b = entry({ id: 'run-b', endedAt: 10, receipt: receipt({ counts: { turns: 2, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) });
    const c = entry({ id: 'run-c', endedAt: 20, receipt: receipt({ counts: { turns: 3, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) });

    expect(built([c, b, a]).trend.turnsPerRun).toEqual([1, 2, 3]);
    expect(JSON.stringify(built([c, b, a]))).toBe(JSON.stringify(built([a, b, c])));
    expect(JSON.stringify(built([a, b, c]))).toBe(JSON.stringify(built([b, a, c])));
  });

  it('keeps exactly the retention cap and counts what fell outside it', () => {
    const many = Array.from({ length: MAX_AGENT_RUN_INSIGHTS_ENTRIES }, (_, index) =>
      entry({ id: `run-${index.toString().padStart(3, '0')}`, endedAt: index + 1 }),
    );
    expect(buildAgentRunInsightsV1(many).runsAnalyzed).toBe(
      MAX_AGENT_RUN_INSIGHTS_ENTRIES,
    );
    expect(buildAgentRunInsightsV1(many).ignoredBeyondCap).toBe(0);

    const oldest = entry({
      id: 'run-oldest',
      endedAt: 0,
      receipt: receipt({
        counts: { turns: 8, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 },
      }),
    });
    const overCap = buildAgentRunInsightsV1([oldest, ...many]);
    expect(overCap.runsAnalyzed).toBe(MAX_AGENT_RUN_INSIGHTS_ENTRIES);
    expect(overCap.ignoredBeyondCap).toBe(1);
    // The dropped run is the oldest one, so its unique turn count is gone.
    expect(overCap.effort.turnHistogram[7]?.runs).toBe(0);
    expect(overCap.trend.turnsPerRun).toHaveLength(
      MAX_AGENT_RUN_INSIGHTS_ENTRIES,
    );
  });
});

describe('buildAgentRunInsightsV1 — fail-closed exclusion', () => {
  const refusals: readonly (readonly [string, unknown])[] = [
    ['null row', null],
    ['array row', []],
    ['prototype-bearing row', Object.assign(Object.create({ evil: true }), entry())],
    ['missing key', { ...entry(), telemetry: undefined }],
    ['extra key', { ...entry(), extra: 1 }],
    ['wrong schema version', { ...entry(), schemaVersion: 2 }],
    ['invalid id', { ...entry(), id: 'not a valid id!' }],
    ['negative endedAt', { ...entry(), endedAt: -1 }],
    ['fractional endedAt', { ...entry(), endedAt: 1.5 }],
    ['invalid terminal status', { ...entry(), terminalStatus: 'NOT-A-CODE' }],
    ['non-object receipt', { ...entry(), receipt: 'nope' }],
    ['receipt version mismatch', { ...entry(), receipt: receipt({ version: 'agent-run-receipt-v2' }) }],
    ['receipt shape mismatch', { ...entry(), receipt: { version: 'agent-run-receipt-v1' } }],
    ['budget out of range', { ...entry(), receipt: receipt({ budget: { maxTurns: 99, maxMutations: 4, maxVisualObservations: 5 } }) }],
    ['turns above budget', { ...entry(), receipt: receipt({ counts: { turns: 9, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }) }],
    ['proven mutations above budget', { ...entry(), receipt: receipt({ counts: { turns: 1, provenMutations: 5, mutationAuthorityConsumed: 0, visualObservations: 0 } }) }],
    ['journal not an array', { ...entry(), receipt: receipt({ journal: 'nope' }) }],
    ['journal over the entry cap', { ...entry(), receipt: receipt({ journal: Array.from({ length: MAX_AGENT_JOURNAL_ENTRIES + 1 }, () => journalRow()) }) }],
    ['journal row shape mismatch', { ...entry(), receipt: receipt({ journal: [{ turn: 1 }] }) }],
    ['unknown journal kind', { ...entry(), receipt: receipt({ journal: [journalRow({ kind: 'speculation' })] }) }],
    ['unknown journal tool', { ...entry(), receipt: receipt({ journal: [journalRow({ tool: 'gimpshop.exfiltrate' })] }) }],
    ['unknown journal outcome', { ...entry(), receipt: receipt({ journal: [journalRow({ outcome: 'maybe' })] }) }],
    ['unknown side effect', { ...entry(), receipt: receipt({ journal: [journalRow({ sideEffect: 'network' })] }) }],
    ['unknown summary code', { ...entry(), receipt: receipt({ journal: [journalRow({ summaryCode: 'improvised' })] }) }],
    ['unknown error code', { ...entry(), receipt: receipt({ journal: [journalRow({ errorCode: 'model-said-so' })] }) }],
    ['turn above the protocol cap', { ...entry(), receipt: receipt({ journal: [journalRow({ turn: 99 })] }) }],
    ['telemetry version mismatch', { ...entry(), telemetry: telemetry({ version: 'agent-run-telemetry-summary-v2' }) }],
    ['telemetry latency inconsistency', { ...entry(), telemetry: telemetry({ provider: { requestCount: 0, totalLatencyMs: 0, maxLatencyMs: 0, lastLatencyMs: 5, recentLatenciesMs: [] } }) }],
  ];

  it.each(refusals)('excludes and counts a %s', (_label, value) => {
    const insights = buildAgentRunInsightsV1([stored(value), entry({ id: 'run-ok' })]);
    expect(insights.excludedEntries).toBe(1);
    expect(insights.runsAnalyzed).toBe(1);
    expect(insights.trend.turnsPerRun).toEqual([2]);
  });

  it('counts every excluded entry and still reports the honest empty case', () => {
    const insights = buildAgentRunInsightsV1([
      stored(null),
      stored({ ...entry(), schemaVersion: 3 }),
      stored('nope'),
    ]);
    expect(insights.excludedEntries).toBe(3);
    expect(insights.runsAnalyzed).toBe(0);
    expect(insights.observations.map((row) => row.code)).toEqual([
      'no-finished-runs',
    ]);
  });

  it('treats a non-array input as empty rather than throwing', () => {
    const insights = buildAgentRunInsightsV1(
      undefined as unknown as readonly AgentRunHistoryEntryV1[],
    );
    expect(insights.runsAnalyzed).toBe(0);
    expect(insights.excludedEntries).toBe(0);
  });
});

describe('buildAgentRunInsightsV1 — observations', () => {
  function completedRuns(count: number): AgentRunHistoryEntryV1[] {
    return Array.from({ length: count }, (_, index) =>
      entry({ id: `run-${index.toString()}`, endedAt: index + 1 }),
    );
  }

  it('withholds aggregate observations one run below the minimum sample', () => {
    const below = buildAgentRunInsightsV1(
      completedRuns(MIN_AGENT_RUN_INSIGHTS_RUN_SAMPLE - 1),
    );
    expect(below.observations.map((row) => row.code)).toEqual([
      'sample-too-small',
    ]);

    const atSample = buildAgentRunInsightsV1(
      completedRuns(MIN_AGENT_RUN_INSIGHTS_RUN_SAMPLE),
    );
    expect(atSample.observations.map((row) => row.code)).toContain(
      'all-runs-completed',
    );
    expect(atSample.observations.map((row) => row.code)).not.toContain(
      'sample-too-small',
    );
  });

  it('reports attention runs, turn-budget pressure, and provider-free runs factually', () => {
    const insights = buildAgentRunInsightsV1([
      entry({
        id: 'run-a',
        endedAt: 1,
        terminalStatus: 'commit-state-uncertain',
        telemetry: providerFreeTelemetry(),
        receipt: receipt({ counts: { turns: 8, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }),
      }),
      entry({
        id: 'run-b',
        endedAt: 2,
        receipt: receipt({ counts: { turns: 8, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }),
      }),
      entry({
        id: 'run-c',
        endedAt: 3,
        receipt: receipt({ counts: { turns: 1, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 } }),
      }),
    ]);
    const codes = insights.observations.map((row) => row.code);

    expect(codes).toContain('attention-runs-present');
    expect(codes).toContain('no-proven-mutations');
    expect(codes).toContain('turn-budget-pressure');
    expect(codes).toContain('provider-free-runs-present');
    // Descriptive only: no recommendation, prediction, or safety-setting copy.
    for (const row of insights.observations) {
      expect(row.text).not.toMatch(
        /should|try|recommend|consider|will |disable|allow more|increase the budget/i,
      );
    }
  });

  it('needs the minimum tool sample before saying anything about a tool', () => {
    const twoCalls = buildAgentRunInsightsV1([
      entry({
        id: 'run-a',
        endedAt: 1,
        receipt: receipt({
          journal: [journalRow(), journalRow({ turn: 2, revisionBefore: 2, revisionAfter: 3 })],
        }),
      }),
      entry({ id: 'run-b', endedAt: 2, receipt: receipt({ journal: [] }) }),
      entry({ id: 'run-c', endedAt: 3, receipt: receipt({ journal: [] }) }),
    ]);
    expect(twoCalls.tools[0]?.calls).toBe(MIN_AGENT_RUN_INSIGHTS_TOOL_SAMPLE - 1);
    expect(twoCalls.observations.map((row) => row.code)).not.toContain(
      'tool-always-succeeded',
    );

    const threeCalls = buildAgentRunInsightsV1([
      entry({
        id: 'run-a',
        endedAt: 1,
        receipt: receipt({
          journal: [
            journalRow(),
            journalRow({ turn: 2, revisionBefore: 2, revisionAfter: 3 }),
            journalRow({ turn: 3, revisionBefore: 3, revisionAfter: 4 }),
          ],
        }),
      }),
      entry({ id: 'run-b', endedAt: 2, receipt: receipt({ journal: [] }) }),
      entry({ id: 'run-c', endedAt: 3, receipt: receipt({ journal: [] }) }),
    ]);
    const alwaysOk = threeCalls.observations.find(
      (row) => row.code === 'tool-always-succeeded',
    );
    expect(alwaysOk?.tool).toBe('gimpshop.apply_recipe');
    expect(alwaysOk?.sampleSize).toBe(MIN_AGENT_RUN_INSIGHTS_TOOL_SAMPLE);
  });

  it('flags refused and failed tools at the share threshold and not below it', () => {
    const build = (rejected: number, total: number) =>
      buildAgentRunInsightsV1([
        entry({
          id: 'run-a',
          endedAt: 1,
          receipt: receipt({
            journal: Array.from({ length: total }, (_unused, index) =>
              journalRow(
                index < rejected
                  ? { tool: 'gimpshop.get_status', outcome: 'rejected', sideEffect: 'none', revisionAfter: 1 }
                  : { tool: 'gimpshop.get_status', outcome: 'ok', sideEffect: 'none', summaryCode: 'executed', revisionAfter: 1 },
              ),
            ),
          }),
        }),
        entry({ id: 'run-b', endedAt: 2, receipt: receipt({ journal: [] }) }),
        entry({ id: 'run-c', endedAt: 3, receipt: receipt({ journal: [] }) }),
      ]);

    // 2 of 10 calls is 2000 bp — below the 3000 bp threshold.
    expect(build(2, 10).observations.map((row) => row.code)).not.toContain(
      'tool-often-refused',
    );
    // 3 of 10 calls is exactly 3000 bp — at the threshold.
    const atThreshold = build(3, 10).observations.find(
      (row) => row.code === 'tool-often-refused',
    );
    expect(atThreshold?.shareBp).toBe(3_000);
    expect(atThreshold?.text).toContain('30%');
  });

  it('calls out a dominant stop reason only at the sample and share thresholds', () => {
    const withStops = (codes: readonly string[]) =>
      buildAgentRunInsightsV1([
        entry({
          id: 'run-a',
          endedAt: 1,
          receipt: receipt({
            journal: codes.map((errorCode) =>
              journalRow({ outcome: 'failed', sideEffect: 'none', errorCode }),
            ),
          }),
        }),
        entry({ id: 'run-b', endedAt: 2, receipt: receipt({ journal: [] }) }),
        entry({ id: 'run-c', endedAt: 3, receipt: receipt({ journal: [] }) }),
      ]);

    // Two stops is below the minimum stop sample.
    expect(
      withStops(['execution-failed', 'execution-failed']).observations.map(
        (row) => row.code,
      ),
    ).not.toContain('dominant-stop-reason');
    // Three stops, two of one code, is 6667 bp — above the dominance threshold.
    const dominant = withStops([
      'execution-failed',
      'execution-failed',
      'budget-exhausted',
    ]).observations.find((row) => row.code === 'dominant-stop-reason');
    expect(dominant?.shareBp).toBe(6_667);
    expect(dominant?.text).toContain('Local execution did not complete');
  });

  it('bounds the observation list at its cap', () => {
    const insights = buildAgentRunInsightsV1([
      entry({
        id: 'run-a',
        endedAt: 1,
        terminalStatus: 'commit-state-uncertain',
        telemetry: providerFreeTelemetry(),
        receipt: receipt({
          counts: { turns: 8, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 },
          journal: [
            journalRow({ outcome: 'rejected', sideEffect: 'none', errorCode: 'validation-failed' }),
            journalRow({ outcome: 'rejected', sideEffect: 'none', errorCode: 'validation-failed' }),
            journalRow({ outcome: 'failed', sideEffect: 'none', errorCode: 'execution-failed' }),
          ],
        }),
      }),
      entry({
        id: 'run-b',
        endedAt: 2,
        terminalStatus: 'commit-state-uncertain',
        telemetry: providerFreeTelemetry(),
        receipt: receipt({
          counts: { turns: 8, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 },
          journal: [],
        }),
      }),
      entry({
        id: 'run-c',
        endedAt: 3,
        terminalStatus: 'commit-state-uncertain',
        telemetry: providerFreeTelemetry(),
        receipt: receipt({
          counts: { turns: 8, provenMutations: 0, mutationAuthorityConsumed: 0, visualObservations: 0 },
          journal: [],
        }),
      }),
    ]);

    expect(insights.observations.length).toBeLessThanOrEqual(
      MAX_AGENT_RUN_INSIGHTS_OBSERVATIONS,
    );
    expect(
      new Set(insights.observations.map((row) => `${row.code}:${row.tool ?? ''}`))
        .size,
    ).toBe(insights.observations.length);
  });
});

describe('optional stored fields do not exclude a run (the IMP18/IMP30 landmine)', () => {
  const outcomeRecord = (verdict: string): Record<string, unknown> => ({
    version: 'agent-outcome-record-v1',
    verdict,
    assertions: [],
  });

  it('analyzes a row carrying outcome and rewind rather than counting it corrupt', () => {
    // REGRESSION. `readExactDataRecord` rejects unknown keys, and this reader's top-level shape
    // listed no optional fields — so every row the store wrote with a rewind ledger (IMP18) or an
    // outcome verdict (IMP30) was excluded from Insights entirely. The runs most worth analyzing
    // were exactly the invisible ones. Same family as the repaired-receipt readers fixed in
    // 03a5c51. This test fails against the pre-fix reader.
    const insights = buildAgentRunInsightsV1([
      entry({ outcome: outcomeRecord('pass') }),
    ]);
    expect(insights.excludedEntries).toBe(0);
    expect(insights.runsAnalyzed).toBe(1);
  });

  it('aggregates expectation verdicts as counts', () => {
    const insights = buildAgentRunInsightsV1([
      entry({ id: 'run-1', endedAt: 1_000, outcome: outcomeRecord('pass') }),
      entry({ id: 'run-2', endedAt: 2_000, outcome: outcomeRecord('pass') }),
      entry({ id: 'run-3', endedAt: 3_000, outcome: outcomeRecord('fail') }),
      entry({ id: 'run-4', endedAt: 4_000, outcome: outcomeRecord('unverifiable') }),
      entry({ id: 'run-5', endedAt: 5_000 }),
    ]);
    expect(insights.expectations).toEqual({ matched: 2, missed: 1, unverifiable: 1, undeclared: 1 });
  });

  it('publishes no percentage, by design', () => {
    // Counts only: a percentage near a live proposal invites anchoring and speeds approvals,
    // which is the opposite of calibration. If a share field is ever added here, it must carry
    // the anchoring argument from the interface docs and a UI placement rule, not just a number.
    const insights = buildAgentRunInsightsV1([entry({ outcome: outcomeRecord('pass') })]);
    expect(Object.keys(insights.expectations).sort()).toEqual(['matched', 'missed', 'undeclared', 'unverifiable']);
  });

  it('rejects a malformed outcome record rather than downgrading it to undeclared', () => {
    // Downgrading would understate the miss count — the store's own corrupt-row rule applies.
    const insights = buildAgentRunInsightsV1([
      entry({ outcome: { version: 'agent-outcome-record-v1', verdict: 'excellent', assertions: [] } }),
    ]);
    expect(insights.excludedEntries).toBe(1);
    expect(insights.runsAnalyzed).toBe(0);
  });
});
