// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import {
  conditionNotificationPolicy,
  notificationsAfterClear,
  operationNotificationPolicy,
  quietNotificationPolicy,
  type EditorNotification,
} from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

import { NotificationCenter } from './NotificationCenter';
import { NOTIFICATION_CENTER_COPY } from './notificationCenterCopy';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function notice(id: number, message: string, extra: Partial<EditorNotification> = {}): EditorNotification {
  return { ...operationNotificationPolicy(null, 'info'), createdAt: Date.now(), id, message, tone: 'info', ...extra };
}

function center(history: readonly EditorNotification[], active: readonly EditorNotification[] = [], onDismiss = vi.fn()) {
  return (
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1}>
        <button type="button">Brush size</button>
        <NotificationCenter active={active} history={history} onClearHistory={vi.fn()} onDismiss={onDismiss} />
      </div>
    </TooltipProvider>
  );
}

const panel = () => screen.queryByRole('region', { name: NOTIFICATION_CENTER_COPY.title });
const bell = () => screen.getByRole('button', { name: /^Recent notifications, / });

it('opens the panel on F8 when no toast is showing, and goes back on F8 or Escape', async () => {
  render(center([notice(1, 'Exported.')]));
  const slider = screen.getByRole('button', { name: 'Brush size' });
  for (const back of ['F8', 'Escape']) {
    act(() => { slider.focus(); });
    fireEvent.keyDown(slider, { key: 'F8' });
    expect(panel()?.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(document.activeElement!, { key: back });
    expect(panel()).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(slider));
  }
});

it('leads with what needs the person and marks unread lines until the panel closes', () => {
  const failed = notice(1, 'Could not export.', { tone: 'error', action: { label: 'Try Again', run: vi.fn() } });
  const view = render(center([failed, notice(2, 'Copied.')]));
  const lines = () => [...panel()!.querySelectorAll('[data-notification-row]')].map((row) => row.getAttribute('data-notification-row'));
  fireEvent.click(bell());
  expect(lines()).toEqual(['needs-you', 'new']);
  expect(within(panel()!).getByText(NOTIFICATION_CENTER_COPY.needsYou)).toBeTruthy();
  fireEvent.click(bell());
  view.rerender(center([failed, notice(2, 'Copied.'), notice(3, 'Saved.')]));
  fireEvent.click(bell());
  expect(lines()).toEqual(['new', 'read', 'read']);
  expect(within(panel()!).queryByText(NOTIFICATION_CENTER_COPY.needsYou)).toBeNull();
});

it('keeps the keyboard in the panel when the focused line loses its button', () => {
  const standing = notice(1, 'Not protected.', {
    ...conditionNotificationPolicy(null, 'autosave-protection'), tone: 'error', action: { label: 'Fix fixture', run: vi.fn() },
  });
  const view = render(center([standing, notice(2, 'Copied.')], [standing]));
  fireEvent.click(bell());
  act(() => { within(panel()!).getByRole('button', { name: 'Fix fixture' }).focus(); });
  view.rerender(center([standing, notice(2, 'Copied.')]));
  expect(screen.queryByRole('button', { name: 'Fix fixture' })).toBeNull();
  expect(panel()?.contains(document.activeElement)).toBe(true);
});

it('clears the record but not a warning that still holds, and then offers nothing more to clear', () => {
  const standing = notice(1, 'Not protected.', { ...conditionNotificationPolicy(null, 'autosave-protection'), tone: 'error' });
  function Harness() {
    const [history, setHistory] = useState<readonly EditorNotification[]>([standing, notice(2, 'Copied.')]);
    return (
      <TooltipProvider>
        <NotificationCenter active={[standing]} history={history} onClearHistory={() => setHistory((current) => notificationsAfterClear(current, [standing]))} onDismiss={vi.fn()} />
      </TooltipProvider>
    );
  }
  render(<Harness />);
  fireEvent.click(bell());
  const clear = screen.getByRole('button', { name: 'Clear notification history' });
  act(() => { clear.focus(); });
  fireEvent.click(clear);
  expect(within(panel()!).getByText('Not protected.')).toBeTruthy();
  expect(within(panel()!).queryByText('Copied.')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Clear notification history' })).toBeNull();
  expect(panel()?.contains(document.activeElement)).toBe(true);
});

it('takes a timed card down when its action is used from the panel', () => {
  const run = vi.fn();
  const onDismiss = vi.fn();
  const failed = notice(1, 'Could not export.', { tone: 'error', action: { label: 'Try Again', run } });
  render(center([failed], [failed], onDismiss));
  fireEvent.click(bell());
  fireEvent.click(within(panel()!).getByRole('button', { name: 'Try Again' }));
  expect(run).toHaveBeenCalledOnce();
  expect(onDismiss).toHaveBeenCalledWith(1);
});

it('reads a quiet notice aloud and lists it without a card', async () => {
  render(center([notice(1, 'Opened fixture.png', { ...quietNotificationPolicy(null), tone: 'success' })]));
  expect(document.querySelector('[data-canvas-toast-stack]')).toBeNull();
  await waitFor(() => expect(document.querySelector('[data-notification-announcer]')?.textContent).toBe('Opened fixture.png.'));
  expect(bell()).toBeTruthy();
});
