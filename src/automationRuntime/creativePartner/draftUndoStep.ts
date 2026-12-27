import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type {
  CreativeAssignmentBriefV1,
  CreativeAssignmentGraphV1,
  CreativeAssignmentOperationV1,
  CreativeAssignmentScopeV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import {
  parseCreativeAssignmentBriefV1,
  parseCreativeAssignmentGraphV1,
} from '@/lib/automation/agent/creativePartner/assignmentValidation';
import {
  creativeAssignmentFieldChangesV1,
  creativeAssignmentStrengthChangesV1,
  namesCreativeAssignmentChangeToUndoV1,
} from '@/lib/automation/agent/creativePartner/intentCompiler';
import { describeCreativeAssignmentDraftReplyV1 } from '@/lib/automation/agent/creativePartner/replyLine';
import type { DraftScopeRegionTargetV1 } from '@/lib/automation/agent/creativePartner/regions/draftScopeFollowUp';
import type { CreativeAssignmentReplyV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import type { CreativeAssignmentRegionV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';

const KEEP_PART_UNDO_RE = /^undo (?:that|this|it) and (.+)$/iu;

const slotKey = (kind: string, scope: CreativeAssignmentScopeV1): string =>
  `${scope.kind === 'region' ? `region:${scope.regionId}` : 'whole-photo'}:${kind}`;

/**
 * Whether a request only took changes back. The same words can ask for an edit ("remove the grain" of a noisy photo),
 * so every value it moved must be one that the draft has `held` before.
 */
export function onlyTakesBackV1(text: string, before: CreativeAssignmentGraphV1, after: CreativeAssignmentGraphV1, held: readonly CreativeAssignmentGraphV1[]): boolean {
  if (!namesCreativeAssignmentChangeToUndoV1(text) && !KEEP_PART_UNDO_RE.test(text.trim())) return false;
  const moved = (from: CreativeAssignmentGraphV1) => creativeAssignmentFieldChangesV1(from, after).map(({ scope, kind, field }) => JSON.stringify([scope, kind, field]));
  const earlier = held.map(graph => new Set(moved(graph)));
  return moved(before).every(slot => earlier.some(slots => !slots.has(slot)));
}

export interface PrunedCompoundDraftStepV1 {
  readonly graph: CreativeAssignmentGraphV1;
  readonly brief: CreativeAssignmentBriefV1;
  readonly keptClauseIds: readonly string[];
  readonly keptWording: string;
  readonly stepBefore: CreativeAssignmentGraphV1;
}

/**
 * Keeps one step of the newest unkept compound draft step directly from its clauses, reverting the
 * other operations back to `stepBefore` without re-compiling the kept step under single-clause
 * guardrails. Returns null whenever the step's operations do not cleanly partition into kept vs dropped slots.
 */
export function pruneCompoundDraftStepV1(
  resolvedText: string,
  stepBefore: CreativeAssignmentGraphV1,
  stepAfter: CreativeAssignmentGraphV1,
  brief: CreativeAssignmentBriefV1,
): PrunedCompoundDraftStepV1 | null {
  const match = KEEP_PART_UNDO_RE.exec(resolvedText.trim());
  if (!match) return null;
  const keptWording = match[1]!.trim();
  const keptNorm = stripConversationalEdgesV1(keptWording);
  if (!keptNorm) return null;

  const changedSlots = new Set(
    creativeAssignmentFieldChangesV1(stepBefore, stepAfter).map(change => slotKey(change.kind, change.scope)),
  );
  if (changedSlots.size < 2) return null;

  const keptSlots = new Set<string>();
  const droppedSlots = new Set<string>();
  const keptClauseIds: string[] = [];
  const droppedClauseIds = new Set<string>();
  for (const clause of brief.clauses) {
    if (clause.support !== 'executable' || !clause.operation) continue;
    const key = slotKey(clause.operation.kind, clause.scope);
    if (!changedSlots.has(key)) continue;
    if (stripConversationalEdgesV1(clause.wording) === keptNorm) {
      keptSlots.add(key);
      keptClauseIds.push(clause.clauseId);
    } else {
      droppedSlots.add(key);
      droppedClauseIds.add(clause.clauseId);
    }
  }
  if (keptSlots.size === 0 || droppedSlots.size === 0) return null;
  for (const key of keptSlots) if (droppedSlots.has(key)) return null;
  for (const key of changedSlots) if (!keptSlots.has(key) && !droppedSlots.has(key)) return null;

  const beforeBySlot = new Map<string, CreativeAssignmentOperationV1>(
    stepBefore.operations.map(op => [slotKey(op.kind, op.scope), op]),
  );
  const operations: CreativeAssignmentOperationV1[] = [];
  for (const op of stepAfter.operations) {
    const key = slotKey(op.kind, op.scope);
    if (!droppedSlots.has(key)) {
      operations.push(op);
      continue;
    }
    const restored = beforeBySlot.get(key);
    if (restored) operations.push(restored);
  }
  for (const [key, op] of beforeBySlot) {
    if (droppedSlots.has(key) && !operations.some(existing => slotKey(existing.kind, existing.scope) === key)) {
      operations.push(op);
    }
  }
  const usedRegions = new Set(operations.flatMap(op => op.scope.kind === 'region' ? [op.scope.regionId] : []));
  const regions = stepAfter.regions.filter(region => usedRegions.has(region.regionId)
    || stepBefore.regions.some(prev => prev.regionId === region.regionId));
  const graph = parseCreativeAssignmentGraphV1({ ...stepAfter, operations, regions });
  const nextBrief = parseCreativeAssignmentBriefV1({
    ...brief,
    clauses: brief.clauses.filter(clause => !droppedClauseIds.has(clause.clauseId)),
  });
  if (!graph || !nextBrief) return null;
  return Object.freeze({ graph, brief: nextBrief, keptClauseIds: Object.freeze(keptClauseIds), keptWording, stepBefore });
}

export function interpretDirectDraftV1(
  directGraph: CreativeAssignmentGraphV1 | null,
  prunedCompound: PrunedCompoundDraftStepV1 | null,
  initialBrief: CreativeAssignmentBriefV1,
): Readonly<{ code: 'interpreted'; graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1; submittedClauseIds?: readonly string[] }> | null {
  if (directGraph) {
    return {
      code: 'interpreted' as const,
      graph: directGraph,
      brief: Object.freeze({
        ...initialBrief,
        clauses: Object.freeze(initialBrief.clauses.map((clause) => {
          const compatible = directGraph.operations.filter((item) => item.kind === clause.operation?.kind && item.scope.kind === clause.scope.kind
            && (item.scope.kind !== 'region' || clause.scope.kind === 'region' && item.scope.regionId === clause.scope.regionId));
          const matched = compatible.length === 1 ? compatible[0] : null;
          if (!matched) return clause;
          const { instanceId: _instanceId, scope: _scope, ...operation } = matched;
          return Object.freeze({ ...clause, operation, assessment: 'unattempted' as const });
        })),
      }),
    };
  }
  if (prunedCompound) {
    return { code: 'interpreted' as const, graph: prunedCompound.graph, brief: prunedCompound.brief, submittedClauseIds: prunedCompound.keptClauseIds };
  }
  return null;
}

export function describePrunedCompoundStepV1(input: Readonly<{
  pruned: PrunedCompoundDraftStepV1;
  resolvedText: string;
  beforeGraph: CreativeAssignmentGraphV1;
  settledGraph: CreativeAssignmentGraphV1;
  targetForRegion?: (region: CreativeAssignmentRegionV1) => DraftScopeRegionTargetV1 | null;
  markedRegion?: (region: CreativeAssignmentRegionV1) => boolean;
}>): Readonly<{
  basisBefore: CreativeAssignmentGraphV1;
  takesBack: boolean;
  reply: CreativeAssignmentReplyV1 | null;
}> {
  const { pruned, resolvedText, beforeGraph, settledGraph, targetForRegion, markedRegion } = input;
  const hasLook = creativeAssignmentStrengthChangesV1(pruned.stepBefore, settledGraph).length > 0;
  const reply = hasLook
    ? describeCreativeAssignmentDraftReplyV1({ text: pruned.keptWording, before: pruned.stepBefore, after: settledGraph, targetForRegion, markedRegion })
    : describeCreativeAssignmentDraftReplyV1({ text: resolvedText, before: beforeGraph, after: settledGraph, takesBack: true, targetForRegion, markedRegion });
  return { basisBefore: hasLook ? pruned.stepBefore : beforeGraph, takesBack: !hasLook, reply };
}
