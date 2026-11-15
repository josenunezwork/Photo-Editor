import { describe, expect, it } from 'vitest';

import {
  appendActiveNotification,
  appendNotificationHistory,
  retireNotificationLifetime,
  notificationAgeLabel,
  notificationAutoDismissDelay,
  snapshotNotificationDetails,
  type EditorNotification,
} from './notifications';

function notice(id: number): EditorNotification {
  return { createdAt: id, id, message: 'Notice ' + id.toString(), tone: 'info' };
}

describe('notificationAutoDismissDelay', () => {
  it('keeps errors until the user dismisses them', () => {
    expect(notificationAutoDismissDelay('error')).toBeNull();
  });

  it('lets success and informational feedback clear after a readable interval', () => {
    expect(notificationAutoDismissDelay('success')).toBeGreaterThanOrEqual(4_000);
    expect(notificationAutoDismissDelay('info')).toBeGreaterThan(notificationAutoDismissDelay('success') ?? 0);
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
  it('retains the newest bounded history without dropping active errors early', () => {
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
  it('groups repeated identical errors while history retains every occurrence', () => {
    const first: EditorNotification = { ...notice(1), tone: 'error', message: 'Failed' };
    const second = { ...first, id: 2, createdAt: 2 };
    const third = { ...first, id: 3, createdAt: 3 };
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
      { lifetime: 'inline-text-draft' as const },
      { tone: 'info' as const },
      { message: 'Something else failed' },
    ]) {
      expect(appendActiveNotification([first], { ...first, ...changed, id: 2 })).toHaveLength(2);
    }
  });

  it('retires state notices without removing other errors or their history', () => {
    const state: EditorNotification = { ...notice(1), tone: 'error', lifetime: 'inline-text-draft' };
    const event: EditorNotification = { ...notice(2), tone: 'error' };
    const history = [state, event];
    expect(retireNotificationLifetime(history, 'inline-text-draft')).toEqual([event]);
    expect(history).toEqual([state, event]);
    expect(retireNotificationLifetime(history, 'annotation-placement')).toEqual(history);
  });
});
