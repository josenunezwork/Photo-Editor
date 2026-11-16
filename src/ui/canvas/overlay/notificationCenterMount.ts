import type { EditorNotification } from '@/lib/platform/notifications';

/** The notification UI is useful only once there is something to deliver or review. */
export function shouldMountNotificationCenter(
  active: readonly EditorNotification[],
  history: readonly EditorNotification[],
): boolean {
  return active.length > 0 || history.length > 0;
}

export const MAX_LIVE_NOTIFICATIONS = 2;

/** Actionable notices lead; within each group the newest occurrence leads. */
export function liveNotificationSlice(active: readonly EditorNotification[]): {
  hidden: number;
  shown: readonly EditorNotification[];
} {
  const ordered = [...active].sort((a, b) => Number(Boolean(b.action)) - Number(Boolean(a.action))
    || b.createdAt - a.createdAt || b.id - a.id);
  return {
    hidden: Math.max(0, ordered.length - MAX_LIVE_NOTIFICATIONS),
    shown: ordered.slice(0, MAX_LIVE_NOTIFICATIONS),
  };
}
