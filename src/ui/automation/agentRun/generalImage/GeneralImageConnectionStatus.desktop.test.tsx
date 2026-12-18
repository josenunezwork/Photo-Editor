// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render as baseRender, screen } from '@testing-library/react';
import { beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { DesktopEngineSetup, DesktopEngineState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { generalImageConnection } from './generalImageConnection';
import { GeneralImageConnectionStatus } from './GeneralImageConnectionStatus';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';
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
const absent = vi.hoisted(() => ({ phase: 'absent', worker: null } as { phase: string; worker: null; working?: boolean }));
vi.mock('./generalImageConnection', () => ({ generalImageSessionAddress: () => null, generalImageConnection: {
  subscribe: () => () => undefined,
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

async function mountDesktop(fake: ReturnType<typeof fakeEngine>) {
  host.engine = fake.engine;
  const view = render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return view;
}

afterEach(() => { cleanup(); host.engine = null; host.keys = null; host.accounts = null; generalImageSessionSetup.clear(); vi.clearAllMocks(); absent.phase = 'absent'; delete absent.working; });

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
    expect(view.container.innerHTML).not.toContain(TOKEN);
    expect(fake.engine.stop).not.toHaveBeenCalled();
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
    for (const phase of ['origin-refused', 'proof-required', 'absent', 'interrupted']) {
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
    expect(view.container.innerHTML).not.toContain(TOKEN);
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
