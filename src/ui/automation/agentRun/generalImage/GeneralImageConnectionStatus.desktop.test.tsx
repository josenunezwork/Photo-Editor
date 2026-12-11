// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render as baseRender, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import type { DesktopEngineState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { generalImageConnection } from './generalImageConnection';
import { GeneralImageConnectionStatus } from './GeneralImageConnectionStatus';
import { ENGINE_CONNECTION_COPY as COPY } from './generalImageConnectionCopy';
import { DESKTOP_ENGINE_COPY as DESK } from './desktopEngineStart';
import { generalImageSessionSetup } from './generalImageSessionSetup';

const TOKEN = 'd'.repeat(64);
const host = vi.hoisted(() => ({ engine: null as unknown, focus: null as null | (() => void) }));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ window: { focus: () => host.focus?.() }, background: null, folders: null, engine: host.engine }),
}));
const absent = vi.hoisted(() => ({ phase: 'absent', worker: null } as { phase: string; worker: null }));
vi.mock('./generalImageConnection', () => ({ generalImageSessionAddress: () => null, generalImageConnection: {
  subscribe: () => () => undefined,
  get: () => absent,
  discover: vi.fn(async () => {}), connect: vi.fn(async () => {}),
} }));

const render = (ui: ReactElement) => baseRender(ui, { wrapper: TooltipProvider });

function fakeEngine(status: DesktopEngineState, start: DesktopEngineState = 'starting') {
  let emit = null as ((value: { state: DesktopEngineState }) => void) | null;
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: status } })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: start } })),
    stop: vi.fn(async () => ({ ok: true as const, value: { state: 'stopped' as const } })),
    pairing: vi.fn(async () => ({ ok: true as const, value: { token: TOKEN } })),
    onChanged: vi.fn((listener: (value: { state: DesktopEngineState }) => void) => { emit = listener; return () => { emit = null; }; }),
  } satisfies PlatformEngineSection;
  return { engine, emit: (state: DesktopEngineState) => act(async () => { emit?.({ state }); await new Promise(resolve => setTimeout(resolve, 0)); }) };
}

async function mountDesktop(fake: ReturnType<typeof fakeEngine>) {
  host.engine = fake.engine;
  const view = render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
  return view;
}

afterEach(() => { cleanup(); host.engine = null; generalImageSessionSetup.clear(); vi.clearAllMocks(); absent.phase = 'absent'; });

describe('GeneralImageConnectionStatus with a desktop engine', () => {
  it('the web panel keeps its Terminal commands and has no Start button', () => {
    render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
    expect(screen.getByText(COPY.fixIt)).toBeTruthy();
    expect(screen.getAllByText(COPY.command)).toHaveLength(1);
    expect(screen.getByRole('button', { name: COPY.showSetup })).toBeTruthy();
    expect(screen.queryByRole('button', { name: DESK.start })).toBeNull();
    expect(document.querySelector('[data-desktop-engine]')).toBeNull();
  });

  it('offers Start instead of Terminal commands, and a click starts, pairs and rechecks', async () => {
    const fake = fakeEngine('stopped');
    const view = await mountDesktop(fake);
    expect(screen.getByText(DESK.stopped)).toBeTruthy();
    expect(screen.queryByText(COPY.command)).toBeNull();
    expect(screen.queryByText(COPY.fixIt)).toBeNull();
    expect(screen.queryByRole('button', { name: COPY.showSetup })).toBeNull();
    expect(fake.engine.start).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: DESK.start })); });
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(screen.getByText(DESK.starting)).toBeTruthy();
    expect(screen.queryByRole('button', { name: DESK.start })).toBeNull();
    await fake.emit('running');
    expect(fake.engine.pairing).toHaveBeenCalledTimes(1);
    expect(generalImageSessionSetup.getOffer()).toBe(TOKEN);
    expect(vi.mocked(generalImageConnection.discover)).toHaveBeenCalled();
    expect(view.container.innerHTML).not.toContain(TOKEN);
    expect(fake.engine.stop).not.toHaveBeenCalled();
  });

  it('says where desktop.json goes when the app is not set up', async () => {
    await mountDesktop(fakeEngine('not-configured'));
    expect(screen.getByText(DESK['not-configured'])).toBeTruthy();
    expect(screen.getByText(DESK.notConfiguredWhere)).toBeTruthy();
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
    const buttons = document.querySelectorAll('[data-desktop-engine] button');
    expect([...buttons].map(node => node.textContent)).toEqual(button ? [button] : []);
  });

  it('leaves a connected desktop panel alone', async () => {
    absent.phase = 'connected';
    await mountDesktop(fakeEngine('running'));
    expect(document.querySelector('[data-desktop-engine]')).toBeNull();
  });
});
