import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { describe, expect, it } from 'vitest';

import {
  appendActiveNotification,
  appendNotificationHistory,
  conditionNotificationPolicy,
  retireNotificationCondition,
  notificationsAfterClear,
  notificationsForDocument,
  notificationAgeLabel,
  notificationAutoDismissDelay,
  notificationWasSuperseded,
  recoveryStorageFullPolicy,
  saveStorageFullPolicy,
  snapshotNotificationDetails,
  undoableNotificationPolicy,
  type EditorNotification,
} from './notifications';
import type { Command } from '@/state/history';

function notice(id: number): EditorNotification {
  return { ...operationNotificationPolicy(null, 'info'), createdAt: id, id, message: 'Notice ' + id.toString(), tone: 'info' };
}

describe('notification endings', () => {
  it('times operation errors while conditions and explicit dismissal have no timer', () => {
    expect(notificationAutoDismissDelay({ ...notice(1), ...operationNotificationPolicy('a', 'error') })).toBe(8000);
    expect(notificationAutoDismissDelay({ ...notice(1), ...conditionNotificationPolicy('a', 'recovery') })).toBeNull();
    expect(notificationAutoDismissDelay({ ...notice(1), ending: { kind: 'dismissed' } })).toBeNull();
  });

  it('gives success and information a readable interval', () => {
    expect(notificationAutoDismissDelay({ ...notice(1), ...operationNotificationPolicy('a', 'success') })).toBe(4200);
    expect(notificationAutoDismissDelay({ ...notice(1), ...operationNotificationPolicy('a', 'info') })).toBe(5200);
  });

  it('keeps a long message until it can be read, and a button or details until they can be reached', () => {
    const error = { ...notice(1), ...operationNotificationPolicy('a', 'error') };
    expect(notificationAutoDismissDelay({ ...error, message: 'x'.repeat(200) })).toBe(14_000);
    const action = { label: 'Open', run: () => undefined };
    expect(notificationAutoDismissDelay({ ...notice(1), ...operationNotificationPolicy('a', 'success'), action })).toBe(10_000);
    expect(notificationAutoDismissDelay({ ...notice(1), details: [{ message: 'One' }] })).toBe(10_000);
    expect(notificationAutoDismissDelay({ ...error, ending: { kind: 'timed', delayMs: 30_000 }, action })).toBe(30_000);
  });
});

describe('snapshotNotificationDetails', () => {
  it('copies and freezes ordered details without applying the history event limit', () => {
    const source = Array.from({ length: 30 }, (_, index) => ({
      layerName: 'Repeated layer',
      message: `Warning ${index.toString()}`,
    }));
    const details = snapshotNotificationDetails(source);
    const history = appendNotificationHistory([], { ...notice(1), details });

    source[0]!.message = 'Changed later';
    source.reverse();
    expect(history).toHaveLength(1);
    expect(history[0]?.details).toHaveLength(30);
    expect(history[0]?.details?.[0]).toEqual({ layerName: 'Repeated layer', message: 'Warning 0' });
    expect(history[0]?.details?.[29]?.message).toBe('Warning 29');
    expect(Object.isFrozen(details)).toBe(true);
    expect(Object.isFrozen(details[0])).toBe(true);
  });
});

describe('appendNotificationHistory', () => {
  it('retains every session occurrence by default, including bursts larger than the former limit', () => {
    const occurrences = Array.from({ length: 40 }, (_, index) => notice(index));
    const history = occurrences.reduce<EditorNotification[]>((items, item) => appendNotificationHistory(items, item), []);
    expect(history).toEqual(occurrences);
  });

  it('supports an explicitly bounded history for callers that request one', () => {
    expect(appendNotificationHistory([notice(1), notice(2)], notice(3), 2).map((item) => item.id)).toEqual([2, 3]);
  });

  it('normalizes invalid limits to one item', () => {
    expect(appendNotificationHistory([notice(1)], notice(2), 0)).toEqual([notice(2)]);
  });
});

it('clears everything except a condition that still holds', () => {
  const standing: EditorNotification = { ...notice(1), ...conditionNotificationPolicy('a', 'autosave-protection'), tone: 'error' };
  const ended: EditorNotification = { ...standing, id: 2 };
  const timed = notice(3);
  expect(notificationsAfterClear([standing, ended, timed], [standing, timed])).toEqual([standing]);
});

describe('notificationAgeLabel', () => {
  it('formats recent, minute, and hour ages compactly', () => {
    const now = 10_000_000;
    expect(notificationAgeLabel(now - 10_000, now)).toBe('Just now');
    expect(notificationAgeLabel(now - 60_000, now)).toBe('1 min ago');
    expect(notificationAgeLabel(now - 3_600_000, now)).toBe('1 hr ago');
    expect(notificationAgeLabel(now - 23 * 3_600_000, now)).toBe('23 hr ago');
    expect(notificationAgeLabel(now - 24 * 3_600_000, now)).toBe('Yesterday');
  });
});


describe('live notification grouping and state retirement', () => {
  it('replaces a live remedy for the same document and keeps separate documents independent', () => {
    const first = { ...notice(1), ...operationNotificationPolicy('mailbox', 'info'),
      replaceKey: 'healing-refusal', action: { label: 'Use 24 px', run: () => undefined } };
    const other = { ...first, ...operationNotificationPolicy('locker', 'info'), id: 2 };
    const latest = { ...first, id: 3, createdAt: 3, action: { ...first.action, label: 'Use 30 px' } };
    expect(appendActiveNotification([first, other, notice(4)], latest)).toEqual([latest, other, notice(4)]);
    expect(appendNotificationHistory([first, other], latest)).toEqual([first, other, latest]);
  });

  it('groups repeated identical errors while history retains every occurrence', () => {
    const first: EditorNotification = { ...notice(1), tone: 'error', message: 'Failed' };
    const second = { ...first, id: 2, ...operationNotificationPolicy(null, 'info'), createdAt: 2 };
    const third = { ...first, id: 3, ...operationNotificationPolicy(null, 'info'), createdAt: 3 };
    const active = [first, second, third].reduce(appendActiveNotification, [] as EditorNotification[]);
    const history = [first, second, third].reduce<EditorNotification[]>((items, item) => appendNotificationHistory(items, item), []);
    expect(active).toEqual([{ ...third, count: 3 }]);
    expect(history).toEqual([first, second, third]);
    expect(first.count).toBeUndefined();
  });

  it('folds a repeated refusal or confirmation into its standing card', () => {
    for (const tone of ['info', 'success'] as const) {
      const first: EditorNotification = { ...notice(1), message: 'Nothing is selected.', tone };
      const second = { ...first, createdAt: 2, id: 2 };
      expect(appendActiveNotification([first], second)).toEqual([{ ...second, count: 2 }]);
    }
  });

  it('does not conflate remedies, details, lifetimes, tones or messages', () => {
    const first: EditorNotification = { ...notice(1), tone: 'error', action: { label: 'Retry', run: () => undefined } };
    for (const changed of [
      { action: { ...first.action!, run: () => undefined } },
      { action: { ...first.action!, label: 'Recover' } },
      { details: [{ message: 'A different layer failed' }] },
      conditionNotificationPolicy('a', 'inline-text-draft'),
      operationNotificationPolicy('another-document', 'info'),
      { tone: 'info' as const },
      { message: 'Something else failed' },
    ]) {
      expect(appendActiveNotification([first], { ...first, ...changed, id: 2 })).toHaveLength(2);
    }
  });

  it('retires state notices without removing other errors or their history', () => {
    const state: EditorNotification = { ...notice(1), tone: 'error', ...conditionNotificationPolicy('a', 'inline-text-draft') };
    const event: EditorNotification = { ...notice(2), tone: 'error' };
    const history = [state, event];
    expect(retireNotificationCondition(history, 'inline-text-draft', { kind: 'document', documentId: 'a' })).toEqual([event]);
    expect(history).toEqual([state, event]);
    expect(retireNotificationCondition(history, 'annotation-placement', { kind: 'document', documentId: 'a' })).toEqual(history);
  });
});

it('binds visibility to the document, including an empty workspace, without losing history', () => {
  const a = { ...notice(1), ...operationNotificationPolicy('a', 'error') };
  const b = { ...notice(2), ...operationNotificationPolicy('b', 'error') };
  const empty = notice(3);
  const global = { ...notice(4), ...conditionNotificationPolicy(null, 'browser-storage') };
  const history = [a, b, empty, global];
  expect(notificationsForDocument(history, 'a')).toEqual([a, global]);
  expect(notificationsForDocument(history, 'b')).toEqual([b, global]);
  expect(notificationsForDocument(history, null)).toEqual([empty, global]);
  expect(history).toHaveLength(4);
});

it('withdraws only the named condition and its exact subject', () => {
  const a = { ...notice(1), ...conditionNotificationPolicy('a', 'recovery') };
  const b = { ...notice(2), ...conditionNotificationPolicy('b', 'recovery') };
  const other = { ...notice(3), ...conditionNotificationPolicy('a', 'placement') };
  expect(retireNotificationCondition([a, b, other], 'recovery', a.subject)).toEqual([b, other]);
});

describe('undoable success notifications', () => {
  it('stay long enough to reach the Undo button', () => {
    const command = { label: 'Edit' } as unknown as Command;
    const policy = undoableNotificationPolicy('a', command);
    expect(policy.ending.kind === 'timed' ? policy.ending.delayMs : 0).toBeGreaterThanOrEqual(8000);
    expect(policy.replaceKey).toBe('document-edit-undo');
    expect(policy.undoCommand?.deref()).toBe(command);
  });

  it('replaces an earlier live edit toast on the same document while keeping history and other documents intact', () => {
    const firstCommand = { label: 'Flip Horizontal' } as unknown as Command;
    const secondCommand = { label: 'Rotate 90°' } as unknown as Command;
    const otherCommand = { label: 'Crop' } as unknown as Command;
    const firstUndo = () => undefined;
    const secondUndo = () => undefined;
    const first: EditorNotification = {
      ...notice(1),
      ...undoableNotificationPolicy('doc-a', firstCommand),
      message: 'Flipped horizontally',
      tone: 'success',
      action: { label: 'Undo', run: firstUndo },
    };
    const otherDoc: EditorNotification = {
      ...notice(2),
      ...undoableNotificationPolicy('doc-b', otherCommand),
      message: 'Cropped',
      tone: 'success',
    };
    const second: EditorNotification = {
      ...notice(3),
      ...undoableNotificationPolicy('doc-a', secondCommand),
      message: 'Rotated 90°',
      tone: 'success',
      action: { label: 'Undo', run: secondUndo },
    };

    const active = [first, otherDoc, second].reduce(appendActiveNotification, [] as EditorNotification[]);
    const history = [first, otherDoc, second].reduce<EditorNotification[]>(
      (items, item) => appendNotificationHistory(items, item),
      [],
    );

    expect(active).toEqual([second, otherDoc]);
    expect(active[0]?.action?.run).toBe(secondUndo);
    expect(history).toEqual([first, otherDoc, second]);
  });

  it('detects when an undoable notification has been superseded or cleared without affecting other notices', () => {
    const first = { label: 'First' } as unknown as Command;
    const second = { label: 'Second' } as unknown as Command;
    const plain = notice(1);
    const editNotice: EditorNotification = {
      ...notice(2),
      ...undoableNotificationPolicy('a', first),
      tone: 'success',
    };
    const collectedNotice: EditorNotification = {
      ...notice(3),
      ...undoableNotificationPolicy('a', first),
      undoCommand: { deref: () => undefined } as unknown as WeakRef<Command>,
      tone: 'success',
    };

    expect(notificationWasSuperseded(plain, [])).toBe(false);
    expect(notificationWasSuperseded(plain, [first])).toBe(false);
    expect(notificationWasSuperseded(editNotice, [first])).toBe(false);
    expect(notificationWasSuperseded(editNotice, [first, second])).toBe(true);
    expect(notificationWasSuperseded(editNotice, [])).toBe(true);
    expect(notificationWasSuperseded(collectedNotice, [])).toBe(true);
  });
});

describe('a full device', () => {
  const make = (id: number, message: string, policy: ReturnType<typeof saveStorageFullPolicy>): EditorNotification =>
    ({ ...policy, createdAt: id, id, message, tone: 'error' });

  it.each(['recovery first', 'save first'])('is one notice that keeps the refused save, %s', (order) => {
    const recovery = make(order === 'recovery first' ? 1 : 2, 'Recovery refused', recoveryStorageFullPolicy('a'));
    const save = make(order === 'recovery first' ? 2 : 1, 'Save refused', saveStorageFullPolicy('a'));
    const both = [recovery, save].sort((left, right) => left.id - right.id)
      .reduce<EditorNotification[]>((current, item) => appendActiveNotification(current, item), []);
    expect(both.map((item) => [item.id, item.message])).toEqual([[save.id, 'Save refused']]);
    // It stands while recovery is still refused, and goes when that ends.
    expect(notificationAutoDismissDelay(both[0]!)).toBeNull();
    expect(retireNotificationCondition(both, 'autosave-protection', { kind: 'document', documentId: 'a' })).toEqual([]);
  });

  it('leaves a second photo’s notice alone, and a save refused alone timed', () => {
    const current = appendActiveNotification([make(1, 'Recovery refused', recoveryStorageFullPolicy('a'))], make(2, 'Save refused', saveStorageFullPolicy('b')));
    expect(current).toHaveLength(2);
    expect(notificationAutoDismissDelay(current[1]!)).toBeGreaterThan(0);
  });
});
