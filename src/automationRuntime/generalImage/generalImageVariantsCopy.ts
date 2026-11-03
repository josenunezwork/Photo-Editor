import { countNoun } from '@/lib/shell/copyFormat';

export const GENERAL_IMAGE_VARIANTS_COPY = {
  unavailable: 'Image variants need available image, expert review, selection, pixel and candidate capacity. No image-service request was sent.',
  invalid: 'The image-variant response could not be bound to this task. Its full reservation remains held.',
  partial: 'No current accepted variant was selected. Any returned candidates remain available for review.',
  stale: 'The task changed during image variants. Late results cannot change the selected result.',
  failed: 'The image-variant request failed. Uncertain reservations remain held.',
  reviewUnavailable: 'Independent expert review could not finish for this variant.',
  admitted: (count: number, imageMicros: number, reviewMicros: number, selectorMicros: number) => `${countNoun(count, 'image variant')} admitted: up to ${money(imageMicros)} for images, ${money(reviewMicros)} for initial expert reviews and ${money(selectorMicros)} for one conditional selection call (${money(imageMicros + reviewMicros + selectorMicros)} total), within the existing allowance.`,
  armFailed: (kind: string, dispatch: string) => `An image variant failed (${kind}; ${dispatch}).`,
  settled: (count: number) => `${countNoun(count, 'image-variant outcome')} settled before independent review.`,
} as const;

function money(micros: number): string { return `$${(micros / 1_000_000).toFixed(6)}`; }
