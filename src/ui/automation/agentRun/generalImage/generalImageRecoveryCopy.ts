import type { GeneralImageTaskTerminalReason } from '@/lib/automation/generalImage/types';
import { APP_NAME } from '@/lib/brand';

export const GENERAL_IMAGE_RECOVERY_COPY = {
  submittedGoal: 'Submitted request',
  workingResult: 'Current working result',
  workingResultPartial: 'This working result has passed review, and requirements remain unmet.',
  earlierDirectionReview: 'Reviewed for an earlier direction.',
  noWorkingResult: 'No current working result has passed review for this request.',
  unmet: 'Still unmet',
  /** The status region's accessible name; it has no visible heading. */
  taskStatus: 'Request status',
  reviewStatus: 'Selected result status',
  revisionNeeded: 'The selected result needs revision. Its critique does not approve this result; inspect the review findings before deciding what to change.',
  reviewRejected: 'The reviewer rejected the selected result. Inspect the review findings before deciding what to change.',
  reviewConcern: 'The model checked this result without confirming it. Its advice does not prevent you from keeping it.',
  reviewMissing: 'The selected result has no completed model review. Its preview and measurements do not establish that the request was fulfilled.',
  reviewNotCurrent: 'The selected result has no review for the current direction. Earlier feedback does not approve the revised request.',
  hardChecksFailed: 'The selected result failed its hard checks. It is not a verified result.',
  methodRequirementsUnmet: 'Method requirements remain unmet. An image result or visual critique does not establish that a reusable method was tested or reused successfully.',
  /**
   * An action the panel itself refused while the request is not failed; the words of that refusal are never shown here.
   * It says what happened and the way forward; it cannot promise the photo is unchanged, because steps kept earlier in
   * the same request stay on it.
   */
  safeError: 'That step didn’t go through. Try it again, or start a new request.',
  /**
   * The reassurance line under a stopped request's sentence, said only where the runtime state guarantees it
   * (generalImageFailureReassurance): nothing was kept, or a draft is still showing and nothing is applied until Keep.
   */
  reassurance: Object.freeze({
    unchanged: 'Your photo is unchanged.',
    draft: 'Your draft is still here; nothing is applied until you keep it.',
  }),
  /**
   * Try Again's consent, in two sentences beside the button and under its hold line (ADR 0092: what Start disclosed,
   * said again). The first names the recipient and what is sent, previews included; the second the model limit and,
   * when image services are allowed, that an image costs what the service reports and an empty reply may retry once.
   * The per-image hold is the line above, so it is not repeated here. `action` is the label of the button that sends it.
   */
  retrySharing: (recipient: string | null, previews = false, action = 'Try Again') => `${action} sends the same request and the photo’s name and size${previews ? ', with previews of your photo,' : ''} to ${recipient ?? 'the engine’s model'}${previews ? '' : '; previews stay off'}.`,
  retryCharges: (modelLimit: string, imageServices: boolean) => imageServices
    ? `Model charges stay within your ${modelLimit} limit; an image costs what the service reports, and an empty reply may retry once.`
    : `Model charges stay within your ${modelLimit} limit; no image service is used.`,
  /** The one fact the old generic advice carried that nothing else shows; it sits in Details. */
  retryNotGuaranteed: 'Whether trying again will succeed is not known in advance.',
  guidance: {
    stopped: 'This request is stopped. Look over any result it kept; a new request is needed for further work.',
    stoppedContinuable: 'This request is stopped. Continue Request starts a follow-up on the current photo within what remains of its limits; nothing runs until you choose it.',
    expiredContinuable: 'This request reached its time limit. Continue Request starts a follow-up on the current photo within what remains of its limits; nothing runs until you choose it.',
    transitionPending: 'The current action is still settling. Wait for its outcome before choosing another action.',
    held: 'This request is paused between steps. Choose Resume to carry on, or add a direction if the request has changed.',
    holdRequested: 'A pause is requested. The current step may still be running; the request pauses after it.',
    proceed: 'Choose Keep Going to work on the parts of your request that are still open.',
    expired: 'The time limit was reached. Look over any result it kept, then narrow the request and choose New Request.',
    publicationUncertain: 'Publication is uncertain. Inspect the document and History before making another change; repeating the action could apply it twice.',
    workerChanged: 'The engine or its model changed during the request. Pair again before starting a new request.',
    workerDisconnected: 'The editor lost its connection to the engine. Check that it’s running, then pair again.',
    workerUnavailable: 'The paired engine is unavailable. Check that it’s running, then pair again.',
    retirementFailed: 'Pair the engine again before starting another request; the previous one could not be closed.',
    freshTask: 'This request cannot take more directions. Choose New Request to review the photo, sharing and spending limit, then choose Start; opening it starts nothing.',
    continuationRefused: 'The follow-up did not start: the current photo or selection could not be carried forward safely. Review them, then choose New Request.',
    modelCallLimit: 'This request has used all of its model calls, and changing what is shared does not restore them. Look over any result it kept, or carry on with the editor’s own tools.',
    modelAllowanceLimit: 'The spending limit is fully set aside (an upper estimate, not an invoice). Look over any result it kept, or carry on with the editor’s own tools.',
    needsInput: 'Answer the question with the missing detail. If your request already answers it, choose “Use My Original Request”, then Answer.',
    unsupported: 'Change what the request asks for, or narrow it, then choose New Request.',
    modelRefusal: {
      'request-too-large': 'Shorten the request or use a smaller photo, then choose New Request.',
      'call-over-limit': 'Shorten the request or use a smaller photo, then choose New Request.',
      'allowance-exhausted': 'Choose New Request and set a higher spending limit to continue.',
      'schema-rejected': `This looks like a compatibility issue in ${APP_NAME} rather than your sign-in or setup. Download a diagnostic to share when reporting it.`,
      'provider-rejected': 'Change the request before trying again. You can download a diagnostic to share when asking for help.',
      'provider-auth': 'Check the model key or sign-in, restart the engine, then choose New Request.',
      'provider-rate-limited': 'Wait a few minutes, then choose Try Again.',
      'provider-quota': 'Restart the engine with a different model to carry on now, or wait until the quota resets and choose New Request.',
      'provider-unavailable': 'Choose Try Again in a moment; if it keeps happening, check that the engine is still running.',
      'turn-deadline': 'Choose Try Again in a moment. If it keeps happening, start a new request with fewer changes.',
      'model-replaced': `Restart the engine with a different model, or update ${APP_NAME}, then choose New Request.`,
    },
    /** The retryable causes when Try Again is not on offer (a partial result, or choices changed since Start). */
    modelRefusalFresh: {
      'provider-rate-limited': 'Wait a few minutes, then choose New Request.',
      'provider-unavailable': 'Choose New Request in a moment; if it keeps happening, check that the engine is still running.',
      'turn-deadline': 'Choose New Request in a moment, or narrow the request.',
    },
    incomplete: 'Look over the result and what is still open, then add a direction or choose New Request.',
    /** A failed request whose Try Again would send exactly what its Start sent. */
    failed: 'Choose Try Again to send the same request with the same photo and choices, or New Request to change it.',
    /** A failed request Try Again cannot repeat (its choices changed, or it came from a collection). */
    failedFresh: 'Choose New Request to start it again.',
  },
  taskSummary: 'Latest summary',
  candidateCritique: 'Selected result review',
  rejectedCritiques: 'Rejected result reviews',
  useOriginal: 'Use My Original Request',
  referenceAnswer: 'Use the attached reference photo.',
  referenceSharing: 'Answer sends the attached reference to the engine using this request’s sharing choices and spending limits.',
  draftMeaning: 'This fills the answer draft. Review it, then choose Answer to submit.',
  viewWorking: 'View Working Result',
} as const;

/**
 * What failed, in one sentence, chosen from the closed terminal reason the controller recorded. The controller's own
 * error text can contain provider details, so the activity view omits failure summaries.
 */
export const GENERAL_IMAGE_FAILURE_CAUSE_COPY: Readonly<Partial<Record<GeneralImageTaskTerminalReason, string>>> = Object.freeze({
  // The engine already repaired mechanical slips and retried once; what is left is one plain next step beside Try Again.
  'invalid-proposal': 'The model’s plan couldn’t be used this time; try again or reword the request.',
  'provider-unavailable': 'No usable answer came back from the engine.',
  'model-allowance': 'The spending limit could not cover the next model request.',
  'model-call-limit': 'This request used all of its model calls.',
  'repair-limit': 'This request used all of its repair calls.',
  'invalid-receipt': 'A charge record from the model or image service failed its check.',
  'quality-evidence-unavailable': 'The previews needed to check the result could not be prepared.',
  'criteria-unavailable': 'The revised request could not be prepared for the engine.',
  'diagnostic-failed': 'A measurement the engine ran didn’t give a usable result.',
  'inspection-limit': 'This request hit its close-up check limit before finishing. Try again, or start a new request for a smaller area.',
  'method-limit': 'A method trial reached its limit.',
  'variants-partial': 'None of the image variants gave a usable result.',
  'planner-unsupported': 'The model reported that it cannot make this change.',
  'glass-pane-limit': 'The photo has several glass panes that cannot be kept consistent in one pass.',
  'uncertain-stopped': 'The review could not confirm the result. Try again, or reword the request.',
  'stalled-no-progress': 'The engine stopped after several attempts made no measurable progress.',
  'people-unchecked': 'People could not be checked automatically — review faces and skin before keeping.',
  expired: 'The time limit was reached before a result was ready.',
  'source-changed': 'The photo changed after this request started; choose New Request, capture the current photo, then start again.',
  // `internal` covers several closed ends; it says one plain thing. A refused model turn or an unreadable spending record
  // can outlive the end that set it on the view, so neither is ever named here as the cause.
  internal: 'The editor hit an unexpected problem and stopped this request.',
});
export const GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN = 'This request stopped before it finished.';
