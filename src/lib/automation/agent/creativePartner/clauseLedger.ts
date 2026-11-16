import { CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1 } from './assignmentValidation';
import type {
  CreativeAssignmentClauseV1,
  CreativeAssignmentOperationValueV1,
  CreativeAssignmentOperationV1,
  CreativeAssignmentScopeV1,
} from './assignmentTypes';

type OperationKind = CreativeAssignmentOperationValueV1['kind'];

const sameScope = (a: CreativeAssignmentScopeV1, b: CreativeAssignmentScopeV1): boolean =>
  a.kind === b.kind && (a.kind === 'whole-photo' || (b.kind === 'region' && a.regionId === b.regionId));

const scopeKey = (scope: CreativeAssignmentScopeV1): string =>
  scope.kind === 'whole-photo' ? 'global' : `region:${scope.regionId}`;

function operationValueOf(operation: CreativeAssignmentOperationV1): CreativeAssignmentOperationValueV1 {
  const { instanceId: _instanceId, scope: _scope, ...value } = operation;
  return value as CreativeAssignmentOperationValueV1;
}

function isNeutralOperation(
  operation: CreativeAssignmentOperationV1,
  amountFields: Readonly<Record<OperationKind, readonly string[]>>,
): boolean {
  if (operation.kind === 'invert') return operation.enabled === false;
  const record = operation as unknown as Readonly<Record<string, number>>;
  return amountFields[operation.kind].every(field => (record[field] ?? 0) === 0);
}

/**
 * Frees graph slots occupied by zero-amount operations left behind by earlier undos or reductions
 * when new operations need room inside the eight-operation native graph ceiling.
 */
export function pruneNeutralCarriedOperationsV1(
  operations: CreativeAssignmentOperationV1[],
  submittedSlotKeys: ReadonlySet<string>,
  amountFields: Readonly<Record<OperationKind, readonly string[]>>,
  maxOperations = 8,
): void {
  if (operations.length <= maxOperations) return;
  for (let i = 0; i < operations.length && operations.length > maxOperations;) {
    const op = operations[i]!;
    const key = `${scopeKey(op.scope)}:${op.kind}`;
    if (!submittedSlotKeys.has(key) && isNeutralOperation(op, amountFields)) {
      operations.splice(i, 1);
    } else {
      i += 1;
    }
  }
}

/**
 * Consolidates earlier clauses into the active draft state so a conversation can run indefinitely
 * without replaying an ever-growing list past the brief ceiling.
 */
export function consolidateCreativeAssignmentClausesV1(input: Readonly<{
  clauses: readonly CreativeAssignmentClauseV1[];
  operations: readonly CreativeAssignmentOperationV1[];
  submittedIds: ReadonlySet<string>;
  syncCarriedExecutableToGraph?: boolean;
  maxClauses?: number;
}>): CreativeAssignmentClauseV1[] {
  const maxClauses = input.maxClauses ?? CREATIVE_ASSIGNMENT_BRIEF_CLAUSE_LIST_LIMIT_V1;
  const syncGraph = input.syncCarriedExecutableToGraph !== false;
  const claimedExecutableSlots = new Set<string>();
  for (const clause of input.clauses) {
    if (input.submittedIds.has(clause.clauseId) && clause.support === 'executable' && clause.operation) {
      claimedExecutableSlots.add(`${scopeKey(clause.scope)}:${clause.operation.kind}`);
    }
  }

  const stageOne: CreativeAssignmentClauseV1[] = [];
  for (const clause of input.clauses) {
    if (input.submittedIds.has(clause.clauseId)) {
      stageOne.push(clause);
      continue;
    }
    if (clause.support === 'already-satisfied') continue;
    if (clause.support === 'executable' && syncGraph) {
      if (!clause.operation) continue;
      const slot = `${scopeKey(clause.scope)}:${clause.operation.kind}`;
      if (claimedExecutableSlots.has(slot)) continue;
      const liveOp = input.operations.find(op => op.kind === clause.operation!.kind && sameScope(op.scope, clause.scope));
      if (!liveOp) continue;
      claimedExecutableSlots.add(slot);
      stageOne.push({ ...clause, operation: operationValueOf(liveOp) });
      continue;
    }
    stageOne.push(clause);
  }

  const consolidated = [...stageOne];

  while (consolidated.length > maxClauses) {
    let evictIndex = consolidated.findIndex(
      clause =>
        !input.submittedIds.has(clause.clauseId)
        && clause.support !== 'executable'
        && !(clause.contextDependencies && clause.contextDependencies.length > 0),
    );
    if (evictIndex < 0) {
      evictIndex = consolidated.findIndex(
        clause =>
          !input.submittedIds.has(clause.clauseId)
          && !(clause.contextDependencies && clause.contextDependencies.length > 0),
      );
    }
    if (evictIndex < 0) break;
    consolidated.splice(evictIndex, 1);
  }

  const keptIds = new Set(consolidated.map(clause => clause.clauseId));
  return consolidated.map(clause => {
    const nextDepends = clause.dependsOn.filter(id => keptIds.has(id) && id !== clause.clauseId);
    const nextConflicts = clause.conflictsWith.filter(id => keptIds.has(id) && id !== clause.clauseId);
    return nextDepends.length === clause.dependsOn.length && nextConflicts.length === clause.conflictsWith.length
      ? clause
      : { ...clause, dependsOn: nextDepends, conflictsWith: nextConflicts };
  });
}
