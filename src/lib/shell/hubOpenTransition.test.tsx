// @vitest-environment jsdom
import { render, screen, act } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  awaitPendingFullResolutionUpgrade,
  clearHubOpenTransitionFrame,
  getHubOpenTransitionFrame,
  registerEditorEntryWarmup,
  registerPendingFullResolutionUpgrade,
  setHubOpenTransitionFrame,
  useHubOpenTransitionFrame,
  warmEditorEntry,
} from './hubOpenTransition';

function FrameProbe() {
  const frame = useHubOpenTransitionFrame();
  return <div data-testid="probe">{frame ? `${frame.src}:${frame.width}x${frame.height}` : 'empty'}</div>;
}

afterEach(() => {
  clearHubOpenTransitionFrame();
  vi.restoreAllMocks();
});

describe('hubOpenTransition', () => {
  it('runs registered editor warmup callbacks until unregistered', () => {
    const warmA = vi.fn();
    const warmB = vi.fn();
    const unregisterA = registerEditorEntryWarmup(warmA);
    const unregisterB = registerEditorEntryWarmup(warmB);

    warmEditorEntry();
    expect(warmA).toHaveBeenCalledTimes(1);
    expect(warmB).toHaveBeenCalledTimes(1);

    unregisterA();
    warmEditorEntry();
    expect(warmA).toHaveBeenCalledTimes(1);
    expect(warmB).toHaveBeenCalledTimes(2);
    unregisterB();
  });

  it('publishes and clears the transition frame while revoking owned blob URLs', () => {
    const revokeSpy = vi.fn();
    Object.defineProperty(URL, 'revokeObjectURL', { configurable: true, writable: true, value: revokeSpy });
    render(<FrameProbe />);
    expect(screen.getByTestId('probe').textContent).toBe('empty');

    act(() => {
      setHubOpenTransitionFrame({ src: 'blob:first', width: 3060, height: 4080, revokeOnClear: true });
    });
    expect(getHubOpenTransitionFrame()?.src).toBe('blob:first');
    expect(screen.getByTestId('probe').textContent).toBe('blob:first:3060x4080');
    expect(revokeSpy).not.toHaveBeenCalled();

    act(() => {
      setHubOpenTransitionFrame({ src: '/samples/citrus-still-life.jpg', width: 640, height: 400 });
    });
    expect(revokeSpy).toHaveBeenCalledWith('blob:first');
    expect(screen.getByTestId('probe').textContent).toBe('/samples/citrus-still-life.jpg:640x400');

    act(() => {
      clearHubOpenTransitionFrame();
    });
    expect(revokeSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('probe').textContent).toBe('empty');
  });

  it('awaits an in-flight full-resolution upgrade and forgets it once settled', async () => {
    let resolveUpgrade!: () => void;
    let settled = false;
    const pending = new Promise<void>((resolve) => {
      resolveUpgrade = () => {
        settled = true;
        resolve();
      };
    });
    registerPendingFullResolutionUpgrade('doc-progressive', pending);

    const waiter = awaitPendingFullResolutionUpgrade('doc-progressive');
    expect(settled).toBe(false);
    resolveUpgrade();
    await waiter;
    expect(settled).toBe(true);

    // Subsequent awaits resolve immediately after cleanup.
    await expect(awaitPendingFullResolutionUpgrade('doc-progressive')).resolves.toBeUndefined();
  });
});
