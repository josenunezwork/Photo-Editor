import { describe, expect, it } from 'vitest';

import type { AgentRunProviderLatencyV1 } from '@/lib/automation/agent/run/agentRunTelemetry';

import { agentRunWaitEstimateV1 } from './runWaitEstimate';

function latency(recentLatenciesMs: readonly number[]): AgentRunProviderLatencyV1 {
  return {
    requestCount: recentLatenciesMs.length,
    totalLatencyMs: recentLatenciesMs.reduce((sum, ms) => sum + ms, 0),
    maxLatencyMs: recentLatenciesMs.reduce((max, ms) => Math.max(max, ms), 0),
    lastLatencyMs: recentLatenciesMs[recentLatenciesMs.length - 1] ?? null,
    recentLatenciesMs,
  };
}

describe('agentRunWaitEstimateV1', () => {
  it('is null when no request is in flight — there is nothing to estimate', () => {
    expect(agentRunWaitEstimateV1(latency([800, 900]), null)).toBeNull();
  });

  it('invents no number on a first turn: no samples means no typical figure', () => {
    const estimate = agentRunWaitEstimateV1(latency([]), 3_000);
    expect(estimate).toEqual({
      kind: 'no-samples',
      typicalMs: null,
      sampleCount: 0,
      inFlightMs: 3_000,
    });
  });

  it('reports the median of this session’s samples as typical', () => {
    expect(agentRunWaitEstimateV1(latency([900, 300, 600]), 100)?.typicalMs).toBe(
      600,
    );
    // Even count: the mean of the two middle samples, rounded.
    expect(
      agentRunWaitEstimateV1(latency([400, 200, 800, 601]), 100)?.typicalMs,
    ).toBe(501);
  });

  it('keeps one huge outlier from reshaping the sentence — a median, never a mean', () => {
    // The mean of these four is over ten seconds; the honest "usually" is not.
    const estimate = agentRunWaitEstimateV1(latency([800, 900, 850, 40_000]), 500);
    expect(estimate?.typicalMs).toBeGreaterThanOrEqual(800);
    expect(estimate?.typicalMs).toBeLessThanOrEqual(900);
  });

  it('changes only the sentence kind when the wait passes twice the typical figure', () => {
    const tail = latency([1_000, 1_000, 1_000]);
    expect(agentRunWaitEstimateV1(tail, 1_900)?.kind).toBe('typical');
    expect(agentRunWaitEstimateV1(tail, 2_000)?.kind).toBe('typical');
    expect(agentRunWaitEstimateV1(tail, 2_001)?.kind).toBe('longer-than-typical');
  });

  it('carries the sample count and in-flight figure it was given', () => {
    const estimate = agentRunWaitEstimateV1(latency([500, 700]), 650);
    expect(estimate?.sampleCount).toBe(2);
    expect(estimate?.inFlightMs).toBe(650);
    expect(Object.isFrozen(estimate)).toBe(true);
  });

  it('ignores non-finite or negative samples rather than folding them into the median', () => {
    const estimate = agentRunWaitEstimateV1(
      latency([Number.NaN, -5, 700] as number[]),
      100,
    );
    expect(estimate?.typicalMs).toBe(700);
    expect(estimate?.sampleCount).toBe(1);
  });
});
