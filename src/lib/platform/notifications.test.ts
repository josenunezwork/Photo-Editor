import { describe, expect, it } from 'vitest';

import { appendActiveNotification, retireNotificationCondition, recoveryStorageFullPolicy, saveStorageFullPolicy, type EditorNotification } from './notifications';
import { notificationAutoDismissDelay } from './notificationTiming';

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

  it('leaves a second photo’s notice alone, and a save refused alone standing until it is dismissed', () => {
    const current = appendActiveNotification([make(1, 'Recovery refused', recoveryStorageFullPolicy('a'))], make(2, 'Save refused', saveStorageFullPolicy('b')));
    expect(current).toHaveLength(2);
    expect(notificationAutoDismissDelay(current[1]!)).toBeNull();
  });

  it('keeps the same card identity when a replaceKey notice replaces an earlier one', () => {
    const policy = { subject: { kind: 'document' as const, documentId: 'a' }, ending: { kind: 'timed' as const, delayMs: 5000 }, replaceKey: 'smooth-skin' };
    const first: EditorNotification = { ...policy, createdAt: 1, id: 10, message: 'Looking', tone: 'info' };
    const second: EditorNotification = { ...policy, createdAt: 2, id: 11, message: 'Not found', tone: 'refused' };
    const next = appendActiveNotification([first], second);
    expect(next).toHaveLength(1);
    expect(next[0]!.card).toBe(10);
  });
});
