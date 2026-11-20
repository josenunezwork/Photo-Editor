import type { AutomationJobItem } from './types';

export const STALE_PROJECT_LOOK_MESSAGE = 'This look was made with an earlier version of the editor. Try it on samples again to keep using it.';
export const STALE_PROJECT_RUN_MESSAGE = 'This run was made with an earlier version of the editor. Run the look again.';
export const RETRY_STALE_PROJECT_LOOK_LABEL = 'Try Again on Samples';
export const STALE_PROJECT_LOOK_STEPS_MESSAGE = 'This look’s steps changed. Apply the updated look to refresh unkept photos — photos you’ve kept stay kept.';
export const APPLY_UPDATED_PROJECT_LOOK_LABEL = 'Apply Updated Look';

export function isStaleProjectLookOrRunError(error: string | undefined): boolean {
  return error === STALE_PROJECT_LOOK_MESSAGE || error === STALE_PROJECT_RUN_MESSAGE;
}

/** Older runners recorded a capability refusal on each item instead of stopping the run. */
export function projectMethodItemHasStaleLook(item: AutomationJobItem): boolean {
  if (!item.methodFailureJson) return false;
  try {
    const receipt = JSON.parse(item.methodFailureJson) as { failures?: unknown } | null;
    return Array.isArray(receipt?.failures) && receipt.failures.includes('local-capability-mismatch');
  } catch {
    return false;
  }
}
