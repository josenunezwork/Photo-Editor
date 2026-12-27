import type { Command } from '@/state/history';

/** The kinds of notice; `NOTICE_KINDS` says how each behaves. */
export type NotificationTone = 'error' | 'info' | 'refused' | 'success';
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
  | { readonly kind: 'dismissed' }
  /** A failure whose own action has since worked: it goes once it has been on screen long enough to read. */
  | { readonly kind: 'over' };

export interface NotificationPolicy {
  readonly subject: NotificationSubject;
  readonly ending: NotificationEnding;
  readonly replaceKey?: string;
  /** Replaces an earlier history entry with the same `replaceKey` and `subject` (e.g. a follow-up check on one open). */
  readonly replaceInHistory?: true;
  /**
   * The attempt this notice reports, naming its action and its own photo or file. A success takes away only a failure
   * with the same name, so a failure that cannot name both leaves this out and stays until dismissed.
   */
  readonly operation?: string;
  /**
   * Of two live notices with one replaceKey, this one keeps its words and actions whichever came first. The card stands
   * as long as either of them does.
   */
  readonly leads?: true;
  /** While a card with this replaceKey is up and already says why, this one waits; it shows if it still holds after. */
  readonly waitsFor?: string;
  /** Says why nothing happened, or offers a step for the photo as it is: once History moves, the card is over. */
  readonly untilNextEdit?: true;
  /** Listed in the panel and read aloud, with no card: the screen already shows the result. */
  readonly quiet?: true;
  readonly undoCommand?: WeakRef<Command>;
  /** Advice about using this tool (its id): the card leaves when the tool is put down. */
  readonly tool?: string;
}

export type ShowNotification = (
  message: string,
  tone?: NotificationTone,
  action?: NotificationAction,
  details?: readonly NotificationDetail[],
  policy?: NotificationLifetime | NotificationPolicy,
) => void;

/** Takes a notice into the caller's own report: true keeps its card away, and the list in the panel still has it. */
type NoticeGatherer = (message: string, tone: NotificationTone, policy: NotificationPolicy) => boolean;
let gatherer: NoticeGatherer | null = null;

/** One action over many photos says one thing at its end. Ends with the returned function. */
export function gatherNotices(take: NoticeGatherer): () => void {
  gatherer = take;
  return () => { if (gatherer === take) gatherer = null; };
}
export const noticesAreGathered = (): boolean => gatherer !== null;
export const noticeIsGathered: NoticeGatherer = (message, tone, policy) => gatherer?.(message, tone, policy) ?? false;

export interface NoticeKind {
  /** How long its card stays by itself; null when it stays until dismissed. */
  readonly delayMs: number | null;
  /** Said with a tool in hand, it leaves when the tool is put down, and the pointer's plate may say it in place of a card. */
  readonly leavesWithTool: boolean;
  /** The card's mark and surface. */
  readonly mark: 'failed' | 'note' | 'done';
  /** A real failure: read out at once, counted on the bell, and recorded for a bug report. */
  readonly isFailure: boolean;
}

/**
 * How each kind of notice behaves. `refused` is "do this first" (Make a selection first): the person did nothing wrong,
 * so it leaves by itself. Only `error`, a real failure, stays until dismissed; never send a refusal as `error`.
 */
export const NOTICE_KINDS = {
  error: { delayMs: null, leavesWithTool: false, mark: 'failed', isFailure: true },
  info: { delayMs: 5200, leavesWithTool: true, mark: 'note', isFailure: false },
  refused: { delayMs: 5200, leavesWithTool: true, mark: 'note', isFailure: false },
  success: { delayMs: 4200, leavesWithTool: false, mark: 'done', isFailure: false },
} as const satisfies Record<NotificationTone, NoticeKind>;

/** Operation outcomes describe an attempt, not a condition that remains true. */
export function operationNotificationPolicy(documentId: string | null, tone: NotificationTone, operation?: string): NotificationPolicy {
  const { delayMs } = NOTICE_KINDS[tone];
  return {
    subject: { kind: 'document', documentId },
    ending: delayMs === null ? { kind: 'dismissed' } : { kind: 'timed', delayMs },
    ...(operation ? { operation } : {}),
  };
}

const failedSaves = new Set<string>();

/** Names one photo's save to one place, so a later save there that works takes the failure away. */
export function saveOperation(documentId: string, place: string): string {
  return `save:${documentId}:${place}`;
}

/** For news of a photo's save while another photo or Projects is on screen: its card shows there too. */
export function shownEverywhere(policy: NotificationPolicy, key: string): NotificationPolicy {
  return { ...policy, subject: { kind: 'application', key } };
}

export function saveFailedPolicy(documentId: string, operation: string): NotificationPolicy {
  failedSaves.add(operation);
  return operationNotificationPolicy(documentId, 'error', operation);
}

/** For a save that worked: the policy that ends its earlier failure, or undefined when it had none. */
export function saveRecoveredPolicy(documentId: string, operation: string): NotificationPolicy | undefined {
  return failedSaves.delete(operation) ? operationNotificationPolicy(documentId, 'success', operation) : undefined;
}

/** An outcome the screen already shows, kept so it can be heard and looked up. */
export function quietNotificationPolicy(documentId: string | null, operation?: string): NotificationPolicy {
  return { ...operationNotificationPolicy(documentId, 'success', operation), quiet: true };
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
export function saveStorageFullPolicy(documentId: string, operation?: string): NotificationPolicy {
  return { ...operationNotificationPolicy(documentId, 'error', operation), replaceKey: STORAGE_FULL_REPLACE_KEY, leads: true };
}

const GRAPHICS_MEMORY_REPLACE_KEY = 'graphics-memory';

/** The graphics card had no room. However many parts of the editor meet that, it is one card, and it leaves by itself. */
export function graphicsMemoryPolicy(subject: NotificationSubject): NotificationPolicy {
  return { subject, ending: { kind: 'timed', delayMs: NOTICE_KINDS.refused.delayMs }, replaceKey: GRAPHICS_MEMORY_REPLACE_KEY, untilNextEdit: true };
}

/** Crash recovery failed for a reason it cannot name. A full graphics card is the usual one, and has its own card. */
export function recoveryFailedPolicy(documentId: string): NotificationPolicy {
  return { ...conditionNotificationPolicy(documentId, 'autosave-protection'), waitsFor: GRAPHICS_MEMORY_REPLACE_KEY };
}

/** The notices whose turn it is, without those that wait for another card. */
export function notificationsInTurn<Notice extends NotificationPolicy>(notices: readonly Notice[]): Notice[] {
  return notices.filter(({ waitsFor }) => waitsFor === undefined || !notices.some((other) => other.replaceKey === waitsFor));
}

export interface EditorNotification extends NotificationPolicy {
  /** The id its card first showed, so a repeat answers on the same card. */
  card?: number;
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

/** Once the same attempt works, its failure is over. */
export function endFailuresOf(current: EditorNotification[], { operation, tone }: EditorNotification): EditorNotification[] {
  if (tone !== 'success' || !operation) return current;
  return current.map((item) => item.operation === operation && item.ending.kind === 'dismissed' ? { ...item, ending: { kind: 'over' } } : item);
}

/** History keeps each occurrence. A replacement key updates one live remedy.
 * Identical notices without a key share a card only when they offer the same action: two failures
 * can read alike while each Try Again repeats its own attempt. A refusal has nothing to repeat, so its words decide.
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
    const next = { ...(standing ? { ...lead, ending: standing.ending } : lead), card: shown.card ?? shown.id };
    return current.map((item, position) => position === index ? next : item);
  }
  const previous = current.find((item) => !item.replaceKey && item.tone === notification.tone
    && item.message === notification.message
    && JSON.stringify(item.subject) === JSON.stringify(notification.subject)
    && JSON.stringify(item.ending) === JSON.stringify(notification.ending)
    && item.operation === notification.operation
    && (notification.tone === 'refused' || item.action?.run === notification.action?.run)
    && item.action?.label === notification.action?.label
    && JSON.stringify(item.details) === JSON.stringify(notification.details));
  if (!previous) return [...current, notification];
  return current.map((item) => item.id === previous.id
    ? { ...notification, card: previous.card ?? previous.id, count: (previous.count ?? 1) + 1 }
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

export function appendNotificationHistory(
  current: readonly EditorNotification[],
  notification: EditorNotification,
  limit?: number,
): EditorNotification[] {
  const base = notification.replaceInHistory && notification.replaceKey
    ? current.filter((item) => !(item.replaceKey === notification.replaceKey
      && JSON.stringify(item.subject) === JSON.stringify(notification.subject)))
    : current;
  const next = [...base, notification];
  if (limit === undefined) return next;
  const safeLimit = Math.max(1, Math.floor(limit));
  return next.slice(-safeLimit);
}

