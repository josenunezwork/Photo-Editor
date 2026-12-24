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
});
