import type { CreativeAssignmentGraphV1, CreativeAssignmentProtectionV1, CreativeAssignmentRefusalV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { parseCreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentNativeStrategyV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import { CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1, type CreativeAssignmentReleaseProfileV1 } from '@/lib/automation/agent/creativePartner/capabilityRelease';

/**
 * “Protect this area” is an ongoing constraint, not the complement of the last
 * correction (CP0 §3, ADR 0082). These helpers are the only place that decides
 * whether the running build may hold one, and they read that decision from the
 * capability-release registry rather than from a local flag: the registry is the
 * single source of truth for what is actually qualified, so promoting a profile
 * that admits a protected appearance is the one switch that puts protection on
 * the product path, and nothing here can make an unqualified profile admitted.
 */
export type CreativePartnerProtectionBlockV1 =
  /** The protected area is no longer one of the graph's reviewed regions. */
  | 'reference-missing'
  /** The composed graph is outside the canonical envelope (polarity, count, ordering). */
  | 'graph-conflict';

export const CREATIVE_PARTNER_PROTECTION_BLOCK_REFUSAL_V1: Readonly<Record<CreativePartnerProtectionBlockV1, CreativeAssignmentRefusalV1>> = Object.freeze({
  'reference-missing': 'stale-region',
  'graph-conflict': 'unsupported',
});

/**
 * A row may hold a protected appearance only when the host actually offers it and it
 * names a qualified pixel count. `admission: 'existing-bounded-release'` is the
 * pre-existing W1 release, which carries no separate resource qualification; every
 * other row must state its own before it may be used.
 */
export function creativePartnerProfileAdmitsProtectionV1(profile: CreativeAssignmentReleaseProfileV1): boolean {
  return profile.hostEnabled && profile.maximumProtectedAppearances >= 1 && creativePartnerProfileIsQualifiedV1(profile);
}

function creativePartnerProfileIsQualifiedV1(profile: CreativeAssignmentReleaseProfileV1): boolean {
  return profile.hostEnabled && (profile.admission === 'existing-bounded-release' || profile.resourceQualifiedPixels !== null);
}

/** The first registry row that admits a protected appearance, or none. */
export function creativePartnerProtectionProfileV1(): CreativeAssignmentReleaseProfileV1 | null {
  return Object.values(CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1).find(creativePartnerProfileAdmitsProtectionV1) ?? null;
}

/** Whether this build may hold a frozen protected appearance at all. */
export function creativePartnerProtectionAdmittedV1(): boolean {
  return creativePartnerProtectionProfileV1() !== null;
}

/**
 * The native strategy the private Canvas host must construct its candidate adapter
 * with, read off the registry instead of a second, drifting constant.
 *
 * The host builds one native shape for the whole session, so it can only ask this
 * question once and every host-enabled, qualified row has to give the same answer.
 * Two rows disagreeing is not a choice the host may make, and a build where no row
 * is qualified names no shape at all. Both answer `null`, and `null` is a refusal:
 * since `raster-carrier-v1` was retired (R90) there is no second strategy left to
 * fall back to, and inventing one would be a native shape nothing has proved.
 */
export function creativePartnerNativeStrategyV1(): CreativeAssignmentNativeStrategyV1 | null {
  return creativePartnerDeclaredNativeStrategyV1(Object.values(CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1));
}

/** The same derivation over arbitrary rows, so the disagreement and empty answers can be exercised
 *  without mutating the frozen registry. */
export function creativePartnerDeclaredNativeStrategyV1(
  profiles: readonly CreativeAssignmentReleaseProfileV1[]): CreativeAssignmentNativeStrategyV1 | null {
  const declared = new Set(profiles.filter(creativePartnerProfileIsQualifiedV1).map(profile => profile.strategy));
  return declared.size === 1 ? [...declared][0]! : null;
}

/**
 * The largest number of retained region bindings any host-enabled, qualified profile
 * allows. The reviewed-area controller refuses a further area against this bound and
 * offers options instead of deleting anything (`.codex/cp0-contracts-and-decisions.md` § 3), so the bound
 * must come from
 * the registry rather than from a constant that would silently disagree with it.
 */
export function creativePartnerRegionBindingLimitV1(): number {
  return Object.values(CREATIVE_ASSIGNMENT_RELEASE_PROFILES_V1)
    .filter(creativePartnerProfileIsQualifiedV1)
    .reduce((limit, profile) => Math.max(limit, profile.maximumRegionBindings), 0);
}

export type CreativePartnerProtectedGraphV1 =
  | Readonly<{ code: 'composed'; graph: CreativeAssignmentGraphV1 }>
  | Readonly<{ code: 'blocked'; reason: CreativePartnerProtectionBlockV1 }>;

/**
 * Applies the held constraint to a freshly interpreted graph. A protection is never
 * dropped to make a request compile: an update that cannot carry it is blocked, so
 * the person is asked to change the constraint rather than losing it silently.
 *
 * Admission is deliberately not re-checked here. A protection can only be held once
 * the private host has proved the registry admits one, and the complete-graph support
 * gate still runs on every render; a third copy of that decision would be one more
 * place for it to drift.
 */
export function applyCreativePartnerProtectionV1(input: Readonly<{
  graph: CreativeAssignmentGraphV1;
  protection: CreativeAssignmentProtectionV1 | null;
}>): CreativePartnerProtectedGraphV1 {
  const held = input.protection;
  if (!held) return Object.freeze({ code: 'composed' as const, graph: input.graph });
  if (!input.graph.regions.some(region => region.regionId === held.regionId)) {
    return Object.freeze({ code: 'blocked' as const, reason: 'reference-missing' as const });
  }
  const composed = parseCreativeAssignmentGraphV1({ ...input.graph, protection: held });
  return composed ? Object.freeze({ code: 'composed' as const, graph: composed })
    : Object.freeze({ code: 'blocked' as const, reason: 'graph-conflict' as const });
}
