// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { probeEngineConnection } from './generalImageConnectionProbe';
import { runEngineProbe } from './runEngineProbe';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/automation/generalImage/workerOrigin';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('keeps discovery and connection fixed to loopback and omits browser credentials', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ version: 'engine-connect-v1' })));
  vi.stubGlobal('fetch', fetcher);
  await runEngineProbe({ kind: 'discover' });
  await runEngineProbe({ kind: 'connect', challenge: 'b'.repeat(64) });
  expect(fetcher.mock.calls).toEqual([
    [`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/discover`, expect.objectContaining({ method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', body: undefined })],
    [`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/connect`, expect.objectContaining({ method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', body: JSON.stringify({ challenge: 'b'.repeat(64) }) })],
  ]);
});

it('reports a handled failure without logging or exposing transport errors', async () => {
  const error = vi.spyOn(console, 'error');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
  expect(await runEngineProbe({ kind: 'discover' })).toBeNull();
  expect(error).not.toHaveBeenCalled();
  error.mockRestore();
});

it('does not fall back to page fetch when a browser worker fails', async () => {
  const fetcher = vi.fn();
  const terminate = vi.fn();
  const preventDefault = vi.fn();
  class ProbeWorker {
    onerror?: (event: { preventDefault: () => void }) => void;
    terminate = terminate;
    postMessage() { queueMicrotask(() => this.onerror?.({ preventDefault })); }
  }
  vi.stubGlobal('Worker', ProbeWorker);
  vi.stubGlobal('fetch', fetcher);
  expect(await probeEngineConnection({ kind: 'discover' })).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
  expect(preventDefault).toHaveBeenCalledOnce();
  expect(terminate).toHaveBeenCalledOnce();
});

it('terminates a stalled browser probe and releases the caller', async () => {
  vi.useFakeTimers();
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class { terminate = terminate; postMessage() {} });
  const pending = probeEngineConnection({ kind: 'discover' });
  await vi.advanceTimersByTimeAsync(5000);
  expect(await pending).toBeNull();
  expect(terminate).toHaveBeenCalledOnce();
});


it('stays quiet when the browser cannot create workers', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('Worker', undefined);
  vi.stubGlobal('fetch', fetcher);
  expect(await probeEngineConnection({ kind: 'discover' })).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});
