import type { EditorNotification } from '@/lib/platform/notifications';

/** The notification UI is useful only once there is something to deliver or review. */
export function shouldMountNotificationCenter(
  active: readonly EditorNotification[],
  history: readonly EditorNotification[],
): boolean {
  return active.length > 0 || history.length > 0;
}

export const MAX_LIVE_NOTIFICATIONS = 2;

/** Errors lead, so one is never pushed out by a success; then notices with a button; then the newest. */
export function liveNotificationSlice(active: readonly EditorNotification[]): {
  hidden: number;
  shown: readonly EditorNotification[];
} {
  const rank = (item: EditorNotification) => (item.tone === 'error' ? 2 : 0) + (item.action ? 1 : 0);
  const ordered = [...active].sort((a, b) => rank(b) - rank(a)
    || b.createdAt - a.createdAt || b.id - a.id);
  return {
    hidden: Math.max(0, ordered.length - MAX_LIVE_NOTIFICATIONS),
    shown: ordered.slice(0, MAX_LIVE_NOTIFICATIONS),
  };
}
