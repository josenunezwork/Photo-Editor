// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render as baseRender, screen, waitFor, within } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import type { DesktopEngineSetup, DesktopEngineState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { generalImageConnection, type EngineConnection } from './generalImageConnection';
import { ENGINE_DOOR_CONNECTED_CLOSE_MS } from './EngineDoor';
import { GeneralImageConnectionStatus } from './GeneralImageConnectionStatus';
import { ENGINE_CONNECTION_COPY as COPY, ENGINE_CONNECTION_STATES } from './generalImageConnectionCopy';
import { DESKTOP_ENGINE_COPY as DESK } from './desktopEngineStart';
import { SANDBOX_COPY } from '@/ui/dialogs/accounts/accountsCopy';
import { generalImageSessionSetup } from './generalImageSessionSetup';
import { ENGINE_DOOR_COPY as DOOR } from './engineDoorCopy';
import { engineDoorDisplayedCommand } from './engineDoorView';
import { preloadEngineDoorBody } from '@/ui/automation/agentRun/generalImage/engineDoorSeat';

// The surfaces these tests read load behind lazy seats; fetch them first so they draw at once, as after Ask paints.
beforeAll(() => Promise.all([preloadEngineDoorBody()]));

/** The door's one filled button, if it is a button. */
const action = () => document.querySelector<HTMLButtonElement>('[data-engine-door-action]');

const TOKEN = 'd'.repeat(64);
const host = vi.hoisted(() => ({ engine: null as unknown, keys: null as unknown, accounts: null as unknown, focus: null as null | (() => void) }));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ window: { focus: () => host.focus?.() }, background: null, folders: null, engine: host.engine, keys: host.keys, accounts: host.accounts }),
}));
const bus = vi.hoisted(() => ({ listeners: new Set<() => void>() }));
const absent = vi.hoisted(() => ({ phase: 'absent', worker: null } as { phase: EngineConnection['phase']; worker: EngineConnection['worker']; working?: boolean }));
const notify = () => { for (const listener of bus.listeners) listener(); };
vi.mock('./generalImageConnection', () => ({ generalImageSessionAddress: () => null, generalImageConnection: {
  subscribe: (listener: () => void) => { bus.listeners.add(listener); return () => { bus.listeners.delete(listener); }; },
  get: () => absent,
  discover: vi.fn(async () => {}), connect: vi.fn(async () => {}),
} }));

const render = (ui: ReactElement) => baseRender(ui, { wrapper: TooltipProvider });

const SETUP: DesktopEngineSetup = {
  runtime: 'bundled', sandbox: 'ready', nativeModels: 'not-configured',
  planner: { chosen: 'claude-cli', choices: ['claude-cli', 'openai'] }, keyUse: { openai: false, gemini: false },
};

function fakeEngine(status: DesktopEngineState, start: DesktopEngineState = 'starting', stop: DesktopEngineState = 'stopped', setup: DesktopEngineSetup = SETUP) {
  let emit = null as ((value: { state: DesktopEngineState }) => void) | null;
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: status } })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: start } })),
    stop: vi.fn(async () => ({ ok: true as const, value: { state: stop } })),
    pairing: vi.fn(async () => ({ ok: true as const, value: { token: TOKEN } })),
    onChanged: vi.fn((listener: (value: { state: DesktopEngineState }) => void) => { emit = listener; return () => { emit = null; }; }),
    setup: vi.fn(async () => ({ ok: true as const, value: setup })),
    configure: vi.fn(async () => ({ ok: true as const, value: setup })),
    startSandbox: vi.fn(async () => ({ ok: true as const, value: setup })),
  } satisfies PlatformEngineSection;
  return { engine, emit: (state: DesktopEngineState) => act(async () => { emit?.({ state }); await new Promise(resolve => setTimeout(resolve, 0)); }) };
}

async function mountDesktop(fake: ReturnType<typeof fakeEngine>, onConnected = vi.fn(), variant: 'inline' | 'header' = 'inline') {
  host.engine = fake.engine;
  const view = render(<GeneralImageConnectionStatus variant={variant} active={false} working={false} onConnected={onConnected} />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return Object.assign(view, { onConnected });
}

afterEach(() => {
  cleanup();
  host.engine = null; host.keys = null; host.accounts = null;
  generalImageSessionSetup.clear();
  vi.clearAllMocks();
  vi.mocked(generalImageConnection.discover).mockReset().mockImplementation(async () => {});
  bus.listeners.clear();
  absent.phase = 'absent'; absent.worker = null; delete absent.working;
});

describe('GeneralImageConnectionStatus with a desktop engine', () => {
  it('the web panel keeps its Terminal command and has no Start button', () => {
    render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
    expect(screen.getAllByText(engineDoorDisplayedCommand(COPY.command))).toHaveLength(1);
    expect(screen.getByRole('button', { name: DOOR.action.copyStart })).toBeTruthy();
    expect(screen.queryByRole('button', { name: DESK.start })).toBeNull();
  });

  it('offers Start instead of Terminal commands, and a click starts, pairs and rechecks', async () => {
    const fake = fakeEngine('stopped');
    const view = await mountDesktop(fake);
    expect(screen.getByText(DOOR.sentence.offDesktop)).toBeTruthy();
    expect(document.querySelector('[data-engine-command]')).toBeNull();
    expect(fake.engine.start).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.start })); });
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DESK.starting)).toBeTruthy();
    // Starting: the same button, busy, which a second click cannot press.
    expect(action()?.getAttribute('aria-disabled')).toBe('true');
    await act(async () => { fireEvent.click(action()!); });
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    await fake.emit('running');
    expect(fake.engine.pairing).toHaveBeenCalledTimes(1);
    expect(generalImageSessionSetup.getOffer()).toBe(TOKEN);
    expect(vi.mocked(generalImageConnection.discover)).toHaveBeenCalled();
    expect(view.onConnected).not.toHaveBeenCalled();
    expect(view.container.innerHTML).not.toContain(TOKEN);
    expect(fake.engine.stop).not.toHaveBeenCalled();
  });

  it('calls onConnected once desktop Start connects via discover without calling connect()', async () => {
    const fake = fakeEngine('stopped');
    // A remembered setup from an earlier task: the paired Start must drop it, so the advance can only open the Send
    // card for review (the host's express send needs a kept setup) and never sends, spends or agrees on its own.
    generalImageSessionSetup.set({ pairingAddress: 'http://127.0.0.1:8765', sharePreviews: true, maxModelCostMicros: 1, pace: 'until-accepted', allowImageServices: false, maxImageCostMicros: 0, imageServiceName: null });
    const seen: unknown[] = [];
    const onConnected = vi.fn(() => { seen.push(generalImageSessionSetup.get(), generalImageSessionSetup.getOffer()); });
    vi.mocked(generalImageConnection.discover).mockImplementationOnce(async () => {
      absent.phase = 'connected'; absent.worker = candidateFixtureStatus; notify();
    });
    await mountDesktop(fake, onConnected);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.start })); });
    await fake.emit('running');
    expect(generalImageConnection.discover).toHaveBeenCalledOnce();
    expect(generalImageConnection.connect).not.toHaveBeenCalled();
    expect(onConnected).toHaveBeenCalledOnce();
    expect(seen).toEqual([null, TOKEN]);
  });

  it('header popover Start fires onConnected, shows “Engine on”, and closes itself', async () => {
    const fake = fakeEngine('stopped');
    const onConnected = vi.fn();
    await mountDesktop(fake, onConnected, 'header');
    fireEvent.click(screen.getByRole('button', { name: ENGINE_CONNECTION_STATES.absent.label }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const door = screen.getByRole('dialog', { name: DOOR.title });
    vi.mocked(generalImageConnection.discover).mockImplementationOnce(async () => {
      absent.phase = 'connected'; absent.worker = candidateFixtureStatus; notify();
    });
    await act(async () => { fireEvent.click(within(door).getByRole('button', { name: DESK.start })); });
    await fake.emit('running');
    expect(onConnected).toHaveBeenCalledOnce();
    expect(generalImageConnection.connect).not.toHaveBeenCalled();
    expect(door.querySelector('[data-engine-door-connected="true"]')).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: DOOR.title })).toBeNull(), { timeout: ENGINE_DOOR_CONNECTED_CLOSE_MS + 1_000 });
  });

  it('header popover stays open after Start when the connected engine still needs account setup', async () => {
    const fake = fakeEngine('stopped');
    const onConnected = vi.fn();
    await mountDesktop(fake, onConnected, 'header');
    fireEvent.click(screen.getByRole('button', { name: ENGINE_CONNECTION_STATES.absent.label }));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    const door = screen.getByRole('dialog', { name: DOOR.title });
    vi.mocked(generalImageConnection.discover).mockImplementationOnce(async () => {
      absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, providerReady: false }; notify();
    });
    await act(async () => { fireEvent.click(within(door).getByRole('button', { name: DESK.start })); });
    await fake.emit('running');
    expect(onConnected).toHaveBeenCalledOnce();
    expect(door.querySelector('[data-engine-door-connected="true"]')).toBeNull();
    expect(within(door).getByText(DOOR.headline.signIn)).toBeTruthy();
  });

  it('does not call onConnected if the door unmounts while the post-Start discover is in flight', async () => {
    const fake = fakeEngine('stopped');
    const onConnected = vi.fn();
    let finishDiscover = null as (() => void) | null;
    vi.mocked(generalImageConnection.discover).mockImplementationOnce(() => new Promise<void>(resolve => {
      finishDiscover = () => { absent.phase = 'connected'; absent.worker = candidateFixtureStatus; notify(); resolve(); };
    }));
    const view = await mountDesktop(fake, onConnected);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.start })); });
    await fake.emit('running');
    expect(generalImageConnection.discover).toHaveBeenCalledOnce();
    view.unmount();
    await act(async () => { finishDiscover?.(); await new Promise(resolve => setTimeout(resolve, 0)); });
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('a door dismissed while the engine starts leaves no pending advance once pairing finishes', async () => {
    const fake = fakeEngine('stopped');
    const onConnected = vi.fn();
    vi.mocked(generalImageConnection.discover).mockImplementation(async () => {
      absent.phase = 'connected'; absent.worker = candidateFixtureStatus; notify();
    });
    host.engine = fake.engine;
    // A second engine surface stays mounted, so the desktop engine keeps listening after the dismissed door goes.
    const both = (inline: boolean) => <>{inline ? <GeneralImageConnectionStatus active={false} working={false} onConnected={onConnected} /> : null}
      <GeneralImageConnectionStatus variant="project" active={false} working={false} /></>;
    const view = render(both(true));
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: DESK.start })[0]!); });
    view.rerender(both(false));
    await fake.emit('running');
    expect(fake.engine.pairing).toHaveBeenCalledTimes(1);
    expect(onConnected).not.toHaveBeenCalled();
  });

  it('closing the only engine door during start settles cleanly and allows Start again on reopen', async () => {
    const fake = fakeEngine('stopped');
    const onConnected = vi.fn();
    const first = await mountDesktop(fake, onConnected);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.start })); });
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DESK.starting)).toBeTruthy();

    // Unmount the only door while starting; engine fails while closed.
    first.unmount();
    await fake.emit('failed');
    expect(onConnected).not.toHaveBeenCalled();

    // Reopen the door: not stuck in pending, Try Again starts and pairs cleanly.
    fake.engine.status.mockResolvedValue({ ok: true, value: { state: 'failed' } });
    await mountDesktop(fake, onConnected);
    expect(screen.getByText(DESK.failed)).toBeTruthy();
    const retry = screen.getByRole('button', { name: DESK.tryAgain });
    expect(retry.getAttribute('aria-disabled')).toBeNull();
    await act(async () => { fireEvent.click(retry); });
    expect(fake.engine.start).toHaveBeenCalledTimes(2);
    await fake.emit('running');
    expect(fake.engine.pairing).toHaveBeenCalledTimes(1);
    expect(generalImageSessionSetup.getOffer()).toBe(TOKEN);
    expect(generalImageConnection.connect).not.toHaveBeenCalled();
  });

  it('a pairing that fails leaves the door where it was, says so, and never advances', async () => {
    const fake = fakeEngine('stopped');
    fake.engine.pairing.mockImplementation(async () => ({ ok: false as const, code: 'failed' as const, message: 'no' }) as never);
    const view = await mountDesktop(fake);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.start })); });
    await fake.emit('running');
    expect(view.onConnected).not.toHaveBeenCalled();
    expect(generalImageConnection.discover).not.toHaveBeenCalled();
    expect(view.container.querySelector('[data-engine-door-connected="true"]')).toBeNull();
    expect(screen.getByText(DESK.pairingFailed)).toBeTruthy();
    // The desktop engine is one store for the window: a paired Start clears the failure for the tests that follow.
    fake.engine.pairing.mockImplementation(async () => ({ ok: true as const, value: { token: TOKEN } }));
    expect(action()?.dataset.engineDoorAction).toBe('start-engine');
    await act(async () => { fireEvent.click(action()!); });
    await fake.emit('running');
    expect(screen.queryByText(DESK.pairingFailed)).toBeNull();
  });

  it('a packaged app missing its engine says reinstall, with no desktop.json help', async () => {
    const view = await mountDesktop(fakeEngine('not-configured'));
    expect(screen.getByText(DESK['not-configured'])).toBeTruthy();
    expect(screen.getByText('This app’s image engine is missing. Reinstall GIMPshop.')).toBeTruthy();
    expect(screen.queryByText(DESK.notConfiguredWhere)).toBeNull();
    expect(view.container.textContent).not.toContain('desktop.json');
  });

  it('a development build running the engine from a checkout keeps the desktop.json help', async () => {
    await mountDesktop(fakeEngine('not-configured', 'starting', 'stopped', { ...SETUP, runtime: 'repo' }));
    expect(screen.getByText(DESK.devNotConfigured)).toBeTruthy();
    // The folder lives in its own line under the sentence: the door's sentence never carries a path.
    expect(screen.getByText(DESK.notConfiguredWhere)).toBeTruthy();
  });

  it('a start that failed for want of a planner offers Set up accounts…, which opens the Accounts dialog', async () => {
    host.keys = { describe: vi.fn(async () => ({ ok: true, value: { providers: [] } })), list: vi.fn(async () => ({ ok: true, value: { providers: [] } })) };
    const view = await mountDesktop(fakeEngine('failed', 'starting', 'stopped', { ...SETUP, planner: { chosen: null, choices: ['claude-cli'] } }));
    expect(screen.getByText(DESK.needsAccount)).toBeTruthy();
    expect(view.container.querySelector('[data-desktop-engine-setup="needs-account"]')).not.toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.setUpAccounts })); });
    expect(await screen.findByRole('dialog', { name: 'Accounts' })).toBeTruthy();
  });

  it.each(['stopped', 'image-missing', 'not-installed'] as const)('a sandbox %s shows its line and Set up accounts…', async (sandbox) => {
    host.accounts = { list: vi.fn(), refresh: vi.fn(), signIn: vi.fn(), onChanged: vi.fn(() => () => undefined) };
    await mountDesktop(fakeEngine('stopped', 'starting', 'stopped', { ...SETUP, sandbox }));
    expect(screen.getByText(SANDBOX_COPY[sandbox])).toBeTruthy();
    expect(screen.getByRole('button', { name: DESK.setUpAccounts })).toBeTruthy();
  });

  it('a ready sandbox with a planner shows no setup line, and no Set up accounts… without keys or accounts', async () => {
    await mountDesktop(fakeEngine('failed'));
    expect(document.querySelector('[data-desktop-engine-setup]')).toBeNull();
    expect(screen.queryByRole('button', { name: DESK.setUpAccounts })).toBeNull();
  });

  it('names a browser engine on the port and never offers to stop it', async () => {
    const fake = fakeEngine('port-busy');
    await mountDesktop(fake);
    expect(screen.getByText(DESK['port-busy'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: /stop|quit/i })).toBeNull();
  });

  it.each([
    ['starting', DESK.starting, null],
    ['draining', DESK.draining, null],
    ['failed', DESK.failed, DESK.tryAgain],
    ['running', DESK.running, DESK.connect],
  ] as const)('shows %s', async (state, line, button) => {
    await mountDesktop(fakeEngine(state));
    expect(screen.getByText(line)).toBeTruthy();
    const buttons = document.querySelectorAll('[data-engine-door-action]:not([aria-disabled="true"])');
    expect([...buttons].map(node => node.textContent)).toEqual(button ? [button] : []);
  });

  it('leaves a connected desktop panel alone', async () => {
    absent.phase = 'connected';
    await mountDesktop(fakeEngine('running'));
    expect(document.querySelector('[data-engine-door-action="start-engine"], [data-engine-door-action="restart-engine"]')).toBeNull();
  });
});

const RESTART_PHASES = ['origin-refused', 'proof-required', 'interrupted'] as const;

describe('GeneralImageConnectionStatus restarts a desktop engine', () => {
  it.each(RESTART_PHASES)('%s on the web has no Restart button', phase => {
    absent.phase = phase;
    render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
    expect(screen.queryByRole('button', { name: DESK.restart })).toBeNull();
    expect(document.querySelector('[data-engine-door-action="restart-engine"]')).toBeNull();
  });

  it.each(RESTART_PHASES)('%s on desktop shows Restart and a reason instead of the Terminal command', async phase => {
    absent.phase = phase;
    const fake = fakeEngine('running');
    await mountDesktop(fake);
    expect(screen.getByText(DESK.restartReason)).toBeTruthy();
    expect(screen.getByRole('button', { name: DESK.restart })).toBeTruthy();
    expect(document.querySelector('[data-engine-command]')).toBeNull();
    expect(screen.queryByRole('button', { name: DOOR.action.copyRestart })).toBeNull();
    expect(fake.engine.stop).not.toHaveBeenCalled();
    expect(fake.engine.start).not.toHaveBeenCalled();
  });

  it('mounting and changing phase never stops or starts the engine', async () => {
    absent.phase = 'interrupted';
    const fake = fakeEngine('running');
    const view = await mountDesktop(fake);
    for (const phase of ['origin-refused', 'proof-required', 'absent', 'interrupted'] as const) {
      absent.phase = phase;
      view.rerender(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
      await fake.emit('stopped');
      await fake.emit('running');
    }
    const button = screen.getByRole('button', { name: DESK.restart });
    await act(async () => { fireEvent.keyDown(button, { key: 'Enter' }); fireEvent.pointerDown(button); fireEvent.focus(button); });
    expect(fake.engine.stop).not.toHaveBeenCalled();
    expect(fake.engine.start).not.toHaveBeenCalled();
  });

  it('a click stops, starts, pairs and rechecks', async () => {
    absent.phase = 'proof-required';
    const fake = fakeEngine('running', 'starting', 'draining');
    const view = await mountDesktop(fake);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.restart })); });
    expect(fake.engine.stop).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DESK.stopping)).toBeTruthy();
    expect(action()?.getAttribute('aria-disabled')).toBe('true');
    expect(fake.engine.start).not.toHaveBeenCalled();
    await fake.emit('stopped');
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DESK.starting)).toBeTruthy();
    await fake.emit('running');
    expect(fake.engine.pairing).toHaveBeenCalledTimes(1);
    expect(generalImageSessionSetup.getOffer()).toBe(TOKEN);
    expect(vi.mocked(generalImageConnection.discover)).toHaveBeenCalled();
    expect(view.onConnected).not.toHaveBeenCalled();
    expect(view.container.innerHTML).not.toContain(TOKEN);
  });

  it('calls onConnected once desktop Restart connects via discover without calling connect()', async () => {
    absent.phase = 'proof-required';
    const fake = fakeEngine('running', 'starting', 'draining');
    const onConnected = vi.fn();
    vi.mocked(generalImageConnection.discover).mockImplementationOnce(async () => {
      absent.phase = 'connected'; absent.worker = candidateFixtureStatus; notify();
    });
    await mountDesktop(fake, onConnected);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.restart })); });
    await fake.emit('stopped');
    await fake.emit('running');
    expect(generalImageConnection.discover).toHaveBeenCalledOnce();
    expect(generalImageConnection.connect).not.toHaveBeenCalled();
    expect(onConnected).toHaveBeenCalledOnce();
  });

  it('with a run active the first click only warns and the second restarts', async () => {
    absent.phase = 'interrupted';
    absent.working = true;
    const fake = fakeEngine('running');
    await mountDesktop(fake);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.restart })); });
    expect(screen.getByText(DESK.restartStopsRun)).toBeTruthy();
    expect(fake.engine.stop).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.restartConfirm })); });
    expect(fake.engine.stop).toHaveBeenCalledTimes(1);
  });
});
