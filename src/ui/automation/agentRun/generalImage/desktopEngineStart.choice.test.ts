import { describe, expect, it, vi } from 'vitest';
import type { PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { createDesktopEngineStart, restartEngineForChoice } from './desktopEngineStart';

const CLICK = { type: 'click' };

function fake(options: { phase?: string; working?: boolean; pairs?: boolean; hold?: 'held' | 'busy' | 'unknown'; run?: 'none' | 'open' | 'unreadable' } = {}) {
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: 'running' as const } })),
    stop: vi.fn(async () => ({ ok: true as const, value: { state: 'stopped' as const } })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: 'running' as const } })),
    pairing: vi.fn(async () => ({ ok: true as const, value: { token: 'synthetic' } })),
    onChanged: vi.fn(() => () => undefined),
  };
  const store = createDesktopEngineStart({ engine: () => engine as unknown as PlatformEngineSection, offer: () => options.pairs ?? true });
  const discover = vi.fn(async () => undefined);
  const holdForRestart = vi.fn(async () => options.hold ?? 'held' as const);
  const background = { status: vi.fn(async () => (options.run === 'unreadable' ? { ok: false as const, code: 'unavailable' as const } : { ok: true as const, value: { held: options.run === 'open' } })) };
  const connection = { holdForRestart, get: () => ({ phase: options.phase ?? 'connected', worker: null, working: options.working }) as never, discover };
  return { engine, discover, holdForRestart, run: (click = CLICK) => restartEngineForChoice(click, store, connection, background as never) };
}

describe('restartEngineForChoice', () => {
  it('restarts an idle connected engine once and connects this window again', async () => {
    const f = fake({ working: false });
    expect(await f.run()).toBe('restarted');
    expect(f.engine.stop).toHaveBeenCalledTimes(1);
    expect(f.engine.start).toHaveBeenCalledTimes(1);
    expect(f.discover).toHaveBeenCalledTimes(1);
  });

  it('[R1-3 R1-5 R1-6] never stops an engine that has work open, whatever this page’s own flag says', async () => {
    for (const [hold, outcome] of [['busy', 'busy'], ['unknown', 'next-start']] as const) {
      const f = fake({ working: false, hold });
      expect(await f.run()).toBe(outcome);
      expect(f.holdForRestart).toHaveBeenCalledTimes(1);
      expect(f.engine.stop).not.toHaveBeenCalled();
    }
  });

  it('[R2-b] a Method run in any window is open work, however long ago it last asked the engine', async () => {
    for (const [run, outcome] of [['open', 'busy'], ['unreadable', 'next-start']] as const) {
      const f = fake({ working: false, run });
      expect(await f.run()).toBe(outcome);
      // The engine is not asked, so the run's own next request is not refused.
      expect(f.holdForRestart).not.toHaveBeenCalled();
      expect(f.engine.stop).not.toHaveBeenCalled();
    }
  });

  it('never stops the engine while a task runs, or when a lost connection could hide one', async () => {
    const busy = fake({ working: true });
    expect(await busy.run()).toBe('busy');
    const lost = fake({ phase: 'interrupted', working: false });
    expect(await lost.run()).toBe('next-start');
    const scripted = fake({ working: false });
    expect(await scripted.run({ type: 'message' })).toBe('next-start');
    for (const f of [busy, lost, scripted]) expect(f.engine.stop).not.toHaveBeenCalled();
  });

  it('says so when the engine came back without this window', async () => {
    expect(await fake({ pairs: false }).run()).toBe('failed');
  });
});
