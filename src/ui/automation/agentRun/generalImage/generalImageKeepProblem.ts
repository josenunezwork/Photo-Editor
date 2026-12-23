import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { GeneralImagePublication, GeneralImageTaskView } from '@/lib/automation/generalImage/types';

/** One sentence for what happened to a Keep that did not land, and one for what to do next. */
export const GENERAL_IMAGE_KEEP_PROBLEM_COPY = {
  invalid: 'This result could not be kept. Your photo has not changed. Ask again for a new result.',
  failed: 'Keep did not finish. Your photo has not changed. Press Keep again, or ask again if that does not work.',
  failedNoKeep: 'Keep did not finish. Your photo has not changed. Ask again for a new result.',
  stale: 'Your photo changed after this result was made, so it was not kept. Ask again to start from the photo as it is now.',
  cancelled: 'Keep was stopped before it finished. Your photo has not changed. Press Keep again, or ask again.',
  cancelledNoKeep: 'Keep was stopped before it finished. Your photo has not changed. Ask again for a new result.',
  unavailable: 'Your photo was not ready, so the result was not kept. Press Keep again.',
  unavailableNoKeep: 'Your photo was not ready, so the result was not kept. Ask again for a new result.',
  uncertain: 'Keep may have finished, but this could not be confirmed. Check History before you ask again.',
  alreadyKept: 'This result was already kept. Check History if you do not see it.',
  /** The press never reached Keep: the result on screen was being replaced, or its checks were still running. */
  moved: 'The result was still changing, so it was not kept. Look at it again, then press Keep.',
  /** Typed "keep it" on a settled upscale result while viewing Before. */
  showingBefore: 'You are viewing Before, so switch back to the result and press Keep.',
  /** Typed "keep it" on a settled upscale result that is not shown on the photo. */
  pressKeep: 'This result is not shown on the photo, so press Keep to keep it.',
  next: 'Your photo has not changed. Ask again for a new result.',
} as const;

/**
 * What to tell the person after a Keep; null when it was kept, and when an earlier press is still running and will say
 * how it ended. "Your photo has not changed" is said only for outcomes that prove it. The switch has no default, so a new outcome does
 * not compile until it has a sentence. Only name the Keep button when `canKeepAgain` says it is shown.
 */
export function generalImageKeepProblem(publication: GeneralImagePublication, canKeepAgain = true): string | null {
  switch (publication.status) {
    case 'published': case 'running': return null;
    case 'already-kept': return GENERAL_IMAGE_KEEP_PROBLEM_COPY.alreadyKept;
    case 'invalid':
      if (!publication.reason) return GENERAL_IMAGE_KEEP_PROBLEM_COPY.invalid;
      // This reason already ends with what to do.
      return publication.reason === PIXEL_LOCK_COPY.missingCanonicalRegion ? publication.reason
        : `${publication.reason} ${GENERAL_IMAGE_KEEP_PROBLEM_COPY.next}`;
    case 'failed': return canKeepAgain ? GENERAL_IMAGE_KEEP_PROBLEM_COPY.failed : GENERAL_IMAGE_KEEP_PROBLEM_COPY.failedNoKeep;
    case 'cancelled': return canKeepAgain ? GENERAL_IMAGE_KEEP_PROBLEM_COPY.cancelled : GENERAL_IMAGE_KEEP_PROBLEM_COPY.cancelledNoKeep;
    case 'unavailable': return canKeepAgain ? GENERAL_IMAGE_KEEP_PROBLEM_COPY.unavailable : GENERAL_IMAGE_KEEP_PROBLEM_COPY.unavailableNoKeep;
    case 'stale': case 'uncertain':
      return GENERAL_IMAGE_KEEP_PROBLEM_COPY[publication.status];
  }
}

/** What an earlier Keep of this result decided, for a press the panel refuses itself; null when none may have landed. */
export function generalImageEarlierKeep(view: GeneralImageTaskView, candidateId: string | null, reported?: GeneralImagePublication): GeneralImagePublication | null {
  if (view.notice?.kind === 'publication-uncertain' || reported?.status === 'uncertain') return { status: 'uncertain' };
  return view.steps.some(step => step.taskId === view.taskId && step.candidateId === candidateId) ? { status: 'already-kept' } : null;
}

/** The failure card already says these two in full, so the Keep sentence is not said twice. */
export function failureCardSaysKeepProblem(view: GeneralImageTaskView): boolean {
  return view.phase === 'failed' && (view.terminalReason === 'source-changed' || view.notice?.kind === 'publication-uncertain');
}
