/** Copy owned by the persistent action bar of an engine request. */
export const GENERAL_IMAGE_ACTION_COPY = Object.freeze({
  taskActions: 'Request Actions',
  direction: 'Direction for this request',
  directionPlaceholder: 'Tell it what to change',
  replaceQueuedDirection: 'Replace Queued Direction',
  /** The queued follow-up row: when the words will count, read from the step the request is in. */
  queuedWaitingForDraft: 'Waiting for this draft to finish',
  queuedWithFirstDraft: 'Goes in with the first draft',
  queuedOnContinue: 'Goes in when you continue',
  /** The row's last moment, once the request has taken the follow-up up. */
  queuedTaken: 'Using this now',
  variantsDraining: 'Waiting for the canceled image variants to finish before another request can start.',
  variantsPending: 'Finish the image variants before keeping a result. Resume a paused request to continue, or Stop to cancel it.',
  keepGoing: 'Keep Going',
  /** After a failure: the same request, photo and choices, started again by this click. */
  tryAgain: 'Try Again',
  /** After Stop, with a direction typed: the box's one button continues the request in that direction. */
  continueWithDirection: 'Continue With Direction',
  /** A partial result, outside Details: what is done and what is left. */
  partialProgress: (done: number, total: number, left: string) => `${done} of ${total} done · left: ${left}`,
  partialLeft: (left: string) => `Left: ${left}`,
});
