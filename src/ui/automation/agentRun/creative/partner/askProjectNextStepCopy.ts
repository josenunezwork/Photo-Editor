/**
 * The line under a kept project photo in Ask that says what is left in its run, and the button back to Review.
 * Plain words for the person; the hold reasons themselves never show.
 */
import type { ContextHoldReason } from '@/lib/automation/project/context/contextTypes';

const SIZE: readonly ContextHoldReason[] = ['source-enlargement-required', 'source-resource-limit'];
const CUTOUT: readonly ContextHoldReason[] = [
  'admitted-matte-required', 'contradicts-classical-mask', 'cropped-at-source-frame', 'edge-disagreement',
  'empty-subject', 'implausible-subject-size', 'local-object-model-unavailable', 'local-segmenter-unavailable',
  'low-contrast', 'matte-confidence-too-low', 'matte-confidence-unavailable', 'model-unsure', 'more-than-one-product',
  'no-subject', 'not-separated', 'person-or-animal', 'split-subject', 'stale-subject-evidence',
  'subject-evidence-unavailable', 'subject-prompt-not-found',
];
const MARKS: readonly ContextHoldReason[] = [
  'adjacent-text-or-marks', 'detached-ink-islands', 'edge-text-or-marks', 'invalid-margin-marks',
  'invalid-mark-evidence', 'invalid-replacement-mark', 'logo-aspect-mismatch', 'logo-differs', 'logo-residual',
  'logo-uncertain', 'margin-text', 'mark-not-on-plain-background', 'mark-not-visible', 'mark-overlap', 'overlay-text',
  'possible-overlay-text', 'stale-mark-evidence',
];
const TONE: readonly ContextHoldReason[] = [
  'comparable-tone-evidence-unavailable', 'native-tone-node-unavailable', 'reference-profile-required',
  'reference-tone-cap-exceeded', 'reference-white-point-unavailable', 'shadow-policy-conflict',
];
const CHECK: readonly ContextHoldReason[] = ['product-body-altered', 'method-check-failed', 'failed-checks'];

const PHRASE: ReadonlyMap<ContextHoldReason, string> = new Map<ContextHoldReason, string>([
  ...SIZE.map(reason => [reason, 'size'] as const),
  ...CUTOUT.map(reason => [reason, 'the cutout'] as const),
  ...MARKS.map(reason => [reason, 'logos or text'] as const),
  ...TONE.map(reason => [reason, 'tone'] as const),
  ...CHECK.map(reason => [reason, 'a check'] as const),
  ['stale-source', 'a changed photo'],
]);

/** The words after "held for", or null when the reason has no plain name (the line then says "the same reason"). */
export function askProjectHoldPhrase(reason: ContextHoldReason): string | null {
  return PHRASE.get(reason) ?? null;
}

export const ASK_PROJECT_NEXT_STEP_COPY = {
  backToReview: 'Back to Review',
  /** `remaining` more photos in the run are held for the same reason. */
  more(remaining: number, phrase: string | null): string {
    const photos = remaining === 1 ? '1 more photo in this run is' : `${remaining} more photos in this run are`;
    return `${photos} held for ${phrase ?? 'the same reason'}.`;
  },
  /** No other photo in the run is still held for this reason. */
  last(phrase: string | null): string {
    return phrase === null ? 'That was the last photo in this run held for this reason.' : `That was the last photo held for ${phrase} in this run.`;
  },
  /** The run could not say why this photo was held, so it counts nothing. */
  unknown: 'Other photos from this run may still be waiting in Review.',
} as const;
