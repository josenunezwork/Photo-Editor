import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import type { GeneralImagePublication, GeneralImageTaskView } from '@/lib/automation/generalImage/types';

/** One sentence for what happened to a Keep that did not land, and one for what to do next. */
export const GENERAL_IMAGE_KEEP_PROBLEM_COPY = {
  invalid: 'This result could not be kept. Your photo has not changed. Ask again for a new result.',
  failed: 'Keep did not finish. Your photo has not changed. Press Keep again, or ask again if that does not work.',
  stale: 'Your photo changed after this result was made, so it was not kept. Ask again to start from the photo as it is now.',
  cancelled: 'Keep was stopped before it finished. Your photo has not changed. Press Keep again, or ask again.',
  unavailable: 'Your photo was not ready, so the result was not kept. Press Keep again.',
  uncertain: 'Keep may have finished, but this could not be confirmed. Check History before you ask again.',
  /** The press never reached Keep: the result on screen was being replaced, or its checks were still running. */
  moved: 'The result was still changing, so it was not kept. Look at it again, then press Keep.',
  next: 'Your photo has not changed. Ask again for a new result.',
} as const;

/**
 * What to tell the person after a Keep; null only when it was kept. The switch has no default, so a new outcome does
 * not compile until it has a sentence.
 */
export function generalImageKeepProblem(publication: GeneralImagePublication): string | null {
  switch (publication.status) {
    case 'published': return null;
    case 'invalid':
      if (!publication.reason) return GENERAL_IMAGE_KEEP_PROBLEM_COPY.invalid;
      // This reason already ends with what to do.
      return publication.reason === PIXEL_LOCK_COPY.missingCanonicalRegion ? publication.reason
        : `${publication.reason} ${GENERAL_IMAGE_KEEP_PROBLEM_COPY.next}`;
    case 'failed': case 'stale': case 'cancelled': case 'unavailable': case 'uncertain':
      return GENERAL_IMAGE_KEEP_PROBLEM_COPY[publication.status];
  }
}

/** The failure card already says these two in full, so the Keep sentence is not said twice. */
export function failureCardSaysKeepProblem(view: GeneralImageTaskView): boolean {
  return view.phase === 'failed' && (view.terminalReason === 'source-changed' || view.notice?.kind === 'publication-uncertain');
}
