import { describe, expect, it } from 'vitest';

import {
  inspectAgentImageV1,
  type AgentImageInspectionMetric,
} from '@/lib/automation/agent/agentImageInspection';

import {
  AGENT_BENCHMARK_FIXTURE_MAX_HEIGHT,
  AGENT_BENCHMARK_FIXTURE_MAX_WIDTH,
  AGENT_BENCHMARK_FIXTURES_V1,
  agentBenchmarkFixtureById,
  agentBenchmarkFixtureDigestV1,
  renderAgentBenchmarkFixtureV1,
} from './benchmarkFixtures';

const PIXEL_METRICS: readonly AgentImageInspectionMetric[] = Object.freeze([
  'luminance-percentiles',
  'channel-means',
  'clipping',
  'contrast',
  'noise',
  'edge-sharpness',
  'alpha-coverage',
  'luminance-histogram',
  'zone-stats',
  'white-balance',
  'saturation',
]);

function expectMetricBasisPoints(value: unknown): void {
  expect(value).toBeTypeOf('object');
  expect(value).not.toBeNull();
  for (const scalar of Object.values(value as Readonly<Record<string, unknown>>)) {
    expect(scalar).toBeTypeOf('number');
    expect(Number.isSafeInteger(scalar)).toBe(true);
    expect(scalar).toBeGreaterThanOrEqual(0);
    expect(scalar).toBeLessThanOrEqual(10_000);
  }
}

describe('agent benchmark fixtures', () => {
  it('renders every bounded fixture as exact RGBA8 bytes', () => {
    expect(AGENT_BENCHMARK_FIXTURES_V1).toHaveLength(12);
    for (const spec of AGENT_BENCHMARK_FIXTURES_V1) {
      const pixels = renderAgentBenchmarkFixtureV1(spec);
      expect(spec.width).toBeLessThanOrEqual(AGENT_BENCHMARK_FIXTURE_MAX_WIDTH);
      expect(spec.height).toBeLessThanOrEqual(AGENT_BENCHMARK_FIXTURE_MAX_HEIGHT);
      expect(pixels.data).toBeInstanceOf(Uint8Array);
      expect(pixels.data).not.toBeInstanceOf(Uint8ClampedArray);
      expect(pixels.data.byteLength).toBe(spec.width * spec.height * 4);
      expect(agentBenchmarkFixtureById(spec.id)).toBe(spec);
    }
  });

  it('is byte-identical and digest-identical across independent renders', async () => {
    for (const spec of AGENT_BENCHMARK_FIXTURES_V1) {
      const first = renderAgentBenchmarkFixtureV1(spec);
      const second = renderAgentBenchmarkFixtureV1({ ...spec });
      expect(second.data).toEqual(first.data);
      await expect(agentBenchmarkFixtureDigestV1(second)).resolves.toBe(
        await agentBenchmarkFixtureDigestV1(first),
      );
    }
  });

  it('feeds every pixel-derived inspection metric with bounded values', async () => {
    for (const spec of AGENT_BENCHMARK_FIXTURES_V1) {
      const inspection = await inspectAgentImageV1(
        { scope: 'document', metrics: PIXEL_METRICS },
        renderAgentBenchmarkFixtureV1(spec),
      );
      expect(inspection, spec.id).not.toBeNull();
      expect(inspection?.sampleCount).toBeGreaterThan(0);
      for (const metric of PIXEL_METRICS) {
        expectMetricBasisPoints(inspection?.metrics[metric]);
      }
    }
  });

  it('changes the digest when one fixture byte changes', async () => {
    const source = renderAgentBenchmarkFixtureV1(agentBenchmarkFixtureById('flat-mid-gray'));
    const changed = { ...source, data: source.data.slice() };
    changed.data[0] = (changed.data[0] ?? 0) + 1;
    await expect(agentBenchmarkFixtureDigestV1(changed)).resolves.not.toBe(
      await agentBenchmarkFixtureDigestV1(source),
    );
  });

  it('rejects out-of-contract dimensions and seeds', () => {
    expect(() => renderAgentBenchmarkFixtureV1({
      ...agentBenchmarkFixtureById('flat-mid-gray'),
      width: AGENT_BENCHMARK_FIXTURE_MAX_WIDTH + 1,
    })).toThrow(RangeError);
    expect(() => renderAgentBenchmarkFixtureV1({
      ...agentBenchmarkFixtureById('flat-mid-gray'),
      seed: -1,
    })).toThrow(RangeError);
  });
});
