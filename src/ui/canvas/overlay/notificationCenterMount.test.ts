import { describe, expect, it } from 'vitest';

import { shouldMountNotificationCenter } from './notificationCenterMount';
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
