import { formatGeneralImageMoney as money } from '@/lib/automation/generalImage/money';
import { countNoun } from '@/lib/shell/copyFormat';

export const GENERAL_IMAGE_VARIANTS_COPY = {
  humanChoice: 'Choose the option you like, then Keep.',
  multipliedLimit: 'Three options exceed the remaining image spending limit. No image request was sent.',
  unavailable: 'Image variants need available image, expert review, selection, pixel and candidate capacity. No image-service request was sent.',
  invalid: 'The image-variant response could not be bound to this task. Its full reservation remains held.',
  partial: 'No current accepted variant was selected. Any returned candidates remain available for review.',
  stale: 'The task changed during image variants. Late results cannot change the selected result.',
  failed: 'The image-variant request failed. Uncertain reservations remain held.',
  reviewUnavailable: 'Independent expert review could not finish for this variant.',
  revoking: 'Your direction is queued. The current image-variant batch is being stopped; planning resumes after the worker confirms its requests have settled.',
  revokeUnconfirmed: 'The worker has not confirmed that the image-variant batch stopped. Your direction stays queued and its reservations remain held. Steer again to retry, or Stop the task.',
  revoked: 'The worker confirmed the image-variant batch stopped. Unused review and selection holds and reservations for never-sent variant requests were released; sent or uncertain requests stay charged.',
  revokedFeedback: 'Image variants were stopped for a new direction. Re-plan before dispatching work.',
  withdrawn: 'The queued direction was withdrawn. The image-variant batch is still being stopped.',
  admitted: (count: number, imageMicros: number, reviewMicros: number, selectorMicros: number) => `${countNoun(count, 'image variant')} admitted: up to ${money(imageMicros)} for images, ${money(reviewMicros)} for initial expert reviews and ${money(selectorMicros)} for one conditional selection call (${money(imageMicros + reviewMicros + selectorMicros)} total), within the existing allowance.`,
  spendingLimit: 'This image request exceeds its spending allowance. Raise the image limit or use a less expensive image service before trying again.',
  armFailed: (kind: string, dispatch: string) => kind === 'billing' && dispatch === 'notSent' ? 'This image request exceeds its spending allowance. Nothing was sent.' : `An image variant failed (${kind}; ${dispatch}).`,
  settled: (count: number) => `${countNoun(count, 'image-variant outcome')} settled before independent review.`,
} as const;
