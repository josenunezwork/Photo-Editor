// @vitest-environment jsdom
import { Component, type ReactNode } from 'react';

import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { clearDiagnostics, DIAGNOSTIC_MESSAGES, getDiagnostics } from '@/lib/platform/errorLog';
import { registerRecoveryCheckpointWriter, type RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { LazyBoundary, LAZY_BOUNDARY_CHECKPOINT_TIMEOUT_MS, LAZY_BOUNDARY_COPY } from '@/ui/LazyBoundary';
import { BUTTON_PRIMARY_LARGE } from '@/ui/primitives/buttonStyles';

/** Stands in for the outer AppErrorBoundary so a re-throw has somewhere to land. */
class CatchAll extends Component<{ children: ReactNode }, { caught: Error | null }> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { caught: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { caught: error };
  }

  render() {
    return this.state.caught
      ? <div data-testid="outer-boundary">{this.state.caught.message}</div>
      : this.props.children;
  }
}

function Thrower({ error }: { error: Error }): never {
  throw error;
}

function chunkError(): Error {
  return new TypeError('Failed to fetch dynamically imported module: /assets/EditorChrome-a1b2c3.js');
}

beforeEach(() => {
  clearDiagnostics();
  // React logs every boundary-caught throw; these cases throw on purpose.
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  clearDiagnostics();
  vi.restoreAllMocks();
});

describe('LazyBoundary', () => {
  it('renders its children when nothing throws', () => {
    render(<LazyBoundary><div data-testid="child" /></LazyBoundary>);
    expect(screen.getByTestId('child')).toBeTruthy();
  });

  it('claims a failed chunk fetch and offers a reload', () => {
    render(
      <CatchAll>
        <LazyBoundary><Thrower error={chunkError()} /></LazyBoundary>
      </CatchAll>,
    );

    expect(screen.getByRole('alert').dataset.lazyBoundary).toBe('preload-failed');
    expect(screen.getByRole('button', { name: 'Reload' })).toBeTruthy();
    expect(screen.queryByTestId('outer-boundary')).toBeNull();
  });

  it('says reloading offers to restore the crash-recovery checkpoint', () => {
    render(
      <CatchAll>
        <LazyBoundary><Thrower error={chunkError()} /></LazyBoundary>
      </CatchAll>,
    );

    const text = screen.getByRole('alert').textContent ?? '';

    expect(text).toContain(LAZY_BOUNDARY_COPY.body);
    expect(text).toContain('crash-recovery checkpoint');
    // Reloading is how the checkpoint comes back, not what discards it.
    expect(text).not.toContain('may be lost');

    const reload = screen.getByRole('button', { name: 'Reload' });
    expect(reload.className).toContain('min-h-11');
    // A fixed `h-8` would win the cascade and clip the taller row, so the old
    // class must be removed rather than supplemented.
    expect(reload.className).not.toMatch(/(^| )h-8( |$)/u);
    expect(reload.className).toBe(BUTTON_PRIMARY_LARGE);
  });

  it('records the chunk failure as a preload diagnostic', () => {
    render(
      <CatchAll>
        <LazyBoundary><Thrower error={chunkError()} /></LazyBoundary>
      </CatchAll>,
    );

    const entries = getDiagnostics();
    expect(entries).toHaveLength(1);
    expect(entries[0]?.kind).toBe('preload');
    // Preload attribution survives sanitization as a closed code, and the raw
    // browser text — which carries the chunk URL — must not reach the ring.
    expect(entries[0]?.message).toBe(DIAGNOSTIC_MESSAGES.preload);
    expect(JSON.stringify(entries[0])).not.toContain('dynamically imported module');
  });

  it('shows offline wording and a quiet Reload while offline, then restores primary Reload when back online', () => {
    let online = false;
    vi.spyOn(navigator, 'onLine', 'get').mockImplementation(() => online);

    render(
      <CatchAll>
        <LazyBoundary><Thrower error={chunkError()} /></LazyBoundary>
      </CatchAll>,
    );

    expect(screen.getByRole('alert').textContent).toContain(LAZY_BOUNDARY_COPY.offlineBody);
    const offlineReload = screen.getByRole('button', { name: 'Reload' });
    expect(offlineReload.className).toContain('btn-quiet');
    expect(offlineReload.className).not.toContain('bg-action');

    online = true;
    fireEvent(window, new Event('online'));
    expect(screen.getByRole('alert').textContent).toContain(LAZY_BOUNDARY_COPY.body);
    const onlineReload = screen.getByRole('button', { name: 'Reload' });
    expect(onlineReload.className).toContain('bg-action');

    online = false;
    fireEvent(window, new Event('offline'));
    expect(screen.getByRole('alert').textContent).toContain(LAZY_BOUNDARY_COPY.offlineBody);
    expect(screen.getByRole('button', { name: 'Reload' }).className).toContain('btn-quiet');
  });

  it('re-throws an ordinary application fault to the boundary above', () => {
    render(
      <CatchAll>
        <LazyBoundary><Thrower error={new Error('layer id collision')} /></LazyBoundary>
      </CatchAll>,
    );

    expect(screen.getByTestId('outer-boundary').textContent).toBe('layer id collision');
    expect(screen.queryByRole('alert')).toBeNull();
    // The outer boundary owns that error, including recording it — this one
    // must not double-record.
    expect(getDiagnostics()).toHaveLength(0);
  });

  it('awaits flushRecoveryCheckpoint and shows Saving… before reloading', async () => {
    let resolveFlush = null as ((result: RecoveryCheckpointResult) => void) | null;
    const flush = vi.fn(() => new Promise<RecoveryCheckpointResult>((resolve) => {
      resolveFlush = resolve;
    }));
    const unregister = registerRecoveryCheckpointWriter(flush);
    const reload = vi.fn();
    try {
      render(
        <CatchAll>
          <LazyBoundary reload={reload}><Thrower error={chunkError()} /></LazyBoundary>
        </CatchAll>,
      );

      const reloadButton = screen.getByRole('button', { name: 'Reload' });
      fireEvent.click(reloadButton);
      fireEvent.click(reloadButton);
      expect(flush).toHaveBeenCalledTimes(1);
      expect(reload).not.toHaveBeenCalled();

      const savingButton = screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement;
      expect(savingButton.disabled).toBe(true);

      act(() => {
        resolveFlush?.({ ok: true, saved: 1, failed: [] });
      });

      await waitFor(() => expect(reload).toHaveBeenCalledTimes(1));
    } finally {
      unregister();
    }
  });

  it('reloads after the 10-second timeout if flushRecoveryCheckpoint hangs', async () => {
    const unregister = registerRecoveryCheckpointWriter(() => new Promise<RecoveryCheckpointResult>(() => {}));
    const reload = vi.fn();
    try {
      vi.useFakeTimers();
      render(
        <CatchAll>
          <LazyBoundary reload={reload}><Thrower error={chunkError()} /></LazyBoundary>
        </CatchAll>,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      expect(reload).not.toHaveBeenCalled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(LAZY_BOUNDARY_CHECKPOINT_TIMEOUT_MS);
      });
      expect(reload).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
      unregister();
    }
  });
});
