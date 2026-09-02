import { describe, expect, it } from 'vitest';

import {
  AGENT_RUN_TELEMETRY_SUMMARY_VERSION,
  MAX_AGENT_RUN_TELEMETRY_LATENCY_SAMPLES,
  MAX_AGENT_RUN_TELEMETRY_MS,
  createAgentRunTelemetry,
  parseAgentRunTelemetrySummaryV1,
  type AgentRunTelemetryJournalEntry,
} from './agentRunTelemetry';
import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import type { AgentRunBudgetV1 } from '@/lib/automation/agent/agentRunProtocol';

function manualClock(start = 0): { now: () => number; advance: (ms: number) => void; set: (ms: number) => void } {
  let current = start;
  return {
    now: () => current,
    advance: (ms) => {
      current += ms;
    },
    set: (ms) => {
      current = ms;
    },
  };
}

function journalEntry(
  overrides: Partial<AgentRunTelemetryJournalEntry> = {},
): AgentRunTelemetryJournalEntry {
  return { turn: 1, outcome: 'ok', sideEffect: 'none', ...overrides };
}

/** One manual clock plus a recorder bound to it — the preamble of nearly every case. */
function harness(start = 0, budget?: AgentRunBudgetV1) {
  const clock = manualClock(start);
  const telemetry = createAgentRunTelemetry(budget ? { now: clock.now, budget } : { now: clock.now });
  return { clock, telemetry };
}

describe('agentRunTelemetry', () => {
  it('measures elapsed time exclusively through the injected clock', () => {
    const { clock, telemetry } = harness(5_000);
    expect(telemetry.summary().elapsedMs).toBe(0);
    clock.advance(1_234);
    expect(telemetry.summary().elapsedMs).toBe(1_234);
    expect(telemetry.liveView().elapsedMs).toBe(1_234);
  });

  it('clamps elapsed time when the clock moves backward or jumps far forward', () => {
    const { clock, telemetry } = harness(10_000);
    clock.set(3_000);
    expect(telemetry.summary().elapsedMs).toBe(0);
    clock.set(10_000 + MAX_AGENT_RUN_TELEMETRY_MS * 5);
    expect(telemetry.summary().elapsedMs).toBe(MAX_AGENT_RUN_TELEMETRY_MS);
  });

  it('does not clamp an elapsed time of exactly MAX_AGENT_RUN_TELEMETRY_MS (inclusive boundary)', () => {
    const { clock, telemetry } = harness(10_000);
    clock.set(10_000 + MAX_AGENT_RUN_TELEMETRY_MS);
    expect(telemetry.summary().elapsedMs).toBe(MAX_AGENT_RUN_TELEMETRY_MS);
    expect(telemetry.liveView().elapsedMs).toBe(MAX_AGENT_RUN_TELEMETRY_MS);
  });

  it('records per-provider-request latency across the start/settle lifecycle', () => {
    const { clock, telemetry } = harness(1_000);
    telemetry.providerRequestStarted();
    clock.advance(350);
    expect(telemetry.liveView().providerRequestInFlightMs).toBe(350);
    telemetry.providerRequestSettled();
    telemetry.providerRequestStarted();
    clock.advance(150);
    telemetry.providerRequestSettled();
    const summary = telemetry.summary();
    expect(summary.provider.requestCount).toBe(2);
    expect(summary.provider.recentLatenciesMs).toEqual([350, 150]);
    expect(summary.provider.totalLatencyMs).toBe(500);
    expect(summary.provider.maxLatencyMs).toBe(350);
    expect(summary.provider.lastLatencyMs).toBe(150);
    expect(telemetry.liveView().providerRequestInFlightMs).toBeNull();
  });

  it('ignores a nested start, a settle without a start, and an abandoned request', () => {
    const { clock, telemetry } = harness();
    telemetry.providerRequestSettled();
    expect(telemetry.summary().provider.requestCount).toBe(0);
    telemetry.providerRequestStarted();
    clock.advance(100);
    telemetry.providerRequestStarted();
    clock.advance(100);
    telemetry.providerRequestSettled();
    expect(telemetry.summary().provider.lastLatencyMs).toBe(200);
    telemetry.providerRequestStarted();
    clock.advance(999);
    telemetry.providerRequestAbandoned();
    telemetry.providerRequestSettled();
    const summary = telemetry.summary();
    expect(summary.provider.requestCount).toBe(1);
    expect(summary.provider.lastLatencyMs).toBe(200);
    expect(telemetry.liveView().providerRequestInFlightMs).toBeNull();
  });

  it('caps retained latency samples while still counting every settled request', () => {
    const { clock, telemetry } = harness();
    const total = MAX_AGENT_RUN_TELEMETRY_LATENCY_SAMPLES + 4;
    for (let index = 1; index <= total; index += 1) {
      telemetry.providerRequestStarted();
      clock.advance(index);
      telemetry.providerRequestSettled();
    }
    const summary = telemetry.summary();
    expect(summary.provider.requestCount).toBe(total);
    expect(summary.provider.recentLatenciesMs).toHaveLength(
      MAX_AGENT_RUN_TELEMETRY_LATENCY_SAMPLES,
    );
    expect(summary.provider.recentLatenciesMs[0]).toBe(5);
    expect(summary.provider.lastLatencyMs).toBe(total);
    expect(summary.provider.totalLatencyMs).toBe((total * (total + 1)) / 2);
  });

  it('derives turns, mutation authority, proven mutations, and visual observations from a journal snapshot', () => {
    const { telemetry } = harness();
    const journal: AgentRunTelemetryJournalEntry[] = [
      journalEntry({ turn: 1, outcome: 'ok', sideEffect: 'none' }),
      journalEntry({ turn: 2, outcome: 'ok', sideEffect: 'mutation' }),
      journalEntry({ turn: 2, outcome: 'failed', sideEffect: 'mutation' }),
      journalEntry({ turn: 3, outcome: 'ok', sideEffect: 'visual-observation' }),
      journalEntry({ turn: 3, outcome: 'rejected', sideEffect: 'visual-observation' }),
      journalEntry({ turn: 4, outcome: 'ok', sideEffect: 'none' }),
    ];
    telemetry.observeJournal(journal);
    const summary = telemetry.summary();
    expect(summary.turns).toEqual({ used: 4, cap: AGENT_RUN_OPERATIONAL_BUDGET.maxTurns });
    expect(summary.mutationAuthority).toEqual({
      used: 2,
      cap: AGENT_RUN_OPERATIONAL_BUDGET.maxMutations,
    });
    expect(summary.provenMutations).toBe(1);
    expect(summary.visualObservations).toEqual({
      used: 1,
      cap: AGENT_RUN_OPERATIONAL_BUDGET.maxVisualObservations,
    });
  });

  it('treats each journal snapshot as a replacement, not an accumulation', () => {
    const { telemetry } = harness();
    const journal = [journalEntry({ turn: 2, outcome: 'ok', sideEffect: 'mutation' })];
    telemetry.observeJournal(journal);
    telemetry.observeJournal(journal);
    expect(telemetry.summary().mutationAuthority.used).toBe(1);
    expect(telemetry.summary().turns.used).toBe(2);
  });

  it('uses the supplied budget for caps and rejects a protocol-invalid budget', () => {
    const budget: AgentRunBudgetV1 = { maxTurns: 3, maxMutations: 1, maxVisualObservations: 0 };
    const { clock, telemetry } = harness(0, budget);
    expect(telemetry.summary().turns.cap).toBe(3);
    expect(telemetry.summary().mutationAuthority.cap).toBe(1);
    expect(telemetry.summary().visualObservations.cap).toBe(0);
    expect(() =>
      createAgentRunTelemetry({
        now: clock.now,
        budget: { maxTurns: 0, maxMutations: 1, maxVisualObservations: 1 },
      }),
    ).toThrow('protocol-valid budget');
    expect(() =>
      createAgentRunTelemetry({
        now: clock.now,
        budget: { maxTurns: 2, maxMutations: 99, maxVisualObservations: 1 },
      }),
    ).toThrow('protocol-valid budget');
  });

  it('emits frozen projections', () => {
    const { telemetry } = harness();
    const summary = telemetry.summary();
    expect(Object.isFrozen(summary)).toBe(true);
    expect(Object.isFrozen(summary.provider)).toBe(true);
    expect(Object.isFrozen(summary.provider.recentLatenciesMs)).toBe(true);
    expect(Object.isFrozen(summary.turns)).toBe(true);
    expect(Object.isFrozen(telemetry.liveView())).toBe(true);
  });

  describe('parseAgentRunTelemetrySummaryV1', () => {
    function validSummary() {
      const { clock, telemetry } = harness();
      telemetry.providerRequestStarted();
      clock.advance(120);
      telemetry.providerRequestSettled();
      telemetry.observeJournal([
        journalEntry({ turn: 1, outcome: 'ok', sideEffect: 'mutation' }),
      ]);
      clock.advance(1_000);
      return telemetry.summary();
    }

    it('round-trips a recorder summary through JSON', () => {
      const summary = validSummary();
      const parsed = parseAgentRunTelemetrySummaryV1(
        JSON.parse(JSON.stringify(summary)),
      );
      expect(parsed).toEqual(summary);
      expect(parsed?.version).toBe(AGENT_RUN_TELEMETRY_SUMMARY_VERSION);
    });

    it('rejects tampered or malformed summaries', () => {
      const summary = JSON.parse(JSON.stringify(validSummary())) as Record<string, unknown>;
      expect(parseAgentRunTelemetrySummaryV1(null)).toBeNull();
      expect(parseAgentRunTelemetrySummaryV1({ ...summary, version: 'other' })).toBeNull();
      expect(parseAgentRunTelemetrySummaryV1({ ...summary, extra: 1 })).toBeNull();
      expect(parseAgentRunTelemetrySummaryV1({ ...summary, elapsedMs: -1 })).toBeNull();
      expect(parseAgentRunTelemetrySummaryV1({ ...summary, elapsedMs: 1.5 })).toBeNull();
      expect(
        parseAgentRunTelemetrySummaryV1({
          ...summary,
          provider: {
            ...(summary.provider as Record<string, unknown>),
            recentLatenciesMs: Array.from(
              { length: MAX_AGENT_RUN_TELEMETRY_LATENCY_SAMPLES + 1 },
              () => 1,
            ),
          },
        }),
      ).toBeNull();
      expect(
        parseAgentRunTelemetrySummaryV1({
          ...summary,
          provider: {
            ...(summary.provider as Record<string, unknown>),
            requestCount: 0,
          },
        }),
      ).toBeNull();
      expect(
        parseAgentRunTelemetrySummaryV1({
          ...summary,
          turns: { used: 99, cap: 8 },
        }),
      ).toBeNull();
      expect(
        parseAgentRunTelemetrySummaryV1({
          ...summary,
          provenMutations: 4,
        }),
      ).toBeNull();
      const accessor: Record<string, unknown> = { ...summary };
      Object.defineProperty(accessor, 'elapsedMs', { get: () => 0, enumerable: true });
      expect(parseAgentRunTelemetrySummaryV1(accessor)).toBeNull();
    });
  });
});
