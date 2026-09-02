import type { EditorNotification } from '@/lib/platform/notifications';

/** The notification UI is useful only once there is something to deliver or review. */
export function shouldMountNotificationCenter(
  active: readonly EditorNotification[],
  history: readonly EditorNotification[],
): boolean {
  return active.length > 0 || history.length > 0;
}
