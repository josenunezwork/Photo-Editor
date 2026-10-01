import type { ParameterCandidateApplyResult } from '@/automationRuntime/parameterCandidateCoordinator';

type CandidateNotAppliedCode = Exclude<
  ParameterCandidateApplyResult['code'],
  'applied'
>;

const CANDIDATE_RECOVERY_COPY =
  'To compare again, choose “Discard Candidate Sheet”, then “Generate Candidates”.';
const CANDIDATE_REFUSED_COPY =
  'The selected preview could not be applied. No additional edit was made.';

/**
 * parameterCandidateCoordinator can report commit-failed after uncertain publication.
 * Only its refusals before publication may promise that no edit occurred.
 * New ParameterCandidateApplyResult codes require an explicit copy decision.
 */
const CANDIDATE_NOT_APPLIED_COPY: Readonly<Record<CandidateNotAppliedCode, string>> =
  Object.freeze({
    'no-op':
      'The layer already has the selected opacity. No additional edit was made.',
    'document-changed': 'The document no longer matches this comparison.',
    'selection-stale': 'This comparison is no longer available to apply.',
    'commit-failed':
      'The result could not be confirmed. Check the layer and History before trying again.',
    'target-unavailable': CANDIDATE_REFUSED_COPY,
    cancelled: CANDIDATE_REFUSED_COPY,
  });

export function candidateOpacityNotAppliedMessage(
  code: CandidateNotAppliedCode,
): string {
  return `${CANDIDATE_NOT_APPLIED_COPY[code]} ${CANDIDATE_RECOVERY_COPY}`;
}
