// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { describeModuleFailure } from './retryableLazy';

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
});
