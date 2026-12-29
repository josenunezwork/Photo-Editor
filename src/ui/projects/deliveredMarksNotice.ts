import { useEffect } from 'react';
import { operationNotificationPolicy, shownEverywhere, type ShowNotification } from '@/lib/platform/notifications';

export const DELIVERED_MARKS_NOT_SAVED = 'Your files are exported, but this device had no room to save which photos were delivered. '
  + 'Delete saved versions or projects you no longer need, then export again to mark them.';

let show: ShowNotification | null = null;

/** The marks stay in this window whatever the disk says, so a refusal is said while the person can still make room. */
export function sayIfMarksAreNotSaved(stored: Promise<boolean>): void {
  void stored.then(kept => {
    if (!kept) show?.(DELIVERED_MARKS_NOT_SAVED, 'error', undefined, undefined, shownEverywhere(operationNotificationPolicy(null, 'error', 'delivered-marks'), 'delivered-marks'));
  });
}

/** On the page that exports a project's photos. */
export function useDeliveredMarksNotice(showToast: ShowNotification | undefined): void {
  useEffect(() => {
    show = showToast ?? null;
    return () => { show = null; };
  }, [showToast]);
}
