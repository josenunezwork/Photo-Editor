import { ACTION_NOTIFICATION_DELAY_MS, MIN_FAILURE_DISPLAY_MS, type EditorNotification } from '@/lib/platform/notifications';
import { whenText } from '@/lib/shell/timeFormat';


export function notificationAgeLabel(createdAt: number, now = Date.now()): string {
  return whenText(createdAt, now);
}
const NOTICE_MS = 2000;
const READING_MS_PER_CHARACTER = 60;
/**
 * The one rule for how long a toast stays. Its ending sets the least time; a long message stays
 * long enough to read, and one with a button long enough to reach it. Nothing here shortens an ending.
 * A failure whose action later succeeded (`resolvedAt`) leaves once it has stayed at least `MIN_FAILURE_DISPLAY_MS`.
 */

export function notificationAutoDismissDelay(
  notification: Pick<EditorNotification, 'action' | 'details' | 'ending' | 'message'> & Partial<Pick<EditorNotification, 'createdAt' | 'resolvedAt'>>
): number | null {
  if (notification.ending.kind === 'dismissed' && notification.resolvedAt !== undefined) {
    const shownSoFar = Math.max(0, notification.resolvedAt - (notification.createdAt ?? notification.resolvedAt));
    return Math.max(0, MIN_FAILURE_DISPLAY_MS - shownSoFar);
  }
  if (notification.ending.kind !== 'timed') return null;
  return Math.max(
    notification.ending.delayMs,
    NOTICE_MS + notification.message.length * READING_MS_PER_CHARACTER,
    notification.action || notification.details?.length ? ACTION_NOTIFICATION_DELAY_MS : 0
  );
}
export function notificationsForDocument(current: readonly EditorNotification[], documentId: string | null): EditorNotification[] {
  return current.filter((item) => item.subject.kind === 'application' || item.subject.documentId === documentId);
}
