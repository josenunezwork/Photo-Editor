import { GeneralImageImageServiceError } from './errors';
import { declaredExtraPaidSlots, plannedExtraSlotHolds, shownTurnExtraSlots, turnMaySendGraphicPrint, type PaidTurnSlotKind } from './paidTurnCalls';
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

/** The controller switches that decide which extra paid call slots a turn declares (`GeneralImageTaskControllerOptions`). */
export interface GeneralImagePaidTurnRoutes {
  readonly paidGraphicPrint?: boolean;
  /** Absent means 'off'. */
  readonly nearMissSecondPaid?: 'auto' | 'off';
}

/**
 * The options a screen builds a task controller with: the screen routes, and for a pass begun where no paid line was
 * shown (Ask's composer after a Keep) a one-call Start. The routes stay on, so the controller records every later turn
 * as the panel's controls word it.
 */
export function screenControllerPaidOptions(turn?: Readonly<{ oneCall?: boolean }>): GeneralImagePaidTurnRoutes & Readonly<{ oneCallStart?: boolean }> {
  return turn?.oneCall ? { ...GENERAL_IMAGE_SCREEN_PAID_ROUTES, oneCallStart: true } : GENERAL_IMAGE_SCREEN_PAID_ROUTES;
}

/**
 * The routes the product screens build every task controller with (GeneralImageTaskHost) and word every paid control
 * with (GeneralImageTaskPanel): one object, so a control is worded from the same switch that plans its turn. The
 * near-miss second call is on (owner 2026-11-20 "refine near-miss results"; draft ADR g-nearmissui).
 */
export const GENERAL_IMAGE_SCREEN_PAID_ROUTES: GeneralImagePaidTurnRoutes = Object.freeze({ nearMissSecondPaid: 'auto' });

/**
 * The extra call slots a turn declares beside its first call; the controller plans exactly these and the paid
 * controls show them, so the two cannot differ. `start`: a turn begun by `start` (Start, a retry, and every follow-up
 * pass, which is a fresh `start`); a continuation of a stopped task (`start` false) never gets the near-miss slot.
 * `turn` null: the input is not known yet (the controller's first view).
 */
export function paidTurnExtraSlots(
  turn: Parameters<typeof turnMaySendGraphicPrint>[0] | null,
  routes: GeneralImagePaidTurnRoutes,
  start: boolean,
): readonly PaidTurnSlotKind[] {
  return declaredExtraPaidSlots({
    graphicPrintRetry: routes.paidGraphicPrint !== false && turn !== null && turnMaySendGraphicPrint(turn),
    nearMissRefine: start && routes.nearMissSecondPaid === 'auto',
  });
}

/**
 * The slots a follow-up pass declares: a fresh `start` whose input carries no approved references (the follow-up
 * controller strips them), so never the print retry, and the near-miss slot when the routes have it on.
 */
export function followupPassExtraSlots(routes: GeneralImagePaidTurnRoutes | null | undefined): readonly PaidTurnSlotKind[] {
  return paidTurnExtraSlots(null, routes ?? {}, true);
}

export interface PendingPaidActionDescription {
  readonly images: number;
  readonly heldMicros: number;
  /**
   * Present for a turn whose routes may ask the service more than once for its one image: the most paid calls the
   * turn may make (1 when the allowance covers no second one). `heldMicros` is then the most all of them hold.
   */
  readonly tries?: number;
}

export interface PendingPaidActionState {
  readonly entry: GeneralImagePaidEntryPointId;
  readonly allowImageServices: boolean;
  readonly perImageMicros: number | null | undefined;
  readonly selectedCandidateCount?: 1 | 3;
  readonly view?: GeneralImageTaskView | null;
  /** What the allowance still covers; a turn is shown with only the extra call slots this covers. */
  readonly remainingAllowanceMicros?: number | null;
  /** The most the service holds for any one call; it sets each extra slot's hold. Absent: `perImageMicros`. */
  readonly maxCallHoldMicros?: number | null;
  /**
   * The extra call slots a Start with what is in the form now would declare (`turnMaySendGraphicPrint` of the input
   * Start would send). The Start and Send-card lines show exactly these; the lines that begin a turn from an existing
   * task show the longer of these and that task's own (`view.paidStartExtraSlots`), so none shows fewer tries than
   * its turn may make. Absent: the view's.
   */
  readonly startExtraSlots?: readonly PaidTurnSlotKind[] | null;
  /**
   * The routes the controller behind these controls was built with. With the near-miss call on, the controls that can
   * begin a follow-up pass (follow-up chips, Send or a correction on a finished draft) word that pass's slots
   * (`followupPassExtraSlots`) instead of one image. Absent: the near-miss call is off and they show one image.
   */
  readonly routes?: GeneralImagePaidTurnRoutes | null;
  /**
   * The hold a first call beside a marked area is limited to (`regionalImageDisclosedHoldMicros`). The spend ledger
   * plans a marked-area turn's extra slots beside that first hold, so the controls that begin a turn whose scope they
   * cannot know (everything but Start and the Send card) plan beside the smaller of it and `perImageMicros`: they never
   * show fewer tries than the turn plans. Absent: `perImageMicros`.
   */
  readonly regionalFirstCallHoldMicros?: number | null;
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

/**
 * The holds of the extra call slots a Start or continuation turn would be planned with, beside its first call at
 * `perImage`. The controller plans the same turn with the largest hold for the first call and its own remainder,
 * so it never plans a slot this does not show.
 */
function startTurnExtraHolds(declared: readonly PaidTurnSlotKind[], state: PendingPaidActionState, perImage: number, scopeKnown = true): readonly number[] {
  const regional = state.regionalFirstCallHoldMicros;
  const firstPlanned = !scopeKnown && regional !== null && regional !== undefined && Number.isSafeInteger(regional) && regional > 0
    ? Math.min(perImage, regional) : perImage;
  return plannedExtraSlotHolds({
    declared,
    firstCallHoldMicros: firstPlanned,
    maxCallHoldMicros: Math.max(perImage, state.maxCallHoldMicros ?? 0),
    headroomMicros: state.remainingAllowanceMicros,
  });
}

/**
 * Computes the paid image count and combined hold that a paid control will send: exact for one image and for a
 * chosen batch; one image, its `tries` and their total hold when a turn's routes may make more than one paid call.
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
  // Holds of extra call slots counted in `images`; every other image is held at `perImage`.
  let extraHolds: readonly number[] = [];
  // A turn whose routes declare extra calls is always worded in tries, also when the allowance covers only one,
  // so the same control does not change form without saying why.
  const taskSlots = view?.paidStartExtraSlots ?? [];
  const declaresTries = taskSlots.length > 0;
  let countsTries = false;
  // `fromForm`: the turn is begun with what is in the form (Start, the Send card), so the form's answer is exact.
  const startTurn = (fromForm = false) => {
    const formSlots = state.startExtraSlots ?? null;
    const declared = formSlots === null ? taskSlots : fromForm ? formSlots : shownTurnExtraSlots(formSlots, taskSlots);
    extraHolds = startTurnExtraHolds(declared, state, perImage, fromForm);
    countsTries = declared.length > 0;
    return 1 + extraHolds.length;
  };
  // A turn that may be a fresh follow-up pass: one image, or that pass's declared slots when the routes plan any.
  const followupTurn = () => {
    const declared = followupPassExtraSlots(state.routes);
    if (declared.length === 0) return 1;
    extraHolds = startTurnExtraHolds(declared, state, perImage, false);
    countsTries = true;
    return 1 + extraHolds.length;
  };
  const activeTurn = () => {
    const remaining = remainingTurnImages(view);
    extraHolds = (pendingTurn?.remainingExtraHolds ?? []).slice(0, remaining);
    countsTries = pendingTurn !== null && !view?.humanCandidates && (declaresTries || extraHolds.length > 0);
    return remaining;
  };

  switch (state.entry) {
    case 'start':
    case 'send-card':
      images = state.selectedCandidateCount === 3 ? 3 : startTurn(true);
      break;
    case 'retry':
    case 'failure-retry':
    case 'let-it-see':
      images = state.selectedCandidateCount === 3 ? 3 : startTurn();
      break;
    case 'make-three':
    case 'try-more':
      images = 3;
      break;
    case 'start-again':
    case 'continue':
      images = startTurn();
      break;
    case 'proceed':
    case 'retry-option':
      images = 1;
      break;
    case 'followup-chips':
    case 'canvas-correction':
      images = followupTurn();
      break;
    case 'send':
      // Steering or resuming an active/held turn continues under that turn's remaining paid calls;
      // revoking an in-flight variant batch or starting a correction/continuation starts a new turn, which on a
      // finished draft may be a follow-up pass.
      images = view && ACTIVE_OR_HELD_TURN_PHASES.has(view.phase) && !view.imageVariantsPending
        ? activeTurn()
        : followupTurn();
      break;
    case 'whole-photo-confirm':
      if (pendingTurn && pendingTurn.pausedProposalImages !== null) {
        images = Math.max(0, pendingTurn.pausedProposalImages);
      } else {
        images = activeTurn();
      }
      break;
    case 'answer':
    case 'question-answer':
      images = activeTurn();
      break;
  }

  const normalizedImages = Math.max(0, Math.floor(images));
  // Calls that come from extra call slots are held at the sum of the slot holds, and the turn still makes one image.
  // Every other count (one image, a chosen batch, a paused proposal) stays exact at `perImage` each, with the same fields as before.
  const extras = extraHolds.slice(0, normalizedImages);
  const heldMicros = (normalizedImages - extras.length) * perImage + extras.reduce((sum, hold) => sum + hold, 0);
  return Object.freeze(countsTries && normalizedImages > 0
    ? { images: 1, heldMicros, tries: normalizedImages }
    : { images: normalizedImages, heldMicros });
}
