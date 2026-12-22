import type { EditorNotification } from '@/lib/platform/notifications';

/** One line of the notifications panel: the newest of the notices that read alike. */
export interface NotificationRow {
  /** The oldest folded notice, so a repeat updates the row in place instead of replacing it under focus. */
  readonly key: number;
  readonly notification: EditorNotification;
  readonly count: number;
  readonly actionOffered: boolean;
  readonly needsYou: boolean;
  readonly unread: boolean;
}

interface NotificationRowInput {
  readonly active: readonly EditorNotification[];
  readonly activeDocumentId: string | null;
  readonly history: readonly EditorNotification[];
  /** The newest notice shown before the panel was last closed. */
  readonly readId: number;
}

/**
 * The panel's lines: what needs the person first, then newest first. Notices that read alike share a line,
 * except that each still-usable action keeps its own: two failures can read alike while each Try Again
 * repeats its own attempt.
 */
export function notificationRows({ active, activeDocumentId, history, readId }: NotificationRowInput): NotificationRow[] {
  const activeIds = new Set(active.map((item) => item.id));
  const offersAction = (item: EditorNotification) => item.action !== undefined
    && ((item.ending.kind !== 'condition' && !item.undoCommand) || activeIds.has(item.id))
    && (item.subject.kind === 'application' || item.subject.documentId === activeDocumentId);

  const rows: { key: number; count: number; readonly notification: EditorNotification; readonly actionOffered: boolean }[] = [];
  const alike = new Map<string, typeof rows>();
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const item = history[index]!;
    const actionOffered = offersAction(item);
    // "Click the image to…" is true only while it is on screen; afterwards it is an instruction to do nothing.
    if (item.ending.kind === 'condition' && item.tone !== 'error' && !actionOffered) continue;
    const reading = JSON.stringify([item.tone, item.message, item.details]);
    const candidates = alike.get(reading) ?? [];
    const row = candidates.find((candidate) => !actionOffered
      || (candidate.actionOffered && candidate.notification.action?.run === item.action?.run));
    if (row) {
      row.key = item.id;
      row.count += 1;
      continue;
    }
    const added = { key: item.id, count: 1, notification: item, actionOffered };
    rows.push(added);
    alike.set(reading, [...candidates, added]);
  }

  const settled = rows.map((row): NotificationRow => {
    const { notification } = row;
    const unread = notification.id > readId;
    const standing = notification.ending.kind !== 'timed' && activeIds.has(notification.id);
    const failed = notification.tone === 'error';
    return { ...row, unread, needsYou: standing ? failed || row.actionOffered : failed && row.actionOffered && unread };
  });
  return [...settled.filter((row) => row.needsYou), ...settled.filter((row) => !row.needsYou)];
}
