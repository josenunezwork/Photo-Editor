// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearDiagnostics, DIAGNOSTIC_MESSAGES, recordDiagnostic } from '@/lib/platform/errorLog';
import type { EditorNotification } from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

import { NotificationCenter } from './NotificationCenter';

beforeEach(() => {
  // JSDOM has no layout observer; Radix's tooltip sizing is independent of
  // the real focus, keyboard, and clipboard behavior exercised here.
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  clearDiagnostics();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function notification(run = vi.fn()): EditorNotification {
  return {
    id: 1,
    createdAt: Date.now(),
    message: 'Could not open private-portrait-SENTINEL.png.',
    tone: 'error',
    action: { label: 'Retry fixture', run },
  };
}

function center(history: readonly EditorNotification[]) {
  return (
    <TooltipProvider>
      <NotificationCenter active={[]} history={history} onClearHistory={vi.fn()} onDismiss={vi.fn()} />
    </TooltipProvider>
  );
}

describe('Notification Center keyboard access and export', () => {
  it('leaves Escape to a recovery dialog after its action moves focus outside history', async () => {
    const user = userEvent.setup();
    render(
      <>
        {center([notification()])}
        <button type="button">Recovery dialog control</button>
      </>,
    );
    const bell = screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' });
    await user.click(bell);
    const outside = screen.getByRole('button', { name: 'Recovery dialog control' });
    outside.focus();

    await user.keyboard('{Escape}');
    expect(screen.getByRole('region', { name: 'Recent notifications' })).toBeTruthy();
    expect(bell.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(outside);
  });

  it('respects an Escape already handled inside notification history', async () => {
    const user = userEvent.setup();
    render(center([notification()]));
    const bell = screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' });
    await user.click(bell);
    const exportButton = screen.getByRole('button', { name: 'Export diagnostics' });
    exportButton.addEventListener('keydown', (event) => event.preventDefault(), { capture: true, once: true });

    await user.keyboard('{Escape}');
    expect(screen.getByRole('region', { name: 'Recent notifications' })).toBeTruthy();
    expect(bell.getAttribute('aria-expanded')).toBe('true');
  });

  it('enters the panel on Enter, reaches recovery with forward Tab, and restores the bell on Escape', async () => {
    const user = userEvent.setup();
    const retry = vi.fn();
    render(center([notification(retry)]));
    const bell = screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' });

    await user.tab();
    expect(document.activeElement).toBe(bell);
    await user.keyboard('{Enter}');
    const panel = screen.getByRole('region', { name: 'Recent notifications' });
    expect(panel.id).not.toBe('');
    expect(bell.getAttribute('aria-controls')).toBe(panel.id);
    expect(bell.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Export diagnostics' }));

    await user.tab();
    await user.tab();
    await user.tab();
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Retry fixture' }));
    await user.keyboard('{Enter}');
    expect(retry).toHaveBeenCalledOnce();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('region', { name: 'Recent notifications' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(bell));
    expect(bell.getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the association stable on reopening and does not move focus when history updates', async () => {
    const user = userEvent.setup();
    const notice = notification();
    const view = render(center([notice]));
    const bell = screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' });
    await user.tab();
    await user.keyboard(' ');
    const panelId = screen.getByRole('region', { name: 'Recent notifications' }).id;
    await user.tab();
    await user.tab();
    await user.tab();
    const retry = screen.getByRole('button', { name: 'Retry fixture' });
    expect(document.activeElement).toBe(retry);

    view.rerender(center([notice, { id: 2, createdAt: Date.now(), message: 'Fixture update.', tone: 'info' }]));
    expect(document.activeElement).toBe(retry);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(bell));
    await user.keyboard(' ');
    expect(screen.getByRole('region', { name: 'Recent notifications' }).id).toBe(panelId);
    expect(bell.getAttribute('aria-controls')).toBe(panelId);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Export diagnostics' }));
  });

  it('keeps useful private display text local while exporting sanitized JSON', async () => {
    const user = userEvent.setup();
    const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const notice = notification();
    recordDiagnostic({ kind: 'notification', message: notice.message, stack: 'private-stack-SENTINEL' });
    render(center([notice]));

    await user.tab();
    await user.keyboard('{Enter}');
    expect(screen.getByText(notice.message)).toBeTruthy();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(clipboard).toHaveBeenCalledOnce());
    expect(screen.getByRole('status').textContent).toBe('Diagnostic details copied.');
    const text = clipboard.mock.calls[0]![0];
    expect(text).not.toContain('SENTINEL');
    expect(JSON.parse(text)).toMatchObject({
      entryCount: 1,
      entries: [{ kind: 'notification', message: DIAGNOSTIC_MESSAGES.notification }],
    });
  });

  it('reports downloaded diagnostics when clipboard access fails', async () => {
    const user = userEvent.setup();
    const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Denied'));
    const createObjectURL = vi.fn(() => 'blob:diagnostics');
    const revokeObjectURL = vi.fn();
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    render(center([notification()]));

    await user.click(screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' }));
    await user.click(within(screen.getByRole('region', { name: 'Recent notifications' })).getByRole('button', { name: 'Export diagnostics' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Diagnostic details downloaded.'));
    expect(clipboard).toHaveBeenCalledOnce();
    expect(createObjectURL).toHaveBeenCalledOnce();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:diagnostics');
    expect(click).toHaveBeenCalledOnce();
  });

  it('reports unavailable diagnostics when the download fallback fails', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(new DOMException('Denied'));
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn(() => {
        throw new Error('download disabled');
      }),
      revokeObjectURL: vi.fn(),
    });
    render(center([notification()]));

    await user.click(screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' }));
    await user.click(within(screen.getByRole('region', { name: 'Recent notifications' })).getByRole('button', { name: 'Export diagnostics' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Diagnostic details could not be exported.'));
  });

  it('replaces the live outcome generation when the same export result repeats', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    render(center([notification()]));

    await user.click(screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' }));
    const exportButton = within(screen.getByRole('region', { name: 'Recent notifications' })).getByRole('button', { name: 'Export diagnostics' });
    await user.click(exportButton);
    const firstGeneration = screen.getByRole('status').querySelector('[data-diagnostic-export-generation]');
    await user.click(exportButton);

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Diagnostic details copied.'));
    const secondGeneration = screen.getByRole('status').querySelector('[data-diagnostic-export-generation]');
    expect(secondGeneration).not.toBe(firstGeneration);
    expect(secondGeneration?.getAttribute('data-diagnostic-export-generation')).toBe('2');
  });

  it('clears history into the canvas and keeps the next notification collapsed', async () => {
    const user = userEvent.setup();
    const notice = notification();
    let addNotification: (() => void) | undefined;
    function PersistentErrorFixture() {
      const [history, setHistory] = useState([notice]);
      addNotification = () => setHistory([{ ...notice, id: 2 }]);
      return (
        <TooltipProvider>
          <div id="canvas-workspace" tabIndex={-1}>
            <NotificationCenter
              active={[notice]}
              history={history}
              onClearHistory={() => setHistory([])}
              onDismiss={vi.fn()}
            />
          </div>
        </TooltipProvider>
      );
    }
    render(<PersistentErrorFixture />);
    const bell = screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' });
    // Persistent toast actions precede the bell; enter through its keyboard activation.
    bell.focus();
    await user.keyboard('{Enter}');
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Clear notification history' }));
    await user.keyboard('{Enter}');
    expect(screen.queryByRole('region', { name: 'Recent notifications' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Recent notifications, 1 total, 1 error' })).toBeNull();
    expect(document.activeElement).toBe(document.getElementById('canvas-workspace'));

    // A real incoming notification requires no pointer event. An outside
    // click here would close the stale panel and conceal a missing reset.
    expect(addNotification).toBeDefined();
    act(() => addNotification!());
    const nextBell = screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' });
    expect(nextBell.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByRole('region', { name: 'Recent notifications' })).toBeNull();
  });
});
