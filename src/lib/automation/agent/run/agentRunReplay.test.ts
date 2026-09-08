import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_REPLAY_REFUSAL_COPY,
  AGENT_RUN_REPLAY_VERSION,
  MAX_AGENT_RUN_REPLAY_INSPECTIONS,
  MAX_AGENT_RUN_REPLAY_METRIC_KEYS,
  MAX_AGENT_RUN_REPLAY_METRIC_VALUE,
  agentRunReplayTurnBoundaryIndex,
  buildAgentRunReplayFilmV1,
  type AgentRunReplayFilmV1,
  type AgentRunReplayRefusalReasonV1,
} from './agentRunReplay';
import {
  MAX_AGENT_JOURNAL_ENTRIES,
  MAX_AGENT_TURNS,
} from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_IMAGE_INSPECTION_MAX_SAMPLES } from '@/lib/automation/agent/agentImageInspection';
import {
  currentSixReceiptCorpus,
  legacyFourReceipt,
} from './persistedAgentRunReceipt.testFixtures';

type JournalEntry = Record<string, unknown>;

function entry(overrides: JournalEntry = {}): JournalEntry {
  return {
    turn: 1,
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 3,
    revisionAfter: 4,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

function inspection(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    documentRevision: 3,
    scope: 'document',
    sampleCount: 4_096,
    metrics: { meanLuma: 128 },
    ...overrides,
  };
}

function receipt(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const journal = overrides.journal ?? [
    entry({
      turn: 1,
      kind: 'observation',
      tool: 'none',
      sideEffect: 'none',
      revisionBefore: 3,
      revisionAfter: 3,
      summaryCode: 'observed',
    }),
    entry({
      turn: 1,
      tool: 'gimpshop.inspect_image',
      sideEffect: 'none',
      revisionBefore: 3,
      revisionAfter: 3,
    }),
    entry({ turn: 2 }),
  ];
  const journalRows = Array.isArray(journal) ? (journal as readonly JournalEntry[]) : [];
  const highestTurn = journalRows.reduce(
    (highest, row) => Math.max(highest, typeof row.turn === 'number' ? row.turn : 0),
    0,
  );
  const maxTurns = highestTurn >= 1 && highestTurn <= MAX_AGENT_TURNS
    ? Math.max(8, highestTurn)
    : 8;
  const counts = overrides.counts ?? {
    turns: highestTurn >= 0 && highestTurn <= maxTurns ? highestTurn : 2,
    provenMutations: journalRows.filter(
      (row) => row.outcome === 'ok' && row.sideEffect === 'mutation',
    ).length,
    mutationAuthorityConsumed: journalRows.filter((row) => row.sideEffect === 'mutation').length,
    visualObservations: journalRows.filter(
      (row) => row.outcome === 'ok' && row.sideEffect === 'visual-observation',
    ).length,
  };
  return {
    version: 'agent-run-receipt-v1',
    model: 'gemini-3.6-flash',
    profile: 'agentic-reasoning-v1',
    terminal: { stage: 'finished', status: 'agent-completed' },
    inspections: [inspection()],
    ...overrides,
    budget: overrides.budget ?? { maxTurns, maxMutations: 4, maxVisualObservations: 5 },
    counts,
    journal,
  };
}

function telemetry(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: 'agent-run-telemetry-summary-v1',
    elapsedMs: 65_000,
    provider: {
      requestCount: 3,
      totalLatencyMs: 2_400,
      maxLatencyMs: 1_200,
      lastLatencyMs: 800,
      recentLatenciesMs: [400, 1_200, 800],
    },
    turns: { used: 2, cap: 8 },
    mutationAuthority: { used: 1, cap: 4 },
    provenMutations: 1,
    visualObservations: { used: 0, cap: 5 },
    ...overrides,
  };
}

function film(value: unknown, telemetryValue?: unknown): AgentRunReplayFilmV1 {
  const result =
    telemetryValue === undefined
      ? buildAgentRunReplayFilmV1(value)
      : buildAgentRunReplayFilmV1(value, telemetryValue);
  if (result.status !== 'film') {
    throw new Error(`expected a film, got refusal ${result.reason}`);
  }
  return result;
}

function refusal(value: unknown, telemetryValue?: unknown): AgentRunReplayRefusalReasonV1 {
  const result =
    telemetryValue === undefined
      ? buildAgentRunReplayFilmV1(value)
      : buildAgentRunReplayFilmV1(value, telemetryValue);
  if (result.status !== 'unreadable') {
    throw new Error('expected a coded refusal, got a film');
  }
  return result.reason;
}

describe('buildAgentRunReplayFilmV1 — well-formed receipts', () => {
  it.each([
    { name: 'historical legacy-four', receipt: legacyFourReceipt() },
    ...currentSixReceiptCorpus(),
  ])('replays the shared $name corpus without changing eligibility', ({ receipt: value }) => {
    const result = buildAgentRunReplayFilmV1(value);
    expect(result.status).toBe('film');
    if (result.status === 'film' && result.frames[0]?.turn === 0) {
      expect(result.frames[0]).toMatchObject({
        consumesMutationAuthority: false,
        isProvenMutation: false,
        kind: 'proposal',
        tool: 'none',
      });
    }
  });

  it('produces one captioned frame per journal entry, in order', () => {
    const built = film(receipt());

    expect(built.version).toBe(AGENT_RUN_REPLAY_VERSION);
    expect(built.frames).toHaveLength(3);
    expect(built.frames.map((frame) => frame.index)).toEqual([0, 1, 2]);
    expect(built.frames.map((frame) => frame.turn)).toEqual([1, 1, 2]);
    expect(built.frames[0]?.headline).toBe('Read the document state');
    expect(built.frames[0]?.detail).toBe('No document change.');
    expect(built.frames[2]?.headline).toBe('Executed a reviewed step');
    expect(built.frames[2]?.detail).toBe('Consumed one unit of mutation authority.');
    expect(built.frames[2]?.toolLabel).toBe('Add adjustment');
    expect(built.frames[2]?.outcomeLabel).toBe('Succeeded');
    expect(built.frames[2]?.kindLabel).toBe('Execution');
    expect(built.summary.uncaptionedFrameCount).toBe(0);
  });

  it('derives the signed revision delta, including a proven revert', () => {
    const built = film(
      receipt({
        journal: [
          entry({ revisionBefore: 3, revisionAfter: 4 }),
          entry({
            tool: 'gimpshop.revert_last_agent_change',
            revisionBefore: 4,
            revisionAfter: 3,
          }),
          entry({
            tool: 'gimpshop.get_status',
            sideEffect: 'none',
            revisionBefore: 3,
            revisionAfter: 3,
          }),
        ],
        inspections: [],
      }),
    );

    expect(built.frames.map((frame) => frame.revisionDelta)).toEqual([1, -1, 0]);
  });

  it('marks turn boundaries, mutation frames, and the terminal frame', () => {
    const built = film(receipt());

    expect(built.frames.map((frame) => frame.startsTurn)).toEqual([true, false, true]);
    expect(built.summary.turnBoundaryIndices).toEqual([0, 2]);
    expect(built.frames.map((frame) => frame.consumesMutationAuthority)).toEqual([
      false,
      false,
      true,
    ]);
    expect(built.summary.mutationIndices).toEqual([2]);
    expect(built.frames.map((frame) => frame.isTerminal)).toEqual([false, false, true]);
    expect(built.summary.turnsCovered).toBe(2);
    expect(built.summary.frameCount).toBe(3);
  });

  it('separates mutation authority from proven mutations', () => {
    const built = film(
      receipt({
        journal: [
          entry({ outcome: 'failed', summaryCode: 'executed', errorCode: 'execution-failed' }),
          entry(),
        ],
        inspections: [],
      }),
    );

    expect(built.summary.mutationAuthorityFrames).toBe(2);
    expect(built.summary.provenMutations).toBe(1);
    expect(built.frames[0]?.isProvenMutation).toBe(false);
    expect(built.frames[1]?.isProvenMutation).toBe(true);
  });

  it('captions a non-ok outcome with its outcome label and error detail', () => {
    const built = film(
      receipt({
        journal: [
          entry({
            outcome: 'rejected',
            summaryCode: 'no-safe-action',
            errorCode: 'capability-gap',
          }),
        ],
        inspections: [],
      }),
    );

    expect(built.frames[0]?.headline).toBe('Rejected — found no safe action to take');
    expect(built.frames[0]?.detail).toBe(
      'Consumed one unit of mutation authority. No local capability covers this step.',
    );
    expect(built.summary.uncaptionedFrameCount).toBe(0);
  });

  it('carries the terminal stage label and the raw status code', () => {
    const built = film(
      receipt({ terminal: { stage: 'stopped', status: 'run-stopped' } }),
    );

    expect(built.summary.terminalStage).toBe('stopped');
    expect(built.summary.terminalStageLabel).toBe('Stopped');
    expect(built.summary.terminalStatus).toBe('run-stopped');
  });

  it('accepts a receipt with an empty journal as a zero-frame film', () => {
    const built = film(receipt({ journal: [], inspections: [] }));

    expect(built.frames).toEqual([]);
    expect(built.summary.frameCount).toBe(0);
    expect(built.summary.turnsCovered).toBe(0);
    expect(built.summary.turnBoundaryIndices).toEqual([]);
  });

  it('freezes the film, its frames, and its summary', () => {
    const built = film(receipt());

    expect(Object.isFrozen(built)).toBe(true);
    expect(Object.isFrozen(built.frames)).toBe(true);
    expect(Object.isFrozen(built.summary)).toBe(true);
    expect(Object.isFrozen(built.frames[0])).toBe(true);
    expect(Object.isFrozen(built.summary.turnBoundaryIndices)).toBe(true);
  });

  it('is deterministic: identical receipts produce identical films', () => {
    expect(film(receipt())).toEqual(film(receipt()));
  });
});

describe('buildAgentRunReplayFilmV1 — inspection association', () => {
  it('attaches an inspection whose revision and scope match exactly one frame', () => {
    const built = film(receipt());

    expect(built.frames[1]?.inspection).toEqual({
      documentRevision: 3,
      scope: 'document',
      scopeLabel: 'Whole document',
      sampleCount: 4_096,
      metrics: [{ label: 'meanLuma', value: 128 }],
    });
    expect(built.summary.attachedInspectionCount).toBe(1);
    expect(built.summary.unattachedInspectionCount).toBe(0);
  });

  it('flattens nested metrics deterministically by sorted key path', () => {
    const built = film(
      receipt({
        inspections: [
          inspection({ metrics: { shadow: { r: 4, b: 2 }, meanLuma: 128 } }),
        ],
      }),
    );

    expect(built.frames[1]?.inspection?.metrics).toEqual([
      { label: 'meanLuma', value: 128 },
      { label: 'shadow · b', value: 2 },
      { label: 'shadow · r', value: 4 },
    ]);
  });

  it('never guesses when two frames could have produced the inspection', () => {
    const built = film(
      receipt({
        journal: [
          entry({
            tool: 'gimpshop.inspect_image',
            sideEffect: 'none',
            revisionBefore: 3,
            revisionAfter: 3,
          }),
          entry({
            tool: 'gimpshop.inspect_image',
            sideEffect: 'none',
            revisionBefore: 3,
            revisionAfter: 3,
          }),
        ],
      }),
    );

    expect(built.frames.every((frame) => frame.inspection === null)).toBe(true);
    expect(built.summary.attachedInspectionCount).toBe(0);
    expect(built.summary.unattachedInspectionCount).toBe(1);
  });

  it('never guesses when two inspections both point at one frame', () => {
    const built = film(
      receipt({
        journal: [
          entry({
            tool: 'gimpshop.inspect_image',
            sideEffect: 'none',
            revisionBefore: 3,
            revisionAfter: 3,
          }),
        ],
        inspections: [
          inspection({ metrics: { meanLuma: 128 } }),
          inspection({ scope: 'selection', metrics: { meanLuma: 64 } }),
        ],
      }),
    );

    expect(built.frames[0]?.inspection).toBeNull();
    expect(built.summary.attachedInspectionCount).toBe(0);
    expect(built.summary.unattachedInspectionCount).toBe(2);
  });

  it('refuses to attach a rect-scoped inspection to a whole-image inspect frame', () => {
    const built = film(
      receipt({
        journal: [
          entry({
            tool: 'gimpshop.inspect_image',
            sideEffect: 'none',
            revisionBefore: 3,
            revisionAfter: 3,
          }),
        ],
        inspections: [inspection({ scope: 'rect' })],
      }),
    );

    expect(built.frames[0]?.inspection).toBeNull();
    expect(built.summary.unattachedInspectionCount).toBe(1);
  });

  it('attaches a rect-scoped inspection to the rect inspect frame', () => {
    const built = film(
      receipt({
        journal: [
          entry({
            tool: 'gimpshop.inspect_rect',
            sideEffect: 'none',
            revisionBefore: 3,
            revisionAfter: 3,
          }),
        ],
        inspections: [inspection({ scope: 'rect' })],
      }),
    );

    expect(built.frames[0]?.inspection?.scope).toBe('rect');
    expect(built.frames[0]?.inspection?.scopeLabel).toBe('Rectangle');
  });

  it('leaves an inspection unattached when no frame sits at its revision', () => {
    const built = film(receipt({ inspections: [inspection({ documentRevision: 9 })] }));

    expect(built.frames.every((frame) => frame.inspection === null)).toBe(true);
    expect(built.summary.unattachedInspectionCount).toBe(1);
  });
});

describe('buildAgentRunReplayFilmV1 — telemetry', () => {
  it('reports no telemetry when none is supplied', () => {
    expect(film(receipt()).summary.telemetry).toBeNull();
  });

  it('projects only bounded local timing facts from a valid summary', () => {
    const built = film(receipt(), telemetry());

    expect(built.summary.telemetry).toEqual({
      elapsedMs: 65_000,
      providerRequestCount: 3,
      maxLatencyMs: 1_200,
    });
  });

  it('refuses the whole film when a supplied telemetry summary does not validate', () => {
    expect(refusal(receipt(), telemetry({ version: 'agent-run-telemetry-summary-v2' }))).toBe(
      'telemetry-invalid',
    );
    expect(refusal(receipt(), telemetry({ elapsedMs: -1 }))).toBe('telemetry-invalid');
    expect(refusal(receipt(), telemetry({ provider: { requestCount: 1 } }))).toBe(
      'telemetry-invalid',
    );
    expect(refusal(receipt(), null)).toBe('telemetry-invalid');
  });
});

describe('buildAgentRunReplayFilmV1 — every coded refusal', () => {
  it('refuses a value that is not an exact receipt-shaped data record', () => {
    expect(refusal(null)).toBe('receipt-not-plain-data');
    expect(refusal('agent-run-receipt-v1')).toBe('receipt-not-plain-data');
    expect(refusal([receipt()])).toBe('receipt-not-plain-data');
    const extra = { ...receipt(), goalText: 'brighten the sky' };
    expect(refusal(extra)).toBe('receipt-not-plain-data');
    const missing: Record<string, unknown> = receipt();
    delete missing.counts;
    expect(refusal(missing)).toBe('receipt-not-plain-data');
  });

  it('refuses a receipt whose fields are accessors rather than data', () => {
    const hostile = receipt();
    Object.defineProperty(hostile, 'journal', {
      configurable: true,
      enumerable: true,
      get: () => [],
    });

    expect(refusal(hostile)).toBe('receipt-not-plain-data');
  });

  it('refuses an unsupported receipt version', () => {
    expect(refusal(receipt({ version: 'agent-run-receipt-v2' }))).toBe(
      'receipt-version-unsupported',
    );
  });

  it('refuses an unsupported run profile', () => {
    expect(refusal(receipt({ profile: 'freeform-agent-v1' }))).toBe(
      'receipt-profile-unsupported',
    );
  });

  it('refuses an out-of-bounds budget', () => {
    expect(refusal(receipt({ budget: { maxTurns: 0, maxMutations: 4, maxVisualObservations: 5 } }))).toBe(
      'budget-invalid',
    );
    expect(
      refusal(
        receipt({
          budget: { maxTurns: MAX_AGENT_TURNS + 1, maxMutations: 4, maxVisualObservations: 5 },
        }),
      ),
    ).toBe('budget-invalid');
    expect(refusal(receipt({ budget: { maxTurns: 8, maxMutations: 4 } }))).toBe('budget-invalid');
  });

  it('refuses out-of-bounds counts', () => {
    expect(
      refusal(
        receipt({
          counts: {
            turns: -1,
            provenMutations: 1,
            mutationAuthorityConsumed: 1,
            visualObservations: 0,
          },
        }),
      ),
    ).toBe('counts-invalid');
    expect(refusal(receipt({ counts: { turns: 2 } }))).toBe('counts-invalid');
  });

  it('refuses an unreadable terminal state', () => {
    expect(refusal(receipt({ terminal: { stage: 'cancelled', status: 'agent-completed' } }))).toBe(
      'terminal-invalid',
    );
    expect(refusal(receipt({ terminal: { stage: 'finished', status: 'Agent Completed' } }))).toBe(
      'terminal-invalid',
    );
    expect(refusal(receipt({ terminal: { stage: 'finished' } }))).toBe('terminal-invalid');
  });

  it('refuses a journal longer than the protocol cap, and accepts one at the cap', () => {
    const atCap = Array.from({ length: MAX_AGENT_JOURNAL_ENTRIES }, () =>
      entry({
        tool: 'gimpshop.get_status',
        sideEffect: 'none',
        revisionBefore: 3,
        revisionAfter: 3,
      }),
    );

    expect(film(receipt({ journal: atCap, inspections: [] })).frames).toHaveLength(
      MAX_AGENT_JOURNAL_ENTRIES,
    );
    expect(
      refusal(receipt({ journal: [...atCap, entry()], inspections: [] })),
    ).toBe('journal-over-cap');
  });

  it('refuses an unknown journal code rather than captioning it as a guess', () => {
    expect(refusal(receipt({ journal: [entry({ kind: 'reflection' })] }))).toBe('journal-invalid');
    expect(refusal(receipt({ journal: [entry({ tool: 'gimpshop.delete_everything' })] }))).toBe(
      'journal-invalid',
    );
    expect(refusal(receipt({ journal: [entry({ outcome: 'partial' })] }))).toBe('journal-invalid');
    expect(refusal(receipt({ journal: [entry({ sideEffect: 'network' })] }))).toBe(
      'journal-invalid',
    );
    expect(refusal(receipt({ journal: [entry({ summaryCode: 'improvised' })] }))).toBe(
      'journal-invalid',
    );
    expect(refusal(receipt({ journal: [entry({ errorCode: 'unknown-failure' })] }))).toBe(
      'journal-invalid',
    );
  });

  it('refuses journal turns and revisions outside their bounds', () => {
    expect(refusal(receipt({ journal: [entry({ turn: 0 })] }))).toBe('journal-invalid');
    expect(refusal(receipt({ journal: [entry({ turn: MAX_AGENT_TURNS + 1 })] }))).toBe(
      'journal-invalid',
    );
    expect(refusal(receipt({ journal: [entry({ revisionBefore: -1 })] }))).toBe('journal-invalid');
    expect(refusal(receipt({ journal: [entry({ revisionAfter: 2 ** 31 })] }))).toBe(
      'journal-invalid',
    );
    expect(film(receipt({ journal: [entry({ turn: MAX_AGENT_TURNS })], inspections: [] })).frames[0]?.turn).toBe(
      MAX_AGENT_TURNS,
    );
  });

  it('refuses a journal whose turns run backwards', () => {
    expect(
      refusal(receipt({ journal: [entry({ turn: 2 }), entry({ turn: 1 })] })),
    ).toBe('journal-invalid');
  });

  it('retains Replay’s tool-label eligibility after shared receipt decoding', () => {
    expect(
      refusal(
        receipt({
          journal: [
            entry({
              tool: 'gimpshop.request_export',
              outcome: 'rejected',
              sideEffect: 'none',
              revisionBefore: 3,
              revisionAfter: 3,
            }),
          ],
          inspections: [],
        }),
      ),
    ).toBe('journal-invalid');
  });

  it('refuses a sparse or non-array journal', () => {
    const sparse = [entry()];
    sparse.length = 3;
    expect(refusal(receipt({ journal: sparse }))).toBe('journal-invalid');
    expect(refusal(receipt({ journal: { 0: entry(), length: 1 } }))).toBe('journal-invalid');
  });

  it('refuses more inspections than a receipt may carry, and accepts the cap', () => {
    const atCap = Array.from({ length: MAX_AGENT_RUN_REPLAY_INSPECTIONS }, (_unused, index) =>
      inspection({ documentRevision: 20 + index }),
    );

    expect(film(receipt({ inspections: atCap })).summary.unattachedInspectionCount).toBe(
      MAX_AGENT_RUN_REPLAY_INSPECTIONS,
    );
    expect(refusal(receipt({ inspections: [...atCap, inspection()] }))).toBe(
      'inspections-over-cap',
    );
  });

  it('refuses an inspection outside the receipt metric grammar', () => {
    expect(refusal(receipt({ inspections: [inspection({ scope: 'histogram' })] }))).toBe(
      'inspections-invalid',
    );
    expect(refusal(receipt({ inspections: [inspection({ metrics: {} })] }))).toBe(
      'inspections-invalid',
    );
    expect(
      refusal(
        receipt({
          inspections: [
            inspection({ metrics: { meanLuma: MAX_AGENT_RUN_REPLAY_METRIC_VALUE + 1 } }),
          ],
        }),
      ),
    ).toBe('inspections-invalid');
    expect(refusal(receipt({ inspections: [inspection({ metrics: { meanLuma: -1 } })] }))).toBe(
      'inspections-invalid',
    );
    expect(refusal(receipt({ inspections: [inspection({ metrics: { '2bad': 1 } })] }))).toBe(
      'inspections-invalid',
    );
    expect(
      refusal(receipt({ inspections: [inspection({ metrics: { a: { b: { c: 1 } } } })] })),
    ).toBe('inspections-invalid');
    expect(
      refusal(
        receipt({
          inspections: [
            inspection({ sampleCount: AGENT_IMAGE_INSPECTION_MAX_SAMPLES + 1 }),
          ],
        }),
      ),
    ).toBe('inspections-invalid');
  });

  it('accepts a metric record at the per-level key cap and refuses one past it', () => {
    const keys = Array.from(
      { length: MAX_AGENT_RUN_REPLAY_METRIC_KEYS + 1 },
      (_unused, index) => `metric${index.toString()}`,
    );
    const atCap: Record<string, number> = {};
    for (const key of keys.slice(0, MAX_AGENT_RUN_REPLAY_METRIC_KEYS)) atCap[key] = 1;
    const overCap = { ...atCap, [keys[MAX_AGENT_RUN_REPLAY_METRIC_KEYS]!]: 1 };
    const currentCounts = {
      turns: 2,
      provenMutations: 1,
      mutationAuthorityConsumed: 1,
      visualObservations: 0,
      attemptsReverted: 0,
      mutationAuthorityRefunded: 0,
    };

    expect(
      film(
        receipt({ counts: currentCounts, inspections: [inspection({ metrics: atCap })] }),
      ).frames[1]?.inspection?.metrics,
    ).toHaveLength(MAX_AGENT_RUN_REPLAY_METRIC_KEYS);
    expect(
      refusal(
        receipt({ counts: currentCounts, inspections: [inspection({ metrics: overCap })] }),
      ),
    ).toBe('inspections-invalid');
  });
});

describe('AGENT_RUN_REPLAY_REFUSAL_COPY', () => {
  it('carries local explanatory copy for every reason the builder can return', () => {
    const reasons: readonly AgentRunReplayRefusalReasonV1[] = [
      'receipt-not-plain-data',
      'receipt-version-unsupported',
      'receipt-profile-unsupported',
      'budget-invalid',
      'counts-invalid',
      'terminal-invalid',
      'journal-over-cap',
      'journal-invalid',
      'inspections-over-cap',
      'inspections-invalid',
      'telemetry-invalid',
    ];

    expect(Object.keys(AGENT_RUN_REPLAY_REFUSAL_COPY).sort()).toEqual([...reasons].sort());
    for (const reason of reasons) {
      expect(AGENT_RUN_REPLAY_REFUSAL_COPY[reason].length).toBeGreaterThan(0);
    }
  });
});

describe('agentRunReplayTurnBoundaryIndex', () => {
  const built = film(
    receipt({
      journal: [
        entry({ turn: 1, tool: 'gimpshop.get_status', sideEffect: 'none', revisionBefore: 3, revisionAfter: 3 }),
        entry({ turn: 1, tool: 'gimpshop.get_status', sideEffect: 'none', revisionBefore: 3, revisionAfter: 3 }),
        entry({ turn: 2, tool: 'gimpshop.get_status', sideEffect: 'none', revisionBefore: 3, revisionAfter: 3 }),
        entry({ turn: 3, tool: 'gimpshop.get_status', sideEffect: 'none', revisionBefore: 3, revisionAfter: 3 }),
      ],
      inspections: [],
    }),
  );

  it('steps forward to the next turn boundary', () => {
    expect(agentRunReplayTurnBoundaryIndex(built, 0, 1)).toBe(2);
    expect(agentRunReplayTurnBoundaryIndex(built, 1, 1)).toBe(2);
    expect(agentRunReplayTurnBoundaryIndex(built, 2, 1)).toBe(3);
  });

  it('steps back to the previous turn boundary', () => {
    expect(agentRunReplayTurnBoundaryIndex(built, 3, -1)).toBe(2);
    expect(agentRunReplayTurnBoundaryIndex(built, 2, -1)).toBe(0);
    expect(agentRunReplayTurnBoundaryIndex(built, 1, -1)).toBe(0);
  });

  it('clamps at both ends instead of wrapping', () => {
    expect(agentRunReplayTurnBoundaryIndex(built, 3, 1)).toBe(3);
    expect(agentRunReplayTurnBoundaryIndex(built, 0, -1)).toBe(0);
    expect(agentRunReplayTurnBoundaryIndex(built, 99, 1)).toBe(3);
    expect(agentRunReplayTurnBoundaryIndex(built, -99, -1)).toBe(0);
  });

  it('resolves to zero for a film with no frames', () => {
    const empty = film(receipt({ journal: [], inspections: [] }));

    expect(agentRunReplayTurnBoundaryIndex(empty, 0, 1)).toBe(0);
    expect(agentRunReplayTurnBoundaryIndex(empty, 0, -1)).toBe(0);
  });
});
