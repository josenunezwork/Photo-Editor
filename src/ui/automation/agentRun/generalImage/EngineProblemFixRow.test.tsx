// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPlatformHost, installPlatformHost, type PlatformAccountsSection, type PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { EngineProblemFixRow } from './EngineProblemFixRow';
import { ENGINE_PROBLEM_FIX_COPY as COPY } from './engineProblemFixCopy';
import { DESKTOP_ENGINE_COPY, desktopEngineStart, type DesktopEngineView } from './desktopEngineStart';

const webHost = getPlatformHost();
afterEach(() => { cleanup(); installPlatformHost(webHost); vi.restoreAllMocks(); vi.useRealTimers(); });

const RUNNING: DesktopEngineView = Object.freeze({ state: 'running', pending: false, pairingFailed: false, stopping: false, stopFailed: false, setup: null });

/** The desktop app with a supervised engine; the engine store answers a running engine and never calls the shell. */
function desktopHost() {
  installPlatformHost({ ...webHost, accounts: {} as PlatformAccountsSection, engine: {} as PlatformEngineSection });
  vi.spyOn(desktopEngineStart, 'subscribe').mockReturnValue(() => undefined);
  vi.spyOn(desktopEngineStart, 'get').mockReturnValue(RUNNING);
  return { restart: vi.spyOn(desktopEngineStart, 'restart').mockResolvedValue(undefined) };
}

describe('EngineProblemFixRow: Restart Image Engine keeps the engine panel’s two-click rule', () => {
  it('with a run going, the first click only says so, its double click does nothing, and a later one restarts', () => {
    vi.useFakeTimers();
    const { restart } = desktopHost();
    render(<EngineProblemFixRow problem={{ kind: 'key-refused', tool: 'openai' }} blocking={false} runActive={true} />);
    expect(screen.getByRole('button', { name: COPY.openAccounts })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.restart }));
    expect(restart).not.toHaveBeenCalled();
    expect(screen.getByText(DESKTOP_ENGINE_COPY.restartStopsRun)).toBeTruthy();
    const confirm = screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.restartConfirm });
    act(() => { vi.advanceTimersByTime(100); });
    expect(confirm.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(confirm);
    expect(restart).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(700); });
    fireEvent.click(confirm);
    expect(restart).toHaveBeenCalledTimes(1);
    expect(restart.mock.calls[0]?.[0]).toMatchObject({ type: 'click' });
  });
});
