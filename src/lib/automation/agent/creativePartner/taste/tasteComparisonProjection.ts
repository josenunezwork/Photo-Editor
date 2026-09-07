import type { CreativeAssignmentDecisionV1, CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentAttemptV1, parseCreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';

/** Mechanical frame correlation only; this cannot authorize Keep or declare aesthetic diversity. */
export function tasteFramesMatchQuestionV1(decision: CreativeAssignmentDecisionV1, frames: readonly CreativeAssignmentFrameV1[]): boolean {
  const attempt = parseCreativeAssignmentAttemptV1(decision.attempt);
  if (!attempt || decision.kind !== 'taste' || decision.branchIds.length !== 2 || new Set(decision.branchIds).size !== 2 || frames.length !== 2) return false;
  const binding = canonicalStableJson(attempt, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
  const parsed = frames.map(frame => parseCreativeAssignmentFrameV1(frame));
  return parsed.every((frame, index) => frame !== null && frame.quality === 'exact'
    && frame.branchId === decision.branchIds[index]
    && canonicalStableJson(frame.attempt, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1) === binding)
    && parsed[0]!.frameId !== parsed[1]!.frameId;
}
