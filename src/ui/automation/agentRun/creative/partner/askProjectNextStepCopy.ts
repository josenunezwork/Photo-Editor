/**
 * The line under a kept project photo in Ask that says what is left in its run, and the button back to Review.
 * Plain words for the person; the hold reasons themselves never show.
 */
import { countNoun } from '@/lib/shell/copyFormat';
import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';
import { holdReasonPhrase } from '@/lib/automation/project/context/contextWhyCopy';

/** The words after "need you for", or null when the reason has no plain name (the line then says "the same reason"). */
export function askProjectHoldPhrase(reason: ContextHoldReason): string | null {
  return holdReasonPhrase(reason);
}

export const ASK_PROJECT_NEXT_STEP_COPY = {
  backToReview: 'Back to Review',
  /** Quiet way back to the project's grid under a kept photo; the run's results are on the grid, not in Review. */
  backToProject: 'Back to Project',
  /**
   * The offer's own one-line button: the kept request, drafted on the `count` other photos the sentence above it names.
   * An engine repeat sends each photo and may cost money, so its label says the Image Engine will do it and ends in an
   * ellipsis (the sharing choice and spend prompt come next).
   */
  repeat(count: number, engine: boolean): string {
    return `Try the Same on ${countNoun(count, 'Photo')}${engine ? ' with the Image Engine…' : ''}`;
  },
  /** Beside Back to Review when a held photo arrives from Review's Fix > Ask; `reason` is `askHeldPhotoAnswer`'s phrase. */
  heldInReview(reason: string): string {
    return `This photo needs you: ${reason}.`;
  },
  /** `remaining` more photos in the run need you for the same reason; `inRun: false` drops "in this run". */
  more(remaining: number, phrase: string | null, inRun = true): string {
    const run = inRun ? ' in this run' : '';
    const photos = remaining === 1 ? `1 more photo${run} needs` : `${remaining} more photos${run} need`;
    return `${photos} you for ${phrase ?? 'the same reason'}.`;
  },
  /**
   * The repeat offer's sentence: the count is on the pinned project row and on the button, so it names only the reason.
   */
  sameReason(phrase: string | null): string {
    return phrase === null ? 'Same reason as this photo.' : `Same reason: ${phrase}.`;
  },
  /** No other photo in the run still needs you for this reason. */
  last(phrase: string | null): string {
    return phrase === null ? 'That was the last photo in this run that needed you for this reason.' : `That was the last photo that needed you for ${phrase} in this run.`;
  },
  /** The run could not say why this photo was held, so it counts nothing. */
  unknown: 'Other photos from this run may still be waiting in Review.',
} as const;
