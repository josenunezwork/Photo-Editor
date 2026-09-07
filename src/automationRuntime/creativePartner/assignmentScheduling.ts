import type { CreativeAssignmentDecisionV1, CreativeAssignmentInvolvementV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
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
