// @vitest-environment jsdom
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { EngineConnection } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import type { GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { usePaidImageGenerationPreference } from '@/lib/shell/paidImageGenerationPreference';
import { AskEngineChip } from './AskEngineChip';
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

function mount(connection: EngineConnection, { seen = true, onOpenEngineOptions = vi.fn(), onOpenDoor }: { seen?: boolean; onOpenEngineOptions?: () => void; onOpenDoor?: () => void } = {}) {
  store.set({ ...connection, seen });
  const view = render(<TooltipProvider><header data-ask-header="true"><AskEngineChip onOpenEngineOptions={onOpenEngineOptions} onOpenDoor={onOpenDoor} /></header></TooltipProvider>);
  return { view, onOpenEngineOptions, button: () => document.querySelector<HTMLButtonElement>('[data-ask-engine-chip-button]') };
}

function reduceMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
}

afterEach(() => {
  cleanup();
  usePaidImageGenerationPreference.setState({ choice: null });
  store.setProbing(false);
  vi.unstubAllGlobals();
  for (const fn of Object.values(store.connection)) if (vi.isMockFunction(fn)) fn.mockClear();
});

const glyph = () => document.querySelector('svg[data-ask-engine-chip]')?.getAttribute('data-ask-engine-chip') ?? null;
const noConnectionCalls = () => { for (const [name, fn] of Object.entries(store.connection)) if (vi.isMockFunction(fn)) expect(fn, name).not.toHaveBeenCalled(); };

describe('AskEngineChip', () => {
  it('renders nothing when hidden: a browser that never connected and an engine that is not there', () => {
    const { view, button } = mount({ phase: 'absent', worker: null }, { seen: false });
    expect(button()).toBeNull();
    expect(view.container.querySelector('header')!.childElementCount).toBe(0);
    noConnectionCalls();
  });

  it('renders nothing during a first check, and never starts one itself', () => {
    const { button } = mount({ phase: 'checking', worker: null });
    expect(button()).toBeNull();
    act(() => { store.setProbing(true); });
    expect(button()).toBeNull();
    noConnectionCalls();
  });

  it('is a quiet spark glyph with no words when the engine is on, with images on or off in its tip', () => {
    const off = mount({ phase: 'connected', worker: worker() }).button()!;
    expect(glyph()).toBe('on');
    expect(off.textContent).toBe('');
    expect(off.getAttribute('aria-label')).toBe(askEngineChipTip(ASK_ENGINE_CHIP_COPY.tip.on, 'off'));
    expect(off.querySelectorAll('circle')).toHaveLength(0);
    cleanup();
    const on = mount({ phase: 'connected', worker: worker({ imageService: { provider: 'gemini' } as GeneralImageWorkerStatus['imageService'] }) }).button()!;
    expect(on.getAttribute('aria-label')).toBe('Image Engine on · Paid images on');
    expect(on.querySelector('[data-ask-engine-chip-spark]')?.getAttribute('data-ask-engine-chip-spark')).toBe('images');
  });

  it('says paid images are off once the person turned them off, though the engine has an image service', () => {
    const { button } = mount({ phase: 'connected', worker: worker({ imageService: { provider: 'gemini' } as GeneralImageWorkerStatus['imageService'] }) });
    expect(button()!.getAttribute('aria-label')).toBe('Image Engine on · Paid images on');
    act(() => { usePaidImageGenerationPreference.setState({ choice: false }); });
    expect(button()!.getAttribute('aria-label')).toBe('Image Engine on · Paid images off');
    expect(button()!.querySelector('[data-ask-engine-chip-spark]')?.getAttribute('data-ask-engine-chip-spark')).toBe('model');
  });

  it('names the replay stand-in as "Stand-in engine" in its tip and name, through a check, and a real engine still as "Engine on"', () => {
    const { button } = mount({ phase: 'connected', worker: worker({ workerId: 'replay-engine' }) });
    expect(glyph()).toBe('on');
    expect(button()!.textContent).toBe('');
    expect(button()!.getAttribute('aria-label')).toBe('Stand-in engine');
    act(() => { store.set({ phase: 'checking', worker: null, seen: true }); store.setProbing(true); });
    expect(button()!.getAttribute('aria-label')).toBe('Stand-in engine');
    act(() => { store.set({ phase: 'connected', worker: worker(), seen: true }); store.setProbing(false); });
    expect(button()!.getAttribute('aria-label')).toBe('Image Engine on · Paid images off');
    cleanup();
    const real = mount({ phase: 'connected', worker: worker({ imageService: { provider: 'gemini' } as GeneralImageWorkerStatus['imageService'] }) }).button()!;
    expect(real.getAttribute('aria-label')).toBe('Image Engine on · Paid images on');
    expect(real.getAttribute('aria-label')).not.toContain('Stand-in');
  });

  it('says "Engine working" with travelling dots while the engine works', () => {
    reduceMotion(false);
    const button = mount({ phase: 'connected', worker: worker(), working: true }).button()!;
    expect(glyph()).toBe('working');
    expect(button.textContent).toBe('Engine working');
    expect(button.querySelectorAll('svg circle')).toHaveLength(2);
    expect(button.querySelectorAll('svg animate')).toHaveLength(2);
  });

  it('says "Engine off" with the warn dot once an engine it had is gone', () => {
    const { button } = mount({ phase: 'connected', worker: worker() });
    act(() => { store.set({ phase: 'absent', worker: null, seen: true }); });
    expect(glyph()).toBe('off');
    expect(button()!.textContent).toBe('Engine off');
    expect(button()!.getAttribute('aria-label')).toBe(askEngineChipName('off', ASK_ENGINE_CHIP_COPY.tip.off));
    // The header row keeps the short visible words; the tip and the name give the full product name once.
    expect(button()!.getAttribute('aria-label')).toBe('Image Engine off');
    expect(button()!.querySelector('circle[style*="--warn"]')).not.toBeNull();
  });

  it('says "Engine needs a look" for a problem, even on a browser that never connected', () => {
    for (const connection of [{ phase: 'origin-refused', worker: null }, { phase: 'found', worker: null }, { phase: 'connected', worker: worker({ runtime: 'unavailable' } as Partial<GeneralImageWorkerStatus>) }] as const) {
      const button = mount(connection, { seen: false }).button()!;
      expect(glyph(), connection.phase).toBe('attention');
      expect(button.textContent).toBe('Engine needs a look');
      expect(button.querySelector('circle[style*="--warn"]')).not.toBeNull();
      cleanup();
    }
  });

  it('keeps what it said while a later check runs, instead of blinking out and back', () => {
    const { button } = mount({ phase: 'connected', worker: worker() });
    act(() => { store.set({ phase: 'checking', worker: null, seen: true }); store.setProbing(true); });
    expect(glyph()).toBe('on');
    act(() => { store.set({ phase: 'absent', worker: null, seen: true }); store.setProbing(false); });
    expect(button()!.textContent).toBe('Engine off');
    noConnectionCalls();
  });

  it('opens the engine door on click when given one, today\'s options otherwise, and touches nothing on the connection', () => {
    const onOpenDoor = vi.fn();
    const first = mount({ phase: 'connected', worker: worker() }, { onOpenDoor });
    fireEvent.click(first.button()!);
    expect(onOpenDoor).toHaveBeenCalledOnce();
    expect(first.onOpenEngineOptions).not.toHaveBeenCalled();
    cleanup();
    const second = mount({ phase: 'absent', worker: null });
    fireEvent.click(second.button()!);
    expect(second.onOpenEngineOptions).toHaveBeenCalledOnce();
    noConnectionCalls();
  });

  it('never shows the deleted words', () => {
    const words = [...Object.values(ASK_ENGINE_CHIP_COPY.tip), ...Object.values(ASK_ENGINE_CHIP_COPY.label)].join(' ');
    for (const gone of ['Not checked yet', 'Checking', 'Connecting', 'Model available', 'Using a model', 'On this device']) expect(words).not.toContain(gone);
  });

  it('loops only while working, and renders no animation under reduced motion', () => {
    reduceMotion(false);
    mount({ phase: 'connected', worker: worker(), working: true });
    expect(document.querySelectorAll('svg[data-ask-engine-chip="working"] animate')).toHaveLength(2);
    act(() => { store.set({ phase: 'connected', worker: worker(), working: false }); });
    expect(document.querySelectorAll('svg[data-ask-engine-chip] animate')).toHaveLength(0);
    cleanup();
    reduceMotion(true);
    mount({ phase: 'connected', worker: worker(), working: true });
    const svg = document.querySelector('svg[data-ask-engine-chip]')!;
    expect(svg.querySelectorAll('animate, animateTransform, animateMotion')).toHaveLength(0);
    // The still form keeps the shape that carries the state: the two dots.
    expect(svg.querySelectorAll('circle')).toHaveLength(2);
  });
});
