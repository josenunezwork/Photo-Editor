// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getPlatformHost, installPlatformHost, type PlatformAccountsSection, type PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { EngineProblemFixRow, ENGINE_PROBLEM_CHECK_MIN_MS, ENGINE_PROBLEM_WAIT_TICK_MS } from './EngineProblemFixRow';
import { ENGINE_PROBLEM_FIX_COPY as COPY } from './engineProblemFixCopy';
import { generalImageConnection } from './generalImageConnection';
import { DESKTOP_APP_ORIGIN } from '@/lib/platform/host/desktopBridgeContract';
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

describe('EngineProblemFixRow: a usage limit counts down to Check Again', () => {
  it('shows the reset time, then minutes under an hour, then Check Again the moment it passes', async () => {
    vi.useFakeTimers();
    const start = new Date(2026, 11, 17, 14, 0, 0).getTime();
    vi.setSystemTime(start);
    const until = start + 61 * 60_000;
    const discover = vi.spyOn(generalImageConnection, 'discover').mockResolvedValue(undefined);
    const { container } = render(<EngineProblemFixRow problem={{ kind: 'usage-limit', tool: 'claude-cli', until }} blocking={false} />);
    const chip = () => container.querySelector('[data-engine-problem-wait]');
    expect(chip()?.textContent).toMatch(/^Back at 3:01/u);
    expect(container.querySelector('[data-engine-wait-glyph]')?.getAttribute('aria-hidden')).toBe('true');
    expect(screen.queryByRole('button', { name: COPY.checkAgain })).toBeNull();

    // React flushes each wake's re-render (and the next wake it arms) when act ends, so the clock moves one wake at a time.
    const wakes = async (count: number) => { for (let index = 0; index < count; index += 1) await act(async () => { await vi.advanceTimersByTimeAsync(ENGINE_PROBLEM_WAIT_TICK_MS); }); };
    await wakes(4);
    expect(chip()?.textContent).toBe(COPY.backIn(59));
    await wakes(117);
    expect(chip()?.textContent).toBe(COPY.backIn(1));

    await wakes(1);
    expect(chip()).toBeNull();
    expect(screen.getByRole('button', { name: COPY.checkAgain })).toBeTruthy();
    // The one shared again glyph, not a local copy.
    expect(screen.getByRole('button', { name: COPY.checkAgain }).querySelector('svg[data-ask-glyph="retry"]')).not.toBeNull();
    // The flip only offers the re-check; nothing is checked until the person asks.
    expect(discover).not.toHaveBeenCalled();
  });
});

describe('EngineProblemFixRow: Check Again', () => {
  it('shows the busy mark for at least 400 ms even when the check answers at once', async () => {
    vi.useFakeTimers();
    const discover = vi.spyOn(generalImageConnection, 'discover').mockResolvedValue(undefined);
    const { container } = render(<EngineProblemFixRow problem={{ kind: 'offline' }} blocking={false} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.checkConnection }));
    expect(discover).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(ENGINE_PROBLEM_CHECK_MIN_MS - 1); });
    expect(container.querySelector('[data-busy-mark]')).not.toBeNull();
    expect(screen.getByRole('button', { name: COPY.checking }).getAttribute('aria-busy')).toBe('true');
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(container.querySelector('[data-busy-mark]')).toBeNull();
    // An unreachable engine is checked in the setup card's words, unlike the card's own Try Again beside it.
    expect(screen.getByRole('button', { name: COPY.checkConnection })).toBeTruthy();
    expect(COPY.checkConnection).toBe('Check Connection');
  });
});

describe('EngineProblemFixRow: Restart Image Engine keeps the engine panel’s two-click rule', () => {
  it('with a run going, the first click only says so and the second restarts', () => {
    const { restart } = desktopHost();
    render(<EngineProblemFixRow problem={{ kind: 'key-refused', tool: 'openai' }} blocking={false} runActive={true} />);
    expect(screen.getByRole('button', { name: COPY.openAccounts })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.restart }));
    expect(restart).not.toHaveBeenCalled();
    expect(screen.getByText(DESKTOP_ENGINE_COPY.restartStopsRun)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.restartConfirm }));
    expect(restart).toHaveBeenCalledTimes(1);
    expect(restart.mock.calls[0]?.[0]).toMatchObject({ type: 'click' });
  });

  it('with no run going, one click restarts', () => {
    const { restart } = desktopHost();
    vi.spyOn(generalImageConnection, 'get').mockReturnValue({ phase: 'connected', worker: null, working: false });
    render(<EngineProblemFixRow problem={{ kind: 'key-missing', tool: 'gemini', checked: true }} blocking={true} />);
    // Blocking: the first fix carries the primary look.
    expect(screen.getByRole('button', { name: COPY.openAccounts }).className).toContain('bg-ask-action');
    expect(screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.restart }).className).not.toContain('bg-ask-action');
    fireEvent.click(screen.getByRole('button', { name: DESKTOP_ENGINE_COPY.restart }));
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it('a desktop app with no supervised engine offers no Restart', () => {
    installPlatformHost({ ...webHost, accounts: {} as PlatformAccountsSection });
    render(<EngineProblemFixRow problem={{ kind: 'key-refused', tool: 'openai' }} blocking={false} />);
    expect(screen.getByRole('button', { name: COPY.openAccounts })).toBeTruthy();
    expect(screen.queryByRole('button', { name: DESKTOP_ENGINE_COPY.restart })).toBeNull();
  });
});

describe('EngineProblemFixRow: Copy on the web', () => {
  it('copies the sign-in command and flips its icon to a check for a moment', async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const { container } = render(<EngineProblemFixRow problem={{ kind: 'cli-signed-out', tool: 'codex-cli' }} blocking={false} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.copySignIn })); await Promise.resolve(); });
    expect(writeText).toHaveBeenCalledWith('codex');
    expect(container.querySelector('[data-engine-problem-copy-icon]')?.getAttribute('data-engine-problem-copy-icon')).toBe('check');
    await act(async () => { await vi.advanceTimersByTimeAsync(2_000); });
    expect(container.querySelector('[data-engine-problem-copy-icon]')?.getAttribute('data-engine-problem-copy-icon')).toBe('copy');
  });

  it('a refused clipboard shows the command to type instead', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) } });
    render(<EngineProblemFixRow problem={{ kind: 'cli-signed-out', tool: 'agy-cli' }} blocking={false} />);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.copySignIn })); await Promise.resolve(); });
    expect(screen.getByRole('status').textContent).toBe(`${COPY.copyFailed} agy`);
  });

  it('renders nothing for a problem whose card action is already the fix', () => {
    const { container } = render(<EngineProblemFixRow problem={{ kind: 'timed-out' }} blocking={false} />);
    expect(container.innerHTML).toBe('');
  });
});

describe('EngineProblemFixRow: an engine set to one fixed version of its tool', () => {
  it('in the desktop app, at its own address, shows no Terminal command and does not throw', () => {
    desktopHost();
    const original = window.location;
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, origin: DESKTOP_APP_ORIGIN, href: `${DESKTOP_APP_ORIGIN}/index.html` } });
    try {
      for (const pin of ['planner', 'critic', undefined] as const) {
        render(<EngineProblemFixRow problem={{ kind: 'cli-not-accepted', tool: 'agy-cli', checked: true, ...(pin ? { pin } : {}) }} blocking />);
        expect(screen.queryByRole('button')).toBeNull();
        cleanup();
      }
    } finally {
      Object.defineProperty(window, 'location', { configurable: true, value: original });
    }
  });

  it('in a browser, offers the command for the side that refused, and nothing when no side is named', () => {
    render(<EngineProblemFixRow problem={{ kind: 'cli-not-accepted', tool: 'agy-cli', pin: 'critic', checked: true }} blocking />);
    expect(screen.getByRole('button', { name: 'Copy Start Command' })).toBeTruthy();
    cleanup();
    render(<EngineProblemFixRow problem={{ kind: 'cli-not-accepted', tool: 'agy-cli', checked: true }} blocking />);
    expect(screen.queryByRole('button')).toBeNull();
  });
});
