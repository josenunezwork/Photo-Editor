// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorNotification } from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

import { NOTIFICATION_CENTER_COPY } from './notificationCenterCopy';
import { MAX_LIVE_NOTIFICATIONS } from './notificationCenterMount';
import { NotificationCenter } from './NotificationCenter';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function notice(id: number, tone: EditorNotification['tone']): EditorNotification {
  return { createdAt: id, id, message: 'Notice ' + id.toString() + '.', tone };
}

function center(active: readonly EditorNotification[]) {
  return (
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1}>
        <NotificationCenter active={active} history={active} onClearHistory={vi.fn()} onDismiss={vi.fn()} />
      </div>
    </TooltipProvider>
  );
}

describe('live toast stack bound', () => {
  it('shows the whole queue and no overflow line while it fits', () => {
    render(center([notice(1, 'error'), notice(2, 'info'), notice(3, 'success')]));

    expect(within(screen.getByRole('alert')).getAllByText(/^Notice \d\.$/u)).toHaveLength(1);
    expect(within(screen.getByRole('status')).getAllByText(/^Notice \d\.$/u)).toHaveLength(MAX_LIVE_NOTIFICATIONS - 1);
    expect(screen.queryByText(NOTIFICATION_CENTER_COPY.liveOverflow(1))).toBeNull();
  });

  it('caps the stack, keeps the error announced assertively, and counts what it withheld', () => {
    render(center([
      notice(1, 'error'),
      notice(2, 'info'),
      notice(3, 'info'),
      notice(4, 'info'),
      notice(5, 'info'),
    ]));

    // The tone split is untouched: errors stay assertive, everything else polite.
    const assertive = screen.getByRole('alert');
    const polite = screen.getByRole('status');
    expect(within(assertive).getByText('Notice 1.')).toBeTruthy();
    expect(within(polite).getAllByText(/^Notice \d\.$/u)).toHaveLength(MAX_LIVE_NOTIFICATIONS - 1);

    // The oldest routine notices are the ones withheld, never the error.
    expect(within(polite).queryByText('Notice 2.')).toBeNull();
    expect(screen.getByText(NOTIFICATION_CENTER_COPY.liveOverflow(2))).toBeTruthy();
  });

  it('keeps the overflow line out of both live regions, since the bell already carries the total', () => {
    render(center([1, 2, 3, 4].map((id) => notice(id, 'info'))));

    const line = screen.getByText(NOTIFICATION_CENTER_COPY.liveOverflow(1));
    expect(line.closest('[role="alert"]')).toBeNull();
    expect(line.closest('[role="status"]')).toBeNull();
    expect(screen.getByRole('button', { name: 'Recent notifications, 4 total' })).toBeTruthy();
  });
});
