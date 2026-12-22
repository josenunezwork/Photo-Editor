// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { appendActiveNotification, operationNotificationPolicy, type EditorNotification } from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

import { NotificationCenter } from './NotificationCenter';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function notice(id: number, message: string, tone: EditorNotification['tone'] = 'info', extra: Partial<EditorNotification> = {}): EditorNotification {
  return { ...operationNotificationPolicy('a', tone), createdAt: id, id, message, tone, ...extra };
}

function center(active: readonly EditorNotification[], documentId = 'a', onDismiss = vi.fn()) {
  return (
    <TooltipProvider>
      <button type="button">Brush size</button>
      <div id="canvas-workspace" tabIndex={-1}>
        <NotificationCenter active={active} activeDocumentId={documentId} history={active} onClearHistory={vi.fn()} onDismiss={onDismiss} />
      </div>
    </TooltipProvider>
  );
}

const heard = (live: 'polite' | 'assertive') => document.querySelector(`[data-notification-announcer] [aria-live="${live}"]`)!.textContent;
const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

describe('toast announcements', () => {
  it('reads a status politely and an error assertively, once each', () => {
    render(center([notice(1, 'Copied.', 'success'), notice(2, 'Could not open the file.', 'error')]));
    expect(heard('polite')).toBe('');
    wait(100);
    expect(heard('polite')).toBe('Copied.');
    expect(heard('assertive')).toBe('Could not open the file.');
    wait(1000);
    expect(heard('polite')).toBe('');
    expect(heard('assertive')).toBe('');
    expect(document.querySelectorAll('[data-canvas-toast-stack] :is([aria-live], [role="status"], [role="alert"])')).toHaveLength(0);
  });

  it('stays silent for a merged repeat, a card returning to the stack and a switch between photos', () => {
    const first = notice(1, 'Could not save.', 'error');
    const old = notice(2, 'Older notice.');
    const view = render(center([first, old]));
    wait(1200);
    const merged = appendActiveNotification([first, old], notice(3, 'Could not save.', 'error'));
    view.rerender(center(merged));
    wait(100);
    expect(heard('assertive')).toBe('');
    // Two newer notices push the older one out; it returns when they leave.
    view.rerender(center([...merged, notice(4, 'Newer notice.')]));
    wait(1200);
    expect(screen.queryByText('Older notice.')).toBeNull();
    view.rerender(center(merged));
    view.rerender(center(merged, 'b'));
    view.rerender(center(merged));
    wait(100);
    expect(screen.getByText('Older notice.')).toBeTruthy();
    expect(heard('polite')).toBe('');
    expect(heard('assertive')).toBe('');
  });

  it('still reads a failure that repeated before it was first shown', () => {
    render(center(appendActiveNotification([notice(1, 'Could not save.', 'error')], notice(2, 'Could not save.', 'error'))));
    wait(100);
    expect(heard('assertive')).toBe('Could not save.');
  });
});

describe('reaching a toast from the keyboard', () => {
  it('goes to the button on F8 and returns on Escape or F8', () => {
    render(center([notice(1, 'Exported.', 'success', { action: { label: 'Show', run: vi.fn() } })]));
    const slider = screen.getByRole('button', { name: 'Brush size' });
    for (const back of ['Escape', 'F8']) {
      act(() => { slider.focus(); });
      fireEvent.keyDown(slider, { key: 'F8' });
      const show = screen.getByRole('button', { name: 'Show' });
      expect(document.activeElement).toBe(show);
      fireEvent.keyDown(show, { key: back });
      expect(document.activeElement).toBe(slider);
    }
  });

  it('leaves F8 alone while a dialog is open or no toast is shown', () => {
    const view = render(center([]));
    expect(fireEvent.keyDown(document.body, { key: 'F8' })).toBe(true);
    view.rerender(center([notice(1, 'Exported.')]));
    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    dialog.dataset.state = 'open';
    document.body.append(dialog);
    expect(fireEvent.keyDown(document.body, { key: 'F8' })).toBe(true);
    dialog.remove();
    expect(fireEvent.keyDown(document.body, { key: 'F8' })).toBe(false);
  });
});

it('holds the clock while the page is hidden', () => {
  const onDismiss = vi.fn();
  render(center([notice(1, 'Could not save.', 'error')], 'a', onDismiss));
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  fireEvent(document, new Event('visibilitychange'));
  wait(60_000);
  expect(onDismiss).not.toHaveBeenCalled();
  visibility.mockReturnValue('visible');
  fireEvent(document, new Event('visibilitychange'));
  wait(8000);
  expect(onDismiss).toHaveBeenCalledWith(1);
});
