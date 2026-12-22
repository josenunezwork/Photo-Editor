import type { Command } from '@/state/history';
import { whenText } from '@/lib/shell/timeFormat';

export type NotificationTone = 'error' | 'info' | 'success';
export type NotificationLifetime = 'inline-text-draft' | 'inline-text-locked-draft' | 'annotation-placement' | 'pixel-provenance-placement';

export interface NotificationAction {
  label: string;
  run: () => void;
  /** One more way out of the same problem, drawn after the first. */
  readonly second?: { readonly label: string; readonly run: () => void };
}

export interface NotificationDetail {
  readonly layerName?: string;
  readonly message: string;
}

export type NotificationSubject =
  | { readonly kind: 'document'; readonly documentId: string | null }
  | { readonly kind: 'application'; readonly key: string };

export type NotificationEnding =
  | { readonly kind: 'timed'; readonly delayMs: number }
  | { readonly kind: 'condition'; readonly key: string }
  | { readonly kind: 'dismissed' };

export interface NotificationPolicy {
  readonly subject: NotificationSubject;
  readonly ending: NotificationEnding;
  readonly replaceKey?: string;
  /**
   * Of two live notices with one replaceKey, this one keeps its words and actions whichever came first. The card stands
   * as long as either of them does.
   */
  readonly leads?: true;
  /** Listed in the panel and read aloud, with no card: the screen already shows the result. */
  readonly quiet?: true;
  readonly undoCommand?: WeakRef<Command>;
}

export type ShowNotification = (
  message: string,
  tone?: NotificationTone,
  action?: NotificationAction,
  details?: readonly NotificationDetail[],
  policy?: NotificationLifetime | NotificationPolicy,
) => void;

/** Operation outcomes describe an attempt, not a condition that remains true. */
export function operationNotificationPolicy(documentId: string | null, tone: NotificationTone): NotificationPolicy {
  return {
    subject: { kind: 'document', documentId },
    ending: { kind: 'timed', delayMs: tone === 'error' ? 8000 : tone === 'success' ? 4200 : 5200 },
  };
}

/** An outcome the screen already shows, kept so it can be heard and looked up. */
export function quietNotificationPolicy(documentId: string | null): NotificationPolicy {
  return { ...operationNotificationPolicy(documentId, 'success'), quiet: true };
}

/** The least time a card with a button stays, so F8 or the pointer can reach it. An undone edit's card still leaves at once. */
export const ACTION_NOTIFICATION_DELAY_MS = 10_000;
export const UNDOABLE_NOTIFICATION_DELAY_MS = ACTION_NOTIFICATION_DELAY_MS;

export function undoableNotificationPolicy(documentId: string, command: Command): NotificationPolicy {
  return {
    ...operationNotificationPolicy(documentId, 'success'),
    ending: { kind: 'timed', delayMs: UNDOABLE_NOTIFICATION_DELAY_MS },
    replaceKey: 'document-edit-undo',
    undoCommand: new WeakRef(command),
  };
}

export function conditionNotificationPolicy(documentId: string | null, key: string): NotificationPolicy {
  return {
    subject: documentId === null ? { kind: 'application', key } : { kind: 'document', documentId },
    ending: { kind: 'condition', key },
  };
}

const STORAGE_FULL_REPLACE_KEY = 'storage-full';

/** Crash recovery refused for want of room: it stands until this photo is protected again. */
export function recoveryStorageFullPolicy(documentId: string): NotificationPolicy {
  return { ...conditionNotificationPolicy(documentId, 'autosave-protection'), replaceKey: STORAGE_FULL_REPLACE_KEY };
}

/** A save refused for want of room. It takes the recovery notice's place, so a full device is one notice. */
export function saveStorageFullPolicy(documentId: string): NotificationPolicy {
  return { ...operationNotificationPolicy(documentId, 'error'), replaceKey: STORAGE_FULL_REPLACE_KEY, leads: true };
}

export interface EditorNotification extends NotificationPolicy {
  count?: number;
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

/** History keeps each occurrence. A replacement key updates one live remedy.
 * Identical notices without a key share a card only when they offer the same action: two failures
 * can read alike while each Try Again repeats its own attempt.
 */
export function appendActiveNotification(
  current: readonly EditorNotification[],
  notification: EditorNotification,
): EditorNotification[] {
  if (notification.replaceKey) {
    const subject = JSON.stringify(notification.subject);
    const index = current.findIndex((item) => item.replaceKey === notification.replaceKey
      && JSON.stringify(item.subject) === subject);
    if (index === -1) return [...current, notification];
    const shown = current[index]!;
    const lead = shown.leads && !notification.leads ? shown : notification;
    const standing = lead.leads ? [shown, notification].find((item) => item.ending.kind === 'condition') : undefined;
    const next = standing ? { ...lead, ending: standing.ending } : lead;
    return current.map((item, position) => position === index ? next : item);
  }
  const previous = current.find((item) => !item.replaceKey && item.tone === notification.tone
    && item.message === notification.message
    && JSON.stringify(item.subject) === JSON.stringify(notification.subject)
    && JSON.stringify(item.ending) === JSON.stringify(notification.ending)
    && item.action?.run === notification.action?.run
    && item.action?.label === notification.action?.label
    && JSON.stringify(item.details) === JSON.stringify(notification.details));
  if (!previous) return [...current, notification];
  return current.map((item) => item.id === previous.id
    ? { ...notification, count: (previous.count ?? 1) + 1 }
    : item);
}

/** Only the observer of a condition withdraws it; history is independent. */
export function retireNotificationCondition(
  current: readonly EditorNotification[], key: string, subject: NotificationSubject,
): EditorNotification[] {
  return current.filter((item) => !(item.ending.kind === 'condition' && item.ending.key === key
    && item.subject.kind === subject.kind
    && (item.subject.kind === 'document' && subject.kind === 'document'
      ? item.subject.documentId === subject.documentId
      : item.subject.kind === 'application' && subject.kind === 'application' && item.subject.key === subject.key)));
}

/** A notice describing something still true, which only its own observer may withdraw. */
export function isStandingNotification(notification: EditorNotification, activeIds: ReadonlySet<number>): boolean {
  return notification.ending.kind === 'condition' && activeIds.has(notification.id);
}

/** What Clear leaves: a condition that still holds is not history, and its observer raises it only once. */
export function notificationsAfterClear(
  items: readonly EditorNotification[], active: readonly EditorNotification[],
): EditorNotification[] {
  const activeIds = new Set(active.map((item) => item.id));
  return items.filter((item) => isStandingNotification(item, activeIds));
}

export function notificationsForDocument(current: readonly EditorNotification[], documentId: string | null): EditorNotification[] {
  return current.filter((item) => item.subject.kind === 'application' || item.subject.documentId === documentId);
}

export function notificationWasUndone(notification: EditorNotification, redoStack: readonly Command[]): boolean {
  const command = notification.undoCommand?.deref();
  return command !== undefined && redoStack.includes(command);
}

/** Undo buttons on edit toasts only undo the newest command; once another edit lands on top, the button is a no-op. */
export function notificationWasSuperseded(notification: EditorNotification, undoStack: readonly Command[]): boolean {
  if (!notification.undoCommand) return false;
  const command = notification.undoCommand.deref();
  return command === undefined || command !== undoStack.at(-1);
}

const NOTICE_MS = 2000;
const READING_MS_PER_CHARACTER = 60;

/**
 * The one rule for how long a toast stays. Its ending sets the least time; a long message stays
 * long enough to read, and one with a button long enough to reach it. Nothing here shortens an ending.
 */
export function notificationAutoDismissDelay(
  notification: Pick<EditorNotification, 'action' | 'details' | 'ending' | 'message'>,
): number | null {
  if (notification.ending.kind !== 'timed') return null;
  return Math.max(
    notification.ending.delayMs,
    NOTICE_MS + notification.message.length * READING_MS_PER_CHARACTER,
    notification.action || notification.details?.length ? ACTION_NOTIFICATION_DELAY_MS : 0,
  );
}

export function appendNotificationHistory(
  current: readonly EditorNotification[],
  notification: EditorNotification,
  limit?: number,
): EditorNotification[] {
  if (limit === undefined) return [...current, notification];
  const safeLimit = Math.max(1, Math.floor(limit));
  return [...current, notification].slice(-safeLimit);
}

export function notificationAgeLabel(createdAt: number, now = Date.now()): string {
  return whenText(createdAt, now);
}
