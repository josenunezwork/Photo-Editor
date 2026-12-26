import type { GeneralImageCandidate, GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as RESULT_COPY } from './generalImageCanvasResultCopy';
import { generalImageEngineProblemWords, generalImageFailureCause, generalImageNothingDelivered, requiresGeneralImageFreshTask } from './generalImageRecoveryContext';
import { GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN, GENERAL_IMAGE_RECOVERY_COPY as RECOVERY_COPY } from './generalImageRecoveryCopy';
import { GENERAL_IMAGE_COPY } from './generalImageCopy';
import { GENERAL_IMAGE_OPERATION_COPY } from '@/lib/automation/generalImage/operationPlanCopy';
import { formatGeneralImageMoney } from '@/lib/automation/generalImage/money';
import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { PERSPECTIVE_STRAIGHTEN_COPY } from '@/lib/automation/generalImage/perspectiveStraightenRequest';
import { readSceneStagingRequest, SCENE_STAGING_COPY } from '@/lib/automation/generalImage/sceneStagingRequest';

export type GeneralImageFailureActionKind = 'try-again' | 'try-on-device' | 'change-request' | 'pair-again' | 'new-request' | 'longer-way';

export const GENERAL_IMAGE_FAILURE_HELP_COPY = Object.freeze({
  actions: Object.freeze({
    'try-again': 'Try Again',
    'try-on-device': 'Try on Device',
    'change-request': 'Change the Request',
    'longer-way': 'Try the Longer Way',
  }),
});

export interface GeneralImageFailureHelp {
  readonly sentence: string;
  readonly action: GeneralImageFailureActionKind;
  readonly actionLabel: string;
}

export interface GeneralImageFailureHelpOptions {
  readonly selected: GeneralImageCandidate | null;
  readonly canRetry: boolean;
  readonly canRetryExpired: boolean;
  readonly canTryOnDevice: boolean;
  readonly lostWorkerConnection?: boolean;
  /** The request ran without an image service, so nothing could draw new lettering, logos or objects. */
  readonly withoutImageService?: boolean;
  /** Money alone kept a whole-photo call from being offered: the engine's per-image limit, or this request's image limit. */
  readonly wholePhotoBlocked?: GeneralImageWholePhotoBlock | null;
}

export interface GeneralImageWholePhotoBlock {
  readonly kind: 'engine-limit' | 'image-limit';
  readonly neededMicros: number;
  readonly limitMicros: number;
}

/**
 * Why a whole-photo call could not be offered on money alone, or null: the engine's per-image limit is below what the
 * service needs for one, or the request's image limit is below the engine's per-image hold.
 */
export function generalImageWholePhotoBlock(
  service: Readonly<{ maxCostMicrosPerCall: number }> | null, wholePhotoMinimumMicros: number | null, imageLimitMicros: number,
): GeneralImageWholePhotoBlock | null {
  if (!service || imageLimitMicros <= 0) return null;
  if (wholePhotoMinimumMicros !== null && service.maxCostMicrosPerCall < wholePhotoMinimumMicros) {
    return { kind: 'engine-limit', neededMicros: wholePhotoMinimumMicros, limitMicros: service.maxCostMicrosPerCall };
  }
  return imageLimitMicros < service.maxCostMicrosPerCall
    ? { kind: 'image-limit', neededMicros: service.maxCostMicrosPerCall, limitMicros: imageLimitMicros } : null;
}

export function generalImageSpendingStopped(view: GeneralImageTaskView): boolean {
  return view.terminalReason === 'model-allowance'
    || view.delivery?.stopReason === 'model-allowance'
    || view.modelRefusalCause === 'allowance-exhausted';
}

function closedSentence(view: GeneralImageTaskView, selected: GeneralImageCandidate | null): string {
  if (view.notice?.kind === 'needs-clean-source') return view.notice.text;
  if (generalImageSpendingStopped(view)) return RESULT_COPY.spendingStopped;
  if (view.notice?.kind === 'publication-uncertain') return RESULT_COPY.uncertain;
  if (view.notice?.kind === 'continuation-refused') {
    return requiresGeneralImageFreshTask(view) ? RECOVERY_COPY.guidance.freshTask : RECOVERY_COPY.guidance.continuationRefused;
  }
  if (view.notice?.kind === 'retirement-failed') return RECOVERY_COPY.guidance.retirementFailed;
  if (view.notice?.kind === 'worker-changed') return RECOVERY_COPY.guidance.workerChanged;
  if (view.notice?.kind === 'worker-unavailable') return generalImageEngineProblemWords(view) ?? RECOVERY_COPY.guidance.workerUnavailable;
  if (view.phase === 'expired') return RESULT_COPY.timeExpired;
  if (view.phase === 'unsupported') return unsupportedSentence(view, false);
  return generalImageFailureCause(view)
    ?? (selected?.hardChecks === 'failed' ? RESULT_COPY.checkFailed : RECOVERY_COPY.safeError);
}

/** A scene request the engine refuses at admission: its summary is closed copy, and the same words are refused again. */
function sceneRefused(view: GeneralImageTaskView): boolean {
  return view.phase === 'unsupported' && view.terminalReason === 'planner-unsupported' && view.summary === SCENE_STAGING_COPY.unsupported;
}

function unsupportedSentence(view: GeneralImageTaskView, withoutImageService: boolean, wholePhotoBlocked: GeneralImageWholePhotoBlock | null = null): string {
  if (sceneRefused(view)) return view.summary;
  if (view.terminalReason === 'planner-unsupported'
    && (view.summary === PERSPECTIVE_STRAIGHTEN_COPY.scope || view.summary === PERSPECTIVE_STRAIGHTEN_COPY.unavailable
      || view.summary === PERSPECTIVE_STRAIGHTEN_COPY.fullViewScope || view.summary === PERSPECTIVE_STRAIGHTEN_COPY.fullViewChoice
      || view.summary === PERSPECTIVE_STRAIGHTEN_COPY.fullViewTooLarge
      || view.summary === PERSPECTIVE_STRAIGHTEN_COPY.unsupportedCombination)) return view.summary;
  if (view.terminalReason === 'glass-pane-limit') return GENERAL_IMAGE_OPERATION_COPY.multipleGlassPanes;
  // The person chose to leave the photo at the whole-photo stop: say what happened, not that the engine failed.
  if (view.summary === PIXEL_LOCK_COPY.wholePhotoHoldLeftNote) return view.summary;
  // The image service was on and a whole-photo call could not be offered on money alone: say so, and how to allow it.
  if (view.terminalReason === 'planner-unsupported' && !withoutImageService && wholePhotoBlocked) {
    const needed = formatGeneralImageMoney(wholePhotoBlocked.neededMicros), limit = formatGeneralImageMoney(wholePhotoBlocked.limitMicros);
    return wholePhotoBlocked.kind === 'engine-limit' ? PIXEL_LOCK_COPY.wholePhotoEngineLimit(needed, limit) : PIXEL_LOCK_COPY.wholePhotoImageLimit(needed, limit);
  }
  // The planner's own reason is model text and stays in Details; the closed fact that no image service ran
  // explains the most common refusal (new lettering, a logo, a new object) and what the person can do next.
  return view.terminalReason === 'planner-unsupported' && withoutImageService ? RESULT_COPY.unsupportedWithoutImageService : RESULT_COPY.unsupported;
}

/**
 * Closed one-sentence attention message for any request needing attention; never reads raw error or model text.
 */
export function generalImageAttentionSentence(view: GeneralImageTaskView, selected: GeneralImageCandidate | null): string {
  return closedSentence(view, selected);
}

/**
 * Maps a refused, failed or timed-out engine request without a keepable result to one plain sentence and one
 * sensible action, using closed controller state only so raw provider text can never appear.
 */
export function generalImageFailureHelp(
  view: GeneralImageTaskView,
  options: GeneralImageFailureHelpOptions,
): GeneralImageFailureHelp | null {
  if (view.taskId !== null && view.notice?.kind === 'image-provider-refused') {
    return { sentence: view.notice.text, action: 'change-request', actionLabel: GENERAL_IMAGE_COPY.newTask };
  }
  if (view.taskId === null) return null;
  if (view.notice) {
    const needsPairing = view.notice.kind === 'retirement-failed'
      || view.notice.kind === 'worker-changed'
      || view.notice.kind === 'worker-unavailable';
    return {
      sentence: closedSentence(view, options.selected),
      action: needsPairing ? 'pair-again' : 'new-request',
      actionLabel: needsPairing ? GENERAL_IMAGE_COPY.pairAgain : GENERAL_IMAGE_COPY.newTask,
    };
  }
  if (options.lostWorkerConnection) {
    return { sentence: RECOVERY_COPY.guidance.workerDisconnected, action: 'pair-again', actionLabel: GENERAL_IMAGE_COPY.pairAgain };
  }
  const hasKeepable = options.selected !== null && options.selected.hardChecks === 'passed';
  if (hasKeepable) return null;
  // One picture says itself why there is none; nothing more is sent until the person asks for the longer way. The planner
  // takes no new scene, so for those words only other words help; and what blocks the picture at its price blocks the planner.
  if (view.directPicture && view.phase === 'unsupported') {
    const action = view.directPictureNone?.blocked || readSceneStagingRequest(view.goal) ? 'change-request' : 'longer-way';
    return { sentence: view.summary, action, actionLabel: GENERAL_IMAGE_FAILURE_HELP_COPY.actions[action] };
  }

  const spending = generalImageSpendingStopped(view);
  const endedWithoutResult = view.phase === 'failed'
    || view.phase === 'unsupported'
    || view.phase === 'expired'
    || generalImageNothingDelivered(view)
    || spending;
  if (!endedWithoutResult) return null;

  const sentence = spending
    ? RESULT_COPY.spendingStopped
    : view.phase === 'expired'
      ? RESULT_COPY.timeExpired
      : view.phase === 'unsupported'
        ? unsupportedSentence(view, options.withoutImageService === true, options.wholePhotoBlocked ?? null)
        : generalImageFailureCause(view)
          ?? (options.selected?.hardChecks === 'failed' ? RESULT_COPY.checkFailed : GENERAL_IMAGE_FAILURE_CAUSE_UNKNOWN);

  let action: GeneralImageFailureActionKind;
  if (view.phase === 'expired' || view.terminalReason === 'expired') {
    action = options.canRetryExpired || options.canRetry ? 'try-again' : 'change-request';
  } else if (
    options.canTryOnDevice && (
      spending
      || view.modelRefusalCause === 'allowance-exhausted'
      || view.modelRefusalCause === 'provider-auth'
      || view.terminalReason === 'model-allowance'
      || view.terminalReason === 'model-call-limit'
      || (!options.canRetry && view.terminalReason === 'provider-unavailable')
    )
  ) {
    action = 'try-on-device';
  } else if (view.imageServiceFailure || view.terminalReason === 'glass-pane-limit' || sceneRefused(view)) {
    action = 'change-request';
  } else if (options.canRetry) {
    action = 'try-again';
  } else {
    action = 'change-request';
  }

  return Object.freeze({
    sentence,
    action,
    actionLabel: GENERAL_IMAGE_FAILURE_HELP_COPY.actions[action],
  });
}
