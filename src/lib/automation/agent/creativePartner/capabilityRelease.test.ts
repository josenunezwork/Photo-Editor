import { describe, expect, it } from 'vitest';
import { creativeAssignmentGraphFixtureV1, creativeAssignmentSourceFixtureV1 } from './assignmentFixtures';
import { CREATIVE_STREAMED_SOURCE_PIXELS_V1, creativePreservationAllocationBudgetV1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1, CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1, creativeAssignmentGraphSupportV1, creativeAssignmentOperationSupportV1, creativeAssignmentReleaseProfileV1, creativeAssignmentStreamedTierAdmitsV1 } from './capabilityRelease';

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
  });

  /**
   * S1's declared streamed row, not an inherited one. The profile's own resource qualification stays
   * 3 MP for every other tier, so each assertion below is what a receipt bought: the tier, the
   * ceiling, the maximum edge, the operation family and the whole-photo scope.
   */
  it('declares the measured S1 tier without advertising it while a host gate still refuses it', () => {
    const current = input(), graph = { ...current.graph, operations: [], regions: [] };
    const streamed = creativeAssignmentReleaseProfileV1('whole-photo-seven-v1').streamedTierQualification!;
    expect(streamed).toMatchObject({ sourceTiers: ['S1'], precisionModes: ['rgba16f', 'rgba8'], qualifiedPixels: 24_000_000, maximumDimension: 6000 });
    expect(streamed.operations).toEqual(['exposure', 'brightness-contrast', 'temperature', 'vibrance']);
    expect(streamed.observedOn).toContain('ANGLE');
    // Measured, not live. While a gate outside the streamed path refuses the tier the registry says so
    // and a 12 MP source stays guided, because that is what the runtime actually does; a registry that
    // promises what the runtime refuses is worse than one that promises less.
    expect(streamed.hostAdmitted).toBe(false);
    expect(streamed.blockedBy.length).toBeGreaterThan(0);
    const s1 = { ...current.source, sourceTier: 'S1' as const, width: streamed.maximumDimension, height: streamed.qualifiedPixels / streamed.maximumDimension };
    expect(creativeAssignmentGraphSupportV1({ graph, source: s1 }).support).toBe('guided');
    expect(creativeAssignmentStreamedTierAdmitsV1(streamed, s1, { kind: 'whole-photo' })).toBe(false);
    expect(creativeAssignmentReleaseProfileV1('w1-local-v1').streamedTierQualification).toBeNull();
    expect(creativeAssignmentReleaseProfileV1('masked-pointwise-v1').streamedTierQualification).toBeNull();
  });

  /**
   * The registry and the budget are separate modules, so a tier could be advertised that the budget
   * would refuse. This is the fence that makes that impossible: the declared tier must be exactly the
   * streamed cap, admitted at the declared maximum edge on both backends, and no path that retains a
   * frame may be admitted at it. Raising one number without the other fails here.
   */
  it('never declares a tier the streamed budget would refuse, or one any retaining path shares', () => {
    const streamed = creativeAssignmentReleaseProfileV1('whole-photo-seven-v1').streamedTierQualification!;
    const height = streamed.qualifiedPixels / streamed.maximumDimension;
    expect(Number.isSafeInteger(height)).toBe(true);
    expect(streamed.qualifiedPixels).toBe(CREATIVE_STREAMED_SOURCE_PIXELS_V1);
    for (const storage of ['rgba16f-float32', 'rgba8'] as const) {
      expect(creativePreservationAllocationBudgetV1(streamed.maximumDimension, height, storage, 32 * 1024 * 1024, 'whole-photo-stream').allowed).toBe(true);
      for (const path of ['region-registry-proof', 'region-carrier-proof', 'masked-stage-proof', 'frozen-protection',
        'single-frame-capture', 'bounded-sample-capture', 'conservative-default'] as const) {
        expect(creativePreservationAllocationBudgetV1(streamed.maximumDimension, height, storage, 0, path).allowed).toBe(false);
      }
    }
  });

  it('admits an unblocked streamed tier only within its own declared envelope', () => {
    const current = input();
    const declared = creativeAssignmentReleaseProfileV1('whole-photo-seven-v1').streamedTierQualification!;
    const live = { ...declared, hostAdmitted: true };
    const s1 = { ...current.source, sourceTier: 'S1' as const, width: declared.maximumDimension, height: declared.qualifiedPixels / declared.maximumDimension };
    expect(creativeAssignmentStreamedTierAdmitsV1(live, s1, { kind: 'whole-photo' })).toBe(true);
    // Exactly at the ceiling; one pixel of area, or one pixel of edge, is outside the envelope.
    expect(creativeAssignmentStreamedTierAdmitsV1(live, { ...s1, height: s1.height + 1 }, { kind: 'whole-photo' })).toBe(false);
    expect(creativeAssignmentStreamedTierAdmitsV1(live, { ...s1, width: s1.width + 1, height: 1 }, { kind: 'whole-photo' })).toBe(false);
    // Whole-photo only, S1 only, and never while the host gate is closed.
    expect(creativeAssignmentStreamedTierAdmitsV1(live, s1, { kind: 'region', regionId: 'region-1' })).toBe(false);
    for (const sourceTier of ['S0', 'S2', 'S3'] as const) {
      expect(creativeAssignmentStreamedTierAdmitsV1(live, { ...s1, sourceTier }, { kind: 'whole-photo' })).toBe(false);
    }
    expect(creativeAssignmentStreamedTierAdmitsV1(declared, s1, { kind: 'whole-photo' })).toBe(false);
    expect(creativeAssignmentStreamedTierAdmitsV1(null, s1, { kind: 'whole-photo' })).toBe(false);
    // The tier carries only the pointwise family; the spatial three keep their unchanged 3 MP
    // qualification and are still executable there, so this narrows S1 rather than removing anything.
    for (const kind of ['clarity', 'gaussian-blur', 'sharpen']) expect(live.operations).not.toContain(kind);
    for (const operation of [{ kind: 'clarity' as const, amountPermille: 100, radiusPixels: 8 },
      { kind: 'sharpen' as const, stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 0 }]) {
      expect(creativeAssignmentOperationSupportV1({ ...current, graph: { ...current.graph, operations: [], regions: [] }, operation,
        source: { ...current.source, sourceTier: 'S2', width: 2000, height: 1500 } })).toBe('executable');
    }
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
