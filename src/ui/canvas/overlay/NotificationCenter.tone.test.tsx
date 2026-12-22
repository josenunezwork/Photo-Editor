// @vitest-environment jsdom
import { operationNotificationPolicy } from '@/lib/platform/notifications';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EditorNotification } from '@/lib/platform/notifications';
import { TooltipProvider } from '@/ui/primitives';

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
  return { ...operationNotificationPolicy(null, 'info'), createdAt: id, id, message: tone + ' notice.', tone };
}

function card(message: string): HTMLElement {
  const host = screen.getByText(message).parentElement;
  expect(host).not.toBeNull();
  return host as HTMLElement;
}

describe('toast state families', () => {
  /**
   * Each state wears its own measured family, with the hue on the frame and the
   * icon only, never on the label text.
   */
  it('keeps success, error and info on three separate measured families', () => {
    const view = render(
      <TooltipProvider>
        <div id="canvas-workspace" tabIndex={-1}>
          <NotificationCenter
            active={[notice(1, 'success'), notice(2, 'error')]}
            history={[notice(1, 'success')]}
            onClearHistory={vi.fn()}
            onDismiss={vi.fn()}
          />
        </div>
      </TooltipProvider>,
    );

    const success = card('success notice.');
    expect(success.className).toContain('bg-success-surface');
    expect(success.className).toContain('border-success-border');
    expect(success.className).not.toContain('accent');

    const error = card('error notice.');
    expect(error.className).toContain('bg-danger-surface-strong');
    expect(error.className).toContain('border-danger');


    // The label stays on the neutral text token in every tone; only the frame
    // and the glyph carry the state hue.
    expect(success.className).toContain('text-primary');
    expect(success.querySelector('svg')?.classList.contains('text-success')).toBe(true);
    view.rerender(<TooltipProvider><NotificationCenter active={[notice(3, 'info')]} history={[]} onClearHistory={vi.fn()} onDismiss={vi.fn()} /></TooltipProvider>);
    expect(card('info notice.').className).toContain('bg-panel');
  });

  it('counts errors on the bell instead of showing a bare red dot', () => {
    render(<TooltipProvider><NotificationCenter active={[]} history={[notice(1, 'error'), { ...notice(2, 'error'), message: 'another error.' }, notice(3, 'info')]} onClearHistory={vi.fn()} onDismiss={vi.fn()} /></TooltipProvider>);
    expect(screen.getByRole('button', { name: 'Recent notifications, 3 total, 2 errors' }).textContent).toBe('2');
  });

  it('renders a toast action as a quiet borderless secondary button', () => {
    render(
      <TooltipProvider>
        <NotificationCenter
          active={[{ ...notice(1, 'success'), action: { label: 'Undo', run: vi.fn() } }]}
          history={[]}
          onClearHistory={vi.fn()}
          onDismiss={vi.fn()}
        />
      </TooltipProvider>,
    );
    const className = screen.getByRole('button', { name: 'Undo' }).className;
    expect(className).not.toMatch(/\bborder\b|border-current|bg-black/);
    for (const token of ['bg-button-fill', 'hover:bg-button-fill-hover', 'min-h-8', 'focus-ring', '[@media(pointer:coarse)]:min-h-11']) {
      expect(className).toContain(token);
    }
  });

  it('puts two actions under the whole sentence, and each one runs its own work', () => {
    const run = vi.fn();
    const second = vi.fn();
    render(
      <TooltipProvider>
        <NotificationCenter
          active={[{ ...notice(1, 'error'), action: { label: 'Open Projects', run, second: { label: 'Save a Copy as File…', run: second } } }]}
          history={[]}
          onClearHistory={vi.fn()}
          onDismiss={vi.fn()}
        />
      </TooltipProvider>,
    );
    const copy = screen.getByRole('button', { name: 'Save a Copy as File…' });
    expect(copy.parentElement).toBe(screen.getByRole('button', { name: 'Open Projects' }).parentElement);
    expect(copy.parentElement?.previousElementSibling?.id).toMatch(/-toast-1$/);
    fireEvent.click(copy);
    expect(second).toHaveBeenCalledOnce();
    expect(run).not.toHaveBeenCalled();
  });
});
