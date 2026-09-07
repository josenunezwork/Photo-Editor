import { describe, expect, it } from 'vitest';
import { creativeAssignmentGraphFixtureV1, creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1, creativeAssignmentReleaseProfileV1,
  type CreativeAssignmentReleaseProfileV1 } from '@/lib/automation/agent/creativePartner/capabilityRelease';
import { applyCreativePartnerProtectionV1, creativePartnerDeclaredNativeStrategyV1, creativePartnerNativeStrategyV1, creativePartnerProfileAdmitsProtectionV1,
  creativePartnerProtectionAdmittedV1, creativePartnerProtectionProfileV1, creativePartnerRegionBindingLimitV1 } from './regionProtection';

const PROTECTION = { regionId: 'region-1', referenceBranchId: 'kept-branch', referenceFrameId: 'anchor-frame', referenceGraphDigest: 'b'.repeat(64) };
const profile = (overrides: Partial<CreativeAssignmentReleaseProfileV1>): CreativeAssignmentReleaseProfileV1 =>
  ({ ...creativeAssignmentReleaseProfileV1('masked-pointwise-v1'), ...overrides });

describe('protection admission follows the capability-release registry', () => {
  it('refuses a row that the host does not offer or that names no qualified size', () => {
    expect(creativePartnerProfileAdmitsProtectionV1(profile({ hostEnabled: false, resourceQualifiedPixels: 3_000_000,
      admission: 'native-and-resource-qualified' }))).toBe(false);
    expect(creativePartnerProfileAdmitsProtectionV1(profile({ hostEnabled: true, resourceQualifiedPixels: null,
      admission: 'pending-native-and-resource-qualification' }))).toBe(false);
    expect(creativePartnerProfileAdmitsProtectionV1(profile({ hostEnabled: true, resourceQualifiedPixels: null,
      admission: 'pending-resource-qualification' }))).toBe(false);
    expect(creativePartnerProfileAdmitsProtectionV1(profile({ hostEnabled: true, resourceQualifiedPixels: 3_000_000,
      admission: 'native-and-resource-qualified', maximumProtectedAppearances: 0 }))).toBe(false);
  });

  it('admits only a host-enabled, qualified row that allows a protected appearance', () => {
    expect(creativePartnerProfileAdmitsProtectionV1(profile({ hostEnabled: true, resourceQualifiedPixels: 3_000_000,
      admission: 'native-and-resource-qualified', maximumProtectedAppearances: 1 }))).toBe(true);
    // The pre-existing W1 release carries no separate resource qualification.
    expect(creativePartnerProfileAdmitsProtectionV1(profile({ hostEnabled: true, resourceQualifiedPixels: null,
      admission: 'existing-bounded-release', maximumProtectedAppearances: 1 }))).toBe(true);
  });

  it('derives the held profile, the native strategy and the region bound from the real registry', () => {
    const rows = Object.values(CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1);
    const expected = rows.find(creativePartnerProfileAdmitsProtectionV1) ?? null;
    expect(creativePartnerProtectionProfileV1()).toBe(expected);
    expect(creativePartnerProtectionAdmittedV1()).toBe(expected !== null);
    // Only the masked backdrop strategy can compile and prove a frozen reference.
    expect(creativePartnerNativeStrategyV1()).toBe('masked-adjustment-v1');
    expect(expected === null || expected.strategy === 'masked-adjustment-v1').toBe(true);
    const bound = rows.filter(row => row.hostEnabled && (row.admission === 'existing-bounded-release' || row.resourceQualifiedPixels !== null))
      .reduce((limit, row) => Math.max(limit, row.maximumRegionBindings), 0);
    expect(creativePartnerRegionBindingLimitV1()).toBe(bound);
    expect(creativePartnerRegionBindingLimitV1()).toBeGreaterThanOrEqual(1);
  });

  /**
   * R90. Every host-enabled, qualified row names the one surviving strategy, and the host reads it
   * from here rather than restating it. The two answers this must never give are a strategy nobody
   * declared and a strategy only some rows declared: the adapter builds one native shape for the
   * session, so a build that cannot name exactly one shape has to refuse rather than pick.
   */
  it('names the one strategy every qualified row declares, and refuses when there is not exactly one', () => {
    const rows = Object.values(CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1);
    const qualified = rows.filter(row => row.hostEnabled && (row.admission === 'existing-bounded-release' || row.resourceQualifiedPixels !== null));
    expect(qualified.length).toBeGreaterThan(0);
    expect(new Set(qualified.map(row => row.strategy))).toEqual(new Set(['masked-adjustment-v1']));
    // The registry is frozen, so the disagreement and empty answers are exercised on the same
    // derivation through its rows-in parameter, against rows built from the real row shape.
    expect(creativePartnerDeclaredNativeStrategyV1(rows)).toBe(creativePartnerNativeStrategyV1());
    expect(creativePartnerDeclaredNativeStrategyV1([])).toBeNull();
    expect(creativePartnerDeclaredNativeStrategyV1([profile({ hostEnabled: false })])).toBeNull();
    expect(creativePartnerDeclaredNativeStrategyV1([profile({}),
      profile({ strategy: 'raster-carrier-v1' as unknown as CreativeAssignmentReleaseProfileV1['strategy'] })])).toBeNull();
  });
});

describe('applying the ongoing protected appearance to a later graph', () => {
  it('leaves a graph untouched when nothing is protected', () => {
    const graph = creativeAssignmentGraphFixtureV1();
    expect(applyCreativePartnerProtectionV1({ graph, protection: null })).toEqual({ code: 'composed', graph });
  });

  it('composes the protection beside the reviewed area it names', () => {
    const graph = creativeAssignmentGraphFixtureV1();
    const result = applyCreativePartnerProtectionV1({ graph, protection: PROTECTION });
    expect(result.code).toBe('composed');
    if (result.code !== 'composed') throw new Error('unreachable');
    expect(result.graph.protection).toEqual(PROTECTION);
    // The area's own treatment survives: protection reuses its binding, it does not replace it.
    expect(result.graph.regions.map(region => region.regionId)).toEqual(graph.regions.map(region => region.regionId));
    expect(result.graph.operations).toEqual(graph.operations);
  });

  it('blocks instead of silently dropping a protection whose area is gone', () => {
    const graph = { ...creativeAssignmentGraphFixtureV1(), operations: [], regions: [] };
    expect(applyCreativePartnerProtectionV1({ graph, protection: PROTECTION })).toEqual({ code: 'blocked', reason: 'reference-missing' });
  });

  it('blocks a composition the canonical graph refuses', () => {
    const base = creativeAssignmentGraphFixtureV1();
    // A second area explicitly marked protect-inside cannot coexist with a protection
    // that names a different area; the graph grammar refuses it outright.
    const other = { ...creativeAssignmentRegionFixtureV1(), regionId: 'region-2', acceptanceId: 'acceptance-2', polarity: 'protect-inside' as const };
    const graph = { ...base, regions: [...base.regions, other] };
    expect(applyCreativePartnerProtectionV1({ graph, protection: PROTECTION })).toEqual({ code: 'blocked', reason: 'graph-conflict' });
  });
});
