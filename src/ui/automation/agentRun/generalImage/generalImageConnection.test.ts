// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const status = vi.hoisted(() => vi.fn(async (_signal: AbortSignal) => ({ provider: 'fixture' })));
const probedAddresses = vi.hoisted(() => [] as string[]);
// The probe's own copy of the class: `resetModules` gives a later import another one, which `instanceof` refuses.
const versionError = vi.hoisted(() => ({ create: (): Error => new Error('not loaded') }));
vi.mock('./generalImageConnectionProbe', async () => {
  const { GeneralImageWorkerUpdateRequiredError } = await import('@/lib/automation/generalImage/errors');
  versionError.create = () => new GeneralImageWorkerUpdateRequiredError();
  const { runEngineProbe } = await import('./runEngineProbe');
  return { probeEngineConnection: (input: Parameters<typeof runEngineProbe>[0]) => {
    if (input.kind === 'status') probedAddresses.push(input.address);
    return runEngineProbe(input);
  } };
});
vi.mock('@/lib/automation/generalImage/statusDiscovery', () => ({ readGeneralImageWorkerStatus: async (session: { close: () => void }, signal: AbortSignal) => { try { return await status(signal); } finally { session.close(); } } }));
/** Every message on every channel of the test's one browser, in order. Each test gets its own, so no tab of an earlier test answers. */
let messages: { readonly name: string; readonly data: unknown }[] = [];
/** Runs once a message is on its way and before anyone reads it. */
let onSent: ((data: unknown) => void) | null = null;
beforeEach(() => {
  onSent = null;
  const sent: typeof messages = messages = [];
  const open = new Set<{ name: string; onmessage: ((event: { data: unknown }) => void) | null }>();
  vi.stubGlobal('BroadcastChannel', class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    constructor(readonly name: string) { open.add(this); }
    postMessage(data: unknown) {
      if (!open.has(this)) throw new DOMException('closed', 'InvalidStateError');
      sent.push({ name: this.name, data });
      for (const channel of [...open]) if (channel !== this && channel.name === this.name) queueMicrotask(() => { if (open.has(channel)) channel.onmessage?.({ data }); });
      onSent?.(data);
    }
    close() { open.delete(this); }
  });
});
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); sessionStorage.clear(); localStorage.clear(); window.history.replaceState(null, '', '/'); status.mockClear(); probedAddresses.length = 0; });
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
it('[R1-3] holds the engine for a restart only on its own yes', async () => {
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  const answer = vi.fn(async () => new Response('{"held":true}'));
  vi.stubGlobal('fetch', answer);
  expect(await connection.holdForRestart()).toBe('unknown');
  expect(answer).not.toHaveBeenCalled();
  setup.offer('c'.repeat(64));
  expect(await connection.holdForRestart()).toBe('held');
  // Busy, an engine from before the question existed, and silence.
  for (const status of [409, 404, 503]) { answer.mockResolvedValueOnce(new Response('{}', { status })); expect(await connection.holdForRestart(), String(status)).toBe(status === 409 ? 'busy' : 'unknown'); }
  answer.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  expect(await connection.holdForRestart()).toBe('unknown');
});
it('reports an absent worker and drops an expired connection without assuming consent', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => { throw Error('offline'); }));
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  await connection.discover();
  expect(connection.get().phase).toBe('absent');
});

it('asks for the out-of-band link without trying to mint a credential', async () => {
  const fetcher = vi.fn(async (_url: string) => Response.json({
    version: 'engine-connect-v1', challenge: 'b'.repeat(64), proofRequired: true,
  }));
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  await connection.connect();
  expect(connection.get().phase).toBe('proof-required');
  expect(fetcher.mock.calls.map(([url]) => url.split('/').pop())).toEqual(['discover']);
});

it('remembers the lost connection across discovery and clears sharing choices before offering a restarted engine', async () => {
  const fetcher = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/discover')
    ? { version: 'engine-connect-v1', challenge: 'b'.repeat(64) } : { version: 'engine-connect-v1', token: 'd'.repeat(64) })));
  vi.stubGlobal('fetch', fetcher);
  status.mockRejectedValueOnce(Error('expired'));
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  setup.set({ pairingAddress: 'http://127.0.0.1:48732#' + 'c'.repeat(64), sharePreviews: true, maxModelCostMicros: 1_000_000,
    pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'fixture / image' });
  await connection.discover();
  expect(connection.get()).toMatchObject({ phase: 'found', needsReconnect: true });
  expect(setup.get()).toBeNull();
  expect(setup.getOffer()).toBeNull();
  await connection.discover();
  expect(connection.get().needsReconnect).toBe(true);
  expect(fetcher.mock.calls.every(([url]) => url.endsWith('/discover'))).toBe(true);
  await connection.reconnect();
  expect(connection.get()).toMatchObject({ phase: 'connected', needsReconnect: false });
  expect(setup.get()).toBeNull();
  expect(setup.getOffer()).toBe('d'.repeat(64));
  expect(fetcher.mock.calls.filter(([url]) => url.endsWith('/connect'))).toHaveLength(1);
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
  expect(connection.get().needsReconnect).toBe(true);
});

it('retains only an offer when a disconnected worker still accepts the remembered credential', async () => {
  const fetcher = vi.fn();
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  const token = 'c'.repeat(64);
  setup.set({ pairingAddress: 'http://127.0.0.1:48732#' + token, sharePreviews: true, maxModelCostMicros: 1_000_000,
    pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'fixture / image' });
  await connection.discover();
  connection.transportFailed();
  await connection.discover();
  expect(connection.get()).toMatchObject({ phase: 'connected', needsReconnect: true });
  expect(setup.get()?.sharePreviews).toBe(true);
  await connection.reconnect();
  expect(connection.get()).toMatchObject({ phase: 'connected', needsReconnect: false });
  expect(setup.get()).toBeNull();
  expect(setup.getOffer()).toBe(token);
  expect(fetcher).not.toHaveBeenCalled();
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

it('keeps a connected engine and session setup intact when a status poll times out during heavy work', async () => {
  const fetcher = vi.fn(async () => { throw Error('offline'); });
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  const address = 'http://127.0.0.1:48732#' + 'c'.repeat(64);
  setup.set({
    pairingAddress: address, sharePreviews: true, maxModelCostMicros: 1_000_000,
    pace: 'until-accepted', allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'fixture / image',
  });
  await connection.discover();
  expect(connection.get().phase).toBe('connected');
  status.mockRejectedValueOnce(new DOMException('The operation timed out.', 'TimeoutError'));
  await connection.discover();
  expect(connection.get().phase).toBe('connected');
  expect(setup.get()?.pairingAddress).toBe(address);
  expect(fetcher).not.toHaveBeenCalled();
});

it('probes the remembered paired address instead of flapping to absent before session setup is saved', async () => {
  const fetcher = vi.fn(async () => { throw Error('offline'); });
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection, generalImageSessionAddress } = await import('./generalImageConnection');
  const address = 'http://127.0.0.1:48732#' + 'e'.repeat(64);
  connection.paired({ provider: 'fixture' } as never, address);
  expect(generalImageSessionAddress()).toBe(address);
  await connection.discover();
  expect(connection.get().phase).toBe('connected');
  expect(status).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});

it('says a check is in flight, whoever started it, and tells subscribers when it starts and settles', async () => {
  let answer: (response: Response) => void = () => undefined;
  const fetcher = vi.fn(() => new Promise<Response>(resolve => { answer = resolve; }));
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const heard: boolean[] = [];
  const stop = connection.subscribe(() => { heard.push(connection.probing()); });
  expect(connection.probing()).toBe(false);
  const first = connection.discover();
  expect(connection.probing()).toBe(true);
  expect(heard).toEqual([true]);
  expect(connection.discover()).toBe(first);
  await vi.waitFor(() => { expect(fetcher).toHaveBeenCalledTimes(1); });
  answer(Response.json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64) }));
  await first;
  stop();
  expect(connection.probing()).toBe(false);
  expect(heard.at(-1)).toBe(false);
  expect(connection.get().phase).toBe('found');
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('never probes when Ask opens on a browser that has not connected before', async () => {
  const fetcher = vi.fn(async () => { throw Error('offline'); });
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection, probeEngineOnAskOpen } = await import('./generalImageConnection');
  await probeEngineOnAskOpen();
  await probeEngineOnAskOpen();
  expect(fetcher).not.toHaveBeenCalled();
  expect(status).not.toHaveBeenCalled();
  expect(connection.get().phase).toBe('checking');
});

it('probes exactly once when Ask opens on a browser that has connected before', async () => {
  const fetcher = vi.fn(async () => { throw Error('offline'); });
  vi.stubGlobal('fetch', fetcher);
  const { ENGINE_SEEN_STORAGE_KEY, generalImageConnection: connection, probeEngineOnAskOpen } = await import('./generalImageConnection');
  localStorage.setItem(ENGINE_SEEN_STORAGE_KEY, '1');
  await probeEngineOnAskOpen();
  await probeEngineOnAskOpen();
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0]).toEqual([expect.stringContaining('/v1/discover'), expect.objectContaining({ method: 'GET' })]);
  expect(connection.get().phase).toBe('absent');
});

it('probes once when Ask opens with a #engine= offer on a never-connected browser', async () => {
  const token = '33'.repeat(32);
  sessionStorage.setItem('gimpshop.generalImage.engineOffer', token);
  const fetcher = vi.fn(async () => { throw Error('offline'); });
  vi.stubGlobal('fetch', fetcher);
  const { ENGINE_SEEN_STORAGE_KEY, engineSeen, generalImageConnection: connection, probeEngineOnAskOpen } = await import('./generalImageConnection');
  expect(engineSeen()).toBe(false);
  expect(connection.get()).toMatchObject({ phase: 'checking', seen: false });
  await probeEngineOnAskOpen();
  await probeEngineOnAskOpen();
  expect(probedAddresses).toEqual(['http://127.0.0.1:48732#' + token]);
  expect(status).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
  expect(connection.get()).toMatchObject({ phase: 'connected', seen: true });
  expect(localStorage.getItem(ENGINE_SEEN_STORAGE_KEY)).toBe('1');
});

it('clears an expired #engine= offer on Ask open without acquiring a credential or setting seen', async () => {
  const token = '44'.repeat(32);
  window.history.replaceState(null, '', '/#engine=' + token);
  status.mockRejectedValueOnce(Error('expired'));
  const fetcher = vi.fn(async () => Response.json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64) }));
  vi.stubGlobal('fetch', fetcher);
  const { engineSeen, generalImageConnection: connection, probeEngineOnAskOpen } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  await probeEngineOnAskOpen();
  await probeEngineOnAskOpen();
  expect(probedAddresses).toEqual(['http://127.0.0.1:48732#' + token]);
  expect(fetcher).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls[0]).toEqual([expect.stringContaining('/v1/discover'), expect.objectContaining({ method: 'GET' })]);
  expect(connection.get()).toMatchObject({ phase: 'found', seen: false });
  expect(engineSeen()).toBe(false);
  expect(setup.getOffer()).toBeNull();
});

it('remembers the first connection on this browser, and nothing short of connected sets it', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64) })));
  const { ENGINE_SEEN_STORAGE_KEY, engineSeen, generalImageConnection: connection } = await import('./generalImageConnection');
  await connection.discover();
  expect(connection.get().phase).toBe('found');
  expect(engineSeen()).toBe(false);
  expect(connection.get().seen).toBe(false);
  connection.paired({ provider: 'fixture' } as never);
  expect(engineSeen()).toBe(true);
  expect(connection.get().seen).toBe(true);
  expect(localStorage.getItem(ENGINE_SEEN_STORAGE_KEY)).toBe('1');
  connection.transportFailed();
  expect(connection.get()).toMatchObject({ phase: 'interrupted', seen: true });
});

it('starts as seen on a browser that connected in an earlier visit', async () => {
  localStorage.setItem('gimpshop.engine.seen.v1', '1');
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  expect(connection.get()).toMatchObject({ phase: 'checking', seen: true });
});

it('uses a fresh #engine= offer instead of an older stored setup from an earlier engine run', async () => {
  const oldToken = '11'.repeat(32);
  const newToken = '22'.repeat(32);
  sessionStorage.setItem('gimpshop.generalImage.engine', JSON.stringify({
    pairingAddress: 'http://127.0.0.1:48732#' + oldToken,
    sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted',
    allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'fixture / image',
  }));
  sessionStorage.setItem('gimpshop.generalImage.engineOffer', newToken);
  const fetcher = vi.fn(async () => Response.json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64), proofRequired: true }));
  vi.stubGlobal('fetch', fetcher);
  status.mockImplementationOnce(async () => {
    if (probedAddresses.at(-1)?.endsWith('#' + oldToken)) throw Error('forbidden');
    return { provider: 'fixture' };
  });
  const { generalImageConnection: connection, generalImageSessionAddress } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  await connection.discover();
  expect(connection.get().phase).toBe('connected');
  expect(setup.get()).toBeNull();
  expect(setup.getOffer()).toBe(newToken);
  expect(generalImageSessionAddress()).toBe('http://127.0.0.1:48732#' + newToken);
  expect(probedAddresses).toEqual(['http://127.0.0.1:48732#' + newToken]);
  expect(fetcher).not.toHaveBeenCalled();
});

it('drops a stale in-memory pairedAddress when a fresh offer arrives in the same tab', async () => {
  const oldToken = '55'.repeat(32);
  const newToken = '66'.repeat(32);
  const fetcher = vi.fn(async () => Response.json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64), proofRequired: true }));
  vi.stubGlobal('fetch', fetcher);
  status.mockImplementationOnce(async () => {
    if (probedAddresses.at(-1)?.endsWith('#' + oldToken)) throw Error('forbidden');
    return { provider: 'fixture' };
  });
  const { generalImageConnection: connection, generalImageSessionAddress } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  connection.paired({ provider: 'fixture' } as never, 'http://127.0.0.1:48732#' + oldToken);
  setup.offer(newToken);
  expect(generalImageSessionAddress()).toBe('http://127.0.0.1:48732#' + newToken);
  await connection.discover();
  expect(connection.get().phase).toBe('connected');
  expect(probedAddresses).toEqual(['http://127.0.0.1:48732#' + newToken]);
  expect(fetcher).not.toHaveBeenCalled();
});

it('says an engine of another version is that, through later checks, until it is gone or a new link arrives', async () => {
  let running = true;
  const fetcher = vi.fn(async (_url: string) => { if (!running) throw Error('offline'); return Response.json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64), proofRequired: true }); });
  vi.stubGlobal('fetch', fetcher);
  const { generalImageConnection: connection } = await import('./generalImageConnection');
  const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
  status.mockImplementationOnce(async () => { throw versionError.create(); });
  setup.offer('c'.repeat(64));
  await connection.discover();
  expect(connection.get()).toMatchObject({ phase: 'wrong-version', worker: null });
  // The refused credential is dropped, as for any failed pairing.
  expect(setup.getOffer()).toBeNull();
  await connection.discover();
  expect(connection.get().phase).toBe('wrong-version');
  running = false;
  await connection.discover();
  expect(connection.get().phase).toBe('absent');
  running = true;
  await connection.discover();
  expect(connection.get().phase).toBe('proof-required');
  setup.offer('d'.repeat(64));
  await connection.discover();
  expect(connection.get().phase).toBe('connected');
  expect(fetcher.mock.calls.every(([url]) => url.endsWith('/discover'))).toBe(true);
});

describe('another tab, and a link opened in a running tab (ADR 0097 as amended)', () => {
  const one = '11'.repeat(32), two = '22'.repeat(32);
  const addressOf = (token: string) => 'http://127.0.0.1:48732#' + token;
  const choices = (token: string) => ({ pairingAddress: addressOf(token), sharePreviews: true, maxModelCostMicros: 1_000_000, pace: 'until-accepted' as const,
    allowImageServices: true, maxImageCostMicros: 1_000_000, imageServiceName: 'fixture / image' });
  /** The engine's one live link. A restart changes it; null is an engine that is off. */
  let live: string | null = one;
  let connects = 0;
  beforeEach(() => {
    live = one; connects = 0;
    status.mockImplementation(async () => { if (live === null || !probedAddresses.at(-1)?.endsWith('#' + live)) throw Error('forbidden'); return { provider: 'fixture' }; });
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (live === null) throw Error('offline');
      if (url.endsWith('/connect')) { connects += 1; return Response.json({ code: 'pairing-proof-required' }, { status: 403 }); }
      return Response.json({ version: 'engine-connect-v1', challenge: 'b'.repeat(64), proofRequired: true });
    }));
  });
  afterEach(() => { status.mockReset(); status.mockImplementation(async () => ({ provider: 'fixture' })); });
  /** A page of its own: its modules, with an empty tab storage. (jsdom has one storage, so what is read back is the newest tab's.) */
  async function tab() {
    vi.resetModules(); sessionStorage.clear();
    const { generalImageConnection: connection, generalImageSessionAddress: address } = await import('./generalImageConnection');
    const { generalImageSessionSetup: setup } = await import('./generalImageSessionSetup');
    return { connection, address, setup };
  }
  async function connectedTab(token = one) {
    const opened = await tab();
    opened.setup.offer(token);
    await opened.connection.discover();
    expect(opened.connection.get().phase).toBe('connected');
    return opened;
  }
  const everywhere = () => JSON.stringify([{ ...sessionStorage }, { ...localStorage }, window.location.href]);

  it('gives a second tab the link on its own press only, on a channel no other tab hears, and stores it nowhere', async () => {
    const first = await connectedTab();
    const second = await tab();
    await second.connection.discover();
    expect(second.connection.get().phase).toBe('found');
    expect(second.address()).toBeNull();
    expect(JSON.stringify(messages)).not.toContain(one);
    await second.connection.connect();
    expect(second.connection.get().phase).toBe('connected');
    expect(second.address()).toBe(addressOf(one));
    expect(second.setup.get()).toBeNull();
    const shared = messages[0]!.name;
    const carrying = messages.filter(message => JSON.stringify(message.data).includes(one));
    expect(carrying).toHaveLength(1);
    expect(carrying[0]!.name).not.toBe(shared);
    expect(everywhere()).not.toContain(one);
    // A task started in this tab remembers its choices for the page, still without storing the link.
    second.setup.set(choices(one));
    expect(second.setup.get()?.sharePreviews).toBe(true);
    expect(everywhere()).not.toContain(one);
    second.setup.offerForReview();
    expect(everywhere()).not.toContain(one);
    expect(first.connection.get().phase).toBe('connected');
    expect(connects).toBe(0);
  });

  it('brings a tab that lost its engine back on Reconnect once another tab has the new link, with its sharing choices cleared', async () => {
    const lost = await connectedTab();
    lost.setup.set(choices(one));
    live = two;
    await lost.connection.discover();
    expect(lost.connection.get()).toMatchObject({ phase: 'proof-required', needsReconnect: true });
    const other = await connectedTab(two);
    await lost.connection.discover();
    expect(lost.connection.get()).toMatchObject({ phase: 'found', needsReconnect: true });
    expect(lost.address()).toBeNull();
    sessionStorage.clear();
    await lost.connection.reconnect();
    expect(lost.connection.get()).toMatchObject({ phase: 'connected', needsReconnect: false });
    expect(lost.address()).toBe(addressOf(two));
    expect(lost.setup.get()).toBeNull();
    expect(everywhere()).not.toContain(two);
    expect(other.connection.get().phase).toBe('connected');
  });

  it('offers nothing from a tab whose own engine is gone', async () => {
    const stale = await connectedTab();
    const second = await tab();
    live = two;
    expect(stale.connection.get().phase).toBe('connected');
    await second.connection.discover();
    expect(second.connection.get().phase).toBe('proof-required');
    // Being asked is also how that tab learns that its engine is gone.
    await vi.waitFor(() => { expect(stale.connection.get()).toMatchObject({ phase: 'proof-required', needsReconnect: true }); });
    expect(JSON.stringify(messages)).not.toContain(one);
  });

  it('never gives the link to a tab the person disconnected, and lets no tab hand on a link that was disconnected', async () => {
    const kept = await connectedTab();
    const left = await connectedTab();
    await left.connection.disconnect();
    expect(left.connection.get().phase).toBe('proof-required');
    await left.connection.connect(); await left.connection.reconnect();
    expect(left.address()).toBeNull();
    const third = await tab();
    await third.connection.connect();
    expect(third.connection.get().phase).toBe('proof-required');
    expect(third.address()).toBeNull();
    expect(JSON.stringify(messages)).not.toContain(one);
    // The other tab may be running work, so it keeps its own connection until its own Disconnect.
    expect(kept.connection.get().phase).toBe('connected');
    // After a restart the tab that was not disconnected joins again; the one that was still does not.
    live = two;
    await connectedTab(two);
    await third.connection.connect(); await left.connection.connect();
    expect(third.address()).toBe(addressOf(two));
    expect(left.address()).toBeNull();
    // Only the person's own link ends a Disconnect.
    await left.connection.takeLink(two);
    expect(left.connection.get().phase).toBe('connected');
  });

  it.each(['the tab that asked', 'another tab'] as const)('drops a link already on its way when Disconnect is pressed in %s', async where => {
    const holder = await connectedTab();
    const third = await connectedTab();
    const second = await tab();
    await second.connection.discover();
    expect(second.connection.get().phase).toBe('found');
    const presses: Promise<void>[] = [];
    onSent = data => { if (data === one && presses.length === 0) presses.push((where === 'another tab' ? third : second).connection.disconnect()); };
    await second.connection.connect();
    await Promise.all(presses);
    expect(presses).toHaveLength(1);
    expect(second.address()).toBeNull();
    expect(second.connection.get().phase).toBe('proof-required');
    expect(holder.connection.get().phase).toBe('connected');
  });

  /** Holds the engine's answer about one link; the engine is asked about it before `asked` settles. */
  function slowAnswer(token: string) {
    let answer!: () => void, reached!: () => void;
    const held = new Promise<void>(resolve => { answer = resolve; }), asked = new Promise<void>(resolve => { reached = resolve; });
    return { answer, asked, wait: async () => { if (probedAddresses.at(-1) === addressOf(token)) { reached(); await held; } } };
  }

  it.each([['the new link', two], ['the link it held, as the new one gave no answer', one]])('stays disconnected when Disconnect is pressed while a link opened there is taken in and the engine is still checking %s', async (_what, checked) => {
    const page = await connectedTab();
    live = two;
    const slow = slowAnswer(checked);
    let answers = checked === two;
    status.mockImplementation(async () => {
      const link = probedAddresses.at(-1);
      if (!answers) { answers = true; throw Error('no answer'); }
      await slow.wait();
      if (link !== addressOf(two)) throw Error('forbidden');
      return { provider: 'fixture' };
    });
    const opened = page.connection.takeLink(two);
    await slow.asked;
    const pressed = page.connection.disconnect();
    slow.answer();
    await opened; await pressed; await page.connection.discover();
    expect(page.connection.get().phase).toBe('proof-required');
    expect(page.address()).toBeNull();
    expect(everywhere()).not.toContain(two);
    // Opened again after that Disconnect, the same link connects.
    await page.connection.takeLink(two);
    expect(page.connection.get().phase).toBe('connected');
  });

  it('keeps the link opened last when an earlier one is answered after it', async () => {
    const three = '33'.repeat(32);
    const page = await connectedTab();
    const slow = slowAnswer(two);
    status.mockImplementation(async () => { await slow.wait(); return { provider: 'fixture' }; });
    const earlier = page.connection.takeLink(two);
    await slow.asked;
    await page.connection.takeLink(three);
    slow.answer();
    await earlier;
    expect(page.address()).toBe(addressOf(three));
    expect(page.connection.get().phase).toBe('connected');
  });

  it('takes a new link in place: the tab that lost its engine still needs its one press, and its sharing choices are cleared', async () => {
    const page = await connectedTab();
    page.setup.set(choices(one));
    live = two;
    await page.connection.discover();
    expect(page.connection.get()).toMatchObject({ phase: 'proof-required', needsReconnect: true });
    await page.connection.takeLink(two);
    expect(page.connection.get()).toMatchObject({ phase: 'connected', needsReconnect: true });
    expect(page.setup.get()).toBeNull();
    await page.connection.reconnect();
    expect(page.connection.get()).toMatchObject({ phase: 'connected', needsReconnect: false });
    expect(page.address()).toBe(addressOf(two));
  });

  it('asks for the same press when the new link replaces a connection the tab still thought was live', async () => {
    const page = await connectedTab();
    page.setup.set(choices(one));
    live = two;
    await page.connection.takeLink(two);
    expect(page.connection.get()).toMatchObject({ phase: 'connected', needsReconnect: true });
    expect(page.address()).toBe(addressOf(two));
    expect(page.setup.get()).toBeNull();
  });

  it('keeps a working connection and its choices when its own link, or one from a stopped engine, is opened again', async () => {
    const page = await connectedTab();
    page.setup.set(choices(one));
    const remembered = page.setup.get();
    await page.connection.takeLink(one);
    await page.connection.takeLink(two);
    expect(page.setup.get()).toBe(remembered);
    expect(page.connection.get()).toMatchObject({ phase: 'connected' });
    expect(page.connection.get().needsReconnect).not.toBe(true);
    expect(page.address()).toBe(addressOf(one));
  });
});
