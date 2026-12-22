// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import type { EngineConnection } from './generalImageConnection';
import { ENGINE_CONNECTION_COPY, ENGINE_SPENDING_COPY } from './generalImageConnectionCopy';
import { ENGINE_DOOR_COPY as COPY } from './engineDoorCopy';
import { engineDoorDisplayedCommand } from './engineDoorView';
import { ENGINE_DOOR_CONNECTED_CLOSE_MS, EngineDoorBody, closeEngineDoor, openEngineDoor } from './EngineDoor';
import { GeneralImageWorkerCaps } from './GeneralImageWorkerCaps';
import { ASK_CONTROL_CLASS } from '@/ui/automation/agentRun/creative/partner/askCopy';

type Connection = { phase: EngineConnection['phase']; worker: EngineConnection['worker']; needsReconnect?: boolean; seen?: boolean };
const bus = vi.hoisted(() => ({ listeners: new Set<() => void>(), current: { phase: 'absent', worker: null } as Connection }));
const publish = (next: Connection) => act(() => { bus.current = next; for (const listener of bus.listeners) listener(); });
vi.mock('./generalImageConnection', () => ({ generalImageSessionAddress: () => null, generalImageConnection: {
  subscribe: (listener: () => void) => { bus.listeners.add(listener); return () => { bus.listeners.delete(listener); }; },
  get: () => bus.current,
  discover: vi.fn(async () => {}), connect: vi.fn(async () => {}), reconnect: vi.fn(async () => {}), disconnect: vi.fn(async () => {}),
} }));

afterEach(() => {
  act(() => closeEngineDoor());
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  bus.current = { phase: 'absent', worker: null };
});

const connected = (): Connection => ({ phase: 'connected', worker: candidateFixtureStatus });

describe('EngineDoorBody', () => {
  it('off in a browser: one sentence, the elided start command, and the full path on the clipboard', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    render(<EngineDoorBody />, { wrapper: TooltipProvider });
    expect(screen.getByText(COPY.headline.off)).toBeTruthy();
    expect(screen.getByText(COPY.sentence.offBrowser)).toBeTruthy();
    const shown = document.querySelector('[data-engine-command]')!.textContent!;
    expect(shown).toBe(engineDoorDisplayedCommand(ENGINE_CONNECTION_COPY.command));
    expect(shown).toMatch(/^cd …\/[^/]+ && npm run engine$/);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.action.copyStart })); });
    expect(writeText).toHaveBeenCalledExactlyOnceWith(ENGINE_CONNECTION_COPY.command);
  });

  it('after a copy the waiting line shows; on connect it reads “Engine on” and the door closes itself', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => {}) } });
    const onDone = vi.fn();
    render(<EngineDoorBody onDone={onDone} />, { wrapper: TooltipProvider });
    expect(screen.queryByText(COPY.waiting)).toBeNull();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.action.copyStart })); });
    expect(screen.getByText(COPY.waiting)).toBeTruthy();
    publish(connected());
    expect(screen.getByText(COPY.connected)).toBeTruthy();
    expect(screen.queryByText(COPY.waiting)).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce(), { timeout: ENGINE_DOOR_CONNECTED_CLOSE_MS + 1_000 });
  });

  it('stops saying it waits once the engine is up and asks for its link, and says what the engine is only until the first connection', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => {}) } });
    render(<EngineDoorBody />, { wrapper: TooltipProvider });
    expect(screen.getByText(COPY.about)).toBeTruthy();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.action.copyStart })); });
    expect(screen.getByText(COPY.waiting)).toBeTruthy();
    publish({ phase: 'proof-required', worker: null });
    expect(screen.queryByText(COPY.waiting)).toBeNull();
    expect(document.querySelector('[data-engine-door]')?.getAttribute('data-engine-door')).toBe('proof-required');
    publish({ phase: 'absent', worker: null, seen: true });
    expect(screen.queryByText(COPY.about)).toBeNull();
    expect(screen.getByText(COPY.headline.offAgain)).toBeTruthy();
  });

  it('a found engine ends the wait and leaves pairing to the person’s Connect', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => {}) } });
    const { generalImageConnection } = await import('./generalImageConnection');
    render(<EngineDoorBody />, { wrapper: TooltipProvider });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.action.copyStart })); });
    publish({ phase: 'found', worker: null });
    expect(screen.queryByText(COPY.waiting)).toBeNull();
    expect(generalImageConnection.connect).not.toHaveBeenCalled();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.action.connect })); });
    expect(generalImageConnection.connect).toHaveBeenCalledOnce();
  });

  it('on: the details and the quiet links, with Disconnect at the right edge and no off-state advice', async () => {
    const { generalImageConnection } = await import('./generalImageConnection');
    bus.current = connected();
    render(<EngineDoorBody />, { wrapper: TooltipProvider });
    expect(document.querySelector('[data-engine-door]')?.getAttribute('data-engine-door')).toBe('connected');
    expect(screen.getByRole('button', { name: COPY.disconnect })).toBeTruthy();
    // No Done button without a place to close to, so an inline door has no button at all when the engine is on.
    expect(document.querySelector('[data-engine-door-action]')).toBeNull();
    // What Ask does without the engine is off-state advice; a working engine's door does not say it.
    expect(screen.queryByText(COPY.withoutEngine)).toBeNull();
    expect(screen.getByRole('button', { name: COPY.disconnect }).className.split(' ')).toContain('ml-auto');
    fireEvent.click(screen.getByRole('button', { name: COPY.disconnect }));
    expect(generalImageConnection.disconnect).toHaveBeenCalledOnce();
  });

  it('names no element “Enter Address” in any state, and never shows the address field once the engine is on', () => {
    const phases: Connection['phase'][] = ['checking', 'absent', 'origin-refused', 'proof-required', 'wrong-version', 'found', 'connected', 'interrupted', 'capacity'];
    for (const phase of phases) {
      bus.current = { phase, worker: phase === 'connected' ? candidateFixtureStatus : null };
      const view = render(<EngineDoorBody address={<input aria-label="Image Engine address" />} />, { wrapper: TooltipProvider });
      expect(screen.queryByRole('button', { name: /enter address/i })).toBeNull();
      expect(screen.queryByText(/enter address/i)).toBeNull();
      expect(document.querySelector('[data-engine-door-address]') !== null).toBe(phase !== 'connected');
      expect(document.querySelectorAll('[data-engine-door-action], [data-engine-door] a, [data-engine-door] button[class*="bg-ask-action"]').length).toBeLessThanOrEqual(1);
      view.unmount();
    }
  });

  it('a lost pairing offers the caller’s Reconnect as the one button', () => {
    bus.current = { phase: 'found', worker: null };
    const onReconnect = vi.fn();
    render(<EngineDoorBody reconnect={{ reconnecting: false, onReconnect }} />, { wrapper: TooltipProvider });
    fireEvent.click(screen.getByRole('button', { name: COPY.action.reconnect }));
    expect(onReconnect).toHaveBeenCalledOnce();
  });
});

describe('openEngineDoor', () => {
  it('opens the door as a popover inside an automation workspace host, anchored to the control', async () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    act(() => openEngineDoor(anchor));
    const door = await screen.findByRole('dialog', { name: COPY.title });
    expect(door.closest('[data-automation-workspace-host="true"]')).not.toBeNull();
    expect(door.getAttribute('data-automation-workspace-host')).toBe('true');
    expect(screen.getByText(COPY.sentence.offBrowser)).toBeTruthy();
    act(() => closeEngineDoor());
    await waitFor(() => expect(screen.queryByRole('dialog', { name: COPY.title })).toBeNull());
    anchor.remove();
  });

  it('Esc returns focus to the control that opened the door, not the page body', async () => {
    const anchor = document.createElement('button');
    document.body.append(anchor);
    act(() => openEngineDoor(anchor));
    const door = await screen.findByRole('dialog', { name: COPY.title });
    await waitFor(() => expect(door.contains(document.activeElement)).toBe(true));
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: COPY.title })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(anchor));
    anchor.remove();
  });

  it('Esc with the opening control gone puts focus in Ask\'s request box', async () => {
    const anchor = document.createElement('button');
    const composer = document.createElement('textarea');
    composer.setAttribute('data-ask-composer', 'true');
    document.body.append(anchor, composer);
    act(() => openEngineDoor(anchor));
    const door = await screen.findByRole('dialog', { name: COPY.title });
    await waitFor(() => expect(door.contains(document.activeElement)).toBe(true));
    anchor.remove();
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: COPY.title })).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(composer));
    composer.remove();
  });
});

describe('the door as a popover', () => {
  it('shows no Terminal command until the person asks for it, then shows it in place', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => {}) } });
    render(<EngineDoorBody commandOnAsk />, { wrapper: TooltipProvider });
    expect(document.querySelector('[data-engine-command]')).toBeNull();
    expect(screen.getByRole('button', { name: COPY.action.copyStart })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: COPY.action.showCommand }));
    expect(document.querySelector('[data-engine-command]')!.textContent).toBe(engineDoorDisplayedCommand(ENGINE_CONNECTION_COPY.command));
    expect(screen.queryByRole('button', { name: COPY.action.showCommand })).toBeNull();
  });

  it('shows the command at once when the clipboard refuses the copy, since the line then says to type it', async () => {
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText: vi.fn(async () => { throw new Error('denied'); }) } });
    render(<EngineDoorBody commandOnAsk />, { wrapper: TooltipProvider });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: COPY.action.copyStart })); });
    expect(document.querySelector('[data-engine-command]')).not.toBeNull();
  });

  it('openEngineDoor draws the popover without the command until asked', async () => {
    act(() => openEngineDoor(null));
    const door = await screen.findByRole('dialog', { name: COPY.title });
    expect(door.querySelector('[data-engine-command]')).toBeNull();
    expect(door.querySelector('[data-engine-show-command]')).not.toBeNull();
  });
});

describe('the door\'s words', () => {
  it('names “the image engine” in every sentence; the short “Engine …” is only the title and headlines', () => {
    const sentences = [...Object.values(COPY.sentence), COPY.waiting, COPY.withoutEngine];
    for (const sentence of sentences) expect(sentence, sentence).not.toMatch(/(^|[^e] )[Tt]he engine\b|^Without the engine\b/u);
    for (const sentence of sentences.filter(line => /engine/iu.test(line))) expect(sentence.toLowerCase(), sentence).toContain('image engine');
  });
});

describe('engine door on state: one quiet set of controls', () => {
  it('draws Done as a quiet control, not the filled one, while the engine is on', async () => {
    bus.current = connected();
    render(<EngineDoorBody onDone={vi.fn()} />, { wrapper: TooltipProvider });
    const done = document.querySelector('[data-engine-door-action="done"]')!;
    expect(done.className).toBe(`${ASK_CONTROL_CLASS} w-fit`);
  });

  it('opens the spending limits from a quiet link, not a boxed panel', () => {
    const { container } = render(<GeneralImageWorkerCaps pairingAddress="http://127.0.0.1:1" />);
    const details = container.querySelector('details')!;
    for (const token of ['rounded', 'bg-panel', 'p-3']) expect(details.className.split(' ')).not.toContain(token);
    const summary = details.querySelector('summary')!;
    expect(summary.textContent).toBe('Spending limits…');
    expect(summary.textContent).toBe(ENGINE_SPENDING_COPY.limitsLink);
    expect(summary.className.split(' ')).toEqual(expect.arrayContaining(['text-[12px]', 'text-secondary', 'hover:underline']));
  });

  it('lays the two limits side by side, 96 px each, under one line, each with its own helper', () => {
    const { container } = render(<GeneralImageWorkerCaps pairingAddress="http://127.0.0.1:1" />);
    const details = container.querySelector('details')!;
    details.open = true;
    fireEvent(details, new Event('toggle'));
    const form = screen.getByRole('form', { name: ENGINE_SPENDING_COPY.limits });
    expect(form.querySelector('p')?.textContent).toBe('Covers planning, review and image edits.');
    const session = screen.getByLabelText('This session (USD)');
    const daily = screen.getByLabelText('Last 24 hours (USD)');
    for (const input of [session, daily]) expect(input.className.split(' ')).toContain('w-24');
    expect(session.closest('.grid-cols-2')).toBe(daily.closest('.grid-cols-2'));
    expect(document.getElementById(session.getAttribute('aria-describedby')!)?.textContent).toBe('Starts when the engine starts.');
    expect(document.getElementById(daily.getAttribute('aria-describedby')!)?.textContent).toBe('Counts the last 24 hours, not the calendar day.');
    expect(screen.getByRole('button', { name: 'Save' })).toBeTruthy();
  });
});
