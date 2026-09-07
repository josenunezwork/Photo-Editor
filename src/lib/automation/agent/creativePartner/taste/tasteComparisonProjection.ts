import type { CreativeAssignmentAttemptV1, CreativeAssignmentDecisionV1, CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1, parseCreativeAssignmentAttemptV1, parseCreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import type { ReadbackPixels } from '@/engine/CompositorReadback';
import { creativeDirectionFramesDetectablyDifferV1 } from '@/lib/automation/agent/creative/candidateDerivationDirectionsV1';

/** Native tickets use distinct attempt IDs so releasing one branch cannot retire a sibling. */
function questionScope(attempt: CreativeAssignmentAttemptV1): string {
  const { attemptId: _attemptId, ...scope } = attempt;
  return canonicalStableJson(scope, CREATIVE_ASSIGNMENT_CANONICAL_BUDGET_V1);
}

/** Mechanical frame correlation only; this cannot authorize Keep or declare aesthetic diversity. */
export function tasteFramesMatchQuestionV1(decision: CreativeAssignmentDecisionV1, frames: readonly CreativeAssignmentFrameV1[]): boolean {
  const attempt = parseCreativeAssignmentAttemptV1(decision.attempt);
  if (!attempt || attempt.origin !== 'local' || decision.kind !== 'taste' || decision.branchIds.length !== 2 || new Set(decision.branchIds).size !== 2 || frames.length !== 2) return false;
  const binding = questionScope(attempt);
  const parsed = frames.map(frame => parseCreativeAssignmentFrameV1(frame));
  return parsed.every((frame, index) => frame !== null && frame.quality === 'exact'
    && frame.branchId === decision.branchIds[index]
    && questionScope(frame.attempt) === binding)
    && parsed[0]!.frameId !== parsed[1]!.frameId && parsed[0]!.graphDigest !== parsed[1]!.graphDigest;
}

/** Full native-render captures only. This inherits the existing engineering difference floor, not a taste score. */
export function screenTasteComparisonV1(decision: CreativeAssignmentDecisionV1,
  captures: readonly Readonly<{ frame: CreativeAssignmentFrameV1; pixels: ReadbackPixels }>[])
  : 'distinct' | 'no-difference' | 'unavailable' {
  if (!tasteFramesMatchQuestionV1(decision, captures.map(capture => capture.frame))) return 'unavailable';
  const { width, height } = decision.attempt.source;
  if (captures.some(capture => capture.pixels.width !== width || capture.pixels.height !== height
    || !(capture.pixels.data instanceof Uint8Array) || capture.pixels.data.length !== width * height * 4)) return 'unavailable';
  return creativeDirectionFramesDetectablyDifferV1(captures[0]!.pixels, captures[1]!.pixels) ? 'distinct' : 'no-difference';
}
