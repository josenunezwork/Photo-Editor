// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { ENGINE_CONNECTION_STATES, type EngineConnectionState } from '@/ui/automation/agentRun/generalImage/generalImageConnectionCopy';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { ASK_ENGINE_CHIP_CHECK_MIN_MS, AskEngineChip } from './AskEngineChip';
import { ASK_ENGINE_CHIP_KINDS, askEngineChipKind, type AskEngineChipKind } from './askEngineChipKind';
import { ASK_ENGINE_CHIP_COPY, askEngineChipName, askEngineChipTip } from './askEngineChipCopy';

const store = vi.hoisted(() => {
  let current: unknown = { phase: 'absent', worker: null };
  let probing = false;
  const listeners = new Set<() => void>();
  return {
    set(value: unknown) { current = value; for (const listener of listeners) listener(); },
    setProbing(value: boolean) { probing = value; for (const listener of listeners) listener(); },
    connection: {
      get: () => current,
      probing: () => probing,
      subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
      discover: vi.fn(async () => undefined), connect: vi.fn(async () => undefined), reconnect: vi.fn(async () => undefined),
      disconnect: vi.fn(async () => undefined), paired: vi.fn(), transportFailed: vi.fn(), setWorking: vi.fn(),
    },
  };
});
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: store.connection }));

function worker(overrides: Partial<GeneralImageWorkerStatus> = {}): GeneralImageWorkerStatus {
  return { workerId: 'worker', runtime: 'ready', providerReady: true, imageService: null, ...overrides } as GeneralImageWorkerStatus;
}

function mount(connection: EngineConnection, onOpenEngineOptions = vi.fn()) {
  store.set(connection);
  render(<TooltipProvider><header data-ask-header="true"><AskEngineChip onOpenEngineOptions={onOpenEngineOptions} /></header></TooltipProvider>);
  return { onOpenEngineOptions, button: document.querySelector<HTMLButtonElement>('[data-ask-engine-chip-button]')! };
}

function reduceMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
}

afterEach(() => {
  cleanup();
  store.setProbing(false);
  vi.unstubAllGlobals();
  for (const fn of Object.values(store.connection)) if (vi.isMockFunction(fn)) fn.mockClear();
});

describe('askEngineChipKind', () => {
  it('folds every engine state, and a running check, into one of seven kinds', () => {
    const expected: Readonly<Record<EngineConnectionState, AskEngineChipKind>> = {
      absent: 'device',
      checking: 'unchecked', found: 'linking', 'proof-required': 'linking',
      connected: 'ready', replay: 'ready',
      working: 'working',
      'origin-refused': 'attention', 'model-missing': 'attention', 'provider-limited': 'attention',
      'runtime-unavailable': 'attention', interrupted: 'attention', capacity: 'attention',
    };
    const states = Object.keys(ENGINE_CONNECTION_STATES) as EngineConnectionState[];
    expect(states).toHaveLength(13);
    for (const state of states) expect(askEngineChipKind(state), state).toBe(expected[state]);
    expect(askEngineChipKind('checking', true)).toBe('checking');
    for (const state of states) if (state !== 'checking') expect(askEngineChipKind(state, true), state).toBe(expected[state]);
    expect(new Set([...states.map(state => askEngineChipKind(state)), askEngineChipKind('checking', true)])).toEqual(new Set(ASK_ENGINE_CHIP_KINDS));
  });

  it('never says "On this device" for any state where an engine is connected', () => {
    const connected: readonly EngineConnectionState[] = ['connected', 'replay', 'working', 'model-missing', 'provider-limited', 'runtime-unavailable'];
    for (const state of connected) expect(ASK_ENGINE_CHIP_COPY.label[askEngineChipKind(state)], state).not.toBe(ASK_ENGINE_CHIP_COPY.label.device);
    expect(new Set(Object.values(ASK_ENGINE_CHIP_COPY.label)).size).toBe(ASK_ENGINE_CHIP_KINDS.length);
  });
});

describe('AskEngineChip', () => {
  it('shows the closed frame and "On this device" with the engine off', () => {
    const { button } = mount({ phase: 'absent', worker: null });
    const svg = button.querySelector('svg[data-ask-engine-chip]')!;
    expect(svg.getAttribute('data-ask-engine-chip')).toBe('device');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelector('rect')).not.toBeNull();
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.device);
    expect(button.getAttribute('aria-label')).toBe(askEngineChipName('device', ENGINE_CONNECTION_STATES.absent.label));
  });

  it('becomes the open frame with its corner spark when the engine connects, without opening anything', () => {
    const { button, onOpenEngineOptions } = mount({ phase: 'absent', worker: null });
    act(() => { store.set({ phase: 'connected', worker: worker() }); });
    const svg = button.querySelector('svg[data-ask-engine-chip]')!;
    expect(svg.getAttribute('data-ask-engine-chip')).toBe('ready');
    expect(svg.querySelector('rect')).toBeNull();
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.ready);
    expect(onOpenEngineOptions).not.toHaveBeenCalled();
  });

  it('uses the state\'s existing label for its tip, with images on or off once connected', () => {
    expect(askEngineChipTip('Engine Ready', 'on')).toBe(`Engine Ready · ${ASK_ENGINE_CHIP_COPY.imagesOn}`);
    expect(askEngineChipTip('Engine Off', null)).toBe('Engine Off');
    const off = mount({ phase: 'connected', worker: worker() }).button;
    expect(off.getAttribute('aria-label')).toBe(askEngineChipName('ready', askEngineChipTip(ENGINE_CONNECTION_STATES.connected.label, 'off')));
    cleanup();
    const on = mount({ phase: 'connected', worker: worker({ imageService: { provider: 'gemini' } as GeneralImageWorkerStatus['imageService'] }) }).button;
    expect(on.getAttribute('aria-label')).toBe(askEngineChipName('ready', askEngineChipTip(ENGINE_CONNECTION_STATES.connected.label, 'on')));
    expect(on.querySelector('[data-ask-engine-chip-spark]')?.getAttribute('data-ask-engine-chip-spark')).toBe('images');
    cleanup();
    const refused = mount({ phase: 'origin-refused', worker: null }).button;
    expect(refused.getAttribute('aria-label')).toBe(askEngineChipName('attention', ENGINE_CONNECTION_STATES['origin-refused'].label));
    expect(refused.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.attention);
  });

  it('opens the engine options on click and touches nothing on the engine connection', () => {
    const { button, onOpenEngineOptions } = mount({ phase: 'connected', worker: worker() });
    fireEvent.click(button);
    expect(onOpenEngineOptions).toHaveBeenCalledOnce();
    for (const [name, fn] of Object.entries(store.connection)) if (vi.isMockFunction(fn)) expect(fn, name).not.toHaveBeenCalled();
  });

  it('never checks the engine by itself: it says "Not checked yet", still, until a check has run', () => {
    reduceMotion(false);
    const { button } = mount({ phase: 'checking', worker: null });
    for (const [name, fn] of Object.entries(store.connection)) if (vi.isMockFunction(fn)) expect(fn, name).not.toHaveBeenCalled();
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.unchecked);
    expect(button.getAttribute('aria-label')).toBe(askEngineChipName('unchecked', ASK_ENGINE_CHIP_COPY.uncheckedTip));
    const svg = button.querySelector('svg[data-ask-engine-chip]')!;
    expect(svg.getAttribute('data-ask-engine-chip')).toBe('unchecked');
    expect(svg.querySelectorAll('animate')).toHaveLength(0);
    // A check another part of Ask ran is shown as it lands.
    act(() => { store.set({ phase: 'absent', worker: null }); });
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.device);
  });

  it('runs the existing check when clicked while nothing is known, and opens the engine options', () => {
    const { button, onOpenEngineOptions } = mount({ phase: 'checking', worker: null });
    fireEvent.click(button);
    expect(store.connection.discover).toHaveBeenCalledOnce();
    expect(onOpenEngineOptions).toHaveBeenCalledOnce();
    for (const [name, fn] of Object.entries(store.connection)) if (name !== 'discover' && vi.isMockFunction(fn)) expect(fn, name).not.toHaveBeenCalled();
  });

  it('says "Checking…" with the linking look while its own check runs, then shows what the check found', async () => {
    reduceMotion(false);
    let finish = () => {};
    store.connection.discover.mockImplementationOnce(() => new Promise<undefined>(resolve => { finish = () => resolve(undefined); }));
    const { button } = mount({ phase: 'checking', worker: null });
    fireEvent.click(button);
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.checking);
    expect(button.getAttribute('aria-label')).toBe(askEngineChipName('checking', ENGINE_CONNECTION_STATES.checking.label));
    const svg = button.querySelector('svg[data-ask-engine-chip]')!;
    expect(svg.getAttribute('data-ask-engine-chip')).toBe('checking');
    expect(svg.querySelector('path[stroke-dasharray] animate')).not.toBeNull();
    // The answer is in, and the checking look still holds for its minimum time so the press visibly did something.
    await act(async () => { store.set({ phase: 'absent', worker: null }); finish(); await Promise.resolve(); });
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.checking);
    expect(button.getAttribute('aria-label')).toBe(ENGINE_CONNECTION_STATES.checking.label);
    await act(async () => { await new Promise(resolve => setTimeout(resolve, ASK_ENGINE_CHIP_CHECK_MIN_MS + 30)); });
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.device);
  });

  it('says "Checking…" for a check in flight that it did not start, and "Not checked yet" only when nothing has looked', () => {
    reduceMotion(false);
    const { button } = mount({ phase: 'checking', worker: null });
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.unchecked);
    // Another surface (the engine options, a send) starts the shared check.
    act(() => { store.setProbing(true); });
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.checking);
    expect(button.querySelector('svg[data-ask-engine-chip]')!.getAttribute('data-ask-engine-chip')).toBe('checking');
    expect(store.connection.discover).not.toHaveBeenCalled();
    act(() => { store.set({ phase: 'absent', worker: null }); store.setProbing(false); });
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.device);
  });

  it('says "Checking…" when the engine goes back to checking after it was seen (Disconnect checks at once)', () => {
    const { button } = mount({ phase: 'connected', worker: worker() });
    act(() => { store.set({ phase: 'checking', worker: null }); });
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.checking);
    for (const [name, fn] of Object.entries(store.connection)) if (vi.isMockFunction(fn)) expect(fn, name).not.toHaveBeenCalled();
  });

  it('makes no device claim while a connected engine reports a problem', () => {
    const { button } = mount({ phase: 'connected', worker: worker({ runtime: 'unavailable' } as Partial<GeneralImageWorkerStatus>) });
    expect(button.textContent).toBe(ASK_ENGINE_CHIP_COPY.label.attention);
    expect(button.textContent).not.toBe(ASK_ENGINE_CHIP_COPY.label.device);
  });

  it('loops only while linking or working, and renders no animation under reduced motion', () => {
    reduceMotion(false);
    mount({ phase: 'connected', worker: worker(), working: true });
    expect(document.querySelectorAll('svg[data-ask-engine-chip="working"] animate')).toHaveLength(2);
    act(() => { store.set({ phase: 'connected', worker: worker(), working: false }); });
    expect(document.querySelectorAll('svg[data-ask-engine-chip] animate')).toHaveLength(0);
    act(() => { store.set({ phase: 'found', worker: null }); });
    expect(document.querySelectorAll('svg[data-ask-engine-chip="linking"] animate')).toHaveLength(1);
    cleanup();

    reduceMotion(true);
    for (const connection of [{ phase: 'connected', worker: worker(), working: true }, { phase: 'found', worker: null }] as const) {
      mount(connection);
      const svg = document.querySelector('svg[data-ask-engine-chip]')!;
      expect(svg.querySelectorAll('animate, animateTransform, animateMotion')).toHaveLength(0);
      // The still form keeps the shape that carries the state: the dashed frame, the two dots.
      if (connection.phase === 'found') expect(svg.querySelector('path[stroke-dasharray]')).not.toBeNull();
      else expect(svg.querySelectorAll('circle')).toHaveLength(2);
      cleanup();
    }
  });
});
