import { describe, expect, it, vi } from 'vitest';
import type { DesktopEngineState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { createDesktopEngineStart } from './desktopEngineStart';

const host = vi.hoisted(() => ({ engine: null as unknown, focus: null as null | (() => void) }));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ window: { focus: () => host.focus?.() }, background: null, folders: null, engine: host.engine }),
}));

const TOKEN = 'c'.repeat(64);

function fakeEngine(options: { start?: DesktopEngineState | 'throw' | { code: 'not-configured' | 'port-busy' | 'failed' }; status?: DesktopEngineState; pairing?: string | null } = {}) {
  let emit = null as ((status: { state: DesktopEngineState }) => void) | null;
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: options.status ?? 'stopped' } })),
    start: vi.fn(async () => {
      const start = options.start ?? 'starting';
      if (start === 'throw') throw Error('bridge gone');
      if (typeof start === 'object') return { ok: false as const, code: start.code };
      return { ok: true as const, value: { state: start } };
    }),
    stop: vi.fn(async () => ({ ok: true as const, value: { state: 'stopped' as const } })),
    pairing: vi.fn(async () => (options.pairing === null ? { ok: false as const, code: 'unavailable' as const } : { ok: true as const, value: { token: options.pairing ?? TOKEN } })),
    onChanged: vi.fn((listener: (status: { state: DesktopEngineState }) => void) => { emit = listener; return () => { emit = null; }; }),
  } satisfies PlatformEngineSection;
  return { engine, emit: (state: DesktopEngineState) => emit?.({ state }) };
}

function setup(fake: ReturnType<typeof fakeEngine>, accept = true) {
  const offered: string[] = [];
  const store = createDesktopEngineStart({ engine: () => fake.engine, offer: token => { offered.push(token); return accept; } });
  const unsubscribe = store.subscribe(() => undefined);
  return { store, offered, unsubscribe };
}

const click = { type: 'click' } as const;
const flush = () => new Promise(resolve => setTimeout(resolve, 0));

describe('desktopEngineStart', () => {
  it('reads the status and follows change events without starting anything', async () => {
    const fake = fakeEngine({ status: 'stopped' });
    const { store, offered } = setup(fake);
    await flush();
    expect(store.get().state).toBe('stopped');
    fake.emit('running');
    await flush();
    // A running engine reported by an event alone pairs nothing: only a click asks for pairing.
    expect(store.get()).toEqual({ state: 'running', pending: false, pairingFailed: false });
    expect(fake.engine.start).not.toHaveBeenCalled();
    expect(fake.engine.pairing).not.toHaveBeenCalled();
    expect(offered).toEqual([]);
  });

  it('a click starts the engine, then pairs once it runs, stores the offer and rechecks', async () => {
    const fake = fakeEngine();
    const { store, offered } = setup(fake);
    const paired = vi.fn();
    await store.start(click, paired);
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ state: 'starting', pending: true });
    expect(fake.engine.pairing).not.toHaveBeenCalled();
    fake.emit('running');
    await flush();
    expect(fake.engine.pairing).toHaveBeenCalledTimes(1);
    expect(offered).toEqual([TOKEN]);
    expect(paired).toHaveBeenCalledTimes(1);
    expect(store.get()).toEqual({ state: 'running', pending: false, pairingFailed: false });
    // The token is never kept in the view.
    expect(JSON.stringify(store.get())).not.toContain(TOKEN);
  });

  it('a click on an engine that already runs pairs at once', async () => {
    const fake = fakeEngine({ start: 'running', status: 'running' });
    const { store, offered } = setup(fake);
    const paired = vi.fn();
    await store.start(click, paired);
    await flush();
    expect(offered).toEqual([TOKEN]);
    expect(paired).toHaveBeenCalledTimes(1);
  });

  it('never starts without a click', async () => {
    const fake = fakeEngine();
    const { store } = setup(fake);
    await store.start({ type: 'focus' }, vi.fn());
    await store.start({ type: 'keydown' }, vi.fn());
    await store.start(undefined as unknown as { type: string }, vi.fn());
    expect(fake.engine.start).not.toHaveBeenCalled();
    expect(store.get().pending).toBe(false);
  });

  it.each([
    ['not-configured', { code: 'not-configured' } as const, 'not-configured'],
    ['port-busy', { code: 'port-busy' } as const, 'port-busy'],
    ['an error reply', { code: 'failed' } as const, 'failed'],
    ['a thrown bridge', 'throw' as const, 'failed'],
    ['a not-configured reply', 'not-configured' as const, 'not-configured'],
    ['a port-busy reply', 'port-busy' as const, 'port-busy'],
    ['a failed reply', 'failed' as const, 'failed'],
  ])('reports %s and stops waiting', async (_name, start, state) => {
    const fake = fakeEngine({ start });
    const { store, offered } = setup(fake);
    const paired = vi.fn();
    await store.start(click, paired);
    await flush();
    expect(store.get()).toMatchObject({ state, pending: false });
    expect(fake.engine.pairing).not.toHaveBeenCalled();
    expect(fake.engine.stop).not.toHaveBeenCalled();
    expect(offered).toEqual([]);
    expect(paired).not.toHaveBeenCalled();
  });

  it('a start that fails after starting stops waiting', async () => {
    const fake = fakeEngine();
    const { store } = setup(fake);
    const paired = vi.fn();
    await store.start(click, paired);
    fake.emit('failed');
    await flush();
    expect(store.get()).toMatchObject({ state: 'failed', pending: false });
    fake.emit('running');
    await flush();
    expect(fake.engine.pairing).not.toHaveBeenCalled();
    expect(paired).not.toHaveBeenCalled();
  });

  it('says so when the pairing is unavailable or refused by the offer store', async () => {
    for (const [pairing, accept] of [[null, true], [TOKEN, false]] as const) {
      const fake = fakeEngine({ start: 'running', pairing });
      const { store } = setup(fake, accept);
      const paired = vi.fn();
      await store.start(click, paired);
      await flush();
      expect(store.get()).toMatchObject({ pending: false, pairingFailed: true });
      expect(paired).not.toHaveBeenCalled();
    }
  });

  it('does nothing without an engine section', async () => {
    const store = createDesktopEngineStart({ engine: () => null, offer: () => true });
    store.subscribe(() => undefined);
    await store.start(click, vi.fn());
    expect(store.get()).toEqual({ state: null, pending: false, pairingFailed: false });
  });

  it('the editor-wide store writes the same tab storage as an engine link', async () => {
    const { ENGINE_OFFER_STORAGE_KEY } = await import('@/lib/shell/engineOffer');
    const { generalImageSessionSetup } = await import('./generalImageSessionSetup');
    const { desktopEngineStart } = await import('./desktopEngineStart');
    const fake = fakeEngine({ start: 'running' });
    const storage = new Map<string, string>();
    vi.stubGlobal('sessionStorage', { getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => { storage.set(key, value); }, removeItem: (key: string) => { storage.delete(key); } });
    host.engine = fake.engine;
    try {
      const unsubscribe = desktopEngineStart.subscribe(() => undefined);
      await desktopEngineStart.start(click, () => undefined);
      await flush();
      unsubscribe();
      expect(generalImageSessionSetup.getOffer()).toBe(TOKEN);
      expect(storage.get(ENGINE_OFFER_STORAGE_KEY)).toBe(TOKEN);
    } finally {
      host.engine = null;
      generalImageSessionSetup.clear();
      vi.unstubAllGlobals();
    }
  });
});
