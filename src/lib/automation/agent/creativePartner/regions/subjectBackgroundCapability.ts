import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { CreativeAssignmentAttemptV1, CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

/** A live ticket held by the native host; copying its shape does not copy its authority. */
export type SubjectBackgroundCapabilityV1 = Readonly<{ readonly subjectBackgroundCapability: unique symbol }>;
const tickets = new WeakMap<object, readonly string[]>();

export function issueSubjectBackgroundCapabilityV1(attempt: CreativeAssignmentAttemptV1, regions: readonly CreativeAssignmentRegionV1[]): SubjectBackgroundCapabilityV1 | null {
  if (attempt.origin !== 'local' || regions.length === 0 || regions.length > 2 || regions.some(region =>
    region.source.documentId !== attempt.source.documentId || region.source.sourceDigest !== attempt.source.sourceDigest
    || region.width !== attempt.source.width || region.height !== attempt.source.height || region.polarity !== 'edit-inside')) return null;
  const ticket = Object.freeze({}) as SubjectBackgroundCapabilityV1;
  tickets.set(ticket, Object.freeze(regions.map(region => canonicalStableJson(region, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1))));
  return ticket;
}

export function subjectBackgroundCapabilityAdmitsV1(capability: SubjectBackgroundCapabilityV1 | undefined, origin: CreativeAssignmentAttemptV1['origin'] | undefined, region: CreativeAssignmentRegionV1 | undefined): boolean {
  return origin === 'local' && !!capability && !!region && (tickets.get(capability)?.includes(canonicalStableJson(region, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1)) ?? false);
}
