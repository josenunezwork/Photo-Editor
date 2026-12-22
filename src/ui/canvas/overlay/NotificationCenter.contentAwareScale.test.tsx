// @vitest-environment jsdom
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorNotification } from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

import {
  contentAwareScaleCancelledMessage,
  contentAwareScalePublicationFailedMessage,
  contentAwareScaleSuccessMessage,
} from '@/ui/canvas/contentAwareScaleCopy';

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

function contentAwareScaleNotifications(): readonly EditorNotification[] {
  return [
    {
      id: 701,
      ...operationNotificationPolicy(null, 'info'), createdAt: Date.now(),
      message: contentAwareScaleSuccessMessage(1600, 1200),
      tone: 'success',
    },
    {
      id: 702,
      ...operationNotificationPolicy(null, 'info'), createdAt: Date.now(),
      message: contentAwareScaleCancelledMessage,
      tone: 'info',
    },
    {
      id: 703,
      ...operationNotificationPolicy(null, 'info'), createdAt: Date.now(),
      message: contentAwareScalePublicationFailedMessage,
      tone: 'error',
    },
  ];
}

function center(active: readonly EditorNotification[], history = active, onDismiss = vi.fn()) {
  return (
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1}>
        <NotificationCenter active={active} history={history} onClearHistory={vi.fn()} onDismiss={onDismiss} />
      </div>
    </TooltipProvider>
  );
}

describe('Content-Aware Scale notifications', () => {
  it('routes completion and cancellation politely, failure assertively, and dismisses the exact notification', async () => {
    const user = userEvent.setup();
    const notices = contentAwareScaleNotifications();
    const onDismiss = vi.fn();
    render(center(notices.filter((notice) => notice.id !== 702), notices, onDismiss));

    const region = (live: string) => document.querySelector<HTMLElement>(`[data-notification-announcer] [aria-live="${live}"]`)!;
    await waitFor(() => expect(within(region('polite')).getByText(contentAwareScaleSuccessMessage(1600, 1200))).toBeTruthy());
    expect(region('assertive').textContent).toBe(contentAwareScalePublicationFailedMessage);

    const bell = screen.getByRole('button', { name: 'Recent notifications, 3 total, 1 error' });
    await user.click(bell);
    expect(screen.getByRole('region', { name: 'Recent notifications' })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Dismiss notification: ' + contentAwareScaleSuccessMessage(1600, 1200) }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledWith(701);
  });

  it('removes its Escape ownership marker when it closes', async () => {
    const user = userEvent.setup();
    const notices = contentAwareScaleNotifications().slice(0, 2);
    render(center([], notices));
    const bell = screen.getByRole('button', { name: 'Recent notifications, 2 total' });

    await user.click(bell);
    expect(document.querySelector('[data-notification-center-open="true"]')).toBeTruthy();

    const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, key: 'Escape' });
    act(() => window.dispatchEvent(event));
    expect(event.defaultPrevented).toBe(true);
    await waitFor(() => expect(document.querySelector('[data-notification-center-open="true"]')).toBeNull());
  });
});
