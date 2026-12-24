import { describe, expect, it, vi } from 'vitest';
import type { PlatformEngineSection } from '@/lib/platform/host/platformHost';
import { createDesktopEngineStart, restartEngineForChoice } from './desktopEngineStart';

const CLICK = { type: 'click' };

function fake(options: { phase?: string; working?: boolean; pairs?: boolean } = {}) {
  const engine = {
    status: vi.fn(async () => ({ ok: true as const, value: { state: 'running' as const } })),
    stop: vi.fn(async () => ({ ok: true as const, value: { state: 'stopped' as const } })),
    start: vi.fn(async () => ({ ok: true as const, value: { state: 'running' as const } })),
    pairing: vi.fn(async () => ({ ok: true as const, value: { token: 'synthetic' } })),
    onChanged: vi.fn(() => () => undefined),
  };
  const store = createDesktopEngineStart({ engine: () => engine as unknown as PlatformEngineSection, offer: () => options.pairs ?? true });
  const discover = vi.fn(async () => undefined);
  const connection = { get: () => ({ phase: options.phase ?? 'connected', worker: null, working: options.working }) as never, discover };
  return { engine, discover, run: (click = CLICK) => restartEngineForChoice(click, store, connection) };
}

describe('restartEngineForChoice', () => {
  it('restarts an idle connected engine once and connects this window again', async () => {
    const f = fake({ working: false });
    expect(await f.run()).toBe('restarted');
    expect(f.engine.stop).toHaveBeenCalledTimes(1);
    expect(f.engine.start).toHaveBeenCalledTimes(1);
    expect(f.discover).toHaveBeenCalledTimes(1);
  });

  it('never stops the engine while a task runs, or when a lost connection could hide one', async () => {
    const busy = fake({ working: true });
    expect(await busy.run()).toBe('task-running');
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
