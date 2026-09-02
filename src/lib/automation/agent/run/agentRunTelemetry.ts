/**
 * Agent Run telemetry — a pure, injectable-clock progress model for one run.
 *
 * The recorder derives everything a progress meter needs from local facts the
 * workspace already holds: the run journal (turns, mutation authority, visual
 * observations) plus wall-clock timestamps taken from an injected clock
 * (elapsed time and per-provider-request latency). It never reads model text,
 * pixels, or provider payloads, and it emits two frozen projections:
 *
 * - a bounded {@link AgentRunTelemetrySummaryV1} suitable for durable storage
 *   alongside the run receipt (every number is clamped and the latency sample
 *   list is capped), and
 * - a {@link AgentRunTelemetryLiveViewV1} for the in-run meter, which adds the
 *   current in-flight provider request duration.
 *
 * All timing figures are millisecond durations measured on this device; none
 * of them are cost or price estimates, and none of them leave the device.
 */
import {
  MAX_AGENT_MUTATIONS,
  MAX_AGENT_TURNS,
  MAX_AGENT_VISUAL_OBSERVATIONS,
  type AgentJournalEntryV1,
  type AgentRunBudgetV1,
} from '@/lib/automation/agent/agentRunProtocol';
import { AGENT_RUN_OPERATIONAL_BUDGET } from '@/lib/automation/agent/agentRunBudget';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/index';

export const AGENT_RUN_TELEMETRY_SUMMARY_VERSION =
  'agent-run-telemetry-summary-v1' as const;

/** Newest-last latency samples retained in a stored summary. */
export const MAX_AGENT_RUN_TELEMETRY_LATENCY_SAMPLES = 16;

/**
 * Upper clamp for any single stored duration (24 hours). It keeps a stored
 * summary bounded even if the injected clock jumps arbitrarily far forward.
 */
export const MAX_AGENT_RUN_TELEMETRY_MS = 86_400_000;

/** Upper clamp for accumulated totals (request count × the per-value clamp). */
const MAX_TOTAL_LATENCY_MS = 2 ** 31 - 1;
const MAX_REQUEST_COUNT = 10_000;

export interface AgentRunTelemetryUsageV1 {
  readonly used: number;
  readonly cap: number;
}

export interface AgentRunProviderLatencyV1 {
  /** Settled provider requests observed so far (abandoned ones excluded). */
  readonly requestCount: number;
  readonly totalLatencyMs: number;
  readonly maxLatencyMs: number;
  readonly lastLatencyMs: number | null;
  /** Oldest-first tail of per-request latencies, capped at the sample limit. */
  readonly recentLatenciesMs: readonly number[];
}

export interface AgentRunTelemetrySummaryV1 {
  readonly version: typeof AGENT_RUN_TELEMETRY_SUMMARY_VERSION;
  readonly elapsedMs: number;
  readonly provider: AgentRunProviderLatencyV1;
  readonly turns: AgentRunTelemetryUsageV1;
  /** Mutation-authority units consumed (every mutation-side-effect entry). */
  readonly mutationAuthority: AgentRunTelemetryUsageV1;
  /** Mutations that succeeded with revision evidence (`ok` outcome). */
  readonly provenMutations: number;
  readonly visualObservations: AgentRunTelemetryUsageV1;
}

export interface AgentRunTelemetryLiveViewV1 extends AgentRunTelemetrySummaryV1 {
  /** Duration of the currently in-flight provider request, or null. */
  readonly providerRequestInFlightMs: number | null;
}

/** The journal facts telemetry reads; a subset of the protocol journal entry. */
export type AgentRunTelemetryJournalEntry = Readonly<
  Pick<AgentJournalEntryV1, 'turn' | 'outcome' | 'sideEffect'>
>;

export interface AgentRunTelemetryOptions {
  /** Defaults to the operational budget; must be protocol-valid. */
  readonly budget?: AgentRunBudgetV1;
  /** Injectable clock (milliseconds). Defaults to `Date.now`. */
  readonly now?: () => number;
}

export interface AgentRunTelemetryRecorder {
  /** Marks a provider request as dispatched. A second start before settle is ignored. */
  providerRequestStarted(): void;
  /** Settles the in-flight provider request and records its latency. No-op when none is in flight. */
  providerRequestSettled(): void;
  /** Clears the in-flight provider request without recording a latency (abort/teardown). */
  providerRequestAbandoned(): void;
  /** Replaces the derived usage counts from an append-only journal snapshot. */
  observeJournal(journal: readonly AgentRunTelemetryJournalEntry[]): void;
  /** Frozen view-model for the live meter (recomputes elapsed on each call). */
  liveView(): AgentRunTelemetryLiveViewV1;
  /** Frozen bounded summary for durable storage. */
  summary(): AgentRunTelemetrySummaryV1;
}

function clampMs(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(Math.max(0, Math.round(value)), MAX_AGENT_RUN_TELEMETRY_MS);
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= min &&
    value <= max
  );
}

function assertValidBudget(budget: AgentRunBudgetV1): AgentRunBudgetV1 {
  if (
    !isIntInRange(budget.maxTurns, 1, MAX_AGENT_TURNS) ||
    !isIntInRange(budget.maxMutations, 0, MAX_AGENT_MUTATIONS) ||
    !isIntInRange(budget.maxVisualObservations, 0, MAX_AGENT_VISUAL_OBSERVATIONS)
  ) {
    throw new Error('Agent run telemetry requires a protocol-valid budget.');
  }
  return budget;
}

function frozenUsage(used: number, cap: number): AgentRunTelemetryUsageV1 {
  return Object.freeze({ used, cap });
}

export function createAgentRunTelemetry(
  options: AgentRunTelemetryOptions = {},
): AgentRunTelemetryRecorder {
  const now = options.now ?? Date.now;
  const budget = assertValidBudget(options.budget ?? AGENT_RUN_OPERATIONAL_BUDGET);
  const startedAt = now();

  let inFlightStartedAt: number | null = null;
  let requestCount = 0;
  let totalLatencyMs = 0;
  let maxLatencyMs = 0;
  let lastLatencyMs: number | null = null;
  const recentLatenciesMs: number[] = [];

  let turnsUsed = 0;
  let mutationAuthorityUsed = 0;
  let provenMutations = 0;
  let visualObservationsUsed = 0;

  function buildSummary(): AgentRunTelemetrySummaryV1 {
    return Object.freeze({
      version: AGENT_RUN_TELEMETRY_SUMMARY_VERSION,
      elapsedMs: clampMs(now() - startedAt),
      provider: Object.freeze({
        requestCount,
        totalLatencyMs,
        maxLatencyMs,
        lastLatencyMs,
        recentLatenciesMs: Object.freeze(recentLatenciesMs.slice()) as readonly number[],
      }),
      turns: frozenUsage(turnsUsed, budget.maxTurns),
      mutationAuthority: frozenUsage(mutationAuthorityUsed, budget.maxMutations),
      provenMutations,
      visualObservations: frozenUsage(
        visualObservationsUsed,
        budget.maxVisualObservations,
      ),
    });
  }

  return Object.freeze({
    providerRequestStarted(): void {
      if (inFlightStartedAt !== null) return;
      inFlightStartedAt = now();
    },
    providerRequestSettled(): void {
      if (inFlightStartedAt === null) return;
      const latency = clampMs(now() - inFlightStartedAt);
      inFlightStartedAt = null;
      if (requestCount >= MAX_REQUEST_COUNT) return;
      requestCount += 1;
      totalLatencyMs = Math.min(totalLatencyMs + latency, MAX_TOTAL_LATENCY_MS);
      maxLatencyMs = Math.max(maxLatencyMs, latency);
      lastLatencyMs = latency;
      recentLatenciesMs.push(latency);
      if (recentLatenciesMs.length > MAX_AGENT_RUN_TELEMETRY_LATENCY_SAMPLES) {
        recentLatenciesMs.shift();
      }
    },
    providerRequestAbandoned(): void {
      inFlightStartedAt = null;
    },
    observeJournal(journal: readonly AgentRunTelemetryJournalEntry[]): void {
      let turns = 0;
      let mutationAuthority = 0;
      let proven = 0;
      let visuals = 0;
      for (const entry of journal) {
        if (isIntInRange(entry.turn, 1, MAX_AGENT_TURNS)) {
          turns = Math.max(turns, entry.turn);
        }
        if (entry.sideEffect === 'mutation') {
          mutationAuthority += 1;
          if (entry.outcome === 'ok') proven += 1;
        }
        if (entry.sideEffect === 'visual-observation' && entry.outcome === 'ok') {
          visuals += 1;
        }
      }
      turnsUsed = turns;
      mutationAuthorityUsed = Math.min(mutationAuthority, MAX_AGENT_MUTATIONS);
      provenMutations = Math.min(proven, MAX_AGENT_MUTATIONS);
      visualObservationsUsed = Math.min(visuals, MAX_AGENT_VISUAL_OBSERVATIONS);
    },
    liveView(): AgentRunTelemetryLiveViewV1 {
      return Object.freeze({
        ...buildSummary(),
        providerRequestInFlightMs:
          inFlightStartedAt === null ? null : clampMs(now() - inFlightStartedAt),
      });
    },
    summary(): AgentRunTelemetrySummaryV1 {
      return buildSummary();
    },
  });
}

/**
 * Fail-closed structural parser for a stored telemetry summary. It accepts
 * exact own-data records only, so prototype tricks, accessors, and oversized
 * sample lists cannot re-enter through persisted history rows.
 */
export function parseAgentRunTelemetrySummaryV1(
  value: unknown,
): AgentRunTelemetrySummaryV1 | null {
  try {
    const record = readExactDataRecord(value, {
      required: [
        'version',
        'elapsedMs',
        'provider',
        'turns',
        'mutationAuthority',
        'provenMutations',
        'visualObservations',
      ],
    });
    if (!record || record.version !== AGENT_RUN_TELEMETRY_SUMMARY_VERSION) return null;
    if (!isIntInRange(record.elapsedMs, 0, MAX_AGENT_RUN_TELEMETRY_MS)) return null;
    const provider = readExactDataRecord(record.provider, {
      required: [
        'requestCount',
        'totalLatencyMs',
        'maxLatencyMs',
        'lastLatencyMs',
        'recentLatenciesMs',
      ],
    });
    if (
      !provider ||
      !isIntInRange(provider.requestCount, 0, MAX_REQUEST_COUNT) ||
      !isIntInRange(provider.totalLatencyMs, 0, MAX_TOTAL_LATENCY_MS) ||
      !isIntInRange(provider.maxLatencyMs, 0, MAX_AGENT_RUN_TELEMETRY_MS) ||
      (provider.lastLatencyMs !== null &&
        !isIntInRange(provider.lastLatencyMs, 0, MAX_AGENT_RUN_TELEMETRY_MS)) ||
      (provider.requestCount === 0) !== (provider.lastLatencyMs === null)
    )
      return null;
    const samples = readDenseDataArray(
      provider.recentLatenciesMs,
      MAX_AGENT_RUN_TELEMETRY_LATENCY_SAMPLES,
    );
    if (
      !samples ||
      samples.length > provider.requestCount ||
      !samples.every((sample) =>
        isIntInRange(sample, 0, provider.maxLatencyMs as number),
      )
    )
      return null;
    const usage = (candidate: unknown, capMax: number, capMin: number) => {
      const parsed = readExactDataRecord(candidate, { required: ['used', 'cap'] });
      if (
        !parsed ||
        !isIntInRange(parsed.cap, capMin, capMax) ||
        !isIntInRange(parsed.used, 0, capMax)
      )
        return null;
      return frozenUsage(parsed.used as number, parsed.cap as number);
    };
    const turns = usage(record.turns, MAX_AGENT_TURNS, 1);
    const mutationAuthority = usage(record.mutationAuthority, MAX_AGENT_MUTATIONS, 0);
    const visualObservations = usage(
      record.visualObservations,
      MAX_AGENT_VISUAL_OBSERVATIONS,
      0,
    );
    if (
      !turns ||
      !mutationAuthority ||
      !visualObservations ||
      !isIntInRange(record.provenMutations, 0, MAX_AGENT_MUTATIONS) ||
      record.provenMutations > mutationAuthority.used
    )
      return null;
    return Object.freeze({
      version: AGENT_RUN_TELEMETRY_SUMMARY_VERSION,
      elapsedMs: record.elapsedMs,
      provider: Object.freeze({
        requestCount: provider.requestCount,
        totalLatencyMs: provider.totalLatencyMs,
        maxLatencyMs: provider.maxLatencyMs,
        lastLatencyMs: provider.lastLatencyMs as number | null,
        recentLatenciesMs: Object.freeze(samples.slice()) as readonly number[],
      }),
      turns,
      mutationAuthority,
      provenMutations: record.provenMutations,
      visualObservations,
    });
  } catch {
    return null;
  }
}
