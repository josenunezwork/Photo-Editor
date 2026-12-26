import { GENERAL_IMAGE_SERVICE_FAILURE_COPY } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_FAILURE_CAUSE_COPY, GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN, GENERAL_IMAGE_RECOVERY_COPY as COPY } from './generalImageRecoveryCopy';
import type { GeneralImageCandidate, GeneralImageTaskPhase, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import type { GeneralImageModelRefusalCause } from '@/lib/automation/generalImage/errors';
import { GENERAL_IMAGE_MODEL_ROUTING_COPY as MODEL_COPY } from '@/automationRuntime/generalImage/generalImageModelRoutingCopy';
import { engineProblemSentence, engineProblemToolOutdated } from './engineProblemCopy';
import { engineLimitReset } from './engineProblemFixCopy';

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

/** Refusal causes a repeat of the same Start cannot cure: the request, the limit or the key has to change first. */
const UNCURED_BY_RETRY = new Set<GeneralImageModelRefusalCause>(['request-too-large', 'call-over-limit', 'allowance-exhausted', 'schema-rejected', 'provider-rejected', 'provider-auth', 'provider-quota']);

/** When the used-up plan a request stopped on is back, epoch ms, if its tool gave a time worth waiting for; null otherwise. */
export function generalImageLimitReset(view: GeneralImageTaskView): number | null {
  return view.terminalReason === 'provider-unavailable' && view.engineProblem?.kind === 'usage-limit' ? engineLimitReset(view.engineProblem.until, Date.now()) : null;
}

/** A used-up plan that named its reset is the exception: the same request works then, and its card holds the button until then. */
function curedByRetry(view: GeneralImageTaskView): boolean {
  const cause = view.modelRefusalCause;
  return !cause || !UNCURED_BY_RETRY.has(cause) || (cause === 'provider-quota' && generalImageLimitReset(view) !== null);
}

/**
 * A `partial` request that holds no result: the controller ends a refused model turn as `partial` even before any
 * candidate or kept step exists. There is nothing partial to show, so the panel presents it as a request that could
 * not finish; the controller's phase (and `data-general-image-phase`) is unchanged.
 */
export function generalImageNothingDelivered(view: GeneralImageTaskView): boolean {
  return view.phase === 'partial' && view.candidates.length === 0 && view.steps.length === 0;
}

/** A `partial` request whose shown result answers every part, while a check only asks the person to look at it first. */
export function generalImageOnlyNeedsALook(view: GeneralImageTaskView): boolean {
  const shown = view.candidates.find(candidate => candidate.id === view.selectedCandidateId);
  const verdict = view.layerProgramVerdict;
  return view.phase === 'partial' && verdict?.state === 'look' && !!shown && shown.requirementIds.length > 0
    && shown.requirementIds.every(id => shown.metRequirementIds.includes(id))
    && view.unmet.every(note => verdict.doubts.some(doubt => doubt.note === note));
}

/**
 * The phase the panel's status chip and announcement name: {@link generalImageNothingDelivered} reads as `failed`,
 * {@link generalImageOnlyNeedsALook} as `ready`.
 */
export function generalImagePresentedPhase(view: GeneralImageTaskView): GeneralImageTaskPhase {
  return generalImageNothingDelivered(view) ? 'failed' : generalImageOnlyNeedsALook(view) ? 'ready' : view.phase;
}

/**
 * Whether Try Again is worth offering for this view: a failed request with no notice (a notice has its own action)
 * whose closed refusal cause, if any, is one a second identical Start could get past. A request refused before it
 * delivered anything is offered it too when the refusal is one a later repeat can get past (a busy or unreachable
 * model service); with a result in hand, starting over goes through New Request instead.
 */
export function generalImageRetryHelps(view: GeneralImageTaskView | null): boolean {
  if (view === null || view.taskId === null || view.notice !== null || view.transitionPending || view.imageServiceFailure || view.terminalReason === 'source-changed') return false;
  if (view.phase === 'partial') return generalImageNothingDelivered(view) && !!view.modelRefusalCause && curedByRetry(view);
  return view.phase === 'failed' && curedByRetry(view);
}

/**
 * The engine's own reason for a stop on its provider, with the next step (engineProblemCopy.ts), or null when it named
 * none. Only a `provider-unavailable` end reads it: the problem is set with that stop, so it is never an older one's.
 */
export function generalImageEngineProblemWords(view: GeneralImageTaskView): string | null {
  return view.terminalReason === 'provider-unavailable' && view.engineProblem ? engineProblemSentence(view.engineProblem) : null;
}

/**
 * What failed, in one sentence, from closed values only: the terminal reason of a failed request, or the refusal cause
 * of a model turn that ended a request as `partial`. Null otherwise.
 */
export function generalImageFailureCause(view: GeneralImageTaskView): string | null {
  if (view.imageServiceFailure && (view.phase === 'failed' || view.phase === 'partial')) return GENERAL_IMAGE_SERVICE_FAILURE_COPY[view.imageServiceFailure];
  const engine = generalImageEngineProblemWords(view);
  if (view.phase === 'partial') return engine ?? (view.modelRefusalCause ? MODEL_COPY.refusal[view.modelRefusalCause] : null);
  if (view.phase !== 'failed') return null;
  if (engine) return engine;
  // A provider stop whose cause the engine named, but no problem: the cause's own sentence, not the vague one.
  if (view.terminalReason === 'provider-unavailable' && view.modelRefusalCause) return MODEL_COPY.refusal[view.modelRefusalCause];
  // `internal` says one plain sentence: a refusal cause or an unreadable ledger on the view may be left from an earlier
  // stop (a failed Keep or Start does not clear them), so neither is named as this end's cause.
  return (view.terminalReason ? GENERAL_IMAGE_FAILURE_CAUSE_COPY[view.terminalReason] : undefined) ?? GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN;
}

/**
 * The reassurance line under a stopped request's sentence, or null where the state cannot guarantee it. The photo is
 * unchanged only when nothing from this request was kept and nothing could have been: no kept step, no publication in
 * doubt, the person's own photo change not in play, and no candidate a failed Keep might have touched. A draft still on
 * screen says so instead.
 */
export function generalImageFailureReassurance(view: GeneralImageTaskView): string | null {
  if (view.phase === 'published' || view.steps.length > 0 || view.notice?.kind === 'publication-uncertain'
    || view.terminalReason === 'source-changed') return null;
  if (view.candidates.length === 0) return COPY.reassurance.unchanged;
  // A failed Keep ends as `internal`; with a candidate in hand it is not known whether a write began.
  if (view.phase === 'failed' && view.terminalReason === 'internal') return null;
  return view.selectedCandidateId !== null && view.candidates.some(candidate => candidate.id === view.selectedCandidateId)
    ? COPY.reassurance.draft : COPY.reassurance.unchanged;
}

/**
 * The stopped-request card's tone: the warning tone only when the photo itself is in question (the person's photo
 * changed underneath the request, or a publication is in doubt). Ordinary spend on a stopped request stays neutral.
 */
export function generalImageFailureTone(view: GeneralImageTaskView): 'neutral' | 'warn' {
  return view.notice?.kind === 'publication-uncertain' || view.terminalReason === 'source-changed' ? 'warn' : 'neutral';
}

/**
 * Only closed host state selects advice; free-text errors and model summaries cannot diagnose recovery. `canRetry`
 * says whether the panel offers Try Again, so the advice never names a button that is not there.
 */
export function generalImageRecoveryGuidance(view: GeneralImageTaskView, canRetry = false): string | null {
  const guidance = COPY.guidance;
  if (view.terminalReason === 'source-changed') return GENERAL_IMAGE_FAILURE_CAUSE_COPY['source-changed']!;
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
  if (view.modelRefusalCause && (view.phase === 'failed' || view.phase === 'partial')) {
    const cause = view.modelRefusalCause;
    // A used-up plan's own sentence already says when it is back and what to do until then; Send Again is on its card.
    const reset = generalImageLimitReset(view);
    if (reset !== null && canRetry) return null;
    if (reset !== null && reset <= Date.now()) return view.phase === 'failed' || view.candidates.length === 0 ? guidance.failedFresh : view.canProceed ? guidance.proceed : guidance.incomplete;
    return !canRetry && (cause === 'provider-rate-limited' || cause === 'provider-unavailable' || cause === 'turn-deadline') ? guidance.modelRefusalFresh[cause] : guidance.modelRefusal[cause];
  }
  if (view.phase !== 'failed' && view.phase !== 'partial' && view.phase !== 'unsupported') return view.canProceed ? guidance.proceed : null;
  if (view.modelCalls >= GENERAL_IMAGE_LIMITS.maxModelCalls) return guidance.modelCallLimit;
  if (view.modelAllowanceMicros > 0 && view.modelCostMicros >= view.modelAllowanceMicros) return guidance.modelAllowanceLimit;
  if (view.canProceed) return guidance.proceed;
  // A tool too old for the engine: its own sentence names every step, and its card checks for the update instead of sending.
  if (view.phase === 'failed' && view.terminalReason === 'provider-unavailable' && view.engineProblem && engineProblemToolOutdated(view.engineProblem)) return null;
  if (view.phase === 'failed') return canRetry ? guidance.failed : guidance.failedFresh;
  return view.phase === 'unsupported' ? guidance.unsupported : guidance.incomplete;
}

/** Candidate review and method completion remain separate from the task's stop reason. */
export function generalImageRecoveryReview(candidate: GeneralImageCandidate | null, view: GeneralImageTaskView): string | null {
  if (!candidate || !['partial', 'unsupported', 'failed', 'expired', 'stopped'].includes(view.phase)) return null;
  if (hasEarlierGeneralImageCritique(candidate, view) || view.pendingDirection !== null) return COPY.reviewNotCurrent;
  if (candidate.hardChecks === 'failed') return COPY.hardChecksFailed;
  if (candidate.upscale) return null;
  if (view.phase === 'stopped' && candidate.review === 'unreviewed') return candidate.reviewSummary;
  if (candidate.review === 'revise') return COPY.revisionNeeded;
  if (candidate.review === 'rejected') return COPY.reviewRejected;
  if (candidate.review === 'unreviewed' && candidate.reviewRevision !== null) return COPY.reviewConcern;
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

/**
 * What starting over would lose: a result that passed its checks and is not kept, a direction still queued, or a result
 * whose publication is uncertain. A kept result stays in the document, and a failed attempt with nothing keepable loses
 * nothing.
 */
export function generalImageStartOverLoses(view: GeneralImageTaskView): boolean {
  // A result whose publication is uncertain may be lost or applied twice; that is always worth a second look.
  if (view.pendingDirection !== null || view.notice?.kind === 'publication-uncertain') return true;
  if (view.phase === 'published') return false;
  return view.candidates.some(candidate => candidate.hardChecks === 'passed' && !view.steps.some(step => step.candidateId === candidate.id));
}

