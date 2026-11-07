export type NotificationTone = 'error' | 'info' | 'success';

export interface NotificationAction {
  label: string;
  run: () => void;
}

export interface NotificationDetail {
  readonly layerName?: string;
  readonly message: string;
}

export interface EditorNotification {
  action?: NotificationAction;
  details?: readonly NotificationDetail[];
  createdAt: number;
  id: number;
  message: string;
  tone: NotificationTone;
}

export function snapshotNotificationDetails(details: readonly NotificationDetail[]): readonly NotificationDetail[] {
  return Object.freeze(details.map(({ layerName, message }) => Object.freeze({
    ...(layerName === undefined ? {} : { layerName }),
    message,
  })));
}

export const MAX_NOTIFICATION_HISTORY = 24;

export function notificationAutoDismissDelay(tone: NotificationTone): number | null {
  if (tone === 'error') {
    return null;
  }

  return tone === 'success' ? 4200 : 5200;
}

export function appendNotificationHistory(
  current: readonly EditorNotification[],
  notification: EditorNotification,
  limit = MAX_NOTIFICATION_HISTORY,
): EditorNotification[] {
  const safeLimit = Math.max(1, Math.floor(limit));
  return [...current, notification].slice(-safeLimit);
}

export function notificationAgeLabel(createdAt: number, now = Date.now()): string {
  const ageMs = Math.max(0, now - createdAt);

  if (ageMs < 60_000) {
    return 'Just now';
  }

  const minutes = Math.floor(ageMs / 60_000);

  if (minutes < 60) {
    return minutes.toString() + (minutes === 1 ? ' minute ago' : ' minutes ago');
  }

  const hours = Math.floor(minutes / 60);
  return hours.toString() + (hours === 1 ? ' hour ago' : ' hours ago');
}
