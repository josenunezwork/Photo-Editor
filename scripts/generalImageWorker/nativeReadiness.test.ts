import { describe, expect, it, vi } from 'vitest';
import { NativeReadiness } from './nativeReadiness';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

describe('worker-owned native initialization', () => {
  it('deduplicates startup and serializes both models under native permits', async () => {
    const first = deferred(); const events: string[] = [];
    const runners = [
      { warmup: vi.fn(async () => { events.push('first'); await first.promise; }), close: vi.fn(async () => undefined) },
      { warmup: vi.fn(async () => { events.push('second'); }), close: vi.fn(async () => undefined) },
    ];
    let held = false;
    const lifecycle = new NativeReadiness({ runners, withNativePermit: async operation => {
      expect(held).toBe(false); held = true; events.push('acquire');
      try { return await operation(); } finally { held = false; events.push('release'); }
    } });
    const startup = lifecycle.start(); expect(lifecycle.start()).toBe(startup);
    expect(events).toEqual(['acquire', 'first']); first.resolve(); await startup;
    expect(events).toEqual(['acquire', 'first', 'release', 'acquire', 'second', 'release']);
    await lifecycle.close();
  });

  it('aborts its own warmup and awaits initialization and every runner close', async () => {
    const warm = deferred(); const closed = deferred(); let signal!: AbortSignal;
    const runner = { warmup: vi.fn(async (owned: AbortSignal) => { signal = owned; await warm.promise; }), close: vi.fn(() => closed.promise) };
    const lifecycle = new NativeReadiness({ runners: [runner], withNativePermit: operation => operation() });
    void lifecycle.start(); const closing = lifecycle.close(); expect(signal.aborted).toBe(true);
    let settled = false; void closing.then(() => { settled = true; });
    closed.resolve(); await Promise.resolve(); expect(settled).toBe(false);
    warm.resolve(); await closing; expect(lifecycle.close()).toBe(closing);
    await lifecycle.start(); expect(runner.warmup).toHaveBeenCalledOnce();
  });

  it('propagates uncertain cleanup even when another runner closes successfully', async () => {
    const failure = new Error('sam-child-cleanup-uncertain');
    const secondClose = vi.fn(async () => undefined);
    const lifecycle = new NativeReadiness({ runners: [
      { warmup: async () => undefined, close: async () => { throw failure; } },
      { warmup: async () => undefined, close: secondClose },
    ], withNativePermit: operation => operation() });
    await expect(lifecycle.close()).rejects.toBe(failure); expect(secondClose).toHaveBeenCalledOnce();
  });
});
