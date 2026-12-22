// @vitest-environment jsdom
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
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
  return { ...operationNotificationPolicy(null, 'info'), createdAt: id, id, message: 'Notice ' + id.toString() + '.', tone };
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
  it('shows at most two cards and names the overflow on the bell without a badge', () => {
    const active = [1, 2, 3, 4, 5].map((id) => notice(id, 'info'));
    render(center(active));
    const stack = document.querySelector('[data-canvas-toast-stack]')!;
    expect(within(stack as HTMLElement).getAllByText(/^Notice \d\.$/u)).toHaveLength(MAX_LIVE_NOTIFICATIONS);
    expect(stack.textContent).toContain(active[4]!.message);
    expect(stack.textContent).toContain(active[3]!.message);
    expect(stack.textContent).not.toContain(NOTIFICATION_CENTER_COPY.liveOverflow(3));
    const bell = screen.getByRole('button', { name: 'Recent notifications, 5 total, ' + NOTIFICATION_CENTER_COPY.liveOverflow(3) });
    // The badge means one thing: errors not yet looked at.
    expect(bell.textContent).toBe('');
  });

  it('puts errors first, then cards with a button, and keeps overflow in history', () => {
    const actionable = { ...notice(1, 'info'), action: { label: 'Retry', run: vi.fn() } };
    const active = [actionable, notice(2, 'error'), notice(3, 'success')];
    render(center(active));
    const stack = document.querySelector('[data-canvas-toast-stack]')!;
    expect(stack.textContent?.indexOf(active[1]!.message)).toBe(0);
    expect(stack.textContent).toContain(actionable.message);
    expect(stack.textContent).not.toContain(active[2]!.message);
    fireEvent.click(screen.getByRole('button', { name: /Recent notifications, 3 total/ }));
    expect(within(screen.getByRole('region', { name: 'Recent notifications' })).getAllByText(/^Notice \d\.$/u)).toHaveLength(3);
  });
});

it('hides other-document cards and actions while retaining their history', () => {
  const a = { ...notice(1, 'error'), ...operationNotificationPolicy('a', 'error'), action: { label: 'Fix A', run: vi.fn() } };
  const b = { ...notice(2, 'info'), ...operationNotificationPolicy('b', 'info') };
  const view = render(<TooltipProvider><NotificationCenter active={[a, b]} activeDocumentId="a" history={[a, b]} onClearHistory={vi.fn()} onDismiss={vi.fn()} /></TooltipProvider>);
  expect(screen.getByText(a.message)).toBeTruthy();
  expect(screen.queryByText(b.message)).toBeNull();
  view.rerender(<TooltipProvider><NotificationCenter active={[a, b]} activeDocumentId="b" history={[a, b]} onClearHistory={vi.fn()} onDismiss={vi.fn()} /></TooltipProvider>);
  expect(screen.queryByText(a.message)).toBeNull();
  expect(screen.getByText(b.message)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: /Recent notifications, 2 total/ }));
  expect(screen.getByText(a.message)).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Fix A' })).toBeNull();
});
