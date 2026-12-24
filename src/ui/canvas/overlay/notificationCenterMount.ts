import type { EditorNotification } from '@/lib/platform/notifications';

/** The notification UI is useful only once there is something to deliver or review. */
export function shouldMountNotificationCenter(
  active: readonly EditorNotification[],
  history: readonly EditorNotification[],
): boolean {
  return active.length > 0 || history.length > 0;
}

export const MAX_LIVE_NOTIFICATIONS = 3;

/** Failures lead, the newest first and one that is over last, then notices with a button, then the newest. */
export function liveNotificationSlice(active: readonly EditorNotification[]): {
  hidden: number;
  shown: readonly EditorNotification[];
} {
  const rank = (item: EditorNotification) => item.tone === 'error' ? item.ending.kind === 'over' ? 2 : 3 : item.action ? 1 : 0;
  const shown = [...active].sort((a, b) => rank(b) - rank(a)
    || b.createdAt - a.createdAt || b.id - a.id).slice(0, MAX_LIVE_NOTIFICATIONS);
  return { hidden: active.length - shown.length, shown };
}
