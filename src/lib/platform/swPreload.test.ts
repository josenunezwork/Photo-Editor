import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isModulePreloadError } from './errorLog';
import { loadWithCachedPreload, requireCachedPreload } from './swPreload';

const jsResponse = (body = 'export {}', contentType = 'text/javascript') =>
  new Response(body, { headers: { 'Content-Type': contentType } });

beforeEach(() => { vi.stubGlobal('fetch', vi.fn(async () => jsResponse())); });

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
  const unavailable = (error: unknown): Promise<never> => Promise.reject(error);

  it.each(['entry', 'dependency'])('does not begin native loading after a failed %s fetch and retries the original closure', async (failed) => {
    environment(true, false, false);
    const urls = [`https://editor.test/${failed}-entry.js`, `https://editor.test/${failed}-dependency.js`];
    const failedUrl = urls[failed === 'entry' ? 0 : 1];
    const fetcher = vi.mocked(fetch);
    fetcher.mockImplementation(async (url) => {
      if (url === failedUrl) throw new TypeError('Network disconnected');
      return jsResponse();
    });
    const load = vi.fn(async () => ({ store: {} }));
    const failure = vi.fn(unavailable);
    await expect(loadWithCachedPreload(load, urls, failure)).rejects.toThrow(failedUrl);
    expect(load).not.toHaveBeenCalled();
    expect(failure).toHaveBeenCalledOnce();
    fetcher.mockImplementation(async () => jsResponse());
    await expect(loadWithCachedPreload(load, urls, failure)).resolves.toEqual({ store: {} });
    expect(load).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls.every(([url]) => urls.includes(String(url)))).toBe(true);
  });

  it.each(['http', 'body'])('refuses a %s failure even when fetch resolves', async (failure) => {
    environment(true, false, false);
    const response = failure === 'http' ? new Response('', { status: 503 }) : jsResponse('partial');
    if (failure === 'body') vi.spyOn(response, 'arrayBuffer').mockRejectedValue(new TypeError('Disconnected'));
    vi.mocked(fetch).mockResolvedValueOnce(response);
    const load = vi.fn(async () => 'module');
    await expect(loadWithCachedPreload(load, [`https://editor.test/${failure}.js`], unavailable)).rejects.toThrow('Failed to fetch dynamically imported module');
    expect(load).not.toHaveBeenCalled();
  });

  it('waits for every response body before loading and preserves the fulfilled module identity without refetching', async () => {
    environment(true, false, false);
    let finish: (buffer: ArrayBuffer) => void = () => undefined;
    const response = jsResponse('module');
    vi.spyOn(response, 'arrayBuffer').mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    vi.mocked(fetch).mockResolvedValueOnce(response);
    const identity = { store: {} };
    const load = vi.fn(async () => identity);
    const urls = ['https://editor.test/identity.js'];
    const pending = loadWithCachedPreload(load, urls, unavailable);
    await vi.waitFor(() => expect(response.arrayBuffer).toHaveBeenCalledOnce());
    expect(load).not.toHaveBeenCalled();
    finish(new ArrayBuffer(0));
    expect(await pending).toBe(identity);
    expect(await loadWithCachedPreload(load, urls, unavailable)).toBe(identity);
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(urls[0], { cache: 'force-cache', mode: 'cors', credentials: 'same-origin' });
  });

  it('reuses fulfilled page imports after worker caches disappear', async () => {
    environment(true, false, false);
    const load = vi.fn(async () => 'module');
    const urls = ['https://editor.test/warm.js'];
    await loadWithCachedPreload(load, urls, unavailable);
    const { postMessage } = environment(false, false, false);
    await expect(loadWithCachedPreload(load, urls, unavailable)).resolves.toBe('module');
    expect(load).toHaveBeenCalledTimes(2);
    expect(postMessage).not.toHaveBeenCalled();
    await expect(loadWithCachedPreload(load, [...urls, 'https://editor.test/cold.js'], unavailable)).rejects.toThrow('unavailable offline');
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('never treats failed, canceled, or pending imports as loaded', async () => {
    for (const state of ['failed', 'canceled', 'pending']) {
      environment(true, false, false);
      const urls = [`https://editor.test/${state}.js`];
      let finish = () => {};
      const result = state === 'pending' ? new Promise<string>((resolve) => { finish = () => resolve('module'); })
        : Promise.resolve(undefined);
      const attempt = loadWithCachedPreload(() => state === 'failed' ? Promise.reject(new Error('load failed')) : result, urls, unavailable).catch(() => undefined);
      if (state !== 'pending') await attempt;
      environment(false, false, false);
      const load = vi.fn(async () => 'module');
      await expect(loadWithCachedPreload(load, urls, unavailable)).rejects.toThrow('unavailable offline');
      expect(load).not.toHaveBeenCalled();
      finish();
      await attempt;
    }
  });

  it('routes an unavailable closure through the existing preload failure handler', async () => {
    environment(false, false);
    const load = vi.fn(async () => 'module');
    const handleFailure = vi.fn(unavailable);
    await expect(loadWithCachedPreload(load, ['https://editor.test/diagnostic.js'], handleFailure)).rejects.toThrow('unavailable offline');
    expect(handleFailure).toHaveBeenCalledWith(expect.any(TypeError));
    expect(load).not.toHaveBeenCalled();
  });

  it('preflights module-worker imports through fetch and retries offline cache misses without native loading', async () => {
    const { postMessage } = environment(false, false, false);
    vi.stubGlobal('importScripts', () => undefined);
    const urls = ['https://editor.test/worker-codec-test.js'];
    const load = vi.fn(async () => 'worker-codec');
    vi.mocked(fetch).mockRejectedValueOnce(new TypeError('offline'));
    await expect(loadWithCachedPreload(load, urls, unavailable)).rejects.toThrow('Failed to fetch dynamically imported module');
    expect(load).not.toHaveBeenCalled();
    await expect(loadWithCachedPreload(load, urls, unavailable)).resolves.toBe('worker-codec');
    expect(load).toHaveBeenCalledOnce();
    expect(postMessage).not.toHaveBeenCalled();
  });

  it('does not consult the worker cache for an online closure', async () => {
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

  it.each([
    ['js html fallback', 'https://editor.test/assets/export-Abcdef12.js', 'text/html; charset=utf-8', 'application/javascript; charset=utf-8'],
    ['mjs html fallback', 'https://editor.test/assets/export-Abcdef12.mjs?v=1', 'text/html', 'text/ecmascript'],
    ['js missing content-type', 'https://editor.test/assets/export-Missing1.js', null, 'text/javascript'],
    ['css html fallback', 'https://editor.test/assets/export-Abcdef12.css', 'text/html', 'text/css; charset=utf-8'],
    ['css wrong mime', 'https://editor.test/assets/export-WrongCss1.css', 'text/plain', 'text/css'],
  ])('rejects unexpected MIME (%s) before native loading and allows a clean retry', async (_label, url, badType, goodType) => {
    environment(true, false, false);
    const badHeaders = badType === null ? undefined : { 'Content-Type': badType };
    const badResponse = new Response('<!doctype html><div id="root"></div>', badHeaders ? { status: 200, headers: badHeaders } : { status: 200 });
    if (badType === null) badResponse.headers.delete('content-type');
    const arrayBufferSpy = vi.spyOn(badResponse, 'arrayBuffer');
    vi.mocked(fetch)
      .mockResolvedValueOnce(badResponse)
      .mockResolvedValueOnce(new Response('/* ok */', { status: 200, headers: { 'Content-Type': goodType } }));
    const load = vi.fn(async () => 'loaded-after-retry');
    await expect(loadWithCachedPreload(load, [url], unavailable)).rejects.toThrow(`Failed to fetch dynamically imported module: ${url}`);
    expect(load).not.toHaveBeenCalled();
    expect(arrayBufferSpy).not.toHaveBeenCalled();
    await expect(loadWithCachedPreload(load, [url], unavailable)).resolves.toBe('loaded-after-retry');
    expect(load).toHaveBeenCalledOnce();
  });
});
