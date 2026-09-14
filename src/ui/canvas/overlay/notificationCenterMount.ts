import type { EditorNotification } from '@/lib/platform/notifications';

/** The notification UI is useful only once there is something to deliver or review. */
export function shouldMountNotificationCenter(
  active: readonly EditorNotification[],
  history: readonly EditorNotification[],
): boolean {
  return active.length > 0 || history.length > 0;
}

/**
 * How many live toasts the canvas will carry at once.
 *
 * `showToast` appends without a bound and error-tone toasts never auto-dismiss,
 * so a burst of failures stacked unbounded banners down the middle of the
 * picture, each needing its own press. Hiding the remainder is only safe
 * because nothing is lost: every notification is retained in the bell's Recent
 * notifications, whose accessible name already announces the total and the
 * error count, and the bell is guaranteed mounted whenever this cap can bite.
 */
export const MAX_LIVE_NOTIFICATIONS = 3;

/**
 * Split the live queue into what the canvas shows and how many it withholds.
 *
 * Newest first, and an error is never dropped in favour of a non-error — a
 * failure that cannot auto-dismiss is the one entry a burst of routine progress
 * toasts must not be able to push out of view. `shown` keeps the caller's
 * original order so the tone groups render in arrival order as before.
 */
export function liveNotificationSlice(active: readonly EditorNotification[]): {
  hidden: number;
  shown: readonly EditorNotification[];
} {
  if (active.length <= MAX_LIVE_NOTIFICATIONS) {
    return { hidden: 0, shown: active };
  }

  const newestFirst = active.map((_, index) => index).reverse();
  const keep = new Set<number>();

  for (const index of newestFirst) {
    if (keep.size < MAX_LIVE_NOTIFICATIONS && active[index]?.tone === 'error') {
      keep.add(index);
    }
  }

  for (const index of newestFirst) {
    if (keep.size >= MAX_LIVE_NOTIFICATIONS) {
      break;
    }

    keep.add(index);
  }

  return {
    hidden: active.length - keep.size,
    shown: active.filter((_, index) => keep.has(index)),
  };
}
