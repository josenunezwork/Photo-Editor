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

function clampPermille(value: number, min = -1000, max = 1000): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

/** Past 0 the ends of a curve stretch the photo (`toneCurveEnds.ts`). A fold only bends a curve, so it never starts that. */
const foldedBlack = (black: number, more: number): number => clampPermille(black + more, Math.min(0, black));
const foldedWhite = (white: number, more: number): number => clampPermille(white + more, -1000, Math.max(0, white));

/**
 * Folds compatible carried tonal/detail adjustments into existing slots on the same scope
 * when a multi-turn draft needs room inside the eight-operation native graph ceiling.
 */
export function foldCompatibleCarriedOperationsV1(
  operations: CreativeAssignmentOperationV1[],
  submittedSlotKeys: ReadonlySet<string>,
  clauses?: CreativeAssignmentClauseV1[],
  submittedIds?: ReadonlySet<string>,
  maxOperations = 8,
): void {
  if (operations.length <= maxOperations) return;

  const syncClausesForFold = (
    removedKind: OperationKind,
    removedScope: CreativeAssignmentScopeV1,
    mergedTarget: CreativeAssignmentOperationV1 | null,
  ) => {
    if (!clauses) return;
    const mergedValue = mergedTarget ? operationValueOf(mergedTarget) : null;
    let targetClauseUpdated = false;
    if (mergedTarget && mergedValue) {
      for (let i = 0; i < clauses.length; i += 1) {
        const clause = clauses[i]!;
        if (
          clause.support === 'executable'
          && clause.operation?.kind === mergedTarget.kind
          && sameScope(clause.scope, mergedTarget.scope)
        ) {
          clauses[i] = { ...clause, operation: mergedValue };
          targetClauseUpdated = true;
        }
      }
    }
    const removedIds = new Set<string>();
    for (let i = clauses.length - 1; i >= 0; i -= 1) {
      const clause = clauses[i]!;
      if (clause.support !== 'executable' || clause.operation?.kind !== removedKind || !sameScope(clause.scope, removedScope)) {
        continue;
      }
      if (mergedValue && submittedIds?.has(clause.clauseId) && !targetClauseUpdated) {
        clauses[i] = { ...clause, operation: mergedValue };
        targetClauseUpdated = true;
      } else {
        removedIds.add(clause.clauseId);
        clauses.splice(i, 1);
      }
    }
    if (removedIds.size > 0) {
      for (let i = 0; i < clauses.length; i += 1) {
        const clause = clauses[i]!;
        if (clause.dependsOn.some(id => removedIds.has(id)) || clause.conflictsWith.some(id => removedIds.has(id))) {
          clauses[i] = {
            ...clause,
            dependsOn: clause.dependsOn.filter(id => !removedIds.has(id)),
            conflictsWith: clause.conflictsWith.filter(id => !removedIds.has(id)),
          };
        }
      }
    }
  };

  // 1. An opaque regional colour fill completely covers an earlier carried regional blur.
  if (operations.length > maxOperations) {
    const hasOpaqueRegionalFill = operations.some(
      op => op.kind === 'color-fill' && op.scope.kind === 'region' && op.opacityPermille >= 1000,
    );
    if (hasOpaqueRegionalFill) {
      for (let i = 0; i < operations.length && operations.length > maxOperations;) {
        const op = operations[i]!;
        const key = `${scopeKey(op.scope)}:${op.kind}`;
        if (op.kind === 'gaussian-blur' && op.scope.kind === 'region' && !submittedSlotKeys.has(key)) {
          operations.splice(i, 1);
          syncClausesForFold('gaussian-blur', op.scope, null);
        } else {
          i += 1;
        }
      }
    }
  }

  // 2. Fold exposure into brightness-contrast on the same scope when at least one was carried from an earlier turn.
  for (let i = 0; i < operations.length && operations.length > maxOperations;) {
    const exp = operations[i]!;
    if (exp.kind !== 'exposure') {
      i += 1;
      continue;
    }
    const bcIndex = operations.findIndex(op => op.kind === 'brightness-contrast' && sameScope(op.scope, exp.scope));
    const expKey = `${scopeKey(exp.scope)}:exposure`;
    const bcKey = `${scopeKey(exp.scope)}:brightness-contrast`;
    if (bcIndex >= 0 && (!submittedSlotKeys.has(expKey) || !submittedSlotKeys.has(bcKey))) {
      const bc = operations[bcIndex]!;
      if (bc.kind === 'brightness-contrast') {
        const merged: CreativeAssignmentOperationV1 = {
          ...bc,
          brightnessPermille: clampPermille(bc.brightnessPermille + exp.exposureMilliEv * 0.28),
        };
        operations[bcIndex] = merged;
        operations.splice(i, 1);
        syncClausesForFold('exposure', exp.scope, merged);
        continue;
      }
    }
    i += 1;
  }

  // 3. Fold exposure into curves on the same scope when no brightness-contrast slot exists.
  for (let i = 0; i < operations.length && operations.length > maxOperations;) {
    const exp = operations[i]!;
    if (exp.kind !== 'exposure') {
      i += 1;
      continue;
    }
    const cuIndex = operations.findIndex(op => op.kind === 'curves' && sameScope(op.scope, exp.scope));
    const expKey = `${scopeKey(exp.scope)}:exposure`;
    const cuKey = `${scopeKey(exp.scope)}:curves`;
    if (cuIndex >= 0 && (!submittedSlotKeys.has(expKey) || !submittedSlotKeys.has(cuKey))) {
      const cu = operations[cuIndex]!;
      if (cu.kind === 'curves') {
        const shift = exp.exposureMilliEv * 0.24;
        const merged: CreativeAssignmentOperationV1 = {
          ...cu,
          blackPermille: foldedBlack(cu.blackPermille, shift * 0.2),
          toePermille: clampPermille(cu.toePermille + shift * 0.65),
          midPermille: clampPermille(cu.midPermille + shift),
          shoulderPermille: clampPermille(cu.shoulderPermille + shift * 0.65),
          whitePermille: foldedWhite(cu.whitePermille, shift * 0.25),
        };
        operations[cuIndex] = merged;
        operations.splice(i, 1);
        syncClausesForFold('exposure', exp.scope, merged);
        continue;
      }
    }
    i += 1;
  }

  // 4. Fold brightness-contrast into curves on the same scope when at least one was carried.
  for (let i = 0; i < operations.length && operations.length > maxOperations;) {
    const bc = operations[i]!;
    if (bc.kind !== 'brightness-contrast') {
      i += 1;
      continue;
    }
    const cuIndex = operations.findIndex(op => op.kind === 'curves' && sameScope(op.scope, bc.scope));
    const bcKey = `${scopeKey(bc.scope)}:brightness-contrast`;
    const cuKey = `${scopeKey(bc.scope)}:curves`;
    if (cuIndex >= 0 && (!submittedSlotKeys.has(bcKey) || !submittedSlotKeys.has(cuKey))) {
      const cu = operations[cuIndex]!;
      if (cu.kind === 'curves') {
        const b = bc.brightnessPermille;
        const c = bc.contrastPermille;
        const merged: CreativeAssignmentOperationV1 = {
          ...cu,
          blackPermille: foldedBlack(cu.blackPermille, b * 0.2 - c * 0.08),
          toePermille: clampPermille(cu.toePermille + b * 0.5 - c * 0.38),
          midPermille: clampPermille(cu.midPermille + b * 0.8),
          shoulderPermille: clampPermille(cu.shoulderPermille + b * 0.5 + c * 0.38),
          whitePermille: foldedWhite(cu.whitePermille, b * 0.2 + c * 0.08),
        };
        operations[cuIndex] = merged;
        operations.splice(i, 1);
        syncClausesForFold('brightness-contrast', bc.scope, merged);
        continue;
      }
    }
    i += 1;
  }

  // 5. Fold shadows-highlights into curves on the same scope when at least one was carried.
  for (let i = 0; i < operations.length && operations.length > maxOperations;) {
    const sh = operations[i]!;
    if (sh.kind !== 'shadows-highlights') {
      i += 1;
      continue;
    }
    const cuIndex = operations.findIndex(op => op.kind === 'curves' && sameScope(op.scope, sh.scope));
    const shKey = `${scopeKey(sh.scope)}:shadows-highlights`;
    const cuKey = `${scopeKey(sh.scope)}:curves`;
    if (cuIndex >= 0 && (!submittedSlotKeys.has(shKey) || !submittedSlotKeys.has(cuKey))) {
      const cu = operations[cuIndex]!;
      if (cu.kind === 'curves') {
        const merged: CreativeAssignmentOperationV1 = {
          ...cu,
          blackPermille: foldedBlack(cu.blackPermille, sh.shadowsPermille * 0.18),
          toePermille: clampPermille(cu.toePermille + sh.shadowsPermille * 0.48),
          shoulderPermille: clampPermille(cu.shoulderPermille + sh.highlightsPermille * 0.48),
          whitePermille: foldedWhite(cu.whitePermille, sh.highlightsPermille * 0.2),
        };
        operations[cuIndex] = merged;
        operations.splice(i, 1);
        syncClausesForFold('shadows-highlights', sh.scope, merged);
        continue;
      }
    }
    i += 1;
  }

  // 6. Fold positive clarity and sharpen on the same scope when at least one was carried.
  if (operations.length > maxOperations) {
    for (let i = 0; i < operations.length && operations.length > maxOperations;) {
      const cl = operations[i]!;
      if (cl.kind !== 'clarity' || cl.amountPermille < 0) {
        i += 1;
        continue;
      }
      const shIndex = operations.findIndex(op => op.kind === 'sharpen' && sameScope(op.scope, cl.scope));
      const clKey = `${scopeKey(cl.scope)}:clarity`;
      const shKey = `${scopeKey(cl.scope)}:sharpen`;
      if (shIndex >= 0 && (!submittedSlotKeys.has(clKey) || !submittedSlotKeys.has(shKey))) {
        const sh = operations[shIndex]!;
        if (sh.kind === 'sharpen') {
          if (!submittedSlotKeys.has(clKey)) {
            const merged: CreativeAssignmentOperationV1 = {
              ...sh,
              scalePermille: clampPermille(sh.scalePermille + cl.amountPermille * 0.35, 0, 1500),
            };
            operations[shIndex] = merged;
            operations.splice(i, 1);
            syncClausesForFold('clarity', cl.scope, merged);
            continue;
          }
          const merged: CreativeAssignmentOperationV1 = {
            ...cl,
            amountPermille: clampPermille(cl.amountPermille + sh.scalePermille * 0.25),
          };
          operations[i] = merged;
          operations.splice(shIndex, 1);
          syncClausesForFold('sharpen', sh.scope, merged);
          if (shIndex < i) continue;
        }
      }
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
