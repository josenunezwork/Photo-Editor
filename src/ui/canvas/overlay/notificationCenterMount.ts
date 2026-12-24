import { NOTICE_KINDS, type EditorNotification } from '@/lib/platform/notifications';

/** The notification UI is useful only once there is something to deliver or review. */
export function shouldMountNotificationCenter(
  active: readonly EditorNotification[],
  history: readonly EditorNotification[],
): boolean {
  return active.length > 0 || history.length > 0;
}

export const MAX_LIVE_NOTIFICATIONS = 3;

/**
 * Up to three live cards show at once; anything past three folds into the quiet "N more" line.
 * The newest failure always leads and is never hidden in the fold, while at least one slot stays
 * open for non-failures when any wait so standing errors cannot bury an Undo or refusal.
 */
export function liveNotificationSlice(active: readonly EditorNotification[]): {
  hidden: number;
  shown: readonly EditorNotification[];
} {
  const rank = (item: EditorNotification) => NOTICE_KINDS[item.tone].isFailure
    ? (item.resolvedAt === undefined ? 3 : 2)
    : item.action ? 1 : 0;
  const ordered = [...active].sort((a, b) => rank(b) - rank(a)
    || b.createdAt - a.createdAt || b.id - a.id);
  if (ordered.length <= MAX_LIVE_NOTIFICATIONS) {
    return { hidden: 0, shown: ordered };
  }
  const failures = ordered.filter((item) => NOTICE_KINDS[item.tone].isFailure);
  const others = ordered.filter((item) => !NOTICE_KINDS[item.tone].isFailure);
  const shown = failures.length > 0 && others.length > 0
    ? [
      ...failures.slice(0, Math.min(failures.length, MAX_LIVE_NOTIFICATIONS - 1)),
      ...others.slice(0, MAX_LIVE_NOTIFICATIONS - Math.min(failures.length, MAX_LIVE_NOTIFICATIONS - 1)),
    ]
    : ordered.slice(0, MAX_LIVE_NOTIFICATIONS);
  return { hidden: ordered.length - shown.length, shown };
}
