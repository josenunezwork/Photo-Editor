// @vitest-environment jsdom
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearDiagnostics, DIAGNOSTIC_MESSAGES, recordDiagnostic } from '@/lib/platform/errorLog';
import type { EditorNotification } from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

import { NotificationCenter } from './NotificationCenter';
import { NOTIFICATION_CENTER_COPY } from './notificationCenterCopy';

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
    ...operationNotificationPolicy(null, 'info'), createdAt: Date.now(),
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
  it('clears the red count once the panel has shown the error, and counts only a newer one', async () => {
    const user = userEvent.setup();
    const { container, rerender } = render(center([notification()]));
    const dot = () => container.querySelector('[data-notification-unseen-error]');
    const bell = () => screen.getByRole('button', { name: /^Recent notifications, / });
    expect(dot()).not.toBeNull();
    await user.click(bell());
    await user.click(bell());
    expect(dot()).toBeNull();
    // Seen is not forgotten: the name still counts the error.
    expect(bell().getAttribute('aria-label')).toContain('1 error');

    rerender(center([notification(), { ...notification(), id: 2, tone: 'info' }]));
    expect(dot()).toBeNull();
    rerender(center([notification(), { ...notification(), id: 3 }]));
    expect(dot()?.textContent).toBe('1');
  });

  it('keeps ordered import details after dismissal, history reopening and document changes', async () => {
    const user = userEvent.setup();
    const details = Array.from({ length: 30 }, (_, index) => ({
      layerName: 'Same layer',
      message: `Private detail ${index.toString()}`,
    }));
    const notice: EditorNotification = {
      id: 1, ...operationNotificationPolicy(null, 'info'), createdAt: Date.now(), message: 'Opened design.psd · warning · +29 more', tone: 'info', details,
    };
    function Fixture() {
      const [active, setActive] = useState<readonly EditorNotification[]>([notice]);
      const [history, setHistory] = useState<readonly EditorNotification[]>([notice]);
      const [documentName, setDocumentName] = useState('First document');
      return (
        <TooltipProvider>
          <div id="canvas-workspace" tabIndex={-1}>
            <button onClick={() => setDocumentName('Second document')} type="button">{documentName}</button>
            <NotificationCenter
              active={active}
              history={history}
              onClearHistory={() => setHistory([])}
              onDismiss={() => setActive([])}
            />
          </div>
        </TooltipProvider>
      );
    }
    render(<Fixture />);
    expect(screen.queryByText('Private detail 0')).toBeNull();
    await user.click(screen.getByRole('button', { name: `Dismiss notification: ${notice.message}` }));
    await user.click(screen.getByRole('button', { name: 'First document' }));
    const bell = screen.getByRole('button', { name: 'Recent notifications, 1 total' });
    await user.click(bell);
    const disclosure = screen.getByText(NOTIFICATION_CENTER_COPY.details);
    disclosure.focus();
    await user.keyboard('{Enter}');
    const list = screen.getByRole('list');
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(30);
    expect(rows[0]?.textContent).toBe('“Same layer” — Private detail 0');
    expect(rows[29]?.textContent).toBe('“Same layer” — Private detail 29');
    await user.click(screen.getByRole('button', { name: 'Close recent notifications' }));
    await user.click(bell);
    await user.click(screen.getByText(NOTIFICATION_CENTER_COPY.details));
    expect(screen.getByText('Private detail 29', { exact: false })).toBeTruthy();
    await user.click(screen.getByRole('button', { name: 'Clear notification history' }));
    expect(screen.queryByText('Private detail 29', { exact: false })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Recent notifications, 1 total' })).toBeNull();
  });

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
    const exportButton = screen.getByRole('button', { name: 'Copy diagnostics' });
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
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Copy diagnostics' }));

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

    view.rerender(center([notice, { id: 2, ...operationNotificationPolicy(null, 'info'), createdAt: Date.now(), message: 'Fixture update.', tone: 'info' }]));
    expect(document.activeElement).toBe(retry);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(document.activeElement).toBe(bell));
    await user.keyboard(' ');
    expect(screen.getByRole('region', { name: 'Recent notifications' }).id).toBe(panelId);
    expect(bell.getAttribute('aria-controls')).toBe(panelId);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Copy diagnostics' }));
  });

  it('keeps useful private display text local while exporting sanitized JSON', async () => {
    const user = userEvent.setup();
    const clipboard = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    const notice = {
      ...notification(),
      details: [{ layerName: 'private-layer-SENTINEL', message: 'private-detail-SENTINEL' }],
    };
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
    // The confirmation belongs to that press, not to the next time the panel opens.
    await user.keyboard('{Escape}');
    await user.click(screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' }));
    expect(screen.getByRole('status').textContent).toBe('');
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
    await user.click(within(screen.getByRole('region', { name: 'Recent notifications' })).getByRole('button', { name: 'Copy diagnostics' }));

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
    await user.click(within(screen.getByRole('region', { name: 'Recent notifications' })).getByRole('button', { name: 'Copy diagnostics' }));

    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Diagnostic details could not be exported.'));
  });

  it('replaces the live outcome generation when the same export result repeats', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue();
    render(center([notification()]));

    await user.click(screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' }));
    const exportButton = within(screen.getByRole('region', { name: 'Recent notifications' })).getByRole('button', { name: 'Copy diagnostics' });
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

describe('Notification Center drawer surface', () => {
  it('opens on the dialog surface with a tile header and a count subtitle', async () => {
    const user = userEvent.setup();
    render(center([notification()]));
    await user.click(screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' }));
    const panel = screen.getByRole('region', { name: 'Recent notifications' });
    expect(panel.className).toContain('rounded-dialog');
    expect(panel.className).toContain('bg-elevated');
    expect(panel.querySelector('[data-dialog-icon-tile="tool"]')).not.toBeNull();
    expect(panel.querySelector('header')?.textContent).toContain('1 notification · 1 error');
    expect(panel.querySelector('header')?.className).not.toContain('bg-app');
  });

  it('floats no tooltip over the header when opening moves focus, and shows one once the keyboard acts', async () => {
    const user = userEvent.setup();
    render(center([notification()]));
    await user.click(screen.getByRole('button', { name: 'Recent notifications, 1 total, 1 error' }));
    const panel = screen.getByRole('region', { name: 'Recent notifications' });
    expect(document.activeElement).toBe(within(panel).getByRole('button', { name: 'Copy diagnostics' }));
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    expect(screen.queryByRole('tooltip')).toBeNull();
    await user.tab();
    await user.tab({ shift: true });
    await waitFor(() => expect(screen.getAllByRole('tooltip').length).toBeGreaterThan(0));
  });

  it('opens the recent notifications panel to expanded details from a live toast Details button', async () => {
    const user = userEvent.setup();
    const other: EditorNotification = {
      id: 1,
      ...operationNotificationPolicy(null, 'info'),
      createdAt: Date.now() - 1000,
      message: 'Earlier notice.',
      tone: 'info',
      details: [{ layerName: 'Background', message: 'Earlier detail' }],
    };
    const withDetails: EditorNotification = {
      id: 2,
      ...operationNotificationPolicy(null, 'error'),
      createdAt: Date.now(),
      message: 'Opened poster.psd with warnings.',
      tone: 'error',
      details: [
        { layerName: 'Title', message: 'Smart object kept as pixels.' },
        { layerName: 'Shadow', message: 'Unsupported effect skipped.' },
      ],
    };
    render(
      <TooltipProvider>
        <NotificationCenter
          active={[withDetails]}
          history={[other, withDetails]}
          onClearHistory={vi.fn()}
          onDismiss={vi.fn()}
        />
      </TooltipProvider>,
    );

    const detailsButton = screen.getByRole('button', {
      name: NOTIFICATION_CENTER_COPY.showDetailsLabel(2),
    });
    expect(detailsButton.textContent).toBe(NOTIFICATION_CENTER_COPY.details);
    await user.click(detailsButton);

    const panel = screen.getByRole('region', { name: 'Recent notifications' });
    const targetDetails = panel.querySelector<HTMLDetailsElement>('[data-notification-details="2"] details');
    const otherDetails = panel.querySelector<HTMLDetailsElement>('[data-notification-details="1"] details');
    expect(targetDetails?.open).toBe(true);
    expect(otherDetails?.open).toBe(false);
    expect(document.activeElement).toBe(targetDetails?.querySelector('summary'));
    expect(within(panel).getByText('Smart object kept as pixels.', { exact: false })).toBeTruthy();
    expect(within(panel).getByText('Unsupported effect skipped.', { exact: false })).toBeTruthy();
  });

  it('omits the live toast Details button when history is hidden or the notice has no details', () => {
    const withDetails: EditorNotification = {
      id: 1,
      ...operationNotificationPolicy(null, 'error'),
      createdAt: Date.now(),
      message: 'Opened poster.psd with warnings.',
      tone: 'error',
      details: [{ layerName: 'Title', message: 'Smart object kept as pixels.' }],
    };
    const withoutDetails: EditorNotification = {
      id: 2,
      ...operationNotificationPolicy(null, 'info'),
      createdAt: Date.now(),
      message: 'Saved copy.',
      tone: 'info',
    };
    const view = render(
      <TooltipProvider>
        <NotificationCenter
          active={[withDetails, withoutDetails]}
          history={[withDetails, withoutDetails]}
          historyVisible={false}
          onClearHistory={vi.fn()}
          onDismiss={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.queryByRole('button', { name: NOTIFICATION_CENTER_COPY.showDetailsLabel(1) })).toBeNull();

    view.rerender(
      <TooltipProvider>
        <NotificationCenter
          active={[withoutDetails]}
          history={[withoutDetails]}
          historyVisible
          onClearHistory={vi.fn()}
          onDismiss={vi.fn()}
        />
      </TooltipProvider>,
    );
    expect(screen.queryByRole('button', { name: /Show .* detail/u })).toBeNull();
  });
});
