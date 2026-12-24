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
  | { readonly kind: 'dismissed' };

export interface NotificationPolicy {
  readonly subject: NotificationSubject;
  readonly ending: NotificationEnding;
  readonly replaceKey?: string;
  /**
   * Names the action whose outcome this notice reports (for instance `'save'`, `'export'`, `'open'`).
   * When a later notice for the same action succeeds, any dismissed-ended failure card for that action
   * leaves by itself once it has been on screen for at least `MIN_FAILURE_DISPLAY_MS`.
   * Condition-ended failures (`ending.kind === 'condition'`) stay until their own observer withdraws them.
   */
  readonly operation?: string;
  /**
   * Of two live notices with one replaceKey, this one keeps its words and actions whichever came first. The card stands
   * as long as either of them does.
   */
  readonly leads?: true;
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

/** Minimum time a resolved failure stays on screen so the person has time to read it. */
export const MIN_FAILURE_DISPLAY_MS = 2_000;

/** Operation outcomes describe an attempt, not a condition that remains true. */
export function operationNotificationPolicy(
  documentId: string | null,
  tone: NotificationTone,
  operation?: string,
): NotificationPolicy {
  const { delayMs } = NOTICE_KINDS[tone];
  return {
    subject: { kind: 'document', documentId },
    ending: delayMs === null ? { kind: 'dismissed' } : { kind: 'timed', delayMs },
    ...(operation === undefined ? {} : { operation }),
  };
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
export function saveStorageFullPolicy(documentId: string): NotificationPolicy {
  return { ...operationNotificationPolicy(documentId, 'error', 'save'), replaceKey: STORAGE_FULL_REPLACE_KEY, leads: true };
}

export interface EditorNotification extends NotificationPolicy {
  count?: number;
  action?: NotificationAction;
  details?: readonly NotificationDetail[];
  createdAt: number;
  id: number;
  message: string;
  /** Set when the same action later succeeds, so a dismissed-ended failure leaves once read. */
  resolvedAt?: number;
  tone: NotificationTone;
}

export function snapshotNotificationDetails(details: readonly NotificationDetail[]): readonly NotificationDetail[] {
  return Object.freeze(details.map(({ layerName, message }) => Object.freeze({
    ...(layerName === undefined ? {} : { layerName }),
    message,
  })));
}

function sameNotificationSubject(left: NotificationSubject, right: NotificationSubject): boolean {
  if (left.kind !== right.kind) return false;
  return left.kind === 'document' && right.kind === 'document'
    ? left.documentId === right.documentId
    : left.kind === 'application' && right.kind === 'application' && left.key === right.key;
}

const SAVE_SUCCESS_PATTERNS: readonly RegExp[] = [
  /^Saved to .+ · on disk$/,
  /^Saved .+\.gimpshop to Downloads\.?$/i,
  /^Sent .+\.gimpshop to your browser downloads\b/i,
  /^Saved to .+\.$/,
];

const SAVE_FAILURE_PATTERNS: readonly RegExp[] = [
  /^The editor could not prepare the save\./,
  /^The save could not be confirmed\./,
  /^The (?:save to Downloads|browser download) could not be confirmed\./,
  /^The editor could not finish updating the tab after the save attempt\./,
  /^Save needs permission to write /,
  /^Could not (?:open .+ for writing|write .+|finish saving .+)\./,
  /does not end in \.gimpshop, so the project was not saved there\./,
  /was replaced by another save, so it may not hold your work\./,
  /^Storage is full, so this photo was not saved\./,
];

const EXPORT_SUCCESS_PATTERNS: readonly RegExp[] = [
  /^Exported /,
  /^Saved “?.+\.(?:png|jpe?g|webp|avif|tiff?|bmp|pdf|gif|ora|psd)”?(?: to Downloads)/i,
  /^Download requested for “/,
];

const EXPORT_FAILURE_PATTERNS: readonly RegExp[] = [
  /^The export (?:could not finish|stopped responding)\./,
  /^The editor could not confirm the download request\./,
  /^The photo changed before this export\./,
  /^The export tools are still loading\./,
  /^The layered file could not be prepared\./,
  /^The document changed while the export was being prepared\./,
  /^The editor could not finish preparing the export\./,
  /^The export review could not open\./,
  /^(?:Saving “.+” to Downloads|The download request for “.+”) could not be confirmed\./,
  /^Storage is full, so this (?:file|ZIP) was not exported\./,
  /^This file is .+ so it was not downloaded\./,
  /^WebP can be at most /,
  /^This device cannot export at 16-bit color\./,
  /^16-bit TIFF exports use the photo’s original size\./,
];

const OPEN_SUCCESS_PATTERNS: readonly RegExp[] = [
  /^Opened /,
];

const OPEN_FAILURE_PATTERNS: readonly RegExp[] = [
  /^The editor could not open that\./,
  /^The file could not be opened\./,
  /^The folder could not be read\./,
  /^“[^”]+” could not be opened\./,
  /^Opening .+ stopped responding\./,
  /^The saved project document could not open\./,
  /^This file type can’t be opened\./,
  /^None of these .+ can be opened\./,
  /^GIMP \.xcf files can’t be opened yet\./,
  /is not a kind of file the editor opens\./,
  /is a drawing or page, not a photo, so the editor can’t open it\./,
  /was not opened because (?:camera RAW|HEIC) photos need a one-time download\./,
  /is larger than the editor can open\./,
  /uses a TIFF layout the editor can’t read\./,
  /is a camera RAW file the editor can’t read yet\./,
  /^This Photoshop file is larger than the 512 MB import limit\./,
];

type CauseNotice = Pick<EditorNotification, 'message' | 'operation' | 'replaceKey' | 'subject' | 'tone'>;

/** Narrow fallback for built-in save, export and open notices whose callers have not yet attached an explicit `operation`. */
function inferNotificationOperation(notification: CauseNotice): string | undefined {
  const { message, subject, tone } = notification;
  if (tone === 'error') {
    if (subject.kind === 'application' && subject.key === 'file-open-batch') return 'open';
    if (SAVE_FAILURE_PATTERNS.some((pattern) => pattern.test(message))) return 'save';
    if (EXPORT_FAILURE_PATTERNS.some((pattern) => pattern.test(message))) return 'export';
    if (OPEN_FAILURE_PATTERNS.some((pattern) => pattern.test(message))) return 'open';
    return undefined;
  }
  if (tone === 'success') {
    if (EXPORT_SUCCESS_PATTERNS.some((pattern) => pattern.test(message))) return 'export';
    if (SAVE_SUCCESS_PATTERNS.some((pattern) => pattern.test(message))) return 'save';
    if (OPEN_SUCCESS_PATTERNS.some((pattern) => pattern.test(message))) return 'open';
    return undefined;
  }
  if (tone === 'info' && EXPORT_SUCCESS_PATTERNS.some((pattern) => pattern.test(message))) return 'export';
  return undefined;
}

/** How a notice names its cause: explicit `operation`, then `replaceKey`, then the narrow built-in save/export/open fallback. */
export function notificationCauseKey(notification: CauseNotice): string | undefined {
  return notification.operation ?? notification.replaceKey ?? inferNotificationOperation(notification);
}

function isSuccessOutcome(notification: CauseNotice): boolean {
  return notification.tone === 'success'
    || (notification.tone === 'info' && notification.operation === undefined && notification.replaceKey === undefined
      && inferNotificationOperation(notification) === 'export');
}

/**
 * When a retry succeeds, mark any matching dismissed-ended failure card as resolved so it leaves once the person has had
 * time to read it. Condition-ended failures stay until their own observer withdraws them, and failures on other documents
 * stay untouched.
 */
export function resolveActiveNotificationFailures(
  current: readonly EditorNotification[],
  outcome: EditorNotification,
  now = outcome.createdAt,
): EditorNotification[] {
  if (!isSuccessOutcome(outcome)) return [...current];
  const key = notificationCauseKey(outcome);
  if (!key) return [...current];
  let changed = false;
  const next = current.map((item) => {
    if (!NOTICE_KINDS[item.tone].isFailure || item.ending.kind !== 'dismissed' || item.resolvedAt !== undefined) return item;
    if (notificationCauseKey(item) !== key) return item;
    // Opening a file installs a new document tab (or answers a batch-open failure), so its subject differs from the failed attempt.
    if (key !== 'open' && !sameNotificationSubject(item.subject, outcome.subject)) return item;
    changed = true;
    return { ...item, resolvedAt: now };
  });
  return changed ? next : [...current];
}

/** History keeps each occurrence. A replacement key updates one live remedy.
 * Identical notices without a key share a card only when they offer the same action: two failures
 * can read alike while each Try Again repeats its own attempt. Repeated refusals always reuse the
 * standing card so the same refusal twice in a row never makes two cards.
 */
export function appendActiveNotification(
  current: readonly EditorNotification[],
  notification: EditorNotification,
): EditorNotification[] {
  const base = resolveActiveNotificationFailures(current, notification, notification.createdAt);
  if (notification.replaceKey) {
    const index = base.findIndex((item) => item.replaceKey === notification.replaceKey
      && sameNotificationSubject(item.subject, notification.subject));
    if (index === -1) return [...base, notification];
    const shown = base[index]!;
    // A resolved failure needs its minimum reading time on screen before leaving; keep it beside the success card.
    if (NOTICE_KINDS[shown.tone].isFailure && shown.ending.kind === 'dismissed' && isSuccessOutcome(notification)) {
      return [...base, notification];
    }
    if (!NOTICE_KINDS[shown.tone].isFailure && shown.tone === notification.tone && shown.message === notification.message) {
      return base.map((item, position) => position === index
        ? { ...notification, id: shown.id, count: (shown.count ?? 1) + 1 }
        : item);
    }
    const lead = shown.leads && !notification.leads ? shown : notification;
    const standing = lead.leads ? [shown, notification].find((item) => item.ending.kind === 'condition') : undefined;
    const next = standing ? { ...lead, ending: standing.ending } : lead;
    return base.map((item, position) => position === index ? next : item);
  }
  const previous = base.find((item) => !item.replaceKey && item.tone === notification.tone
    && item.message === notification.message
    && sameNotificationSubject(item.subject, notification.subject)
    && JSON.stringify(item.ending) === JSON.stringify(notification.ending)
    && item.action?.label === notification.action?.label
    && (notification.tone === 'refused' || item.action?.run === notification.action?.run)
    && JSON.stringify(item.details) === JSON.stringify(notification.details));
  if (!previous) return [...base, notification];
  // Keep the standing card's id so it stays mounted in place and gives a sign of life instead of remounting.
  return base.map((item) => item.id === previous.id
    ? { ...notification, id: previous.id, count: (previous.count ?? 1) + 1 }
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
  if (limit === undefined) return [...current, notification];
  const safeLimit = Math.max(1, Math.floor(limit));
  return [...current, notification].slice(-safeLimit);
}

