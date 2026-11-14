import { afterEach, describe, expect, it, vi } from 'vitest';
import { isModulePreloadError } from './errorLog';
import { requireCachedPreload } from './swPreload';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

function environment(online: boolean, reply: unknown, controlled = true) {
  const close = vi.fn();
  const port = { onmessage: null as null | ((event: { data: unknown }) => void), close };
  const postMessage = vi.fn(() => port.onmessage?.({ data: reply }));
  vi.stubGlobal('MessageChannel', class {
    port1 = port;
    port2 = { close };
  });
  vi.stubGlobal('navigator', { onLine: online, serviceWorker: { controller: controlled ? { postMessage } : null } });
  return { postMessage, close, port };
}

describe('offline preload admission', () => {
  it('leaves online imports untouched without consulting the cache', async () => {
    const { postMessage } = environment(true, false);
    await requireCachedPreload(['https://editor.test/agent-lazy/run.js']);
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('admits a fully cached offline closure and closes its message channel', async () => {
    const { postMessage, close } = environment(false, true);
    const urls = ['https://editor.test/assets/editor.js', 'https://editor.test/agent-lazy/run.js'];
    await requireCachedPreload(urls);
    expect(postMessage).toHaveBeenCalledWith({ type: 'GIMPSHOP_PRELOAD_CACHED', urls }, expect.any(Array));
    expect(close).toHaveBeenCalledTimes(2);
  });

  it.each([false, undefined, 'true'])('rejects an unavailable or invalid cache reply (%s) as a module-load failure', async (reply) => {
    environment(false, reply);
    const failure = await requireCachedPreload(['https://editor.test/missing.js']).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(TypeError);
    expect(isModulePreloadError(failure)).toBe(true);
  });

  it('rejects offline without a controller but admits a closure with no emitted dependencies', async () => {
    environment(false, false, false);
    await expect(requireCachedPreload(['https://editor.test/missing.js'])).rejects.toThrow('unavailable offline');
    await expect(requireCachedPreload([])).resolves.toBeUndefined();
  });

  it('bounds an unanswered query from an older worker', async () => {
    vi.useFakeTimers();
    const { postMessage, close } = environment(false, true);
    postMessage.mockImplementation(() => undefined);
    const result = expect(requireCachedPreload(['https://editor.test/run.js'])).rejects.toThrow('unavailable offline');
    await vi.advanceTimersByTimeAsync(1500);
    await result;
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('rejects a failed message transfer without leaking the channel', async () => {
    const { postMessage, close } = environment(false, true);
    postMessage.mockImplementation(() => { throw new Error('worker detached'); });
    await expect(requireCachedPreload(['https://editor.test/run.js'])).rejects.toThrow('unavailable offline');
    expect(close).toHaveBeenCalledTimes(2);
  });
});
