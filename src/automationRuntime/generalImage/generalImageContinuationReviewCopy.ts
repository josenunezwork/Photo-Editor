export const GENERAL_IMAGE_CONTINUATION_REVIEW_COPY = {
  reviewUnavailable: 'The exact input for reviewing this result could not be verified. Automatic review stopped; the returned result is available for human review.',
  compositeReviewRequired: 'This image-derived result requires a fresh independent expert review before Keep. Its exact review could not be completed.',
  compositeUnavailable: 'The composed result could not be registered for local correction. It remains available for independent final review.',
  correctionUnavailable: 'A local correction needs its exact reviewed input and a reserved expert review. No correction was sent.',
  correctionReviewOnly: 'This image-derived result is review-only outside its registered local correction route. Use REPAIR and ORIGINAL only when localRepairInput is offered; ordinary references, CURRENT, methods and private artifact reuse remain unavailable.',
  capacity: 'The exact input result and its child review do not fit the remaining retained-image capacity. No image request was sent.',
} as const;
