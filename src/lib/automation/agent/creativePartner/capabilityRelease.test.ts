import { describe, expect, it } from 'vitest';
import { creativeAssignmentGraphFixtureV1, creativeAssignmentSourceFixtureV1 } from './assignmentFixtures';
import { CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1, CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1, creativeAssignmentGraphSupportV1, creativeAssignmentOperationSupportV1, creativeAssignmentReleaseProfileV1 } from './capabilityRelease';

describe('W1 capability release', () => {
  const input = () => ({ operation: { kind: 'temperature' as const, temperaturePermille: 180, tintPermille: 0 }, source: creativeAssignmentSourceFixtureV1(), graph: creativeAssignmentGraphFixtureV1(), scope: { kind: 'whole-photo' as const } });
  it('declares two compiled operations and independent native proof', () => {
    expect(CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1.operations).toEqual(['exposure', 'temperature']);
    expect(CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1.nativeProofRequired).toBe(true);
    expect(creativeAssignmentOperationSupportV1(input())).toBe('executable');
  });
  it('does not promote source-tier metadata, scale, tint, or schema-only operations', () => {
    const current = input();
    expect(creativeAssignmentOperationSupportV1({ ...current, source: { ...current.source, sourceTier: 'S2' } })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...current, source: { ...current.source, width: 4000, height: 3000 } })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...current, operation: { ...current.operation, tintPermille: 20 } })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...current, operation: { kind: 'clarity', amountPermille: 100, radiusPixels: 4 } })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...current, operation: { ...current.operation, temperaturePermille: 9000 } })).toBe('unsupported');
  });
  it('requires the exact accepted area identity', () => {
    expect(creativeAssignmentOperationSupportV1({ ...input(), scope: { kind: 'region', regionId: 'region-1' } })).toBe('executable');
    expect(creativeAssignmentOperationSupportV1({ ...input(), scope: { kind: 'region', regionId: 'other' } })).toBe('needs-target');
  });
  it('keeps native fixture evidence separate from resource qualification and runtime authority', () => {
    const whole = creativeAssignmentReleaseProfileV1('whole-photo-seven-v1'), masked = creativeAssignmentReleaseProfileV1('masked-pointwise-v1');
    expect(whole.wholePhotoOperations).toHaveLength(7); expect(whole.nativeEvidence).toMatchObject({ width: 2000, height: 1500, boundary: 'factory', caseCount: 6 });
    expect(whole.resourceQualifiedPixels).toBe(3_000_000); expect(whole.hostEnabled).toBe(true);
    expect(masked.nativeEvidence).toMatchObject({ boundary: 'compositor-core', caseCount: 24 });
    expect(masked.maximumRegionBindings).toBe(3); expect(masked.maximumProtectedAppearances).toBe(1);
    expect(masked.admission).toBe('pending-native-and-resource-qualification'); expect(masked.resourceQualifiedPixels).toBeNull();
    expect(creativeAssignmentOperationSupportV1({ ...input(), profileId: 'whole-photo-seven-v1' })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...input(), profileId: 'masked-pointwise-v1' })).toBe('guided');
    expect(Object.isFrozen(CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1)).toBe(true); expect(Object.isFrozen(masked.nativeEvidence)).toBe(true);
  });
  it('automatically admits qualified whole-photo sources while retaining native proof and scale limits', () => {
    const current = input(), graph = { ...current.graph, operations: [], regions: [] };
    for (const sourceTier of ['S0', 'S2', 'S3'] as const) {
      const source = { ...current.source, sourceTier, width: 2000, height: 1500 };
      expect(creativeAssignmentGraphSupportV1({ graph, source })).toMatchObject({ support: 'executable', profileId: 'whole-photo-seven-v1', nativeProofRequired: true });
      expect(creativeAssignmentOperationSupportV1({ ...current, source, graph, operation: { kind: 'clarity', amountPermille: 100, radiusPixels: 8 } })).toBe('executable');
      expect(creativeAssignmentGraphSupportV1({ graph, source: { ...source, width: 2001 } }).support).toBe('guided');
    }
    expect(creativeAssignmentGraphSupportV1({ graph, source: { ...current.source, sourceTier: 'S1' } }).support).toBe('guided');
  });
  it('checks the complete inherited graph rather than only the operation being changed', () => {
    const current = input();
    expect(creativeAssignmentGraphSupportV1(current)).toMatchObject({ support: 'executable', nativeProofRequired: true });
    const graph = { ...current.graph, operations: [...current.graph.operations.slice(0, 2),
      { kind: 'sharpen' as const, stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 0, instanceId: 'spatial', scope: { kind: 'whole-photo' as const } }, ...current.graph.operations.slice(2)] };
    expect(creativeAssignmentGraphSupportV1({ ...current, graph })).toMatchObject({ support: 'guided', nativeProofRequired: true });
    expect(creativeAssignmentGraphSupportV1({ ...current, graph: { ...current.graph, sourceDigest: 'malformed' } })).toMatchObject({ support: 'unsupported' });
    expect(creativeAssignmentGraphSupportV1({ ...current, profileId: 'masked-pointwise-v1' })).toMatchObject({ support: 'guided' });
  });
});
