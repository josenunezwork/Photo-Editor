import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { describe, expect, it } from 'vitest';

import { MAX_LIVE_NOTIFICATIONS, liveNotificationSlice, shouldMountNotificationCenter } from './notificationCenterMount';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const CANVAS_VIEW = readFileSync(fileURLToPath(new URL('../CanvasView.tsx', import.meta.url)), 'utf8');

describe('NotificationCenter first-use boundary', () => {
  it('does not mount or request the empty notification surface on a cold boot', () => {
    expect(shouldMountNotificationCenter([], [])).toBe(false);
  });

  it('mounts as soon as delivery or retained history exists', () => {
    const notice = { ...operationNotificationPolicy(null, 'info'), createdAt: 0, id: 1, message: 'Saved.', tone: 'success' as const };
    expect(shouldMountNotificationCenter([notice], [])).toBe(true);
    expect(shouldMountNotificationCenter([], [notice])).toBe(true);
  });

  it('keeps the lazy import outside an empty cold render and mounts it only at first use', () => {
    expect(CANVAS_VIEW).toContain('const notificationCenterMounted = shouldMountNotificationCenter(toasts, notificationHistory);');
    expect(CANVAS_VIEW).toContain('{notificationCenterMounted ? <Suspense fallback={null}><NotificationCenterLazy');
  });
});

describe('live notification cap', () => {
  const notice = (id: number, tone: 'error' | 'info' | 'success') => ({
    ...operationNotificationPolicy(null, 'info'), createdAt: id,
    id,
    message: 'Notice ' + id.toString() + '.',
    tone,
  });

  it('always orders the newest first even when the queue fits', () => {
    const queue = [notice(1, 'info'), notice(2, 'success')];
    expect(liveNotificationSlice(queue).shown.map((entry) => entry.id)).toEqual([2, 1]);
    expect(liveNotificationSlice(queue).hidden).toBe(0);
  });

  it('keeps newest actionable notices ahead of newer routine feedback', () => {
    const action = { label: 'Retry', run: () => undefined };
    const queue = [{ ...notice(1, 'error'), action }, notice(2, 'info'), { ...notice(3, 'info'), action }, notice(4, 'error')];
    expect(liveNotificationSlice(queue).shown.map((entry) => entry.id)).toEqual([3, 1]);
    expect(liveNotificationSlice(queue).hidden).toBe(2);
  });

  it('caps every tone at two and keeps all withheld occurrences available', () => {
    const queue = [1, 2, 3, 4, 5].map((id) => notice(id, 'error'));
    const slice = liveNotificationSlice(queue);
    expect(MAX_LIVE_NOTIFICATIONS).toBe(2);
    expect(slice.shown.map((entry) => entry.id)).toEqual([5, 4]);
    expect(slice.hidden).toBe(3);
    expect(queue).toHaveLength(5);
  });
});
