import type {
  CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';

/**
 * `interpreted` when the photo's white backdrop leaves nothing for its look to hold: the look goes back to what `before`
 * had, and a crop or turn said with it (`framing`) stays.
 */
export function withoutUnheldLook<T extends Readonly<{ brief: CreativeAssignmentBriefV1; graph: CreativeAssignmentGraphV1; submittedClauseIds: readonly string[] }>>(
  interpreted: T, before: CreativeAssignmentGraphV1, framing: boolean): T {
  const submitted = new Set(interpreted.submittedClauseIds);
  const isLook = (kind: CreativeAssignmentOperationV1['kind'] | undefined) =>
    !framing || kind !== undefined && CREATIVE_ASSIGNMENT_MAPPED_OPERATIONS_V1.includes(kind);
  const earlier = new Map(before.operations.map(operation => [operation.instanceId, operation]));
  const operations = interpreted.graph.operations.flatMap(operation => isLook(operation.kind) ? earlier.get(operation.instanceId) ?? [] : operation);
  const { operationOrder, ...framed } = interpreted.graph;
  return {
    ...interpreted,
    graph: !framing ? before : { ...framed, operations, ...(operationOrder && operations.length > 1 ? { operationOrder } : {}) },
    brief: {
      ...interpreted.brief,
      clauses: interpreted.brief.clauses.map(clause => submitted.has(clause.clauseId) && clause.support === 'executable' && isLook(clause.operation?.kind)
        ? { ...clause, support: 'already-satisfied', assessment: 'unattempted', ...(framing ? { required: false } : {}) } : clause),
    },
  };
}
