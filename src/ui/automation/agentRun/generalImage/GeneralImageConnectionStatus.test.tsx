// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render as baseRender, screen, waitFor, within } from '@testing-library/react';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { afterEach, expect, it, vi } from 'vitest';
import { generalImageConnection } from './generalImageConnection';
import type { EngineConnection } from './generalImageConnection';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { ENGINE_CHECK_MIN_MS, ENGINE_COPY_CONFIRM_MS, GeneralImageConnectionStatus, engineConnectionTone } from './GeneralImageConnectionStatus';
import { ENGINE_CONNECTION_COPY as COPY, ENGINE_CONNECTION_STATES, ENGINE_FIX_COMMANDS, ENGINE_RECHECK_AFTER_COPY_MS, engineConnectionState, engineProviderStateSentence, engineSetupCommand, type EngineConnectionState } from './generalImageConnectionCopy';

// The app root supplies the one tooltip provider; a test mounts the component under one too.

/** The words the tooltip on `element` shows once it takes focus. */
async function tipOf(element: Element): Promise<string> {
  const closeAll = async () => {
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull());
  };
  await closeAll();
  // A button takes focus; a plain label or dot is reached by the pointer (no pointerLeave: jsdom has no layout, which
  // Radix's exit-side maths needs).
  if (element.tagName === 'BUTTON') act(() => { (element as HTMLElement).focus(); }); else fireEvent.pointerMove(element, { pointerType: 'mouse' });
  const text = (await screen.findByRole('tooltip')).textContent ?? '';
  await closeAll();
  if (element.tagName === 'BUTTON') act(() => { (element as HTMLElement).blur(); });
  return text;
}

const render = (ui: ReactElement) => baseRender(ui, { wrapper: TooltipProvider });

const absent = vi.hoisted(() => ({ phase: 'absent', worker: null } as { phase: EngineConnection['phase']; worker: EngineConnection['worker'] }));
const bus = vi.hoisted(() => ({ listeners: new Set<() => void>(), current: null as { phase: EngineConnection['phase']; worker: EngineConnection['worker'] } | null }));
vi.mock('./generalImageConnection', () => ({ generalImageSessionAddress: () => null, generalImageConnection: {
  subscribe: (listener: () => void) => { bus.listeners.add(listener); return () => { bus.listeners.delete(listener); }; },
  get: () => bus.current ?? absent,
  discover: vi.fn(async () => {}), connect: vi.fn(async () => {}),
} }));
afterEach(() => { cleanup(); vi.useRealTimers(); vi.clearAllMocks(); vi.unstubAllGlobals(); bus.current = null; absent.phase = 'absent'; absent.worker = null; });
it('explains the optional engine and reports clipboard failure with a next step', async () => {
  const writeText = vi.fn(async () => { throw new Error('clipboard unavailable'); });
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.absent)).toBeTruthy();
  expect(screen.getByText(COPY.fixIt)).toBeTruthy();
  expect(screen.getAllByText(COPY.command)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  // The setup panel shows the same command, so the Fix it row steps aside rather than repeat it.
  expect(screen.queryByText(COPY.fixIt)).toBeNull();
  expect(screen.getAllByText(COPY.command)).toHaveLength(1);
  expect(screen.getByText(COPY.setup)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.copy }));
  expect(await screen.findByText(COPY.copyFailed)).toBeTruthy();
  expect(writeText).toHaveBeenCalledExactlyOnceWith(COPY.command);
  fireEvent.click(screen.getByRole('button', { name: COPY.hideSetup }));
  expect(screen.queryByText(COPY.setup)).toBeNull();
  expect(screen.getByText(COPY.fixIt)).toBeTruthy();
});

it('opens complete setup directly when Ask requests it', () => {
  const view = render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} setupRequest={0} />);
  view.rerender(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} setupRequest={1} />);
  expect(screen.getByText(COPY.setup)).toBeTruthy();
  expect(screen.getByText(COPY.prerequisites)).toBeTruthy();
  expect(screen.getByText(COPY.command)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.showSetup })).toBeNull();
  const disclosure = screen.getByText(COPY.troubleshooting).closest('details');
  expect(disclosure).toHaveProperty('open', false);
  expect(`${COPY.setup} ${COPY.prerequisites}`.split(/\s+/).length).toBeLessThanOrEqual(22);
  disclosure!.open = true;
  expect(screen.getByText(COPY.doctorCommand)).toBeTruthy();
  expect(screen.getByRole('button', { name: COPY.copyDoctor })).toBeTruthy();
});

it('closes setup from an icon button whose tooltip matches its accessible name', async () => {
  const onDismiss = vi.fn();
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} setupRequest={1} onDismiss={onDismiss} />);
  const dismiss = screen.getByRole('button', { name: COPY.dismissAriaLabel });
  expect(dismiss.textContent).toBe('');
  expect(dismiss.getAttribute('title')).toBeNull();
  expect(await tipOf(dismiss)).toBe(COPY.dismissAriaLabel);
  expect(dismiss.querySelector('svg')).not.toBeNull();
  fireEvent.click(dismiss);
  expect(onDismiss).toHaveBeenCalledOnce();
});

it('keeps task status compact and restores full setup after Back to Ask', async () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, imageService: null };
  const view = render(<GeneralImageConnectionStatus active={false} working={false} compact onConnected={vi.fn()} />);
  const status = screen.getByRole('status');
  expect(status.textContent).toBe(COPY.connected);
  expect(status.getAttribute('aria-description')).toBe(COPY.imageServiceOff);
  expect(screen.getByText(COPY.connected).getAttribute('title')).toBeNull();
  expect(await tipOf(screen.getByText(COPY.connected))).toContain(COPY.imageServiceOff);
  expect(screen.queryAllByRole('button')).toHaveLength(0);

  view.rerender(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.imageServiceOff)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  expect(screen.getByText(COPY.imageServiceSetup)).toBeTruthy();
});

it('never calls an interrupted transport connected or working', () => {
  absent.phase = 'interrupted';
  render(<GeneralImageConnectionStatus active={false} working onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.interrupted)).toBeTruthy();
  expect(screen.queryByText(COPY.connected)).toBeNull();
  expect(screen.queryByText(COPY.working)).toBeNull();
});
it('distinguishes a reachable engine with no model from an unreachable one', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, providerReady: false };
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.modelMissing)).toBeTruthy();
  expect(screen.getByText(COPY.providerSetup)).toBeTruthy();
  expect(screen.queryByText(COPY.connected)).toBeNull();
  expect(screen.queryByText(COPY.checking)).toBeNull();
});
it('shows the doctor command once when the setup panel is open', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, providerReady: false };
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  expect(screen.getAllByRole('button', { name: COPY.copyDoctor, hidden: true })).toHaveLength(1);
});
it('project variant keeps a doctor command while setup is open', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, providerReady: false };
  render(<GeneralImageConnectionStatus variant="project" active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getAllByText(COPY.doctorCommand)).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  expect(screen.queryAllByText(COPY.doctorCommand)).toHaveLength(1);
});
it('inline variant shows exactly one visible doctor command while setup is open', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, providerReady: false };
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  const doctors = screen.queryAllByText(COPY.doctorCommand);
  const visible = doctors.filter(node => { const d = node.closest('details'); return !d || d.open; });
  expect(doctors).toHaveLength(1);
  expect(visible).toHaveLength(1);
});
it('names true capacity exhaustion instead of engine absence', () => {
  absent.phase = 'capacity';
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.capacity)).toBeTruthy();
  expect(screen.queryByText(COPY.absent)).toBeNull();
});
it('keeps the replay label visible while working', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, workerId: 'replay-engine' };
  render(<GeneralImageConnectionStatus active={false} working onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.replay)).toBeTruthy();
});

const STATES: readonly (readonly [EngineConnectionState, EngineConnection, boolean, readonly string[]])[] = [
  ['checking', { phase: 'checking', worker: null }, false, []],
  ['absent', { phase: 'absent', worker: null }, false, [COPY.copy, COPY.showSetup]],
  ['origin-refused', { phase: 'origin-refused', worker: null }, false, [COPY.copyRestart, COPY.checkAgain]],
  ['proof-required', { phase: 'proof-required', worker: null }, false, [COPY.copyRestart]],
  ['found', { phase: 'found', worker: null }, false, [COPY.connect, COPY.copyDoctor]],
  ['model-missing', { phase: 'connected', worker: { ...candidateFixtureStatus, providerReady: false } }, true, [COPY.copyDoctor, COPY.showSetup]],
  ['provider-limited', { phase: 'connected', worker: { ...candidateFixtureStatus, providerReady: false, providerState: { kind: 'signed-out', since: 1 } } }, false, [COPY.copyRestart, COPY.showSetup]],
  ['runtime-unavailable', { phase: 'connected', worker: { ...candidateFixtureStatus, runtime: 'unavailable' } }, false, [COPY.copyDoctor, COPY.showSetup]],
  ['connected', { phase: 'connected', worker: candidateFixtureStatus }, false, []],
  ['working', { phase: 'connected', worker: candidateFixtureStatus }, true, []],
  ['interrupted', { phase: 'interrupted', worker: null }, true, [COPY.copyRestart, COPY.checkAgain]],
  ['capacity', { phase: 'capacity', worker: null }, true, [COPY.copyRestart, COPY.checkAgain]],
  ['replay', { phase: 'connected', worker: { ...candidateFixtureStatus, workerId: 'replay-engine', providerReady: false } }, true, []],
];
it('covers every engine state with one sentence and its next step', () => {
  expect(new Set(STATES.map(([state]) => state))).toEqual(new Set(Object.keys(ENGINE_CONNECTION_STATES)));
  expect(new Set(Object.values(ENGINE_CONNECTION_STATES).map(entry => entry.sentence)).size).toBe(STATES.length);
});
it.each(STATES)('renders %s honestly', async (state, connection, working, buttons) => {
  expect(engineConnectionState(connection, working)).toBe(state);
  absent.phase = connection.phase; absent.worker = connection.worker;
  const { container } = render(<GeneralImageConnectionStatus active={false} working={working} onConnected={vi.fn()} />);
  expect(container.querySelector('[data-engine-connection]')?.getAttribute('data-engine-connection')).toBe(state);
  // A known provider state says what happened in place of the state's generic sentence.
  const sentence = engineProviderStateSentence(connection.worker) ?? ENGINE_CONNECTION_STATES[state].sentence;
  expect(screen.getAllByRole('status')[0]!.textContent).toBe(sentence);
  expect(screen.queryAllByRole('button').filter(button => !button.closest('details:not([open])')).map(button => button.textContent)).toEqual(buttons);
  for (const other of Object.values(ENGINE_CONNECTION_STATES)) if (other.sentence !== ENGINE_CONNECTION_STATES[state].sentence) expect(screen.queryByText(other.sentence)).toBeNull();
  // A ready or working engine never wears Ask's orange or the danger red, which read as an error at dot size.
  const dot = container.querySelector('[data-engine-connection-dot]')!;
  const dotClass = dot.getAttribute('class') ?? '';
  expect(dotClass).not.toMatch(/\b(?:bg|text)-(?:ask|danger)\b/u);
  expect(dot.tagName.toLowerCase()).toBe('svg');
  expect(dot.getAttribute('aria-hidden')).toBe('true');
  const tone = state === 'checking' ? 'checking' : state === 'connected' || state === 'working' || state === 'replay' ? 'ready' : 'action';
  expect(dot.querySelectorAll('[data-engine-signal-arc]')).toHaveLength(tone === 'action' ? 2 : 3);
  expect(dot.getAttribute('data-engine-connection-tone')).toBe(tone);
  expect(dotClass).toContain({ ready: 'text-success', action: 'text-warn', checking: 'text-muted' }[tone]);
  // Each look has its own shape: ready is solid, checking lights its arcs in turn, action is two faint arcs over a solid "!".
  // No look is dashed: a dash is a speck at 12 px.
  expect(dot.querySelectorAll('[data-engine-signal-bang]')).toHaveLength(tone === 'action' ? 1 : 0);
  expect(dot.querySelectorAll('animate')).toHaveLength(tone === 'checking' ? 3 : 0);
  expect(dot.querySelectorAll('[stroke-dasharray]')).toHaveLength(0);
  expect([...dot.querySelectorAll('[data-engine-signal-arc]')].every(arc => arc.getAttribute('opacity') === (tone === 'action' ? '0.45' : tone === 'ready' ? '1' : arc.getAttribute('opacity')))).toBe(true);
  if (tone === 'action') expect(dot.querySelector('[data-engine-signal-bang]')!.hasAttribute('opacity')).toBe(false);
  // Hovering the dot reads the status sentence.
  expect(dot.parentElement!.getAttribute('title')).toBeNull();
  expect(await tipOf(dot.parentElement!)).toBe(sentence);
});

it('project variant: a ready engine at its quota says so and stays ready with no fix command', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, provider: 'codex-cli', modelRouting: { ...candidateFixtureStatus.modelRouting, plannerProvider: 'codex-cli' }, providerState: { kind: 'quota', since: 1 } };
  const { container } = render(<GeneralImageConnectionStatus variant="project" active={false} working={false} />);
  expect(container.querySelector('[data-engine-connection]')?.getAttribute('data-engine-connection')).toBe('connected');
  expect(screen.getByRole('status').textContent).toBe('Codex has used up its usage quota. Restart the engine with a different model to carry on now.');
  expect(screen.getByText(/used up its usage quota/).className).not.toContain('sr-only');
  expect(container.querySelector('[data-engine-fix]')).toBeNull();
});

it('project variant: a halted engine says until when and offers exactly one restart command', () => {
  const until = new Date(2026, 11, 9, 15, 12).getTime();
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, provider: 'agy-cli', modelRouting: { ...candidateFixtureStatus.modelRouting, plannerProvider: 'agy-cli' }, providerReady: false, providerState: { kind: 'halted', since: until - 60_000, until } };
  const { container } = render(<GeneralImageConnectionStatus variant="project" active={false} working={false} />);
  expect(container.querySelector('[data-engine-connection]')?.getAttribute('data-engine-connection')).toBe('provider-limited');
  expect(screen.getByRole('status').textContent).toBe(`Antigravity paused after a cleanup problem until ${new Date(until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}.`);
  expect(screen.queryByText(COPY.modelMissing)).toBeNull();
  expect(screen.queryByText(COPY.providerSetup)).toBeNull();
  expect(screen.getAllByRole('button', { name: COPY.copyRestart })).toHaveLength(1);
  expect(container.querySelector('[data-engine-fix]')?.getAttribute('data-engine-fix')).toBe('restart');
});

it('gives the dot three looks for every state and an unusable look-setup engine', () => {
  const tones = new Set(STATES.map(([state]) => engineConnectionTone(state)));
  expect(tones).toEqual(new Set(['ready', 'action', 'checking']));
  expect(engineConnectionTone('connected', true)).toBe('action');
});

it('shows a ready engine as the dot alone and keeps its sentence for assistive technology', () => {
  absent.phase = 'connected'; absent.worker = candidateFixtureStatus;
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  const status = screen.getByRole('status');
  expect(status.textContent).toBe(COPY.connected);
  expect(screen.getByText(COPY.connected).className).toContain('sr-only');
  cleanup();
  absent.phase = 'absent'; absent.worker = null;
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(COPY.absent).className).not.toContain('sr-only');
});

it('flips the Copy icon to a check for two seconds instead of adding a Copied paragraph', async () => {
  vi.useFakeTimers();
  const writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<GeneralImageConnectionStatus variant="project" active={false} working={false} />);
  const copy = screen.getByRole('button', { name: COPY.copy });
  expect(copy.querySelector('[data-engine-copy-icon]')?.getAttribute('data-engine-copy-icon')).toBe('copy');
  await act(async () => { fireEvent.click(copy); });
  expect(copy.querySelector('[data-engine-copy-icon]')?.getAttribute('data-engine-copy-icon')).toBe('check');
  expect(screen.getByText(COPY.copied).className).toContain('sr-only');
  expect(screen.getByText(COPY.copied).tagName).not.toBe('P');
  act(() => vi.advanceTimersByTime(ENGINE_COPY_CONFIRM_MS - 1));
  expect(copy.querySelector('[data-engine-copy-icon]')?.getAttribute('data-engine-copy-icon')).toBe('check');
  act(() => vi.advanceTimersByTime(1));
  expect(copy.querySelector('[data-engine-copy-icon]')?.getAttribute('data-engine-copy-icon')).toBe('copy');
  expect(screen.queryByText(COPY.copied)).toBeNull();
});


it('does not discover on an inactive indicator, focus, or a closed-panel timer', () => {
  vi.useFakeTimers();
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  fireEvent.focus(window);
  act(() => vi.advanceTimersByTime(60_000));
  expect(generalImageConnection.discover).not.toHaveBeenCalled();
});

it('checks once when the panel opens, re-checks an absent engine on focus with a debounce, and never polls it', async () => {
  vi.useFakeTimers();
  render(<GeneralImageConnectionStatus working={false} onConnected={vi.fn()} />);
  expect(generalImageConnection.discover).toHaveBeenCalledOnce();
  fireEvent.focus(window);
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(2);
  fireEvent.focus(window);
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(2);
  act(() => vi.advanceTimersByTime(60_000));
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(2);
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(2);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.checkAgain })); });
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(3);
  // The probe answered at once, and the same sentence would come back: the checking look holds so the press is seen.
  expect(document.querySelector('[data-engine-connection]')!.getAttribute('data-engine-connection')).toBe('checking');
  await act(async () => { await vi.advanceTimersByTimeAsync(ENGINE_CHECK_MIN_MS - 1); });
  expect(screen.queryByText(COPY.absent)).toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(screen.getByText(COPY.absent)).toBeTruthy();
  // The sentence takes focus for a keyboard user without drawing a focus ring round a line of text.
  expect(screen.getByRole('status').className).toContain('outline-none');
});

it('connects only on the person’s Connect click', async () => {
  absent.phase = 'found';
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(generalImageConnection.connect).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.connect }));
  expect(generalImageConnection.connect).toHaveBeenCalledOnce();
  expect(await screen.findByText(COPY.found)).toBeTruthy();
});

it('monitors a connected engine while its panel or task is active and stops when both close', () => {
  vi.useFakeTimers();
  absent.phase = 'connected'; absent.worker = candidateFixtureStatus;
  const view = render(<GeneralImageConnectionStatus working={false} onConnected={vi.fn()} />);
  expect(generalImageConnection.discover).toHaveBeenCalledOnce();
  fireEvent.focus(window);
  act(() => vi.advanceTimersByTime(15_000));
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(3);
  view.rerender(<GeneralImageConnectionStatus active={false} working onConnected={vi.fn()} />);
  act(() => vi.advanceTimersByTime(15_000));
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(5);
  view.rerender(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  fireEvent.focus(window);
  act(() => vi.advanceTimersByTime(60_000));
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(5);
});

it('copies the command shown with the current page origin and explains how to fix a refusal', async () => {
  absent.phase = 'origin-refused';
  const writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<GeneralImageConnectionStatus working={false} onConnected={() => {}} />);
  expect(screen.getByRole('status').textContent).toBe(COPY.originRefused);
  fireEvent.click(screen.getByRole('button', { name: COPY.copyRestart }));
  expect(writeText).toHaveBeenCalledWith(engineSetupCommand(null, 'engine', window.location.origin));
  expect(writeText.mock.calls[0]?.[0]).toContain(`--origin '${window.location.origin}'`);
  expect(writeText.mock.calls[0]?.[0]).not.toMatch(/--image-(provider|cost-micros)/);
  await screen.findByText(COPY.copied);
});

it('names a disabled image service while keeping planner connection usable and offers opt-in setup', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, imageService: null };
  render(<GeneralImageConnectionStatus working={false} onConnected={() => {}} />);
  expect(screen.getByText(COPY.imageServiceOff)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.showSetup }));
  expect(screen.getByText(COPY.imageServiceSetup)).toBeTruthy();
  expect(screen.getByRole('status').textContent).toBe(COPY.connected);
});

it('does not call a replay or an available image service disabled', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, workerId: 'replay-engine', imageService: null };
  const view = render(<GeneralImageConnectionStatus working={false} onConnected={() => {}} />);
  expect(screen.queryByText(COPY.imageServiceOff)).toBeNull();
  view.unmount();
  absent.worker = candidateFixtureStatus;
  render(<GeneralImageConnectionStatus working={false} onConnected={() => {}} />);
  expect(screen.queryByText(COPY.imageServiceOff)).toBeNull();
});

it.each(STATES)('uses one status line for %s in the project dialog', (state, connection, working, buttons) => {
  absent.phase = connection.phase;
  absent.worker = connection.worker;
  render(<GeneralImageConnectionStatus variant="project" active={false} working={working} />);
  expect(screen.getByRole('status').textContent).toBe(engineProviderStateSentence(connection.worker) ?? ENGINE_CONNECTION_STATES[state].sentence);
  expect(screen.queryAllByRole('button').map(button => button.textContent)).toEqual(buttons);
  expect(screen.queryByRole('button', { name: ENGINE_CONNECTION_STATES[state].label })).toBeNull();
});

it('probes on header open and checks before it offers an explicit connection', async () => {
  absent.phase = 'checking';
  vi.mocked(generalImageConnection.discover)
    .mockImplementationOnce(async () => { absent.phase = 'absent'; })
    .mockImplementationOnce(async () => { absent.phase = 'found'; });
  const onConnected = vi.fn();
  vi.mocked(generalImageConnection.connect).mockImplementationOnce(async () => {
    absent.phase = 'connected'; absent.worker = candidateFixtureStatus;
  });
  render(<GeneralImageConnectionStatus variant="header" onConnected={onConnected} />);
  expect(generalImageConnection.discover).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.idle }));
  const details = within(screen.getByRole('dialog', { name: COPY.idle }));
  expect(details.getByRole('status').textContent).toBe(COPY.checking);
  await details.findByText(COPY.absent);
  fireEvent.click(details.getByRole('button', { name: COPY.showSetup }));
  expect(details.getByText(COPY.command)).toBeTruthy();
  fireEvent.click(details.getByRole('button', { name: COPY.checkAgain }));
  expect(details.getByRole('status').textContent).toBe(COPY.checking);
  const connect = await details.findByRole('button', { name: COPY.connect });
  expect(generalImageConnection.connect).not.toHaveBeenCalled();
  fireEvent.click(connect);
  await details.findByText(COPY.connected);
  expect(onConnected).toHaveBeenCalledOnce();
  expect(generalImageConnection.connect).toHaveBeenCalledOnce();
});

it('uses consistent Title Case labels and a stable header badge width across probe states', async () => {
  absent.phase = 'checking';
  vi.mocked(generalImageConnection.discover).mockImplementationOnce(async () => { absent.phase = 'absent'; });
  render(<GeneralImageConnectionStatus variant="header" />);
  const badge = screen.getByRole('button', { name: COPY.idle });
  expect(badge.className).toContain('min-w-[');
  // Nothing is checking before the badge is opened, so its glyph rests: no loop runs on an idle screen.
  expect(badge.querySelector('svg')?.getAttribute('data-engine-signal-motion')).toBe('still');
  expect(badge.querySelectorAll('animate')).toHaveLength(0);
  fireEvent.click(badge);
  await screen.findByText(COPY.absent);
  expect(badge.textContent).toBe(ENGINE_CONNECTION_STATES.absent.label);
  for (const { label } of Object.values(ENGINE_CONNECTION_STATES)) {
    expect(label).toMatch(/^[A-Z]/);
    expect(label).not.toMatch(/engine (off|ready|found|blocked|needs|working|interrupted|full|replay)/);
  }
});

it('names the localhost mismatch and links to the same page on the engine address', () => {
  absent.phase = 'proof-required'; absent.worker = null;
  vi.stubGlobal('location', { origin: 'http://localhost:5000', hostname: 'localhost', protocol: 'http:', port: '5000', pathname: '/app/', search: '?p=1', hash: '#project-hub' });
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getByText(/open on localhost, but the engine connects through 127\.0\.0\.1/u)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open this page on 127.0.0.1' }).getAttribute('href')).toBe('http://127.0.0.1:5000/app/?p=1#project-hub');
});

it('shows no host hint when the page is already on the engine address', () => {
  absent.phase = 'proof-required'; absent.worker = null;
  vi.stubGlobal('location', { origin: 'http://127.0.0.1:5000', hostname: '127.0.0.1', protocol: 'http:', port: '5000', pathname: '/', search: '', hash: '' });
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByText(COPY.proofRequired)).toBeTruthy();
});

it.each(['absent', 'found', 'proof-required', 'origin-refused', 'capacity'] as const)('re-checks a %s engine when the window regains focus while shown', phase => {
  vi.useFakeTimers();
  absent.phase = phase;
  render(<GeneralImageConnectionStatus working={false} onConnected={vi.fn()} />);
  const before = vi.mocked(generalImageConnection.discover).mock.calls.length;
  fireEvent.focus(window);
  expect(generalImageConnection.discover).toHaveBeenCalledTimes(before + 1);
});

it('re-checks a few seconds after a command is copied', async () => {
  vi.useFakeTimers();
  const writeText = vi.fn(async (_text: string) => undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  render(<GeneralImageConnectionStatus variant="project" active={false} working={false} />);
  expect(generalImageConnection.discover).not.toHaveBeenCalled();
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.copy })); });
  expect(writeText).toHaveBeenCalledExactlyOnceWith(COPY.command);
  expect(screen.getByText(COPY.copied)).toBeTruthy();
  act(() => vi.advanceTimersByTime(ENGINE_RECHECK_AFTER_COPY_MS - 1));
  expect(generalImageConnection.discover).not.toHaveBeenCalled();
  act(() => vi.advanceTimersByTime(1));
  expect(generalImageConnection.discover).toHaveBeenCalledOnce();
});

it('offers one Fix it command in every state that is not ready, the project dialog included', () => {
  const commands: Record<'start' | 'restart' | 'doctor', string> = { start: COPY.command, restart: COPY.command, doctor: COPY.doctorCommand };
  for (const [state, connection, working] of STATES) {
    const kind = ENGINE_FIX_COMMANDS[state];
    const ready = state === 'connected' || state === 'working' || state === 'checking' || state === 'replay';
    expect(kind === undefined).toBe(ready);
    for (const variant of ['inline', 'project'] as const) {
      absent.phase = connection.phase; absent.worker = connection.worker;
      const { container, unmount } = render(<GeneralImageConnectionStatus variant={variant} active={false} working={working} onConnected={vi.fn()} />);
      const rows = container.querySelectorAll('[data-engine-fix]');
      // origin-refused always shows its restart command in the open setup panel instead.
      const visible = state === 'origin-refused' ? container.querySelector('[data-engine-setup]') : rows[0];
      if (kind === undefined) expect(rows).toHaveLength(0);
      else {
        expect(rows.length).toBeLessThanOrEqual(1);
        expect(visible?.textContent).toContain(commands[kind]);
      }
      unmount();
    }
  }
});

it('says a newer model is available on the ready line, and lets a provider limit speak first', () => {
  absent.phase = 'connected'; absent.worker = { ...candidateFixtureStatus, newerModels: ['gemini-5-carbon'] };
  const view = render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getAllByRole('status')[0]!.textContent).toContain('A newer model is available (gemini-5-carbon)');
  expect(view.container.querySelector('[data-engine-connection]')?.getAttribute('data-engine-connection')).toBe('connected');
  view.unmount();
  absent.worker = { ...candidateFixtureStatus, newerModels: ['gemini-5-carbon'], providerState: { kind: 'rate-limited', since: 1 } };
  render(<GeneralImageConnectionStatus active={false} working={false} onConnected={vi.fn()} />);
  expect(screen.getAllByRole('status')[0]!.textContent).not.toContain('newer model');
});

const motion = (reduce: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({
  matches: reduce && query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined,
}));

it('signal glyph: a checking engine animates its arcs, and under reduced motion nothing moves', () => {
  motion(false);
  absent.phase = 'checking'; absent.worker = null;
  const first = render(<GeneralImageConnectionStatus active={false} working={false} />);
  const live = first.container.querySelector('[data-engine-connection-dot]')!;
  expect(live.getAttribute('data-engine-connection-tone')).toBe('checking');
  expect(live.querySelectorAll('animate')).toHaveLength(3);
  first.unmount();
  motion(true);
  const second = render(<GeneralImageConnectionStatus active={false} working={false} />);
  const still = second.container.querySelector('[data-engine-connection-dot]')!;
  expect(still.getAttribute('data-engine-signal-motion')).toBe('still');
  expect(still.querySelectorAll('animate')).toHaveLength(0);
  vi.unstubAllGlobals();
});

it('signal glyph: pings once when the engine becomes ready, never on first paint or under reduced motion', async () => {
  const play = vi.fn();
  Object.defineProperty(SVGElement.prototype, 'animate', { configurable: true, writable: true, value: play });
  motion(false);
  absent.phase = 'connected'; absent.worker = candidateFixtureStatus;
  const ready = render(<GeneralImageConnectionStatus active={false} working={false} />);
  expect(ready.container.querySelector('[data-engine-signal-ping]')).not.toBeNull();
  expect(play).not.toHaveBeenCalled();
  ready.unmount();
  // Becoming ready: checking first, then the engine answers.
  absent.phase = 'checking'; absent.worker = null;
  const view = render(<GeneralImageConnectionStatus active={false} working={false} />);
  expect(view.container.querySelector('[data-engine-signal-ping]')).toBeNull();
  act(() => { bus.current = { phase: 'connected', worker: candidateFixtureStatus }; bus.listeners.forEach(listener => listener()); });
  expect(view.container.querySelector('[data-engine-signal-ping]')).not.toBeNull();
  expect(play).toHaveBeenCalledOnce();
  expect(play.mock.contexts[0]).toBe(view.container.querySelector('[data-engine-signal-ping]'));
  // Reduced motion: the same change plays nothing.
  view.unmount();
  bus.current = null; play.mockClear(); motion(true);
  absent.phase = 'checking'; absent.worker = null;
  const calm = render(<GeneralImageConnectionStatus active={false} working={false} />);
  act(() => { bus.current = { phase: 'connected', worker: candidateFixtureStatus }; bus.listeners.forEach(listener => listener()); });
  expect(play).not.toHaveBeenCalled();
  calm.unmount();
  vi.unstubAllGlobals();
  delete (SVGElement.prototype as { animate?: unknown }).animate;
});
