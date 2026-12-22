// @vitest-environment jsdom
import { ACTION_NOTIFICATION_DELAY_MS, conditionNotificationPolicy, operationNotificationPolicy } from '@/lib/platform/notifications';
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

const SUCCESS_DELAY = 4200;

function notice(id: number, extra: Partial<EditorNotification> = {}): EditorNotification {
  return { ...operationNotificationPolicy(null, 'success'), createdAt: id, id, message: 'Saved copy ' + id.toString() + '.', tone: 'success', ...extra };
}

/** Owns the active list the way CanvasView does: the center only reports dismissals. */
function Harness({ initial }: { initial: readonly EditorNotification[] }) {
  const [active, setActive] = useState<readonly EditorNotification[]>(initial);
  const onDismiss = useCallback((id: number) => setActive((current) => current.filter((item) => item.id !== id)), []);
  return (
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1}>
        <NotificationCenter active={active} history={initial} onClearHistory={vi.fn()} onDismiss={onDismiss} />
      </div>
    </TooltipProvider>
  );
}

function advance(ms: number) {
  act(() => { vi.advanceTimersByTime(ms); });
}

describe('toast auto-dismiss timing', () => {
  it('expires a success toast after its delay when nothing holds it', () => {
    render(<Harness initial={[notice(1)]} />);
    advance(SUCCESS_DELAY - 1);
    expect(screen.queryByText('Saved copy 1.')).not.toBeNull();
    advance(1);
    expect(screen.queryByText('Saved copy 1.')).toBeNull();
  });

  it('holds a toast while the pointer is on it and expires it within its delay after leaving', () => {
    render(<Harness initial={[notice(1)]} />);
    advance(1000);
    fireEvent.pointerEnter(screen.getByText('Saved copy 1.', { selector: 'span' }));
    advance(SUCCESS_DELAY * 3);
    expect(screen.queryByText('Saved copy 1.')).not.toBeNull();
    fireEvent.pointerLeave(screen.getByText('Saved copy 1.', { selector: 'span' }));
    // Resumes with the remaining time, not a fresh delay.
    advance(SUCCESS_DELAY - 1000 - 1);
    expect(screen.queryByText('Saved copy 1.')).not.toBeNull();
    advance(1);
    expect(screen.queryByText('Saved copy 1.')).toBeNull();
  });

  it('holds a toast while its action button has keyboard focus', () => {
    render(<Harness initial={[notice(1, { action: { label: 'Show file', run: vi.fn() } })]} />);
    const button = screen.getByRole('button', { name: 'Show file' });
    act(() => { button.focus(); });
    advance(SUCCESS_DELAY * 3);
    expect(screen.queryByText('Saved copy 1.')).not.toBeNull();
    act(() => { button.blur(); });
    advance(ACTION_NOTIFICATION_DELAY_MS);
    expect(screen.queryByText('Saved copy 1.')).toBeNull();
  });

  it('expires toasts hidden beyond the live slice', () => {
    render(<Harness initial={[notice(1), notice(2), notice(3)]} />);
    // Only two cards show; the oldest is hidden but still times out.
    expect(screen.queryByText('Saved copy 1.')).toBeNull();
    advance(SUCCESS_DELAY);
    expect(screen.queryByText(/Saved copy \d\./u)).toBeNull();
  });

  it('never expires a condition-ended toast', () => {
    render(<Harness initial={[{ ...notice(1), ...conditionNotificationPolicy(null, 'autosave-protection'), tone: 'info' }]} />);
    advance(60_000);
    expect(screen.queryByText('Saved copy 1.')).not.toBeNull();
  });
});

describe('ages in the open panel', () => {
  it('move on while the panel stays open', () => {
    render(<Harness initial={[notice(1, { createdAt: Date.now() })]} />);
    fireEvent.click(screen.getByRole('button', { name: /^Recent notifications/ }));
    expect(screen.getByText('Just now')).toBeTruthy();
    advance(60_000);
    expect(screen.queryByText('Just now')).toBeNull();
    expect(screen.getByText('1 min ago')).toBeTruthy();
  });
});
