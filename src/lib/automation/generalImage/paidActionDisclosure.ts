import { GeneralImageImageServiceError } from './errors';
import { plannedPaidCallsForTurn } from './paidTurnCalls';
import type { GeneralImageImageReceipt, GeneralImageTaskView } from './types';

export function canAutoRetryPaidImageFailure(
  receipt: Pick<GeneralImageImageReceipt, 'usageStatus' | 'chargedMicros'> | null | undefined,
): boolean {
  return receipt?.usageStatus === 'not-billed-provider-docs' && receipt.chargedMicros === 0;
}

const EMPTY_IMAGE_FINISH_REASONS: ReadonlySet<string> = new Set([
  'INCOMPLETE', 'MAX_TOKENS', 'NO_IMAGE', 'IMAGE_OTHER', 'OTHER', 'STOP', 'COMPLETED', 'UNKNOWN',
]);

export function isAllowedEmptyImageFinishReason(reason: string | undefined): boolean {
  return reason === undefined || EMPTY_IMAGE_FINISH_REASONS.has(reason);
}

export function isVerifiedEmptyImageReply(error: unknown): boolean {
  if (!(error instanceof GeneralImageImageServiceError)) return false;
  const { receipt, diagnostic } = error;
  return error.dispatch === 'sent'
    && error.kind === 'invalid'
    && error.reason === undefined
    && error.imageProviderRefusal === undefined
    && receipt !== undefined
    && receipt.upstreamFailure === undefined
    && receipt.costStatus === 'actual'
    && receipt.usageStatus === undefined
    && Number.isSafeInteger(receipt.chargedMicros)
    && receipt.chargedMicros > 0
    && receipt.reservedMicros !== undefined
    && Number.isSafeInteger(receipt.reservedMicros)
    && receipt.chargedMicros <= receipt.reservedMicros
    && receipt.usage?.imageOutputTokens === 0
    && diagnostic !== undefined
    && (diagnostic.reason === 'response-envelope' || diagnostic.reason === 'image-count')
    && isAllowedEmptyImageFinishReason(diagnostic.finishReason);
}

/**
 * Single source-of-truth table declaring every UI entry point that can dispatch paid image work.
 * Both UI components (via `GeneralImagePaidHoldDisclosure`) and the disclosure policy / controller tests read this table.
 */
export const GENERAL_IMAGE_PAID_ENTRY_POINTS = Object.freeze([
  { id: 'start', controllerMethods: ['start'], component: 'GeneralImageActionBar.tsx', countMode: 'selected' },
  { id: 'send-card', controllerMethods: ['start'], component: 'GeneralImageSendCard.tsx', countMode: 'selected' },
  { id: 'retry', controllerMethods: ['start'], component: 'GeneralImageActionBar.tsx', countMode: 'selected' },
  { id: 'failure-retry', controllerMethods: ['start'], component: 'GeneralImageTaskPanel.tsx', countMode: 'selected' },
  { id: 'let-it-see', controllerMethods: ['start'], component: 'GeneralImageTaskPanel.tsx', countMode: 'selected' },
  { id: 'start-again', controllerMethods: ['continueAssignment', 'start'], component: 'GeneralImageTaskPanel.tsx', countMode: 'single' },
  { id: 'make-three', controllerMethods: ['continueWithThreeOptions'], component: 'GeneralImageTaskPanel.tsx', countMode: 'three' },
  { id: 'try-more', controllerMethods: ['tryThreeMore'], component: 'GeneralImageCandidateFilmstrip.tsx', countMode: 'three' },
  { id: 'retry-option', controllerMethods: ['retryFailedOption'], component: 'GeneralImageFailedOptions.tsx', countMode: 'single' },
  { id: 'continue', controllerMethods: ['continueAssignment'], component: 'GeneralImageActionBar.tsx', countMode: 'single' },
  { id: 'proceed', controllerMethods: ['proceed'], component: 'GeneralImageActionBar.tsx', countMode: 'single' },
  { id: 'send', controllerMethods: ['correct', 'steer', 'resume', 'send'], component: 'GeneralImageActionBar.tsx', countMode: 'pending-send' },
  { id: 'answer', controllerMethods: ['answer'], component: 'GeneralImageActionBar.tsx', countMode: 'pending-turn' },
  { id: 'whole-photo-confirm', controllerMethods: ['authorizeWholePhoto'], component: 'GeneralImageTaskPanel.tsx', countMode: 'paused-proposal' },
  { id: 'question-answer', controllerMethods: ['answer'], component: 'GeneralImageTaskPanel.tsx', countMode: 'pending-turn' },
  { id: 'followup-chips', controllerMethods: ['send'], component: 'GeneralImageFollowups.tsx', countMode: 'single' },
  { id: 'canvas-correction', controllerMethods: ['correct', 'steer'], component: 'GeneralImageRetry.tsx', countMode: 'single' },
] as const);

export type GeneralImagePaidEntryPointId = typeof GENERAL_IMAGE_PAID_ENTRY_POINTS[number]['id'];

/** Every controller / followup method that can initiate a paid image dispatch. */
export const GENERAL_IMAGE_PAID_CONTROLLER_METHODS = Object.freeze([
  'start',
  'answer',
  'authorizeWholePhoto',
  'correct',
  'steer',
  'resume',
  'proceed',
  'continueAssignment',
  'continueWithThreeOptions',
  'tryThreeMore',
  'retryFailedOption',
  'send',
] as const);

export interface PendingPaidActionDescription {
  readonly images: number;
  readonly heldMicros: number;
  /** True when `images` is a turn's maximum rather than an exact count: the turn may send fewer, never more. */
  readonly upTo?: true;
}

export interface PendingPaidActionState {
  readonly entry: GeneralImagePaidEntryPointId;
  readonly allowImageServices: boolean;
  readonly perImageMicros: number | null | undefined;
  readonly selectedCandidateCount?: 1 | 3;
  readonly view?: GeneralImageTaskView | null;
  /** What the allowance still covers; a multi-call turn is shown with only as many calls as this covers. */
  readonly remainingAllowanceMicros?: number | null;
}

const ZERO_PENDING_PAID_ACTION: PendingPaidActionDescription = Object.freeze({
  images: 0,
  heldMicros: 0,
});

const ACTIVE_OR_HELD_TURN_PHASES = new Set<GeneralImageTaskView['phase']>(['planning', 'experimenting', 'reviewing', 'held']);

function remainingTurnImages(view: GeneralImageTaskView | null): number {
  const pendingTurn = view?.pendingPaidTurn ?? null;
  if (pendingTurn) return Math.max(0, pendingTurn.remainingImages);
  return view?.humanCandidates ? 3 : 1;
}

/** Entry points that begin a Start or continuation turn, which may make the controller's declared calls. */
const START_TURN_ENTRIES: ReadonlySet<GeneralImagePaidEntryPointId> = new Set(['start', 'send-card', 'retry', 'failure-retry', 'let-it-see', 'start-again', 'continue']);

/**
 * The calls a Start or continuation turn would be planned with. The controller plans the same turn with the full
 * per-call hold and its own remainder, so it never plans more calls than this shows.
 */
function startTurnImages(state: PendingPaidActionState, perImage: number): number {
  return plannedPaidCallsForTurn({
    declaredCalls: state.view?.paidCallsPerStart ?? 1,
    perCallHoldMicros: perImage,
    headroomMicros: state.remainingAllowanceMicros,
  });
}

/**
 * Computes the paid image count and combined hold that a paid control will send: exact for one image and for a
 * chosen batch, the turn's maximum (`upTo`) when a turn may make more than one paid call.
 * Reads directly from the paused scope-replay proposal or the active turn's remaining paid calls
 * rather than falling back to a hardcoded single-image default.
 */
export function describePendingPaidAction(state: PendingPaidActionState): PendingPaidActionDescription {
  const perImage = state.perImageMicros ?? 0;
  if (!state.allowImageServices || !Number.isSafeInteger(perImage) || perImage <= 0) {
    return ZERO_PENDING_PAID_ACTION;
  }
  const view = state.view ?? null;
  const pendingTurn = view?.pendingPaidTurn ?? null;
  let images = 0;
  let turnMaximum = START_TURN_ENTRIES.has(state.entry) && state.selectedCandidateCount !== 3;

  switch (state.entry) {
    case 'start':
    case 'send-card':
    case 'retry':
    case 'failure-retry':
    case 'let-it-see':
      images = state.selectedCandidateCount === 3 ? 3 : startTurnImages(state, perImage);
      break;
    case 'make-three':
    case 'try-more':
      images = 3;
      break;
    case 'start-again':
    case 'continue':
      images = startTurnImages(state, perImage);
      break;
    case 'proceed':
    case 'retry-option':
    case 'followup-chips':
    case 'canvas-correction':
      images = 1;
      break;
    case 'send':
      // Steering or resuming an active/held turn continues under that turn's remaining paid calls;
      // revoking an in-flight variant batch or starting a correction/continuation starts a 1-image turn.
      images = view && ACTIVE_OR_HELD_TURN_PHASES.has(view.phase) && !view.imageVariantsPending
        ? remainingTurnImages(view)
        : 1;
      turnMaximum = images > 1 && pendingTurn !== null;
      break;
    case 'whole-photo-confirm':
      if (pendingTurn && pendingTurn.pausedProposalImages !== null) {
        images = Math.max(0, pendingTurn.pausedProposalImages);
      } else {
        images = remainingTurnImages(view);
        turnMaximum = pendingTurn !== null;
      }
      break;
    case 'answer':
    case 'question-answer':
      images = remainingTurnImages(view);
      turnMaximum = pendingTurn !== null;
      break;
  }

  const normalizedImages = Math.max(0, Math.floor(images));
  // More than one image from a turn's planned calls is a maximum. A chosen batch (three options, a paused
  // proposal) and every single image stay exact, with the same fields as before.
  return Object.freeze({
    images: normalizedImages,
    heldMicros: normalizedImages * perImage,
    ...(turnMaximum && normalizedImages > 1 ? { upTo: true as const } : {}),
  });
}
