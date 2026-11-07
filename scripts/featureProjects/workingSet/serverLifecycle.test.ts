import { describe, expect, it, vi } from 'vitest';
import type { ViteDevServer } from 'vite';
import { closeServer } from './serverLifecycle';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>(done => { resolve = done; });
  return { promise, resolve };
}

function fixture() {
  const scan = deferred(), build = deferred(), events: string[] = [];
  const discovered: Record<string, { processing: Promise<void> }> = {};
  const server = { environments: { client: {
    depsOptimizer: { scanProcessing: scan.promise.then(() => {
      events.push('scan'); discovered.react = { processing: build.promise.then(() => { events.push('write'); }) };
    }), metadata: { discovered } },
    waitForRequestsIdle: vi.fn(async () => { events.push('idle'); }),
  } }, close: vi.fn(async () => { events.push('close'); }) };
  const remove = vi.fn(async () => { events.push('remove'); });
  return { scan, build, events, server: server as unknown as ViteDevServer, remove };
}

describe('owned server optimizer drain', () => {
  it('waits for scan-created writes before closing and removing the invocation directory', async () => {
    const f = fixture(), closing = closeServer(f.server, f.remove);
    expect(f.events).toEqual([]);
    f.scan.resolve();
    await f.server.environments.client.depsOptimizer!.scanProcessing;
    await Promise.resolve();
    expect(f.events).toEqual(['scan', 'idle']);
    expect(f.remove).not.toHaveBeenCalled();
    f.build.resolve(); await closing;
    expect(f.events).toEqual(['scan', 'idle', 'write', 'close', 'remove']);
  });

  it('closes the server but retains the directory and reports a failed drain', async () => {
    const f = fixture();
    f.server.environments.client.waitForRequestsIdle = async () => { throw new Error('drain refused'); };
    const closing = closeServer(f.server, f.remove);
    const rejected = expect(closing).rejects.toThrow('drain refused');
    f.scan.resolve(); await rejected;
    expect(f.server.close).toHaveBeenCalledOnce(); expect(f.remove).not.toHaveBeenCalled();
  });

  it('retains the directory and reports admission-stop errors while still closing Vite', async () => {
    const f = fixture(); f.scan.resolve(); f.build.resolve();
    await expect(closeServer(f.server, f.remove, async () => { throw new Error('http close refused'); })).rejects.toThrow('http close refused');
    expect(f.server.close).toHaveBeenCalledOnce(); expect(f.remove).not.toHaveBeenCalled();
  });

  it('reports close and removal errors without claiming successful cleanup', async () => {
    const f = fixture(); f.scan.resolve(); f.build.resolve();
    f.server.close = async () => { throw new Error('close refused'); };
    await expect(closeServer(f.server, f.remove)).rejects.toThrow('close refused');
    expect(f.remove).not.toHaveBeenCalled();
    await expect(closeServer(undefined, async () => { throw new Error('remove refused'); })).rejects.toThrow('remove refused');
  });
});
