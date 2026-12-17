// @vitest-environment jsdom
import { appendActiveNotification, operationNotificationPolicy } from '@/lib/platform/notifications';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useCallback, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorNotification } from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

import { NotificationCenter } from './NotificationCenter';

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function notice(id: number, extra: Partial<EditorNotification> = {}): EditorNotification {
  return { ...operationNotificationPolicy(null, 'success'), createdAt: id, id, message: 'Saved copy ' + id.toString() + '.', tone: 'success', ...extra };
}

function failure(id: number): EditorNotification {
  return { ...operationNotificationPolicy(null, 'error'), createdAt: id, id, message: 'Could not save.', tone: 'error' };
}

/** Owns the active list the way CanvasView does: the center only reports dismissals. */
function Harness({ initial, outside = false }: { initial: readonly EditorNotification[]; outside?: boolean }) {
  const [active, setActive] = useState<readonly EditorNotification[]>(initial);
  const onDismiss = useCallback((id: number) => setActive((current) => current.filter((item) => item.id !== id)), []);
  return (
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1}>
        <NotificationCenter active={active} history={initial} onClearHistory={vi.fn()} onDismiss={onDismiss} />
      </div>
      {outside ? <button type="button">Elsewhere</button> : null}
    </TooltipProvider>
  );
}

function dismissButton(message: string) {
  return screen.getByRole('button', { name: 'Dismiss notification: ' + message });
}

describe('toast stack focus when a focused toast leaves', () => {
  it('moves focus to the remaining toast when the focused one is dismissed', () => {
    render(<Harness initial={[notice(1), notice(2)]} />);
    const second = dismissButton('Saved copy 2.');
    act(() => { second.focus(); });
    fireEvent.click(second);
    expect(second.isConnected).toBe(false);
    expect(document.activeElement).toBe(dismissButton('Saved copy 1.'));
  });

  it('prefers the remaining toast action over its Dismiss button', () => {
    const run = vi.fn();
    render(<Harness initial={[notice(1, { action: { label: 'Show file', run } }), notice(2)]} />);
    const second = dismissButton('Saved copy 2.');
    act(() => { second.focus(); });
    fireEvent.click(second);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Show file' }));
  });

  it('follows a merged repeat that re-keys the focused card', () => {
    const first = failure(1);
    const props = { history: [first], onClearHistory: vi.fn(), onDismiss: vi.fn() };
    const view = render(<TooltipProvider><div id="canvas-workspace" tabIndex={-1}><NotificationCenter active={[first]} {...props} /></div></TooltipProvider>);
    const old = dismissButton('Could not save.');
    act(() => { old.focus(); });
    const merged = appendActiveNotification([first], failure(2));
    expect(merged).toHaveLength(1);
    expect(merged[0]).toMatchObject({ count: 2, id: 2 });
    view.rerender(<TooltipProvider><div id="canvas-workspace" tabIndex={-1}><NotificationCenter active={merged} {...props} /></div></TooltipProvider>);
    expect(old.isConnected).toBe(false);
    const fresh = dismissButton('Could not save.');
    expect(fresh).not.toBe(old);
    expect(document.activeElement).toBe(fresh);
  });

  it('falls back to the canvas workspace when the last toast is dismissed', () => {
    render(<Harness initial={[notice(1)]} />);
    const only = dismissButton('Saved copy 1.');
    act(() => { only.focus(); });
    fireEvent.click(only);
    expect(screen.queryByText('Saved copy 1.')).toBeNull();
    expect(document.activeElement?.id).toBe('canvas-workspace');
  });

  it('does not move focus that the action moved elsewhere', () => {
    let elsewhere = null as HTMLElement | null;
    const run = vi.fn(() => { elsewhere?.focus(); });
    render(<Harness initial={[notice(1), notice(2, { action: { label: 'Show file', run } })]} outside />);
    elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    const action = screen.getByRole('button', { name: 'Show file' });
    act(() => { action.focus(); });
    fireEvent.click(action);
    expect(run).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(elsewhere);
  });

  it('does not pull focus back after the user left the stack', () => {
    render(<Harness initial={[notice(1), notice(2)]} outside />);
    const second = dismissButton('Saved copy 2.');
    act(() => { second.focus(); });
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    act(() => { elsewhere.focus(); });
    act(() => { elsewhere.blur(); });
    expect(document.activeElement).toBe(document.body);
    act(() => { vi.advanceTimersByTime(10_000); });
    expect(screen.queryByText('Saved copy 2.')).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });
});
