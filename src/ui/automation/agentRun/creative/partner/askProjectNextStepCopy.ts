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
  backToProject: 'Back to project',
  /**
   * The offer's own button: the kept request, drafted on the `count` other photos that need you for the same reason. An
   * engine repeat sends each photo and may cost money, so its label says the image engine will do it.
   */
  repeat(count: number, phrase: string | null, engine: boolean): string {
    const photos = count === 1 ? 'the other photo that needs' : `the other ${countNoun(count, 'photo')} that need`;
    return `Try the same on ${photos} you for ${phrase ?? 'the same reason'}${engine ? ' with the image engine' : ''}`;
  },
  /** Beside Back to Review when a held photo arrives from Review's Fix > Ask; `reason` is `askHeldPhotoAnswer`'s phrase. */
  heldInReview(reason: string): string {
    return `This photo needs you: ${reason}.`;
  },
  /** `remaining` more photos in the run need you for the same reason. */
  more(remaining: number, phrase: string | null): string {
    const photos = remaining === 1 ? '1 more photo in this run needs' : `${remaining} more photos in this run need`;
    return `${photos} you for ${phrase ?? 'the same reason'}.`;
  },
  /** No other photo in the run is still needs you for this reason. */
  last(phrase: string | null): string {
    return phrase === null ? 'That was the last photo in this run that needed you for this reason.' : `That was the last photo that needed you for ${phrase} in this run.`;
  },
  /** The run could not say why this photo was held, so it counts nothing. */
  unknown: 'Other photos from this run may still be waiting in Review.',
} as const;
