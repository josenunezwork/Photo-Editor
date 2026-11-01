import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';

export function isCurrentGeneralImageReview(candidate: GeneralImageCandidate, view: GeneralImageTaskView): boolean {
  return candidate.hardChecks === 'passed' && candidate.review === 'accepted'
    && candidate.reviewRevision === view.intentRevision && view.pendingDirection === null;
}

/** Only the controller-designated incumbent can be exposed as the current working result. */
export function currentGeneralImageWorkingResult(view: GeneralImageTaskView): GeneralImageCandidate | null {
  return view.candidates.find(candidate => candidate.id === view.incumbentCandidateId && isCurrentGeneralImageReview(candidate, view)) ?? null;
}

export function hasEarlierGeneralImageCritique(candidate: GeneralImageCandidate, view: GeneralImageTaskView): boolean {
  return candidate.reviewRevision !== null && candidate.reviewRevision !== view.intentRevision;
}

export function hasUnmetGeneralImageRequirements(view: GeneralImageTaskView): boolean {
  return view.unmet.length > 0 || view.requirements.some(requirement => requirement.status === 'open' || requirement.status === 'declined');
}
