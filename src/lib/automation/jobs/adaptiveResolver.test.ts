import { describe, expect, it } from 'vitest';
import { resolveAdaptiveGoalEnvelope } from './adaptiveResolver';

const envelope = {
  version: 'adaptive-goal-envelope-v1', profileId: 'project-l', goalDigest: 'a'.repeat(64),
  operations: [{ operation: 'set-layer-opacity', parameterBounds: [{ key: 'opacityBps', min: 1000, max: 9000, unit: 'basis-points' }] }],
  requiredPostconditions: [{ metric: 'opacity-basis-points', comparator: 'gte', value: 1000, tolerance: 0 }],
  measurement: { scope: 'active-layer', metrics: ['opacity-basis-points'], maxSamples: 1 }, maxTargets: 2, maxMutationsPerTarget: 1,
} as const;

describe('adaptive local resolver', () => {
  it('is deterministic and stays inside reviewed closed ranges', async () => {
    const first = await resolveAdaptiveGoalEnvelope(envelope, { 'opacity-basis-points': 6_000 });
    const second = await resolveAdaptiveGoalEnvelope(envelope, { 'opacity-basis-points': 6_000 });
    expect(first.digest).toBe(second.digest);
    expect(first.operations[0]?.params.opacityBps).toBeGreaterThanOrEqual(1_000);
    expect(first.operations[0]?.params.opacityBps).toBeLessThanOrEqual(9_000);
  });

  it('does not accept missing measurements or raw-goal envelope keys', async () => {
    await expect(resolveAdaptiveGoalEnvelope(envelope, {})).rejects.toThrow(/measurement/i);
    await expect(resolveAdaptiveGoalEnvelope({ ...envelope, rawGoal: 'do not persist' }, { 'opacity-basis-points': 1 })).rejects.toThrow(/invalid/i);
  });

  it('chooses a deterministic in-bounds opacity mutation when the mapping lands on the measured value', async () => {
    const centered = { ...envelope, operations: [{ operation: 'set-layer-opacity' as const, parameterBounds: [{ key: 'opacityBps', min: 1, max: 9_999, unit: 'basis-points' as const }] }] };
    const result = await resolveAdaptiveGoalEnvelope(centered, { 'opacity-basis-points': 5_000 });
    expect(result.operations[0]?.params.opacityBps).toBe(5_001);
  });
});
