import { describe, expect, it } from 'vitest';
import { creativeAssignmentGraphFixtureV1, creativeAssignmentSourceFixtureV1 } from './assignmentFixtures';
import { CREATIVE_STREAMED_SOURCE_PIXELS_V1, creativePreservationAllocationBudgetV1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';
import { CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1, creativeAssignmentGraphSupportV1, creativeAssignmentOperationSupportV1, creativeAssignmentReleaseProfileV1, creativeAssignmentStreamedTierAdmitsV1 } from './capabilityRelease';

describe('W1 capability release', () => {
  it('qualifies S4 only on the whole-photo row and keeps native evidence independent', () => {
    const source = { ...creativeAssignmentSourceFixtureV1(), sourceTier: 'S4' as const, width: 2000, height: 1500 };
    const graph = { ...creativeAssignmentGraphFixtureV1(), regions: [], operations: [] };
    expect(creativeAssignmentGraphSupportV1({ graph, source })).toMatchObject({ support: 'executable', nativeProofRequired: true });
    expect(creativeAssignmentReleaseProfileV1('whole-photo-seven-v1').layeredEvidence).toMatchObject({
      boundary: 'factory', width: 2000, height: 1500, precisionModes: ['rgba16f', 'rgba8'], caseCount: 30,
    });
    expect(creativeAssignmentGraphSupportV1({ graph, source: { ...source, width: 2001 } }).support).toBe('guided');
    for (const profileId of ['w1-local-v1', 'masked-pointwise-v1'] as const) {
      expect(creativeAssignmentGraphSupportV1({ graph, source, profileId }).support).toBe('guided');
    }
    expect(creativeAssignmentGraphSupportV1({ source, graph: creativeAssignmentGraphFixtureV1() }).support).toBe('guided');
  });
  const input = () => ({ operation: { kind: 'temperature' as const, temperaturePermille: 180, tintPermille: 0 }, source: creativeAssignmentSourceFixtureV1(), graph: creativeAssignmentGraphFixtureV1(), scope: { kind: 'whole-photo' as const } });
  // R91 removed `CREATIVE_ASSIGNMENT_CAPABILITY_RELEASE_V1`, a standalone W1 descriptor no production
  // code read; the registry row `w1-local-v1` carries the same declaration and is the one the support
  // gate actually asks. What that descriptor asserted about the release is asserted on the row here.
  it('declares qualified compiled operations, one area and independent native proof on the W1 row', () => {
    const row = creativeAssignmentReleaseProfileV1('w1-local-v1');
    expect(row.wholePhotoOperations).toEqual(['exposure', 'temperature', 'film-grain', 'sepia', 'glow', 'invert', 'shadows-highlights', 'color-range', 'split-tone']);
    expect(row.localOperations).toEqual(['exposure', 'temperature', 'film-grain', 'sepia', 'glow', 'invert', 'shadows-highlights', 'color-range', 'split-tone']);
    expect(row.sourceTiers).toEqual(['S0']);
    expect(row.maximumPolicyPixels).toBe(3_000_000);
    expect(row.maximumRegionBindings).toBe(1);
    expect(row.maximumProtectedAppearances).toBe(0);
    expect(creativeAssignmentGraphSupportV1({ graph: creativeAssignmentGraphFixtureV1(), source: creativeAssignmentSourceFixtureV1(), profileId: 'w1-local-v1' }).nativeProofRequired).toBe(true);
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
  /**
   * The masked row is qualified, and every number below is what a receipt bought — never what the
   * strategy could in principle do. Its native algebra is `f0763c32`'s 24-case both-backend matrix;
   * its three retained regions are `9f8c8556`'s 2000x1500 both-backend matrix; its frozen protected
   * appearance is qualified at 3 MP on float by `2d8aee1d`/`f90e3f7c`'s per-path proof accounting
   * under the unchanged proof-byte ceiling; the product path it switches on is `9da023ba`. The
   * fail-closed direction still has teeth: `whole-photo-seven-v1` refuses the one-region fixture on
   * its own zero-region bound, `resourceQualifiedPixels` must stay a number for the row to execute,
   * and the policy ceiling and native fixture evidence are unchanged by the promotion.
   */
  it('keeps native fixture evidence separate from resource qualification and runtime authority', () => {
    const whole = creativeAssignmentReleaseProfileV1('whole-photo-seven-v1'), masked = creativeAssignmentReleaseProfileV1('masked-pointwise-v1');
    expect(whole.wholePhotoOperations).toHaveLength(16); expect(whole.nativeEvidence).toMatchObject({ width: 2000, height: 1500, boundary: 'factory', caseCount: 6 });
    expect(whole.resourceQualifiedPixels).toBe(3_000_000); expect(whole.hostEnabled).toBe(true);
    expect(masked.nativeEvidence).toMatchObject({ boundary: 'compositor-core', caseCount: 24 });
    expect(masked.maximumRegionBindings).toBe(3); expect(masked.maximumProtectedAppearances).toBe(1);
    expect(masked.admission).toBe('native-and-resource-qualified'); expect(masked.resourceQualifiedPixels).toBe(3_000_000);
    expect(masked.hostEnabled).toBe(true); expect(masked.maximumPolicyPixels).toBe(3_000_000);
    // No streamed tier on this row: a retained region or protection stays bounded at 3 MP.
    expect(masked.streamedTierQualification).toBeNull();
    expect(creativeAssignmentOperationSupportV1({ ...input(), profileId: 'whole-photo-seven-v1' })).toBe('guided');
    expect(creativeAssignmentOperationSupportV1({ ...input(), profileId: 'masked-pointwise-v1' })).toBe('executable');
    // One pixel past the declared ceiling is guided again, and an unqualified row still cannot execute.
    expect(creativeAssignmentOperationSupportV1({ ...input(), profileId: 'masked-pointwise-v1',
      source: { ...input().source, width: 2000, height: 1501 } })).toBe('guided');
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
  it('declares and advertises the measured S1 tier, with nothing left blocking it', () => {
    const current = input(), graph = { ...current.graph, operations: [], regions: [] };
    const streamed = creativeAssignmentReleaseProfileV1('whole-photo-seven-v1').streamedTierQualification!;
    expect(streamed).toMatchObject({ sourceTiers: ['S1'], precisionModes: ['rgba16f', 'rgba8'], qualifiedPixels: 24_000_000, maximumDimension: 6000 });
    expect(streamed.operations).toEqual(['exposure', 'brightness-contrast', 'temperature', 'vibrance']);
    expect(streamed.observedOn).toContain('ANGLE');
    // Live: every gate the registry used to name has landed and the tier was re-proved on the
    // unpatched tree before this moved. `blockedBy` and `hostAdmitted` must agree — a named blocker
    // with the tier advertised would be a registry promising what the runtime refuses.
    expect(streamed.hostAdmitted).toBe(true);
    expect(streamed.blockedBy).toEqual([]);
    const s1 = { ...current.source, sourceTier: 'S1' as const, width: streamed.maximumDimension, height: streamed.qualifiedPixels / streamed.maximumDimension };
    expect(creativeAssignmentGraphSupportV1({ graph, source: s1 })).toMatchObject({ support: 'executable', profileId: 'whole-photo-seven-v1', nativeProofRequired: true });
    expect(creativeAssignmentStreamedTierAdmitsV1(streamed, s1, { kind: 'whole-photo' })).toBe(true);
    // Advertised only inside the envelope: one pixel of area or of edge past it is guided again, and
    // the spatial three are never in the tier's family at any size above the unchanged 3 MP bound.
    expect(creativeAssignmentGraphSupportV1({ graph, source: { ...s1, height: s1.height + 1 } }).support).toBe('guided');
    expect(creativeAssignmentGraphSupportV1({ graph, source: { ...s1, width: s1.width + 1, height: 1000 } }).support).toBe('guided');
    for (const operation of [{ kind: 'shadows-highlights' as const, shadowsPermille: 350, highlightsPermille: -350 },
      { kind: 'clarity' as const, amountPermille: 100, radiusPixels: 8 },
      { kind: 'gaussian-blur' as const, stdDevMilliPixels: 1500 },
      { kind: 'sharpen' as const, stdDevMilliPixels: 750, scalePermille: 600, thresholdPermille: 0 }]) {
      expect(creativeAssignmentOperationSupportV1({ ...current, graph, source: s1, operation })).toBe('guided');
    }
    for (const kind of ['exposure', 'brightness-contrast', 'temperature', 'vibrance'] as const) {
      expect(creativeAssignmentOperationSupportV1({ ...current, graph, source: s1,
        operation: kind === 'exposure' ? { kind, exposureMilliEv: 250 }
          : kind === 'temperature' ? { kind, temperaturePermille: 180, tintPermille: 0 }
          : kind === 'vibrance' ? { kind, vibrancePermille: 100, saturationPermille: 0 }
          : { kind, brightnessPermille: 100, contrastPermille: 0 } })).toBe('executable');
    }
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
    const live = declared, blocked = { ...declared, hostAdmitted: false };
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
    // Setting the flag back refuses the tier everywhere, without touching any measured number.
    expect(creativeAssignmentStreamedTierAdmitsV1(blocked, s1, { kind: 'whole-photo' })).toBe(false);
    expect(creativeAssignmentStreamedTierAdmitsV1(null, s1, { kind: 'whole-photo' })).toBe(false);
    // The tier carries only the pointwise family; the spatial three keep their unchanged 3 MP
    // qualification and are still executable there, so this narrows S1 rather than removing anything.
    for (const kind of ['clarity', 'gaussian-blur', 'sharpen']) expect(live.operations).not.toContain(kind);
    for (const operation of [{ kind: 'shadows-highlights' as const, shadowsPermille: 350, highlightsPermille: -350 },
      { kind: 'clarity' as const, amountPermille: 100, radiusPixels: 8 },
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
    // The qualified masked row now carries the complete region graph (`9f8c8556`, `9da023ba`). Its
    // local vocabulary is still W1's two operations, so an inherited regional form outside them is
    // refused by the same preflight — the promotion widened the profile, not the region envelope.
    expect(creativeAssignmentGraphSupportV1({ ...current, profileId: 'masked-pointwise-v1' })).toMatchObject({ support: 'executable' });
    const regionalSpatial = { ...current.graph, operations: [...current.graph.operations,
      { kind: 'clarity' as const, amountPermille: 100, radiusPixels: 4, instanceId: 'regional-spatial', scope: { kind: 'region' as const, regionId: 'region-1' } }] };
    expect(creativeAssignmentGraphSupportV1({ ...current, graph: regionalSpatial, profileId: 'masked-pointwise-v1' })).toMatchObject({ support: 'guided' });
  });
});

it.each([[4032, 3024], [6000, 4000], [8064, 6048]])('admits local native finishing on %ix%i without lending its policy to a model', (width, height) => {
  const source = { ...creativeAssignmentSourceFixtureV1(), sourceTier: 'S1' as const, width, height };
  const graph = { ...creativeAssignmentGraphFixtureV1(), regions: [], protection: null, operations: [
    { instanceId: 'grain', scope: { kind: 'whole-photo' as const }, kind: 'film-grain' as const, grainPermille: 100 },
  ] };
  expect(creativeAssignmentGraphSupportV1({ source, graph, attemptOrigin: 'local' }).support).toBe('executable');
  expect(creativeAssignmentGraphSupportV1({ source, graph, attemptOrigin: 'model' }).support).toBe('guided');
  expect(creativeAssignmentGraphSupportV1({ source, graph }).support).toBe('guided');
});

it.each([
  { kind: 'sharpen' as const, stdDevMilliPixels: 900, scalePermille: 900, thresholdPermille: 0 },
  { kind: 'gaussian-blur' as const, stdDevMilliPixels: 3000 },
  { kind: 'clarity' as const, amountPermille: -240, radiusPixels: 12 },
  { kind: 'brightness-contrast' as const, brightnessPermille: 0, contrastPermille: 200 },
  { kind: 'vibrance' as const, vibrancePermille: 0, saturationPermille: -350 },
  { kind: 'temperature' as const, temperaturePermille: 300, tintPermille: -60 },
])('admits on-device spatial and tone operations inside an accepted region without widening model profiles: %j', value => {
  const base = creativeAssignmentGraphFixtureV1();
  const source = { ...creativeAssignmentSourceFixtureV1(), sourceTier: 'S1' as const, width: 4000, height: 3000 };
  const region = {
    ...base.regions[0]!,
    width: 4000,
    height: 3000,
    maskDigest: 'a8:4000x3000:12000000:1000:255000',
    source,
  };
  const graph = {
    ...base,
    regions: [region],
    protection: null,
    operations: [{ ...value, instanceId: 'regional-op', scope: { kind: 'region' as const, regionId: region.regionId } }],
  };
  expect(creativeAssignmentGraphSupportV1({ source, graph, attemptOrigin: 'local' }).support).toBe('executable');
  expect(creativeAssignmentGraphSupportV1({ source, graph, attemptOrigin: 'model' }).support).toBe('guided');
  expect(creativeAssignmentGraphSupportV1({ source, graph }).support).toBe('guided');
});
