import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';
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

/** Only closed host state selects advice; free-text errors and model summaries cannot diagnose recovery. */
export function generalImageRecoveryGuidance(view: GeneralImageTaskView): string | null {
  const guidance = COPY.guidance;
  if (view.notice?.kind === 'publication-uncertain') return guidance.publicationUncertain;
  if (view.transitionPending) return guidance.transitionPending;
  if (view.notice?.kind === 'continuation-refused') return requiresGeneralImageFreshTask(view) ? guidance.freshTask : guidance.continuationRefused;
  if (view.notice?.kind === 'retirement-failed') return guidance.retirementFailed;
  if (view.phase === 'stopped') return view.canContinue ? guidance.stoppedContinuable : guidance.stopped;
  if (view.phase === 'expired') return view.canContinue ? guidance.expiredContinuable : guidance.expired;
  if (view.notice) {
    switch (view.notice.kind) {
      case 'worker-changed': return guidance.workerChanged;
      case 'worker-unavailable': return guidance.workerUnavailable;
    }
  }
  if (view.phase === 'held') return guidance.held;
  if (view.holdRequested) return guidance.holdRequested;
  if (view.phase === 'needs-input') return guidance.needsInput;
  // A refused model turn names its own next step; the cause is a closed value the controller set, never model text.
  if (view.modelRefusalCause && (view.phase === 'failed' || view.phase === 'partial')) return guidance.modelRefusal[view.modelRefusalCause];
  if (view.phase !== 'failed' && view.phase !== 'partial' && view.phase !== 'unsupported') return view.canProceed ? guidance.proceed : null;
  if (view.modelCalls >= GENERAL_IMAGE_LIMITS.maxModelCalls) return guidance.modelCallLimit;
  if (view.modelAllowanceMicros > 0 && view.modelCostMicros >= view.modelAllowanceMicros) return guidance.modelAllowanceLimit;
  if (view.canProceed) return guidance.proceed;
  return view.phase === 'unsupported' ? guidance.unsupported : guidance.incomplete;
}

/** Candidate review and method completion remain separate from the task's stop reason. */
export function generalImageRecoveryReview(candidate: GeneralImageCandidate | null, view: GeneralImageTaskView): string | null {
  if (!candidate || !['partial', 'unsupported', 'failed', 'expired', 'stopped'].includes(view.phase)) return null;
  if (hasEarlierGeneralImageCritique(candidate, view) || view.pendingDirection !== null) return COPY.reviewNotCurrent;
  if (candidate.hardChecks === 'failed') return COPY.hardChecksFailed;
  if (candidate.review === 'revise') return COPY.revisionNeeded;
  if (candidate.review === 'rejected') return COPY.reviewRejected;
  if (candidate.review === 'pending' || candidate.review === 'unreviewed') return COPY.reviewMissing;
  return null;
}

export function hasUnmetGeneralImageMethodRequirements(view: GeneralImageTaskView): boolean {
  return view.requirements.some(requirement => requirement.proof !== undefined && requirement.proof.kind !== 'visual'
    && (requirement.status === 'open' || requirement.status === 'declined'));
}

/** Existing recovery notices require fresh intake, never another same-task direction. */
export function requiresGeneralImageFreshTask(view: GeneralImageTaskView | null): boolean {
  return view !== null && ['ready', 'partial', 'unsupported', 'needs-input'].includes(view.phase)
    && (view.notice?.kind === 'continuation-refused' || view.notice?.kind === 'retirement-failed');
}
