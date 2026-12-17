import { recordDiagnostic } from '@/lib/platform/errorLog';
import type { CreativeAssignmentRefusalV1 } from './assignmentTypes';
import {
  CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1, CREATIVE_ASSIGNMENT_GRAPH_OPERATION_LIMIT_V1, CREATIVE_ASSIGNMENT_GRAPH_REGION_LIMIT_V1,
} from './assignmentValidation';

/**
 * Producers whose refusal used to be a catch-all `capacity`. Each records its own name, so the next
 * unexpected refusal in a person's diagnostic export says which step refused and why.
 */
export type CreativeAssignmentRefusalSiteV1 =
  | 'subject-background-plan' | 'photo-step-brief' | 'needs-area-brief' | 'whole-photo-step-plan' | 'sky-needs-area-brief'
  | 'square-frame-brief' | 'protected-brief' | 'marked-area-region-cap' | 'region-inspection' | 'draft-proposal' | 'retained-drafts';

export function recordCreativeAssignmentRefusalV1<R extends CreativeAssignmentRefusalV1>(site: CreativeAssignmentRefusalSiteV1, reason: R): R {
  recordDiagnostic({ kind: 'notification', code: 'ask-refusal', message: '', detail: `${site}:${reason}` });
  return reason;
}

/**
 * A graph or brief that fails validation is `capacity` only when one of its lists is over the limit the validator
 * enforces; any other failure is a plan this code built wrongly, which a person cannot fix by keeping a draft.
 */
export function creativeAssignmentParseRefusalV1(lists: Readonly<{
  operations?: readonly unknown[]; regions?: readonly unknown[]; clauses?: readonly unknown[];
}>): 'capacity' | 'invalid-plan' {
  return (lists.operations?.length ?? 0) > CREATIVE_ASSIGNMENT_GRAPH_OPERATION_LIMIT_V1
    || (lists.regions?.length ?? 0) > CREATIVE_ASSIGNMENT_GRAPH_REGION_LIMIT_V1
    || (lists.clauses?.length ?? 0) > CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1 ? 'capacity' : 'invalid-plan';
}
