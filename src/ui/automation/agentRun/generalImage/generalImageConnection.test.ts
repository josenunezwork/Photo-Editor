// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
const status = vi.hoisted(() => vi.fn(async (_signal: AbortSignal) => ({ provider: 'fixture' })));
vi.mock('./generalImageConnectionProbe', async () => ({ probeEngineConnection: (await import('./runEngineProbe')).runEngineProbe }));
vi.mock('@/lib/automation/generalImage/statusDiscovery', () => ({ readGeneralImageWorkerStatus: async (session: { close: () => void }, signal: AbortSignal) => { try { return await status(signal); } finally { session.close(); } } }));
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); sessionStorage.clear(); status.mockClear(); });
it('discovers without obtaining a credential and exchanges it only through Connect, without sending a task', async () => {
  const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/discover')
    ? { version: 'engine-connect-v1', challenge: 'b'.repeat(64) } : { version: 'engine-connect-v1', token: 'c'.repeat(64) })));
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  await connection.discover();
  expect(connection.get().phase).toBe('found');
  expect(setup.getOffer()).toBeNull();
  expect(setup.get()).toBeNull();
  expect(fetcher.mock.calls.every(([url]) => url.endsWith('/discover'))).toBe(true);
  await connection.connect();
  expect(connection.get().phase).toBe('connected');
  expect(setup.getOffer()).toBe('c'.repeat(64));
  expect(setup.get()).toBeNull();
  expect(fetcher.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['discover', 'discover', 'connect']);
  expect(status).toHaveBeenCalledTimes(1);
});
it('reports an absent worker and drops an expired connection without assuming consent', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('offline'); }));
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  await connection.discover();
  expect(connection.get().phase).toBe('absent');
});

it('qualifies a failed transport immediately and confirms recovery through polling', async () => {
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  setup.offer('c'.repeat(64));
  await connection.discover();
  expect(connection.get().phase).toBe('connected');
  connection.transportFailed();
  expect(connection.get()).toMatchObject({ phase: 'interrupted', worker: null, working: false });
  expect(setup.getOffer()).not.toBeNull();
  await connection.discover();
  expect(connection.get().phase).toBe('connected');
});
it.each([403, 409])('maps HTTP %s pairing exhaustion to a present engine with too many connections', async status => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => url.endsWith('/discover')
    ? new Response(JSON.stringify({ version: 'engine-connect-v1', challenge: 'b'.repeat(64) }))
    : new Response(JSON.stringify({ code: status === 409 ? 'pairing-capacity' : 'forbidden' }), { status })));
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  await connection.connect();
  expect(connection.get().phase).toBe('capacity');
});

it('distinguishes a discovery refusal from an absent engine without acquiring connection authority', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ code: 'origin-refused' }), { status: 403 }));
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  await connection.connect();
  expect(connection.get()).toMatchObject({ phase: 'origin-refused', worker: null });
  expect(setup.getOffer()).toBeNull();
  expect(setup.get()).toBeNull();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0]).toEqual([expect.stringContaining('/v1/discover'), expect.objectContaining({ method: 'GET' })]);
});
