import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { describe, expect, it } from 'vitest';

import {
  appendActiveNotification,
  appendNotificationHistory,
  conditionNotificationPolicy,
  retireNotificationCondition,
  notificationsForDocument,
  notificationAgeLabel,
  notificationAutoDismissDelay,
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
    expect(notificationAutoDismissDelay(operationNotificationPolicy('a', 'error').ending)).toBe(8000);
    expect(notificationAutoDismissDelay(conditionNotificationPolicy('a', 'recovery').ending)).toBeNull();
    expect(notificationAutoDismissDelay({ kind: 'dismissed' })).toBeNull();
  });

  it('gives success and information a readable interval', () => {
    expect(notificationAutoDismissDelay(operationNotificationPolicy('a', 'success').ending)).toBe(4200);
    expect(notificationAutoDismissDelay(operationNotificationPolicy('a', 'info').ending)).toBe(5200);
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

describe('notificationAgeLabel', () => {
  it('formats recent, minute, and hour ages compactly', () => {
    const now = 10_000_000;
    expect(notificationAgeLabel(now - 10_000, now)).toBe('Just now');
    expect(notificationAgeLabel(now - 60_000, now)).toBe('1 minute ago');
    expect(notificationAgeLabel(now - 3_600_000, now)).toBe('1 hour ago');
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
    expect(policy.undoCommand?.deref()).toBe(command);
  });
});
