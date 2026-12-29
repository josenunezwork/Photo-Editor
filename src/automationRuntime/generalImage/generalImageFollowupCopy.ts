import { composeFollowupGoal } from '@/lib/automation/generalImage/followupGoal';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/generalImageLimits';

/** Why a request takes no further pass. */
export type FollowupLimitReason = 'passes' | 'spending';

export const FOLLOWUP_LIMIT_COPY: Readonly<Record<FollowupLimitReason, string>> = {
  passes: `This request has used all ${String(GENERAL_IMAGE_LIMITS.maxAssignmentTasks)} of its passes. Your current result is still here: choose Keep, then New Request to go on from it.`,
  spending: 'There isn’t enough of your spending limit left for another pass. Your current result is still here: choose Keep, then New Request with a higher limit to go on from it.',
};

export const GENERAL_IMAGE_FOLLOWUP_COPY = {
  steps: 'Your steps', original: 'Original', step: (step: number) => `Step ${String(step)}`,
  strength: 'Result strength', followup: 'Refine this result',
  less: 'A bit less', detail: 'Preserve fine detail', removal: 'Preserve surrounding texture', lighting: 'Soften the light', background: 'Blend the background edges', retry: 'Try again', undo: 'Undo that',
  /** What the result bar's Try Again sends: one more try at the same request, arriving as a new version. newestRequest.ts knows it is a button's label. */
  tryAgainWords: 'Try this again a different way, keeping everything I did not ask to change.',
  cost: (model: string, image: string) => `Model budget · ${model} left · Image budget · ${image} left`,
  unsupported: 'That change didn’t come out right, so your current result is still here. Try saying it another way, or mark the area to change.',
  unsupportedNext: 'Your current result is still here. Try saying it another way, or mark the area to change.',
  full: 'This result is already at full strength.',
  nativeUnavailable: 'That editable step needs a new engine pass; the kept photo is still here.',
  replanFrame: (original: string, reply: string) => composeFollowupGoal(original, reply, 'original'),
  native: 'This editable result can be kept as it is; strength changes need a pixel result.',
  workerChanged: 'The engine or its prices changed; review the connection before sending another request.',
  uncertain: 'Keep may have completed; check History before starting another request.',
  closed: 'The photo changed; open a new request to continue.',
  frameAreaMoved: 'Start a new request with an area marked on the reframed photo.',
  kept: 'Kept. You can keep refining this photo.',
  stopped: 'Stopped.',
  /** `why`: what the run that gave no picture says of itself. */
  noNewPicture: (why: string) => `${why} Your earlier picture is still here.`,
} as const;
