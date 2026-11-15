import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

/** A live ticket held by the native host; copying its shape does not copy its authority. */
export type SubjectBackgroundCapabilityV1 = Readonly<{ readonly subjectBackgroundCapability: unique symbol }>;
const tickets = new WeakMap<object, readonly string[]>();

export function issueSubjectBackgroundCapabilityV1(attempt: CreativeAssignmentAttemptV1, regions: readonly CreativeAssignmentRegionV1[]): SubjectBackgroundCapabilityV1 | null {
  const sourceIdentity = canonicalStableJson(attempt.source, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
  if (attempt.origin !== 'local' || sourceIdentity === null || regions.length === 0 || regions.length > 8 || regions.some(region =>
    canonicalStableJson(region.source, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) !== sourceIdentity
    || region.width !== attempt.source.width || region.height !== attempt.source.height || region.polarity !== 'edit-inside')) return null;
  const identities = regions.map(region => canonicalStableJson(region, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1));
  if (identities.some(identity => identity === null)) return null;
  const ticket = Object.freeze({}) as SubjectBackgroundCapabilityV1;
  tickets.set(ticket, Object.freeze(identities as string[]));
  return ticket;
}

export function combineSubjectBackgroundCapabilitiesV1(capabilities: readonly SubjectBackgroundCapabilityV1[]): SubjectBackgroundCapabilityV1 | null {
  if (capabilities.length === 0 || capabilities.length > 8) return null;
  const identities = capabilities.map(capability => tickets.get(capability));
  if (identities.some(identity => !identity)) return null;
  const all = [...new Set(identities.flatMap(identity => identity ?? []))];
  if (all.length > 8) return null;
  const ticket = Object.freeze({}) as SubjectBackgroundCapabilityV1;
  tickets.set(ticket, Object.freeze(all));
  return ticket;
}

export function subjectBackgroundCapabilityAdmitsV1(capability: SubjectBackgroundCapabilityV1 | undefined, origin: CreativeAssignmentAttemptV1['origin'] | undefined, region: CreativeAssignmentRegionV1 | undefined): boolean {
  if (origin !== 'local' || !capability || !region) return false;
  const identity = canonicalStableJson(region, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
  return identity !== null && (tickets.get(capability)?.includes(identity) ?? false);
}
