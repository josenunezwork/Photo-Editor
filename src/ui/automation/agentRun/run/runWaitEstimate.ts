import type { AgentRunProviderLatencyV1 } from '@/lib/automation/agent/run/agentRunTelemetry';

/**
 * AX12 — a measured wait estimate for the provider request in flight.
 *
 * Pure: no React, no DOM, no clock, no I/O. Every number here is a
 * millisecond duration measured on this device during this session — the
 * telemetry recorder's own latency tail — and nothing else. The app has no
 * knowledge of provider-side progress, so this module never produces a
 * countdown, a percentage, or a completion prediction; it answers only "how
 * long have this session's earlier turns taken, and how long has this one
 * taken so far".
 *
 * `typicalMs` is the **median** of the recent-latency tail, not the mean: the
 * tail holds at most 16 samples, and one 40-second outlier through a mean
 * would reshape the sentence for the rest of the session, while the median
 * keeps "usually" meaning what a person reads it to mean.
 *
 * Lives under `agentRun/run/` on purpose — `vite.config.ts` routes this
 * directory into the on-demand Agent Run chunk, and a helper parked anywhere
 * else would be pulled into the precached entry weight instead.
 */
export interface AgentRunWaitEstimateV1 {
  /**
   * `no-samples`: first provider turn of the session — there is nothing to
   * compare against, and the surface renders only the elapsed figure.
   * `longer-than-typical` changes only the sentence, never a control and
   * never the run.
   */
  readonly kind: 'no-samples' | 'typical' | 'longer-than-typical';
  /** Median of this session's settled request latencies; null iff no samples. */
  readonly typicalMs: number | null;
  /** How many settled requests the median summarises (at most 16). */
  readonly sampleCount: number;
  /** How long the current request has been in flight, on this device. */
  readonly inFlightMs: number;
}

/**
 * The in-flight duration past which the sentence changes. Doubling the median
 * is deliberately conservative: a 16-sample tail from one session is a small
 * record, and anything under twice its median is ordinary spread rather than
 * news, so the sentence does not flap on normal variance. Crossing it changes
 * one sentence and nothing else.
 */
const LONGER_THAN_TYPICAL_FACTOR = 2;

function median(sorted: readonly number[]): number {
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[middle]
    : Math.round((sorted[middle - 1] + sorted[middle]) / 2);
}

/**
 * The estimate for one telemetry snapshot, or `null` when no provider request
 * is in flight. A `null` from here renders nothing.
 */
export function agentRunWaitEstimateV1(
  latency: AgentRunProviderLatencyV1,
  inFlightMs: number | null,
): AgentRunWaitEstimateV1 | null {
  if (inFlightMs === null) return null;
  const samples = latency.recentLatenciesMs.filter(
    (sample) => Number.isFinite(sample) && sample >= 0,
  );
  if (samples.length === 0) {
    return Object.freeze({
      kind: 'no-samples' as const,
      typicalMs: null,
      sampleCount: 0,
      inFlightMs,
    });
  }
  const typicalMs = median([...samples].sort((a, b) => a - b));
  return Object.freeze({
    kind:
      inFlightMs > typicalMs * LONGER_THAN_TYPICAL_FACTOR
        ? ('longer-than-typical' as const)
        : ('typical' as const),
    typicalMs,
    sampleCount: samples.length,
    inFlightMs,
  });
}
