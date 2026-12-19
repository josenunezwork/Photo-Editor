// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeModuleFailure, isStaleChunkError } from './retryableLazy';

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('stale deployment evidence', () => {
  it.each([404, 410])('retains a gone status %s from the failed same-origin hashed script', async (status) => {
    const fetch = vi.fn().mockResolvedValue({ status });
    vi.stubGlobal('fetch', fetch);
    const result = await describeModuleFailure(new TypeError('Failed to fetch dynamically imported module: /assets/export-Abcdef12.js'));
    expect(result).toBeInstanceOf(TypeError);
    expect((result as Error).message).toContain(String(status));
    expect(fetch).toHaveBeenCalledOnce();
    expect(fetch.mock.calls[0]?.[1]).toEqual({ method: 'HEAD', cache: 'no-store' });
  });
  it.each([
    'render failed',
    'Failed to fetch dynamically imported module: /assets/export.js',
    'Failed to fetch dynamically imported module: https://another.invalid/assets/export-Abcdef12.js',
  ])('never probes unrelated errors or cross-origin assets: %s', async (message) => {
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    const error = new TypeError(message);
    expect(await describeModuleFailure(error)).toBe(error);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('does not infer an update from a network failure or successful HEAD', async () => {
    const fetch = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce({ status: 200 });
    vi.stubGlobal('fetch', fetch);
    const error = new TypeError('Failed to fetch dynamically imported module: /assets/export-Abcdef12.js');
    expect(await describeModuleFailure(error)).toBe(error);
    expect(await describeModuleFailure(error)).toBe(error);
  });
  it('does not probe while offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
    const error = new TypeError('Failed to fetch dynamically imported module: /assets/export-Abcdef12.js');
    expect(await describeModuleFailure(error)).toBe(error);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['hashed js chunk', '/assets/export-Abcdef12.js'],
    ['hashed css preload', '/assets/agent-run-Dr61_6Hf.css'],
  ])('classifies a 200 text/html SPA app-shell fallback as a stale chunk (%s) and bypasses SW on GET', async (_label, path) => {
    const appShell = '<!doctype html><html><head><script type="module" crossorigin src="./assets/index-NewHash12.js"></script></head><body><div id="root"></div></body></html>';
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }))
      .mockResolvedValueOnce(new Response(appShell, { status: 200, headers: { 'Content-Type': 'text/html; charset=utf-8' } }));
    vi.stubGlobal('fetch', fetch);
    const error = new TypeError(`Failed to fetch dynamically imported module: ${path}`);
    const result = await describeModuleFailure(error);
    expect(result).toBeInstanceOf(TypeError);
    expect(isStaleChunkError(result as Error)).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0]?.[1]).toEqual({ method: 'HEAD', cache: 'no-store' });
    expect((fetch.mock.calls[1]?.[0] as URL).search).toBe('?stale-probe=1');
    expect(fetch.mock.calls[1]?.[1]).toEqual({ method: 'GET', cache: 'no-store' });
  });

  it.each([
    ['hotel captive portal', '<!doctype html><title>Hotel Wi-Fi</title><p>Sign in to continue</p>'],
    ['unrelated root-only HTML', '<!doctype html><div id="root"></div><script src="/portal/login.js"></script>'],
    ['unrelated assets-only HTML', '<!doctype html><script src="./assets/other.js"></script>'],
  ])('keeps a 200 text/html %s as a retryable connection error', async (_label, html) => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response(null, { status: 200, headers: { 'Content-Type': 'text/html' } }))
      .mockResolvedValueOnce(new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } }));
    vi.stubGlobal('fetch', fetch);
    const error = new TypeError('Failed to fetch dynamically imported module: /assets/export-Abcdef12.js');
    const result = await describeModuleFailure(error);
    expect(result).toBe(error);
    expect(isStaleChunkError(result as Error)).toBe(false);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not issue a GET probe when HEAD returns JavaScript', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(new Response(null, { status: 200, headers: { 'Content-Type': 'text/javascript' } }));
    vi.stubGlobal('fetch', fetch);
    const error = new TypeError('Failed to fetch dynamically imported module: /assets/export-Abcdef12.js');
    expect(await describeModuleFailure(error)).toBe(error);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
