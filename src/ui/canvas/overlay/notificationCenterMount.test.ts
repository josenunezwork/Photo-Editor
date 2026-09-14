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
    const notice = { createdAt: 0, id: 1, message: 'Saved.', tone: 'success' as const };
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
    createdAt: id,
    id,
    message: 'Notice ' + id.toString() + '.',
    tone,
  });

  it('leaves a queue that already fits exactly as it is', () => {
    const queue = [notice(1, 'info'), notice(2, 'success'), notice(3, 'error')];
    const slice = liveNotificationSlice(queue);

    expect(slice.shown).toBe(queue);
    expect(slice.hidden).toBe(0);
  });

  it('never lets later info toasts push an error out of view', () => {
    // An error toast never auto-dismisses, so it is exactly the entry a burst
    // of routine progress notices must not be able to displace.
    const queue = [
      notice(1, 'error'),
      notice(2, 'info'),
      notice(3, 'info'),
      notice(4, 'info'),
      notice(5, 'info'),
    ];
    const slice = liveNotificationSlice(queue);

    expect(slice.shown).toHaveLength(MAX_LIVE_NOTIFICATIONS);
    expect(slice.shown.map((entry) => entry.id)).toContain(1);
    expect(slice.hidden).toBe(queue.length - MAX_LIVE_NOTIFICATIONS);
  });

  it('keeps the newest errors first, then the newest of the rest, in arrival order', () => {
    const queue = [
      notice(1, 'error'),
      notice(2, 'info'),
      notice(3, 'error'),
      notice(4, 'success'),
    ];

    expect(liveNotificationSlice(queue).shown.map((entry) => entry.id)).toEqual([1, 3, 4]);
  });

  it('withholds every error beyond the cap rather than overflowing the canvas', () => {
    const queue = [1, 2, 3, 4, 5].map((id) => notice(id, 'error'));
    const slice = liveNotificationSlice(queue);

    expect(slice.shown.map((entry) => entry.id)).toEqual([3, 4, 5]);
    expect(slice.hidden).toBe(2);
  });
});
