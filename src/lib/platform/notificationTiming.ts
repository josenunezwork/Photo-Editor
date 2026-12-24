import { EditorNotification, ACTION_NOTIFICATION_DELAY_MS } from '@/lib/platform/notifications';
import { whenText } from '@/lib/shell/timeFormat';


export function notificationAgeLabel(createdAt: number, now = Date.now()): string {
  return whenText(createdAt, now);
}
const NOTICE_MS = 2000;
const READING_MS_PER_CHARACTER = 60;
/**
 * The one rule for how long a toast stays. Its ending sets the least time; a long message stays
 * long enough to read, and one with a button long enough to reach it. Nothing here shortens an ending.
 */

export function notificationAutoDismissDelay(
  notification: Pick<EditorNotification, 'action' | 'details' | 'ending' | 'message'>
): number | null {
  if (notification.ending.kind === 'over') return NOTICE_MS;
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
