import { describe, expect, it, vi } from 'vitest';

import { conditionNotificationPolicy, operationNotificationPolicy, type EditorNotification } from '@/lib/platform/notifications';

import { notificationRows } from './notificationRows';

function notice(id: number, message: string, extra: Partial<EditorNotification> = {}): EditorNotification {
  return { ...operationNotificationPolicy('a', 'info'), createdAt: id, id, message, tone: 'info', ...extra };
}

function rows(history: readonly EditorNotification[], active: readonly EditorNotification[] = [], readId = 0, activeDocumentId = 'a') {
  return notificationRows({ active, activeDocumentId, history, readId });
}

const retry = () => ({ label: 'Try Again', run: vi.fn() });

describe('notificationRows', () => {
  it('folds notices that read alike into one line at the newest place', () => {
    const list = rows([notice(1, 'Copied.'), notice(2, 'Exported.'), notice(3, 'Copied.')]);
    expect(list.map((row) => [row.notification.id, row.count, row.key])).toEqual([[3, 2, 1], [2, 1, 2]]);
  });

  it('keeps each usable retry on its own line', () => {
    const failed = (id: number) => notice(id, 'Could not export.', { tone: 'error', action: retry() });
    expect(rows([failed(1), failed(2)]).map((row) => row.notification.id)).toEqual([2, 1]);
    expect(rows([failed(1), failed(2)], [], 0, 'b')).toHaveLength(1);
  });

  it('puts a standing warning and a new failure with an action first, until the failure is read', () => {
    const standing = notice(1, 'Not protected.', { ...conditionNotificationPolicy('a', 'autosave-protection'), tone: 'error' });
    const failed = notice(2, 'Could not export.', { tone: 'error', action: retry() });
    const plain = notice(3, 'Could not copy.', { tone: 'error' });
    const history = [standing, failed, plain, notice(4, 'Copied.')];
    const order = (readId: number, active = [standing]) => rows(history, active, readId).map((row) => row.notification.id);
    expect(order(0)).toEqual([2, 1, 4, 3]);
    expect(order(4)).toEqual([1, 4, 3, 2]);
    expect(order(4, [])).toEqual([4, 3, 2, 1]);
  });

  it('never lists a placement hint, and lists an offer only while it stands', () => {
    const hint = notice(1, 'Click the image.', conditionNotificationPolicy('a', 'annotation-placement'));
    const update = notice(2, 'Update ready.', { ...conditionNotificationPolicy(null, 'service-worker-update'), action: { label: 'Reload', run: vi.fn() } });
    expect(rows([hint, update], [hint, update]).map((row) => [row.notification.id, row.needsYou])).toEqual([[2, true]]);
    expect(rows([hint, update])).toEqual([]);
  });
});
