import type { GeneralImageTryState } from './GeneralImageCandidateFilmstrip';
import { GENERAL_IMAGE_CANDIDATE_COPY as CANDIDATE_COPY } from './generalImageCandidateCopy';
import { GENERAL_IMAGE_LIMITS, type GeneralImageCandidate, type GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from './generalImageRecoveryCopy';
import { SPEND_LEDGER_LOCKED_MESSAGE } from '@/lib/automation/generalImage/spendLedgerProtocol';
import { generalImageFailureCause, generalImageOnlyNeedsALook, generalImagePresentedPhase, isCurrentGeneralImageReview } from './generalImageRecoveryContext';
import { canKeepGeneralImageSelection } from './GeneralImageActionBar';
import { generalImageReviewGlyphLabel } from './GeneralImageAssignmentLedger';
import { GENERAL_IMAGE_LEDGER_COPY as LEDGER_COPY } from './generalImageLedgerCopy';
import { generalImageAttentionSentence, generalImageSpendingStopped } from './generalImageFailureHelp';
import { generalImagePlainShortLabel } from './generalImagePlainNotes';
import { GENERAL_IMAGE_FAILURE_CARD_COPY as FAILURE_COPY } from './generalImageFailureCardCopy';
import { GENERAL_IMAGE_STATUS_COPY, GENERAL_IMAGE_COPY as COPY } from './generalImageCopy';

// What the task panel reads from a task and says about it: tries, review, notices and refusals.

const CORRECTABLE = new Set<GeneralImageTaskView['phase']>(['ready', 'partial', 'unsupported', 'needs-input']);
export function selectedCandidate(view: GeneralImageTaskView | null): GeneralImageCandidate | null { return view?.selectedCandidateId ? view.candidates.find(candidate => candidate.id === view.selectedCandidateId) ?? null : null; }

/** A review that ended without covering the draft says so, ahead of any generic draft note. */
export function reviewUnfinishedSentence(view: GeneralImageTaskView): string | null {
  return view.layerProgram && view.layerProgramVerdict?.reviewIncomplete === true ? FAILURE_COPY.checkUnfinished : null;
}

/** The partial sentence is for a step that failed or was skipped. This card shows only for a finished task, so a draft with no verdict was not checked; it is never "being checked". */
export function partialFallbackSentence(view: GeneralImageTaskView): string {
  if (!view.layerProgram) return FAILURE_COPY.partial;
  const verdict = view.layerProgramVerdict;
  if (!verdict) return view.unmet.length > 0 ? FAILURE_COPY.partial : FAILURE_COPY.notCheckedSentence;
  if (generalImageOnlyNeedsALook(view)) return FAILURE_COPY.lookFirst;
  return verdict.state === 'partial' && verdict.doubts.length === 0 && view.unmet.length === 0 ? FAILURE_COPY.checkUnfinished : FAILURE_COPY.partial;
}

/**
 * Each try's true state while a run is active: its check running, flagged with the critic's short reason in plain
 * words, or passed. The layer program's verdict speaks for the newest try once it arrives.
 */
export function generalImageTryStates(view: GeneralImageTaskView | null, verdict: GeneralImageTaskView['layerProgramVerdict'] | null): ReadonlyMap<string, GeneralImageTryState> {
  const states = new Map<string, GeneralImageTryState>();
  if (!view) return states;
  const newest = view.candidates[view.candidates.length - 1]?.id ?? null;
  for (const candidate of view.candidates) {
    const reason = generalImagePlainShortLabel(candidate.reviewSummary);
    if (candidate.hardChecks === 'failed' || candidate.review === 'revise' || candidate.review === 'rejected') states.set(candidate.id, { state: 'flagged', reason });
    else if (candidate.review === 'accepted') states.set(candidate.id, { state: 'passed', reason: null });
    else states.set(candidate.id, { state: 'checking', reason: null });
  }
  if (newest && verdict && candidateHasProgram(view, newest)) {
    const doubt = verdict.doubts[0];
    states.set(newest, verdict.state === 'clean' && !verdict.productConcerns?.length ? { state: 'passed', reason: null }
      : { state: 'flagged', reason: generalImagePlainShortLabel(doubt?.note ?? verdict.productConcerns?.[0]) });
  }
  return states;
}

function candidateHasProgram(view: GeneralImageTaskView, candidateId: string): boolean {
  return view.candidates.some(candidate => candidate.id === candidateId && candidate.layerProgram === true);
}

/**
 * Whether the task status must be read before anything else: an error, a notice, a refused model turn or an ending
 * without a result. Everything else in the status is detail.
 */
export function needsAttention(view: GeneralImageTaskView, error: string | null): boolean {
  return generalImageSpendingStopped(view) || error !== null || view.notice !== null || !!view.modelRefusalCause || selectedCandidate(view)?.hardChecks === 'failed' || ['failed', 'unsupported', 'expired', 'partial'].includes(view.phase);
}

export function canFinishPartial(view: GeneralImageTaskView, selected: GeneralImageCandidate | null): boolean {
  return view.phase === 'partial' && !view.transitionPending && !view.imageVariantsPending
    && canKeepGeneralImageSelection({ selected, view });
}

export function candidateCompositionLabel(candidate: GeneralImageCandidate): string {
  if (candidate.stagedCompositionId) return COPY.editableComposition;
  return candidate.composition || candidate.nativeAdjustmentStep ? COPY.editableCompositionProposed : COPY.rasterCandidate;
}

export function candidateTitle(candidate: GeneralImageCandidate, candidates: readonly GeneralImageCandidate[]): string {
  if (candidate.localVariant) {
    const group = candidates.filter(entry => entry.id === candidate.localVariant!.winnerId
      || entry.localVariant?.winnerId === candidate.localVariant!.winnerId);
    const number = group.findIndex(entry => entry.id === candidate.id) + 1;
    return CANDIDATE_COPY.localOption(number, candidate.localVariant.option);
  }
  // Several pictures of the same words are named after their tasks, not numbered: the place in the row says which one it is.
  const place = candidates.findIndex(entry => entry.id === candidate.id) + 1;
  return `${COPY.candidate} ${candidate.id.match(/-(\d{1,6})$/)?.[1] ?? (place > 0 ? place : candidate.id)}`;
}

export function candidateLabel(candidate: GeneralImageCandidate, view: GeneralImageTaskView, selected: GeneralImageCandidate | null): string {
  const current = isCurrentGeneralImageReview(candidate, view);
  if (current && candidate.id === view.incumbentCandidateId) return LEDGER_COPY.workingResult;
  if (current && candidate.id === selected?.id) return LEDGER_COPY.selectedAlternate;
  return candidate.review === 'accepted' && !current ? COPY.reviewNeedsUpdate : generalImageReviewGlyphLabel(candidate.review);
}

/** Model acceptance counts as current only for the present intent with no undelivered direction. */
export function isCurrentAccepted(candidate: GeneralImageCandidate, view: GeneralImageTaskView): boolean {
  return candidate.review === 'accepted' && candidate.reviewRevision === view.intentRevision && view.pendingDirection === null;
}

export function reviewCopy(candidate: GeneralImageCandidate, view: GeneralImageTaskView, sharePreviews: boolean): string {
  if ((candidate.operationPlan || view.phase === 'stopped') && candidate.review === 'unreviewed') return candidate.reviewSummary;
  if (candidate.review === 'pending') return COPY.notYetModelReviewed;
  if (candidate.review === 'accepted' && !isCurrentGeneralImageReview(candidate, view)) return COPY.reviewOutdated;
  if (candidate.review === 'accepted') return COPY.modelAccepted;
  if (candidate.review === 'unreviewed') return sharePreviews ? COPY.reviewUnconfirmed : COPY.notReviewed;
  return COPY.resultNeedsChanges;
}

export function semanticUpdate(view: GeneralImageTaskView | null, error: string | null): string {
  if (error) return error;
  if (!view) return '';
  if (view.ledgerState === 'locked') return lockedSpendingCopy(view.ledgerMessage);
  if (view.ledgerState === 'unreadable') return COPY.spendLedgerUnreadable;
  // One picture that gave nothing says itself why; the request was not an unsupported one.
  if (view.directPicture && view.phase === 'unsupported') return view.summary;
  const status = view.humanCandidates && view.humanCandidateBatch ? CANDIDATE_COPY.ready(view.humanCandidateBatch.ready, view.humanCandidateBatch.requested) : view.phase === 'held' ? COPY.held : GENERAL_IMAGE_STATUS_COPY[generalImagePresentedPhase(view)];
  const selected = selectedCandidate(view);
  const selectedOutcome = selected && isCurrentAccepted(selected, view)
    ? COPY.currentRequirements(selected.metRequirementIds.length) : null;
  const terminalEnded = ['failed', 'unsupported', 'expired'].includes(view.phase) || generalImageSpendingStopped(view) || generalImageFailureCause(view) !== null;
  const closedError = terminalEnded ? generalImageAttentionSentence(view, selected) : view.error ? RECOVERY_COPY.safeError : null;
  const details = [view.notice ? generalImageAttentionSentence(view, selected) : null, closedError, view.pendingDirection ? COPY.directionQueuedNotice : null, view.question?.text, selectedOutcome];
  return [status, ...details].filter(Boolean).join(' ');
}

export function lockedSpendingCopy(message: string | null | undefined): string {
  return message === SPEND_LEDGER_LOCKED_MESSAGE ? `${SPEND_LEDGER_LOCKED_MESSAGE} ${COPY.spendLedgerLocked}` : COPY.spendLedgerLocked;
}

/** A refused direction names the controller-visible reason; the draft itself stays in the composer. */
export function directionRefusal(view: GeneralImageTaskView): string {
  if (view.phase === 'expired' || view.deadlineAt !== null && Date.now() >= view.deadlineAt) return COPY.directionExpired;
  return CORRECTABLE.has(view.phase) && view.modelCalls >= GENERAL_IMAGE_LIMITS.maxModelCalls ? COPY.directionOutOfModelCalls : COPY.directionRefused;
}
