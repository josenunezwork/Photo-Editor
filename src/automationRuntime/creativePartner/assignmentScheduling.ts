import type { CreativeAssignmentBriefV1, CreativeAssignmentDecisionV1, CreativeAssignmentInvolvementV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { CreativeAssignmentExecutionPhaseV1, CreativeAssignmentPublicationPhaseV1 } from '@/lib/automation/agent/creativePartner/assignmentView';

export function isAssignmentStageActiveV1(execution: CreativeAssignmentExecutionPhaseV1): boolean {
  return execution === 'interpreting' || execution === 'proposing' || execution === 'rendering'
    || execution === 'evaluating' || execution === 'pause-requested' || execution === 'stopping';
}

/** A cadence preference may release only an already-submitted, delegable creative decision. */
export function canDelegateAssignmentDecisionV1(
  decision: CreativeAssignmentDecisionV1,
  involvement: CreativeAssignmentInvolvementV1,
): boolean {
  if (!decision.delegatedResolutionAllowed) return false;
  return ((decision.kind === 'meaningful-local' || decision.kind === 'revision-choice') && involvement !== 'guide')
    || (decision.kind === 'taste' && involvement === 'finish-draft');
}

export function assignmentModeWaitsForBoundaryV1(
  execution: CreativeAssignmentExecutionPhaseV1,
  publication: CreativeAssignmentPublicationPhaseV1,
): boolean {
  return isAssignmentStageActiveV1(execution) || publication === 'committing';
}

/**
 * CP1 §5/§7: an attempt that served no clause must announce the reason it actually has. When every
 * clause is meaning this workflow cannot execute — unsupported wording, or wording that belongs to
 * another editing workflow — the truthful announcement is `unsupported`, which points at the guided
 * or manual route. A request holding any ambiguous or untargeted clause still owns its question, so
 * this returns null and leaves that clarification path untouched.
 */
export function assignmentUnservedBriefRefusalV1(brief: CreativeAssignmentBriefV1): 'unsupported' | null {
  return brief.clauses.length > 0
    && brief.clauses.every((clause) => clause.support === 'unsupported' || clause.support === 'guided')
    ? 'unsupported' : null;
}
