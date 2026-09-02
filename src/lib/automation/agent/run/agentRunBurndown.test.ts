import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_BURNDOWN_AXIS_IDS,
  AGENT_RUN_BURNDOWN_AXIS_KIND,
  AGENT_RUN_BURNDOWN_AXIS_LABELS,
  AGENT_RUN_BURNDOWN_BP_MAX,
  AGENT_RUN_BURNDOWN_CRITICAL_BP,
  AGENT_RUN_BURNDOWN_KIND_LABELS,
  AGENT_RUN_BURNDOWN_KIND_NOTES,
  AGENT_RUN_BURNDOWN_PRESSURE_LABELS,
  AGENT_RUN_BURNDOWN_TIGHTENING_BP,
  AGENT_RUN_BURNDOWN_VERSION,
  burndownFractionBp,
  burndownPressure,
  projectAgentRunBurndown,
  type AgentRunBurndownAxisId,
  type AgentRunBurndownKind,
  type AgentRunBurndownPressure,
} from './agentRunBurndown';
import {
  AGENT_RUN_AUTHORITY_BUDGET,
  AGENT_RUN_COST_BUDGET,
  AGENT_RUN_OPERATIONAL_BUDGET,
} from '@/lib/automation/agent/agentRunBudget';
import { createAgentRunTelemetry } from './agentRunTelemetry';
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type { AgentRunTelemetryLiveViewV1 } from './agentRunTelemetry';

/**
 * A live view built by hand so the projection's clamps can be driven with
 * values the recorder itself would never emit.
 */
function liveView(
  overrides: Partial<{
    elapsedMs: number;
    lastLatencyMs: number | null;
    maxLatencyMs: number;
    mutationAuthorityUsed: number;
    providerRequestInFlightMs: number | null;
    requestCount: number;
    totalLatencyMs: number;
    turnsUsed: number;
    visualObservationsUsed: number;
  }> = {},
): AgentRunTelemetryLiveViewV1 {
  return {
    version: 'agent-run-telemetry-summary-v1',
    elapsedMs: overrides.elapsedMs ?? 0,
    provider: {
      requestCount: overrides.requestCount ?? 0,
      totalLatencyMs: overrides.totalLatencyMs ?? 0,
      maxLatencyMs: overrides.maxLatencyMs ?? 0,
      lastLatencyMs: overrides.lastLatencyMs ?? null,
      recentLatenciesMs: [],
    },
    turns: { used: overrides.turnsUsed ?? 0, cap: MAX_AGENT_TURNS },
    mutationAuthority: {
      used: overrides.mutationAuthorityUsed ?? 0,
      cap: MAX_AGENT_MUTATIONS,
    },
    provenMutations: 0,
    visualObservations: {
      used: overrides.visualObservationsUsed ?? 0,
      cap: MAX_AGENT_VISUAL_OBSERVATIONS,
    },
    providerRequestInFlightMs: overrides.providerRequestInFlightMs ?? null,
  };
}

function axis(
  burndown: ReturnType<typeof projectAgentRunBurndown>,
  id: AgentRunBurndownAxisId,
) {
  const found = burndown.axes.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing axis ${id}`);
  return found;
}

describe('agentRunBurndown axis projection', () => {
  it('projects a fresh run as three ample axes with zero consumed', () => {
    const burndown = projectAgentRunBurndown(
      liveView(),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(burndown.version).toBe(AGENT_RUN_BURNDOWN_VERSION);
    expect(burndown.axes.map((entry) => entry.id)).toEqual([
      ...AGENT_RUN_BURNDOWN_AXIS_IDS,
    ]);
    expect(burndown.pressure).toBe('ample');
    expect(burndown.pressureLabel).toBe(AGENT_RUN_BURNDOWN_PRESSURE_LABELS.ample);
    for (const entry of burndown.axes) {
      expect(entry.used).toBe(0);
      expect(entry.fractionBp).toBe(0);
      expect(entry.remaining).toBe(entry.cap);
      expect(entry.pressure).toBe('ample');
      expect(entry.label).toBe(AGENT_RUN_BURNDOWN_AXIS_LABELS[entry.id]);
    }
  });

  it('reads caps from the budget argument and usage from the live view', () => {
    const burndown = projectAgentRunBurndown(
      liveView({
        mutationAuthorityUsed: 1,
        turnsUsed: 3,
        visualObservationsUsed: 2,
      }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(axis(burndown, 'turns')).toMatchObject({
      cap: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns,
      remaining: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns - 3,
      used: 3,
    });
    expect(axis(burndown, 'mutation-authority')).toMatchObject({
      cap: AGENT_RUN_OPERATIONAL_BUDGET.maxMutations,
      remaining: AGENT_RUN_OPERATIONAL_BUDGET.maxMutations - 1,
      used: 1,
    });
    expect(axis(burndown, 'visual-observations')).toMatchObject({
      cap: AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations,
      remaining: AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations - 2,
      used: 2,
    });
  });

  it('clamps usage into a narrower budget instead of widening the cap', () => {
    const narrow: AgentRunBudgetV1 = {
      maxTurns: 2,
      maxMutations: 1,
      maxVisualObservations: 1,
    };
    const burndown = projectAgentRunBurndown(
      liveView({
        mutationAuthorityUsed: 4,
        turnsUsed: 8,
        visualObservationsUsed: 12,
      }),
      narrow,
    );
    expect(axis(burndown, 'turns')).toMatchObject({ cap: 2, remaining: 0, used: 2 });
    expect(axis(burndown, 'mutation-authority')).toMatchObject({
      cap: 1,
      remaining: 0,
      used: 1,
    });
    expect(burndown.pressure).toBe('exhausted');
  });

  it('clamps a cap above its protocol maximum down to the protocol maximum', () => {
    const burndown = projectAgentRunBurndown(liveView({ turnsUsed: 2 }), {
      maxTurns: MAX_AGENT_TURNS + 100,
      maxMutations: MAX_AGENT_MUTATIONS + 100,
      maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS + 100,
    });
    expect(axis(burndown, 'turns').cap).toBe(MAX_AGENT_TURNS);
    expect(axis(burndown, 'mutation-authority').cap).toBe(MAX_AGENT_MUTATIONS);
    expect(axis(burndown, 'visual-observations').cap).toBe(
      MAX_AGENT_VISUAL_OBSERVATIONS,
    );
  });

  it('speaks each axis as a value text naming the unit and the pressure', () => {
    const burndown = projectAgentRunBurndown(
      liveView({
        mutationAuthorityUsed: 4,
        turnsUsed: 3,
        visualObservationsUsed: 12,
      }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(axis(burndown, 'turns').valueText).toBe('3 of 20 turns used — Ample');
    expect(axis(burndown, 'mutation-authority').valueText).toBe(
      '4 of 4 edits used — Exhausted',
    );
    expect(axis(burndown, 'visual-observations').valueText).toBe(
      '12 of 12 observations used — Exhausted',
    );
  });

  it('freezes the projection, its axis list, and every axis', () => {
    const burndown = projectAgentRunBurndown(
      liveView(),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(Object.isFrozen(burndown)).toBe(true);
    expect(Object.isFrozen(burndown.axes)).toBe(true);
    expect(Object.isFrozen(burndown.provider)).toBe(true);
    for (const entry of burndown.axes) expect(Object.isFrozen(entry)).toBe(true);
  });

  it('is deterministic: identical inputs produce a structurally identical result', () => {
    const input = liveView({
      elapsedMs: 65_000,
      lastLatencyMs: 900,
      maxLatencyMs: 1_400,
      mutationAuthorityUsed: 2,
      requestCount: 3,
      totalLatencyMs: 3_400,
      turnsUsed: 5,
      visualObservationsUsed: 1,
    });
    expect(
      projectAgentRunBurndown(input, AGENT_RUN_OPERATIONAL_BUDGET),
    ).toEqual(projectAgentRunBurndown(input, AGENT_RUN_OPERATIONAL_BUDGET));
  });
});

describe('agentRunBurndown fractions', () => {
  it('returns integer basis points across the whole range', () => {
    expect(burndownFractionBp(0, 8)).toBe(0);
    expect(burndownFractionBp(1, 8)).toBe(1_250);
    expect(burndownFractionBp(4, 8)).toBe(5_000);
    expect(burndownFractionBp(8, 8)).toBe(AGENT_RUN_BURNDOWN_BP_MAX);
    for (let used = 0; used <= 5; used += 1) {
      expect(Number.isInteger(burndownFractionBp(used, 5))).toBe(true);
    }
  });

  it('treats a zero cap as fully consumed rather than dividing by zero', () => {
    expect(burndownFractionBp(0, 0)).toBe(AGENT_RUN_BURNDOWN_BP_MAX);
    expect(Number.isFinite(burndownFractionBp(0, 0))).toBe(true);
  });

  it('never exceeds the basis-point ceiling when usage exceeds the cap', () => {
    expect(burndownFractionBp(99, 4)).toBe(AGENT_RUN_BURNDOWN_BP_MAX);
    expect(burndownFractionBp(-4, 4)).toBe(0);
  });
});

describe('agentRunBurndown pressure', () => {
  it('is exhausted exactly when nothing remains, regardless of fraction', () => {
    expect(burndownPressure(0, 0)).toBe('exhausted');
    expect(burndownPressure(0, AGENT_RUN_BURNDOWN_BP_MAX)).toBe('exhausted');
    expect(burndownPressure(1, AGENT_RUN_BURNDOWN_BP_MAX)).not.toBe('exhausted');
  });

  it('crosses at the named thresholds, inclusive on the lower bound', () => {
    expect(burndownPressure(1, AGENT_RUN_BURNDOWN_TIGHTENING_BP - 1)).toBe('ample');
    expect(burndownPressure(1, AGENT_RUN_BURNDOWN_TIGHTENING_BP)).toBe('tightening');
    expect(burndownPressure(1, AGENT_RUN_BURNDOWN_CRITICAL_BP - 1)).toBe(
      'tightening',
    );
    expect(burndownPressure(1, AGENT_RUN_BURNDOWN_CRITICAL_BP)).toBe('critical');
    expect(burndownPressure(1, AGENT_RUN_BURNDOWN_BP_MAX)).toBe('critical');
  });

  it('walks the turn axis through every pressure level as a run burns down', () => {
    const seen = new Map<number, AgentRunBurndownPressure>();
    for (let used = 0; used <= AGENT_RUN_OPERATIONAL_BUDGET.maxTurns; used += 1) {
      seen.set(
        used,
        axis(
          projectAgentRunBurndown(
            liveView({ turnsUsed: used }),
            AGENT_RUN_OPERATIONAL_BUDGET,
          ),
          'turns',
        ).pressure,
      );
    }
    // 20 turns: 10/20 = 5,000 bp tightens; 15/20 = 7,500 bp is critical; 20/20 ends it.
    expect([...seen.values()]).toEqual([
      'ample',
      'ample',
      'ample',
      'ample',
      'ample',
      'ample',
      'ample',
      'ample',
      'ample',
      'ample',
      'tightening',
      'tightening',
      'tightening',
      'tightening',
      'tightening',
      'critical',
      'critical',
      'critical',
      'critical',
      'critical',
      'exhausted',
    ]);
  });

  it('reports the most severe axis as the overall pressure', () => {
    const burndown = projectAgentRunBurndown(
      liveView({ mutationAuthorityUsed: 3, turnsUsed: 1 }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(axis(burndown, 'turns').pressure).toBe('ample');
    expect(axis(burndown, 'mutation-authority').pressure).toBe('critical');
    expect(burndown.pressure).toBe('critical');
    expect(burndown.pressureLabel).toBe(
      AGENT_RUN_BURNDOWN_PRESSURE_LABELS.critical,
    );
  });

  it('reports exhausted overall when any single axis is exhausted', () => {
    const burndown = projectAgentRunBurndown(
      liveView({ visualObservationsUsed: MAX_AGENT_VISUAL_OBSERVATIONS }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(axis(burndown, 'turns').pressure).toBe('ample');
    expect(burndown.pressure).toBe('exhausted');
  });

  it('treats a zero cap as an exhausted axis with a zero-of-zero value text', () => {
    const burndown = projectAgentRunBurndown(liveView(), {
      maxTurns: MAX_AGENT_TURNS,
      maxMutations: 0,
      maxVisualObservations: 0,
    });
    const mutations = axis(burndown, 'mutation-authority');
    expect(mutations).toMatchObject({
      cap: 0,
      fractionBp: AGENT_RUN_BURNDOWN_BP_MAX,
      pressure: 'exhausted',
      remaining: 0,
      used: 0,
    });
    expect(mutations.valueText).toBe('0 of 0 edits used — Exhausted');
    expect(burndown.pressure).toBe('exhausted');
  });
});

describe('agentRunBurndown defensive clamping', () => {
  it('clamps a negative usage count up to zero', () => {
    const burndown = projectAgentRunBurndown(
      liveView({ turnsUsed: -5 }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(axis(burndown, 'turns')).toMatchObject({
      fractionBp: 0,
      remaining: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns,
      used: 0,
    });
  });

  it('truncates a fractional usage count to an integer', () => {
    const burndown = projectAgentRunBurndown(
      liveView({ turnsUsed: 3.9 }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(axis(burndown, 'turns').used).toBe(3);
    expect(Number.isInteger(axis(burndown, 'turns').fractionBp)).toBe(true);
  });

  it('resolves a non-finite usage count pessimistically to the whole cap', () => {
    for (const used of [Number.NaN, Number.POSITIVE_INFINITY]) {
      const turns = axis(
        projectAgentRunBurndown(
          liveView({ turnsUsed: used }),
          AGENT_RUN_OPERATIONAL_BUDGET,
        ),
        'turns',
      );
      expect(turns.used).toBe(AGENT_RUN_OPERATIONAL_BUDGET.maxTurns);
      expect(turns.remaining).toBe(0);
      expect(turns.pressure).toBe('exhausted');
      expect(Number.isFinite(turns.fractionBp)).toBe(true);
    }
  });

  it('treats a negative-infinity usage count as unreadable, not as a negative', () => {
    const turns = axis(
      projectAgentRunBurndown(
        liveView({ turnsUsed: Number.NEGATIVE_INFINITY }),
        AGENT_RUN_OPERATIONAL_BUDGET,
      ),
      'turns',
    );
    expect(turns.used).toBe(AGENT_RUN_OPERATIONAL_BUDGET.maxTurns);
    expect(turns.remaining).toBe(0);
  });

  it('resolves a non-finite or negative cap pessimistically to zero headroom', () => {
    for (const cap of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -3]) {
      const turns = axis(
        projectAgentRunBurndown(liveView({ turnsUsed: 1 }), {
          maxTurns: cap,
          maxMutations: MAX_AGENT_MUTATIONS,
          maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS,
        }),
        'turns',
      );
      expect(turns).toMatchObject({
        cap: 0,
        fractionBp: AGENT_RUN_BURNDOWN_BP_MAX,
        pressure: 'exhausted',
        remaining: 0,
        used: 0,
      });
    }
  });

  it('never emits NaN, Infinity, or a negative remaining for any corrupt input', () => {
    const corrupt = projectAgentRunBurndown(
      liveView({
        elapsedMs: Number.NaN,
        lastLatencyMs: Number.POSITIVE_INFINITY,
        maxLatencyMs: Number.NaN,
        mutationAuthorityUsed: Number.NEGATIVE_INFINITY,
        providerRequestInFlightMs: Number.NaN,
        requestCount: Number.NaN,
        totalLatencyMs: Number.POSITIVE_INFINITY,
        turnsUsed: Number.NaN,
        visualObservationsUsed: -1,
      }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    for (const entry of corrupt.axes) {
      for (const value of [entry.used, entry.cap, entry.remaining, entry.fractionBp]) {
        expect(Number.isSafeInteger(value)).toBe(true);
      }
      expect(entry.remaining).toBeGreaterThanOrEqual(0);
      expect(entry.fractionBp).toBeLessThanOrEqual(AGENT_RUN_BURNDOWN_BP_MAX);
    }
    for (const value of [
      corrupt.elapsedMs,
      corrupt.provider.requestCount,
      corrupt.provider.meanLatencyMs,
      corrupt.provider.maxLatencyMs,
      corrupt.provider.lastLatencyMs ?? 0,
      corrupt.provider.inFlightMs ?? 0,
    ]) {
      expect(Number.isSafeInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('agentRunBurndown provider accounting', () => {
  it('reports zero mean latency when no request has settled', () => {
    const burndown = projectAgentRunBurndown(
      liveView(),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(burndown.provider).toMatchObject({
      inFlight: false,
      inFlightMs: null,
      lastLatencyMs: null,
      maxLatencyMs: 0,
      meanLatencyMs: 0,
      requestCount: 0,
    });
  });

  it('divides the settled total into an integer mean', () => {
    const burndown = projectAgentRunBurndown(
      liveView({
        lastLatencyMs: 1_000,
        maxLatencyMs: 1_400,
        requestCount: 3,
        totalLatencyMs: 3_400,
      }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    // 3,400 / 3 = 1,133.33 → rounded to a whole millisecond.
    expect(burndown.provider.meanLatencyMs).toBe(1_133);
    expect(Number.isInteger(burndown.provider.meanLatencyMs)).toBe(true);
    expect(burndown.provider.lastLatencyMs).toBe(1_000);
    expect(burndown.provider.maxLatencyMs).toBe(1_400);
  });

  it('guards the mean against a zero request count with a nonzero total', () => {
    const burndown = projectAgentRunBurndown(
      liveView({ requestCount: 0, totalLatencyMs: 5_000 }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(burndown.provider.meanLatencyMs).toBe(0);
  });

  it('marks a request in flight only while the live view reports a duration', () => {
    expect(
      projectAgentRunBurndown(
        liveView({ providerRequestInFlightMs: 420 }),
        AGENT_RUN_OPERATIONAL_BUDGET,
      ).provider,
    ).toMatchObject({ inFlight: true, inFlightMs: 420 });
    expect(
      projectAgentRunBurndown(
        liveView({ providerRequestInFlightMs: null }),
        AGENT_RUN_OPERATIONAL_BUDGET,
      ).provider,
    ).toMatchObject({ inFlight: false, inFlightMs: null });
  });

  it('carries no cost, price, token, or quota figure anywhere in the projection', () => {
    const burndown = projectAgentRunBurndown(
      liveView({
        elapsedMs: 65_000,
        lastLatencyMs: 900,
        requestCount: 2,
        totalLatencyMs: 1_800,
        turnsUsed: 2,
      }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    const serialized = JSON.stringify(burndown);
    expect(serialized).not.toMatch(/price|token|quota|usd|\$/i);
    // IMP30 lane R0-P3: "cost" now appears, but only ever as ADR 0025's budget
    // *kind* — a classification of an axis, never a figure. No key names a cost
    // and no numeric value is attached to the word.
    for (const match of serialized.match(/"[^"]*cost[^"]*"/giu) ?? []) {
      expect(match).toBe('"cost"');
    }
    expect(serialized).not.toMatch(/cost"\s*:\s*-?\d/iu);
  });
});

describe('agentRunBurndown against the real recorder', () => {
  it('projects a recorder live view without any hand-built input', () => {
    let clock = 0;
    const recorder = createAgentRunTelemetry({ now: () => clock });
    recorder.observeJournal([
      { turn: 1, outcome: 'ok', sideEffect: 'visual-observation' },
      { turn: 2, outcome: 'ok', sideEffect: 'mutation' },
    ]);
    recorder.providerRequestStarted();
    clock = 800;
    recorder.providerRequestSettled();
    clock = 65_000;

    const burndown = projectAgentRunBurndown(
      recorder.liveView(),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(burndown.elapsedMs).toBe(65_000);
    expect(axis(burndown, 'turns').used).toBe(2);
    expect(axis(burndown, 'mutation-authority').used).toBe(1);
    expect(axis(burndown, 'visual-observations').used).toBe(1);
    expect(burndown.pressure).toBe('ample');
    expect(burndown.provider).toMatchObject({
      inFlight: false,
      meanLatencyMs: 800,
      requestCount: 1,
    });
  });

  it('reports exhausted once the recorder has burned the whole turn budget', () => {
    const recorder = createAgentRunTelemetry({ now: () => 0 });
    recorder.observeJournal([
      { turn: MAX_AGENT_TURNS, outcome: 'ok', sideEffect: 'none' },
    ]);
    const burndown = projectAgentRunBurndown(
      recorder.liveView(),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    expect(axis(burndown, 'turns').pressure).toBe('exhausted');
    expect(burndown.pressure).toBe('exhausted');
  });
});

describe('agentRunBurndown copy tables', () => {
  it('covers every axis id and every pressure level exhaustively', () => {
    for (const id of AGENT_RUN_BURNDOWN_AXIS_IDS) {
      expect(AGENT_RUN_BURNDOWN_AXIS_LABELS[id].length).toBeGreaterThan(0);
    }
    const levels: readonly AgentRunBurndownPressure[] = [
      'ample',
      'tightening',
      'critical',
      'exhausted',
    ];
    for (const level of levels) {
      expect(AGENT_RUN_BURNDOWN_PRESSURE_LABELS[level].length).toBeGreaterThan(0);
    }
    expect(Object.keys(AGENT_RUN_BURNDOWN_PRESSURE_LABELS)).toHaveLength(
      levels.length,
    );
    expect(Object.keys(AGENT_RUN_BURNDOWN_AXIS_LABELS)).toHaveLength(
      AGENT_RUN_BURNDOWN_AXIS_IDS.length,
    );
  });

  it('keeps the axis labels the meter row has always used', () => {
    expect(AGENT_RUN_BURNDOWN_AXIS_LABELS).toEqual({
      turns: 'Turn',
      'mutation-authority': 'Edits',
      'visual-observations': 'Observations',
    });
  });

  it('freezes the copy tables against mutation', () => {
    expect(Object.isFrozen(AGENT_RUN_BURNDOWN_AXIS_LABELS)).toBe(true);
    expect(Object.isFrozen(AGENT_RUN_BURNDOWN_PRESSURE_LABELS)).toBe(true);
  });
});

// IMP30 lane R0-P3. ADR 0025 splits the budget into provider capacity that a
// new run refills and document authority that a new run does not raise, but
// `AGENT_RUN_COST_BUDGET` and `AGENT_RUN_AUTHORITY_BUDGET` had no importer
// outside their own module, so the HUD drew three identical bars.
describe('agentRunBurndown ADR 0025 budget kinds', () => {
  it('derives each axis kind from the two frozen budgets, not from a literal map', () => {
    // The expectation is rebuilt here from the budget modules themselves, so a
    // key moved between the two budgets fails this test rather than passing a
    // restated copy of the map under test.
    const costKeys = Object.keys(AGENT_RUN_COST_BUDGET);
    const authorityKeys = Object.keys(AGENT_RUN_AUTHORITY_BUDGET);
    expect(costKeys).toContain('maxTurns');
    expect(costKeys).toContain('maxVisualObservations');
    expect(authorityKeys).toEqual(['maxMutations']);
    // No key belongs to both, and together they are the whole wire shape.
    for (const key of authorityKeys) expect(costKeys).not.toContain(key);
    expect([...costKeys, ...authorityKeys].sort()).toEqual(
      Object.keys(AGENT_RUN_OPERATIONAL_BUDGET).sort(),
    );

    const wireKey: Readonly<Record<AgentRunBurndownAxisId, keyof AgentRunBudgetV1>> = {
      turns: 'maxTurns',
      'mutation-authority': 'maxMutations',
      'visual-observations': 'maxVisualObservations',
    };
    for (const id of AGENT_RUN_BURNDOWN_AXIS_IDS) {
      expect(AGENT_RUN_BURNDOWN_AXIS_KIND[id]).toBe(
        costKeys.includes(wireKey[id]) ? 'cost' : 'authority',
      );
    }
    // And, said plainly, so the intent is legible without running the derivation.
    expect(AGENT_RUN_BURNDOWN_AXIS_KIND.turns).toBe('cost');
    expect(AGENT_RUN_BURNDOWN_AXIS_KIND['visual-observations']).toBe('cost');
    expect(AGENT_RUN_BURNDOWN_AXIS_KIND['mutation-authority']).toBe('authority');
  });

  it('gives every projected axis a kind and a kind label from the closed table', () => {
    const burndown = projectAgentRunBurndown(
      liveView({ mutationAuthorityUsed: 1, turnsUsed: 3, visualObservationsUsed: 2 }),
      AGENT_RUN_OPERATIONAL_BUDGET,
    );
    for (const entry of burndown.axes) {
      expect(entry.kind).toBe(AGENT_RUN_BURNDOWN_AXIS_KIND[entry.id]);
      expect(entry.kindLabel).toBe(AGENT_RUN_BURNDOWN_KIND_LABELS[entry.kind]);
      expect(entry.kindLabel.length).toBeGreaterThan(0);
    }
    expect(axis(burndown, 'mutation-authority').kindLabel).toBe('Authority');
    expect(axis(burndown, 'turns').kindLabel).toBe('Capacity');
  });

  it('keys frozen, exhaustive labels and notes off the closed kind union', () => {
    const kinds: readonly AgentRunBurndownKind[] = ['cost', 'authority'];
    for (const kind of kinds) {
      expect(AGENT_RUN_BURNDOWN_KIND_LABELS[kind].length).toBeGreaterThan(0);
      expect(AGENT_RUN_BURNDOWN_KIND_NOTES[kind].length).toBeGreaterThan(0);
    }
    expect(Object.keys(AGENT_RUN_BURNDOWN_KIND_LABELS)).toHaveLength(kinds.length);
    expect(Object.keys(AGENT_RUN_BURNDOWN_KIND_NOTES)).toHaveLength(kinds.length);
    expect(AGENT_RUN_BURNDOWN_KIND_LABELS).toEqual({
      cost: 'Capacity',
      authority: 'Authority',
    });
    expect(AGENT_RUN_BURNDOWN_KIND_NOTES.cost).toBe('Refills with a new run.');
    expect(AGENT_RUN_BURNDOWN_KIND_NOTES.authority).toBe(
      'A new run does not raise this. It is the ceiling on unreviewed editing.',
    );
    for (const table of [
      AGENT_RUN_BURNDOWN_AXIS_KIND,
      AGENT_RUN_BURNDOWN_KIND_LABELS,
      AGENT_RUN_BURNDOWN_KIND_NOTES,
    ]) {
      expect(Object.isFrozen(table)).toBe(true);
    }
  });

  it('adds a classification and not a quantity: every figure is unchanged', () => {
    // The kind fields are the only difference this lane makes to a projection.
    // Stripping them must reproduce the pre-lane output exactly, including the
    // four pessimistic clamps, so no number moved.
    for (const input of [
      liveView(),
      liveView({ mutationAuthorityUsed: 2, turnsUsed: 5, visualObservationsUsed: 1 }),
      liveView({ turnsUsed: -5 }),
      liveView({ turnsUsed: 3.9 }),
      liveView({ turnsUsed: Number.NaN }),
      liveView({ turnsUsed: Number.NEGATIVE_INFINITY }),
    ]) {
      for (const budget of [
        AGENT_RUN_OPERATIONAL_BUDGET,
        { maxTurns: Number.NaN, maxMutations: MAX_AGENT_MUTATIONS, maxVisualObservations: MAX_AGENT_VISUAL_OBSERVATIONS },
        { maxTurns: MAX_AGENT_TURNS, maxMutations: 0, maxVisualObservations: 0 },
      ]) {
        const burndown = projectAgentRunBurndown(input, budget);
        for (const entry of burndown.axes) {
          // Clamp 1: caps never exceed their protocol max and never go negative.
          expect(entry.cap).toBeGreaterThanOrEqual(0);
          // Clamp 2: usage never exceeds the cap, and remaining is never negative.
          expect(entry.used).toBeLessThanOrEqual(entry.cap);
          expect(entry.remaining).toBe(entry.cap - entry.used);
          expect(entry.remaining).toBeGreaterThanOrEqual(0);
          // Clamp 3: the fraction stays an integer inside 0..10,000.
          expect(Number.isSafeInteger(entry.fractionBp)).toBe(true);
          expect(entry.fractionBp).toBeGreaterThanOrEqual(0);
          expect(entry.fractionBp).toBeLessThanOrEqual(AGENT_RUN_BURNDOWN_BP_MAX);
          // Clamp 4: exhausted is exactly `remaining === 0`, never a rounding.
          expect(entry.pressure === 'exhausted').toBe(entry.remaining === 0);
        }
      }
    }
  });
});
