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
  if (view.notice?.kind === 'continuation-refused') return guidance.continuationRefused;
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
  if (view.canProceed) return guidance.proceed;
  if (view.phase !== 'failed' && view.phase !== 'partial' && view.phase !== 'unsupported') return null;
  if (view.modelCalls >= GENERAL_IMAGE_LIMITS.maxModelCalls
    || (view.modelAllowanceMicros > 0 && view.modelCostMicros >= view.modelAllowanceMicros)) return guidance.modelLimit;
  return view.phase === 'unsupported' ? guidance.unsupported : guidance.incomplete;
}
