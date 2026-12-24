import type { EditorNotification } from '@/lib/platform/notifications';

/** The notification UI is useful only once there is something to deliver or review. */
export function shouldMountNotificationCenter(
  active: readonly EditorNotification[],
  history: readonly EditorNotification[],
): boolean {
  return active.length > 0 || history.length > 0;
}

export const MAX_LIVE_NOTIFICATIONS = 2;

/**
 * The newest error leads, then notices with a button, then the newest. Errors stand until dismissed, so they hold one
 * place at most while anything else waits: two of them would hide every Undo.
 */
export function liveNotificationSlice(active: readonly EditorNotification[]): {
  hidden: number;
  shown: readonly EditorNotification[];
} {
  const rank = (item: EditorNotification) => item.tone === 'error' ? 2 : item.action ? 1 : 0;
  const ordered = [...active].sort((a, b) => rank(b) - rank(a)
    || b.createdAt - a.createdAt || b.id - a.id);
  const other = ordered.find((item) => item.tone !== 'error');
  const shown = ordered[0]?.tone === 'error' && other ? [ordered[0], other] : ordered.slice(0, MAX_LIVE_NOTIFICATIONS);
  return { hidden: ordered.length - shown.length, shown };
}
