import { afterEach, expect, it, vi } from 'vitest';
import { probeEngineConnection } from './generalImageConnectionProbe';
import { runEngineProbe } from './runEngineProbe';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { GENERAL_IMAGE_WORKER_ORIGIN } from '@/lib/security/imageWorkerOrigin';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('keeps discovery and connection fixed to loopback and omits browser credentials', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ version: 'engine-connect-v1', challenge: 'b'.repeat(64) })));
  vi.stubGlobal('fetch', fetcher);
  await runEngineProbe({ kind: 'discover' });
  await runEngineProbe({ kind: 'connect', challenge: 'b'.repeat(64) });
  expect(fetcher.mock.calls).toEqual([
    [`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/discover`, expect.objectContaining({ method: 'GET', credentials: 'omit', redirect: 'error', cache: 'no-store', body: undefined })],
    [`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/connect`, expect.objectContaining({ method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store', body: JSON.stringify({ challenge: 'b'.repeat(64) }) })],
  ]);
});

it('asks for the restart hold with the link in the header only, on loopback', async () => {
  const fetcher = vi.fn(async () => new Response('{"held":false}', { status: 409 }));
  vi.stubGlobal('fetch', fetcher);
  const token = 'd'.repeat(64);
  expect(await runEngineProbe({ kind: 'restart-hold', token })).toEqual({ kind: 'response', ok: false, status: 409, value: null });
  expect(fetcher.mock.calls).toEqual([[`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/restart-hold`, expect.objectContaining({
    method: 'POST', body: '{}', credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` } })]]);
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

it('uses a separate worker for paired status so discovery never loads the task protocols', async () => {
  const urls: string[] = [];
  vi.stubGlobal('Worker', class {
    onmessage?: (event: { data: null }) => void;
    constructor(url: URL) { urls.push(url.pathname); }
    terminate() {}
    postMessage() { queueMicrotask(() => this.onmessage?.({ data: null })); }
  });
  await probeEngineConnection({ kind: 'discover' });
  await probeEngineConnection({ kind: 'connect', challenge: 'b'.repeat(64) });
  await probeEngineConnection({ kind: 'status', address: `${GENERAL_IMAGE_WORKER_ORIGIN}#${'c'.repeat(64)}` });
  expect(urls.map(url => url.split('/').pop())).toEqual(['generalImageConnection.worker.ts', 'generalImageConnection.worker.ts', 'generalImageStatus.worker.ts']);
});

it.each([
  new Response('{'),
  new Response(JSON.stringify({ version: 'engine-connect-v2', challenge: 'b'.repeat(64) })),
  new Response('{}', { headers: { 'Content-Length': '4097' } }),
  new Response(' '.repeat(4097)),
  new Response(new Uint8Array([0xff])),
])('silently refuses invalid or oversized discovery responses', async response => {
  vi.stubGlobal('fetch', vi.fn(async () => response));
  expect(await runEngineProbe({ kind: 'discover' })).toBeNull();
});

it('cancels an oversized discovery stream before reading its remainder', async () => {
  const cancel = vi.fn();
  const body = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(4097)); }, cancel });
  vi.stubGlobal('fetch', vi.fn(async () => new Response(body)));
  expect(await runEngineProbe({ kind: 'discover' })).toBeNull();
  expect(cancel).toHaveBeenCalledOnce();
});

it('refuses an unapproved paired-status recipient before fetch', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  expect(await runEngineProbe({ kind: 'status', address: `https://remote.example/#${'c'.repeat(64)}` })).toBeNull();
  expect(fetcher).not.toHaveBeenCalled();
});

it('returns the paired status union using the same capability discovery as the task client', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify(candidateFixtureStatus)));
  vi.stubGlobal('fetch', fetcher);
  expect(await runEngineProbe({ kind: 'status', address: `${GENERAL_IMAGE_WORKER_ORIGIN}#${'c'.repeat(64)}` })).toMatchObject({ kind: 'status', worker: candidateFixtureStatus });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0]).toEqual([expect.stringContaining(`${GENERAL_IMAGE_WORKER_ORIGIN}/v1/status?features=`), expect.objectContaining({ method: 'GET', body: null, credentials: 'omit', redirect: 'error', headers: { Authorization: `Bearer ${'c'.repeat(64)}` } })]);
});

it('names an engine that answers in an older protocol, apart from one that answers nonsense', async () => {
  const address = `${GENERAL_IMAGE_WORKER_ORIGIN}#${'c'.repeat(64)}`;
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ ...candidateFixtureStatus, version: 'general-image-v9' })));
  expect(await runEngineProbe({ kind: 'status', address })).toEqual({ kind: 'wrong-version' });
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ version: 'something-else' })));
  expect(await runEngineProbe({ kind: 'status', address })).toBeNull();
});
