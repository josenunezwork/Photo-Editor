export const GENERAL_IMAGE_QUALITY_REVIEW_COPY = {
  stopped: 'Review was stopped before it finished. You can still keep this result.',
  invalid: 'The model review returned evidence that could not be placed on the photo.',
  reviewUnfinished: 'The model review could not finish.',
  reviewReceiptInvalid: 'The model review returned an invalid receipt.',
  inspectionUnfinished: 'The model review could not finish its close-up check.',
  reviewInvalid: 'The model review returned an unusable answer.',
  unavailable: 'The offered image views could not be bound to this review.',
} as const;
