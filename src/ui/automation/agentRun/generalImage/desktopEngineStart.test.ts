import { describe, expect, it, vi } from 'vitest';
import type { DesktopEngineState } from '@/lib/platform/host/desktopBridgeContract';
import type { PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { DESKTOP_ENGINE_STOP_TIMEOUT_MS, createDesktopEngineStart } from './desktopEngineStart';

const host = vi.hoisted(() => ({ engine: null as unknown, focus: null as null | (() => void) }));
vi.mock('@/lib/platform/host/platformHost', () => ({
  getPlatformHost: () => ({ window: { focus: () => host.focus?.() }, background: null, folders: null, engine: host.engine }),
}));

const TOKEN = 'c'.repeat(64);

type StopReply = DesktopEngineState | 'throw' | 'never' | { code: 'failed' };

function fakeEngine(options: { start?: DesktopEngineState | 'throw' | { code: 'not-configured' | 'port-busy' | 'failed' }; status?: DesktopEngineState; pairing?: string | null; stop?: StopReply } = {}) {
  let emit = null as ((status: { state: DesktopEngineState }) => void) | null;
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: options.status ?? 'stopped' } })),
    start: vi.fn(async () => {
      const start = options.start ?? 'starting';
      if (start === 'throw') throw Error('bridge gone');
      if (typeof start === 'object') return { ok: false as const, code: start.code };
      return { ok: true as const, value: { state: start } };
    }),
    stop: vi.fn(async () => {
      const stop = options.stop ?? 'stopped';
      if (stop === 'throw') throw Error('bridge gone');
      if (stop === 'never') return new Promise<never>(() => undefined);
      if (typeof stop === 'object') return { ok: false as const, code: stop.code };
      return { ok: true as const, value: { state: stop } };
    }),
    pairing: vi.fn(async () => (options.pairing === null ? { ok: false as const, code: 'unavailable' as const } : { ok: true as const, value: { token: options.pairing ?? TOKEN } })),
    // A shell without engine setup: the store keeps `setup` null.
    setup: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
    configure: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
    startSandbox: vi.fn(async () => ({ ok: false as const, code: 'unavailable' as const })),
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
  it('reads the engine setup on subscribe and on each state change, and never configures anything', async () => {
    const fake = fakeEngine({ status: 'stopped' });
    const value = {
      runtime: 'bundled', sandbox: 'stopped', nativeModels: 'not-configured',
      planner: { chosen: null, choices: ['claude-cli'] }, keyUse: { openai: false, gemini: false },
    } as const;
    const engine = fake.engine;
    engine.setup.mockImplementation(async () => ({ ok: true as const, value }) as never);
    const { store } = setup(fake);
    await flush();
    expect(store.get().setup).toEqual(value);
    expect(engine.setup).toHaveBeenCalledTimes(1);
    fake.emit('failed');
    await flush();
    expect(engine.setup).toHaveBeenCalledTimes(2);
    await store.refreshSetup();
    expect(engine.setup).toHaveBeenCalledTimes(3);
    expect(engine.configure).not.toHaveBeenCalled();
    expect(engine.startSandbox).not.toHaveBeenCalled();
  });

  it('reads the status and follows change events without starting anything', async () => {
    const fake = fakeEngine({ status: 'stopped' });
    const { store, offered } = setup(fake);
    await flush();
    expect(store.get().state).toBe('stopped');
    fake.emit('running');
    await flush();
    // A running engine reported by an event alone pairs nothing: only a click asks for pairing.
    expect(store.get()).toEqual({ state: 'running', pending: false, pairingFailed: false, stopping: false, stopFailed: false, setup: null });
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
    expect(store.get()).toEqual({ state: 'running', pending: false, pairingFailed: false, stopping: false, stopFailed: false, setup: null });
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

  it('closing the only door during start lets the start settle so Start works again', async () => {
    const fake = fakeEngine({ status: 'stopped', start: 'starting' });
    const { store, offered, unsubscribe } = setup(fake);
    const firstPaired = vi.fn();
    await store.start(click, firstPaired);
    expect(store.get()).toMatchObject({ state: 'starting', pending: true });

    // Close the last door while the engine is still starting: listener stays attached until settled.
    unsubscribe();
    fake.emit('failed');
    await flush();
    expect(store.get()).toMatchObject({ state: 'failed', pending: false });
    expect(firstPaired).not.toHaveBeenCalled();

    // Once settled with no subscribers, the change listener is detached until a door reopens.
    fake.emit('running');
    await flush();
    expect(store.get().state).toBe('failed');

    // Reopen the door and click Start again: it is not stuck in pending and pairs normally.
    fake.engine.status.mockResolvedValueOnce({ ok: true, value: { state: 'failed' } });
    const reopenUnsubscribe = store.subscribe(() => undefined);
    await flush();
    const secondPaired = vi.fn();
    await store.start(click, secondPaired);
    expect(fake.engine.start).toHaveBeenCalledTimes(2);
    expect(store.get()).toMatchObject({ state: 'starting', pending: true });
    fake.emit('running');
    await flush();
    expect(offered).toEqual([TOKEN]);
    expect(secondPaired).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ state: 'running', pending: false, pairingFailed: false });
    reopenUnsubscribe();
  });

  it('closing the only door during start finishes pairing when running arrives, then detaches and allows a later Start', async () => {
    const fake = fakeEngine({ status: 'stopped', start: 'starting' });
    const { store, offered, unsubscribe } = setup(fake);
    const firstPaired = vi.fn();
    await store.start(click, firstPaired);
    unsubscribe();

    fake.emit('running');
    await flush();
    expect(offered).toEqual([TOKEN]);
    expect(firstPaired).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ state: 'running', pending: false, pairingFailed: false });

    // Detached after settling with no subscribers.
    fake.emit('stopped');
    await flush();
    expect(store.get().state).toBe('running');

    // A later Start works without getting stuck in pending.
    fake.engine.status.mockResolvedValueOnce({ ok: true, value: { state: 'stopped' } });
    const reopenUnsubscribe = store.subscribe(() => undefined);
    await flush();
    const secondPaired = vi.fn();
    await store.start(click, secondPaired);
    expect(fake.engine.start).toHaveBeenCalledTimes(2);
    fake.emit('running');
    await flush();
    expect(secondPaired).toHaveBeenCalledTimes(1);
    reopenUnsubscribe();
  });

  it('reopening a door settles pending from status when a change event was missed', async () => {
    const fake = fakeEngine({ status: 'stopped', start: 'starting' });
    const { store, unsubscribe } = setup(fake);
    await store.start(click, vi.fn());
    unsubscribe();

    // Status now reports stopped without an onChanged event having arrived; resubscribing settles pending.
    fake.engine.status.mockResolvedValueOnce({ ok: true, value: { state: 'stopped' } });
    const reopenUnsubscribe = store.subscribe(() => undefined);
    await flush();
    expect(store.get()).toMatchObject({ state: 'stopped', pending: false });
    await store.start(click, vi.fn());
    expect(fake.engine.start).toHaveBeenCalledTimes(2);
    fake.emit('failed');
    await flush();
    reopenUnsubscribe();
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
    expect(store.get()).toEqual({ state: null, pending: false, pairingFailed: false, stopping: false, stopFailed: false, setup: null });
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

describe('desktopEngineStart restart', () => {
  it('never stops or starts without a click', async () => {
    const fake = fakeEngine({ status: 'running' });
    const { store } = setup(fake);
    await flush();
    await store.restart({ type: 'focus' }, vi.fn());
    await store.restart({ type: 'keydown' }, vi.fn());
    await store.restart({ type: 'pointerdown' }, vi.fn());
    await store.restart(undefined as unknown as { type: string }, vi.fn());
    fake.emit('stopped');
    await flush();
    expect(fake.engine.stop).not.toHaveBeenCalled();
    expect(fake.engine.start).not.toHaveBeenCalled();
    expect(store.get()).toMatchObject({ stopping: false, pending: false });
  });

  it('a click stops, waits for stopped, then starts, pairs and rechecks', async () => {
    const fake = fakeEngine({ status: 'running', stop: 'draining' });
    const { store, offered } = setup(fake);
    await flush();
    const paired = vi.fn();
    const restarting = store.restart(click, paired);
    await flush();
    expect(fake.engine.stop).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ state: 'draining', stopping: true });
    expect(fake.engine.start).not.toHaveBeenCalled();
    fake.emit('running');
    await flush();
    expect(fake.engine.start).not.toHaveBeenCalled();
    fake.emit('stopped');
    await restarting;
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ state: 'starting', pending: true, stopping: false });
    fake.emit('running');
    await flush();
    expect(fake.engine.pairing).toHaveBeenCalledTimes(1);
    expect(offered).toEqual([TOKEN]);
    expect(paired).toHaveBeenCalledTimes(1);
    expect(store.get()).toEqual({ state: 'running', pending: false, pairingFailed: false, stopping: false, stopFailed: false, setup: null });
    expect(JSON.stringify(store.get())).not.toContain(TOKEN);
  });

  it('starts at once when the stop reply already says stopped', async () => {
    const fake = fakeEngine({ status: 'running', stop: 'stopped', start: 'running' });
    const { store, offered } = setup(fake);
    const paired = vi.fn();
    await store.restart(click, paired);
    await flush();
    expect(fake.engine.stop).toHaveBeenCalledTimes(1);
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(offered).toEqual([TOKEN]);
    expect(paired).toHaveBeenCalledTimes(1);
  });

  it('a double click stops once and starts once', async () => {
    const fake = fakeEngine({ status: 'running', stop: 'draining' });
    const { store } = setup(fake);
    const first = store.restart(click, vi.fn());
    const second = store.restart(click, vi.fn());
    await flush();
    await store.restart(click, vi.fn());
    fake.emit('stopped');
    await Promise.all([first, second]);
    await store.restart(click, vi.fn());
    expect(fake.engine.stop).toHaveBeenCalledTimes(1);
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
  });

  it('start is refused while a restart is stopping', async () => {
    const fake = fakeEngine({ status: 'running', stop: 'draining' });
    const { store } = setup(fake);
    const restarting = store.restart(click, vi.fn());
    await flush();
    await store.start(click, vi.fn());
    expect(fake.engine.start).not.toHaveBeenCalled();
    fake.emit('stopped');
    await restarting;
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
  });

  it(`gives up after ${DESKTOP_ENGINE_STOP_TIMEOUT_MS / 1000} seconds without a stopped state and never starts`, async () => {
    vi.useFakeTimers();
    try {
      const fake = fakeEngine({ status: 'running', stop: 'never' });
      const { store } = setup(fake);
      const restarting = store.restart(click, vi.fn());
      await vi.advanceTimersByTimeAsync(DESKTOP_ENGINE_STOP_TIMEOUT_MS - 1);
      expect(store.get()).toMatchObject({ stopping: true, stopFailed: false });
      await vi.advanceTimersByTimeAsync(1);
      await restarting;
      expect(store.get()).toMatchObject({ stopping: false, stopFailed: true, pending: false });
      fake.emit('stopped');
      await vi.advanceTimersByTimeAsync(0);
      expect(fake.engine.start).not.toHaveBeenCalled();
      // The button works again: a second click stops again.
      void store.restart(click, vi.fn());
      expect(fake.engine.stop).toHaveBeenCalledTimes(2);
      expect(store.get()).toMatchObject({ stopping: true, stopFailed: false });
    } finally { vi.useRealTimers(); }
  });

  it.each([
    ['an error reply', { code: 'failed' } as const],
    ['a thrown bridge', 'throw' as const],
  ])('reports %s from stop and never starts', async (_name, stop) => {
    const fake = fakeEngine({ status: 'running', stop });
    const { store } = setup(fake);
    await store.restart(click, vi.fn());
    expect(store.get()).toMatchObject({ stopping: false, stopFailed: true, pending: false });
    expect(fake.engine.start).not.toHaveBeenCalled();
  });

  it('a start that fails after the stop leaves a plain message', async () => {
    const fake = fakeEngine({ status: 'running', stop: 'stopped', start: { code: 'failed' } });
    const { store } = setup(fake);
    await store.restart(click, vi.fn());
    expect(store.get()).toMatchObject({ state: 'failed', pending: false, stopping: false, stopFailed: false, setup: null });
  });

  it('closing the only door during restart keeps listening until stopped, started and settled', async () => {
    const fake = fakeEngine({ status: 'running', stop: 'draining', start: 'starting' });
    const { store, offered, unsubscribe } = setup(fake);
    await flush();
    const paired = vi.fn();
    const restarting = store.restart(click, paired);
    await flush();
    expect(store.get()).toMatchObject({ state: 'draining', stopping: true });

    unsubscribe();
    fake.emit('stopped');
    await restarting;
    expect(fake.engine.start).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ state: 'starting', pending: true, stopping: false });

    fake.emit('running');
    await flush();
    expect(offered).toEqual([TOKEN]);
    expect(paired).toHaveBeenCalledTimes(1);
    expect(store.get()).toMatchObject({ state: 'running', pending: false, stopping: false });
  });
});
