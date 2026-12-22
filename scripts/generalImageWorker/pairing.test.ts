import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { expect, it, describe, vi } from 'vitest';
import { createEnginePairing, ENGINE_PAIRING_CAPACITY, ENGINE_PAIRING_IDLE_TTL_MS } from './pairing';
import { DESKTOP_APP_ORIGIN } from '@/lib/platform/host/desktopBridgeContract';
import { replyToRefusedDiscovery } from './discoveryRefusal';
import { allowedOrigin, createGeneralImageWorkerService, type GeneralImageWorkerService } from './service';
import { GENERAL_IMAGE_PROTOCOL } from '@/lib/automation/generalImage/types';
import { GeneralImageSchedulerBusyError, GeneralImageServiceScheduler } from './serviceScheduler';

function fixture() {
  let now = 0;
  const proof = 'Bearer ' + 'a'.repeat(64);
  const pairing = createEnginePairing(authorization => authorization === proof, () => now);
  async function request(url: string, challenge?: string, authorization?: string) {
    let status = 0, value: Record<string, string> = {};
    const input = Object.assign(Readable.from(challenge ? [JSON.stringify({ challenge })] : []), { url, method: challenge ? 'POST' : 'GET', headers: { authorization, 'content-type': 'application/json' } });
    const response = { writeHead: (code: number) => { status = code; }, end: (body: string) => { value = JSON.parse(body) as Record<string, string>; } };
    await pairing.handle(input as unknown as IncomingMessage, response as unknown as ServerResponse, 'http://localhost:36700');
    return { status, value };
  }
  const discover = async () => (await request('/v1/discover')).value.challenge!;
  const connect = async () => request('/v1/connect', await discover(), proof);
  return { pairing, request, discover, connect, proof, advance: (ms: number) => { now += ms; } };
}

it('requires service proof and rejects a paired session as proof for minting another', async () => {
  const f = fixture();
  const challenge = await f.discover();
  const denied = { status: 403, value: { code: 'pairing-proof-required' } };
  expect(await f.request('/v1/connect', challenge)).toEqual(denied);
  expect(await f.request('/v1/connect', challenge, 'Bearer ' + 'b'.repeat(64))).toEqual(denied);
  const paired = await f.request('/v1/connect', challenge, f.proof);
  expect(paired.status).toBe(200);
  const session = `Bearer ${paired.value.token}`;
  expect(f.pairing.authorizes(session)).toBe(true);
  expect(await f.request('/v1/connect', await f.discover(), session)).toEqual(denied);
  expect((await f.request('/v1/connect', challenge, f.proof)).status).toBe(403);
});

it('expires idle sessions and refreshes their idle age on use', async () => {
  const f = fixture(), first = (await f.connect()).value.token!;
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS - 1);
  expect(f.pairing.authorizes(`Bearer ${first}`)).toBe(true);
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS - 1);
  expect(f.pairing.authorizes(`Bearer ${first}`)).toBe(true);
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  expect(f.pairing.authorizes(`Bearer ${first}`)).toBe(false);
});
it('pairs a 33rd browser by evicting the oldest idle session, preserving in-flight work', async () => {
  const f = fixture(), tokens: string[] = [];
  for (let i = 0; i < ENGINE_PAIRING_CAPACITY; i++) { tokens.push((await f.connect()).value.token!); f.advance(1); }
  const release = f.pairing.hold(`Bearer ${tokens[0]}`);
  expect((await f.connect()).status).toBe(200);
  expect(f.pairing.authorizes(`Bearer ${tokens[0]}`)).toBe(true);
  expect(f.pairing.authorizes(`Bearer ${tokens[1]}`)).toBe(false);
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  expect(f.pairing.authorizes(`Bearer ${tokens[0]}`)).toBe(true);
  release(); f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  expect(f.pairing.authorizes(`Bearer ${tokens[0]}`)).toBe(false);
});
it('names true capacity exhaustion and admits a new pairing after work settles', async () => {
  const f = fixture(), releases: Array<() => void> = [];
  for (let i = 0; i < ENGINE_PAIRING_CAPACITY; i++) releases.push(f.pairing.hold(`Bearer ${(await f.connect()).value.token!}`));
  expect(await f.connect()).toEqual({ status: 409, value: { code: 'pairing-capacity' } });
  releases[0]!();
  expect((await f.connect()).status).toBe(200);
});

it('protects a live task between HTTP requests until the task retires', async () => {
  const f = fixture(), token = (await f.connect()).value.token!;
  let active = true;
  f.pairing.protect(`Bearer ${token}`, 'task', () => active);
  f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  for (let i = 0; i < ENGINE_PAIRING_CAPACITY; i++) await f.connect();
  expect(f.pairing.authorizes(`Bearer ${token}`)).toBe(true);
  active = false; f.advance(ENGINE_PAIRING_IDLE_TTL_MS);
  expect(f.pairing.authorizes(`Bearer ${token}`)).toBe(false);
});

describe('desktopOrigin', () => {
  // The desktop app's page origin is one more exact pairing origin (docs/adr/0259-draft-adr-the-desktop-app-pairs-with-the-local-image-engine.md).
  // Only the exact string `gimpshop://app` is added: no other custom scheme, host or casing.




  const NEAR_MISSES = ['gimpshop://app.evil', 'gimpshop://other', 'GIMPSHOP://app', 'gimpshop://app/', 'gimpshop://app:1', 'gimpshop:', 'file://', 'null', ''];

  describe('allowedOrigin', () => {
    it('accepts exactly the desktop app origin', () => {
      expect(DESKTOP_APP_ORIGIN).toBe('gimpshop://app');
      expect(allowedOrigin(DESKTOP_APP_ORIGIN)).toBe(true);
    });

    it.each(NEAR_MISSES)('refuses %j', origin => {
      expect(allowedOrigin(origin)).toBe(false);
    });

    it('keeps the existing origins as before', () => {
      expect(allowedOrigin('http://127.0.0.1:5173')).toBe(true);
      expect(allowedOrigin('https://editor.example')).toBe(true);
      expect(allowedOrigin('http://localhost:5173')).toBe(false);
      expect(allowedOrigin('http://192.168.1.2:5173')).toBe(false);
      expect(allowedOrigin('https://editor.example/path')).toBe(false);
      expect(allowedOrigin('https://user:pass@editor.example')).toBe(false);
      expect(allowedOrigin('ftp://127.0.0.1')).toBe(false);
    });

    it('lets a worker be configured for the desktop origin and still refuses a near miss', () => {
      const make = (origin: string) => () => createGeneralImageWorkerService({ origin, token: 'a'.repeat(64), backend: {} as never, runner: {} as never });
      expect(make(DESKTOP_APP_ORIGIN)).not.toThrow();
      for (const origin of NEAR_MISSES) expect(make(origin)).toThrow(TypeError);
    });
  });

  describe('discovery refusal for the desktop app', () => {
    const host = '127.0.0.1:48732';
    function run(origin: string, allowed: string) {
      const request = { method: 'GET', url: '/v1/discover', headers: { origin, host }, socket: { remoteAddress: '127.0.0.1' } };
      const response = { writeHead: vi.fn(), end: vi.fn() };
      const replied = replyToRefusedDiscovery(request as unknown as IncomingMessage, response as unknown as ServerResponse, allowed, host);
      return { replied, response };
    }

    it('lets the desktop page read the anonymous refusal from an engine paired elsewhere', () => {
      const { replied, response } = run(DESKTOP_APP_ORIGIN, 'http://127.0.0.1:5173');
      expect(replied).toBe(true);
      expect(response.writeHead).toHaveBeenCalledWith(403, expect.objectContaining({ 'Access-Control-Allow-Origin': DESKTOP_APP_ORIGIN, Vary: 'Origin' }));
      expect(response.end).toHaveBeenCalledWith(JSON.stringify({ code: 'origin-refused' }));
    });

    it('leaves the desktop page to the exact-origin path when the engine is paired with it', () => {
      expect(run(DESKTOP_APP_ORIGIN, DESKTOP_APP_ORIGIN).replied).toBe(false);
    });

    it.each(NEAR_MISSES.filter(origin => origin !== ''))('gives %j nothing readable', origin => {
      const { replied, response } = run(origin, DESKTOP_APP_ORIGIN);
      expect(replied).toBe(false);
      expect(response.writeHead).not.toHaveBeenCalled();
    });
  });
});

describe('discoveryRefusal', () => {
  const allowed = 'http://127.0.0.1:5173', origin = 'http://127.0.0.1:43500', host = '127.0.0.1:48732';
  function fixture(overrides = {}) {
    const request = { method: 'GET', url: '/v1/discover', headers: { origin, host }, socket: { remoteAddress: '127.0.0.1' }, ...overrides };
    const response = { writeHead: vi.fn(), end: vi.fn() };
    return { response, run: () => replyToRefusedDiscovery(request as IncomingMessage, response as unknown as ServerResponse, allowed, host) };
  }
  it('exposes only a refusal to the exact requesting page, without pairing or provider information', () => {
    const f = fixture();
    expect(f.run()).toBe(true);
    expect(f.response.writeHead).toHaveBeenCalledWith(403, expect.objectContaining({ 'Access-Control-Allow-Origin': origin, Vary: 'Origin', 'Cache-Control': 'no-store' }));
    expect(f.response.end).toHaveBeenCalledWith(JSON.stringify({ code: 'origin-refused' }));
  });
  it.each([
    { method: 'OPTIONS' }, { method: 'POST' }, { url: '/v1/connect' }, { url: '/v1/status' }, { url: '/v1/turn' },
    { url: '/v1/discover?extra=true' }, { socket: { remoteAddress: '10.0.0.1' } },
    ...['null', '*', 'file:///tmp/editor', 'https://example.com/path', allowed].map(origin => ({ headers: { origin, host } })),
    { headers: { origin, host: 'untrusted.example' } },
  ])('does not relax the normal HTTP boundary for %j', overrides => {
    const f = fixture(overrides);
    expect(f.run()).toBe(false);
    expect(f.response.writeHead).not.toHaveBeenCalled();
    expect(f.response.end).not.toHaveBeenCalled();
  });
});

describe('service', () => {
  describe('general image worker pairing service', () => {
    it('creates only a 64-hex fragment pairing URI', () => {
      const service: GeneralImageWorkerService = createGeneralImageWorkerService({ token: 'a'.repeat(64), backend: { status: async () => ({ version: GENERAL_IMAGE_PROTOCOL, workerId: 'worker', runtime: 'ready', provider: 'openai', model: 'test', providerReady: true, modelRouting: { policyId: 'a'.repeat(64), plannerProvider: 'openai' as const, plannerAdapterRevision: 'openai-responses-v1' as const, routine: { model: 'test', maxCostMicrosPerCall: 21000 }, repair: { model: 'repair', maxCostMicrosPerCall: 210000 }, critic: { model: 'critic', maxCostMicrosPerCall: 21000 }, 'expert-critic': { model: 'expert', maxCostMicrosPerCall: 210000 }, maxRepairCallsPerTask: 8, maxConcurrentModelCalls: 4, maxInputTokens: 64000, maxOutputTokens: 8192 }, imageService: null }), propose: async request => ({ proposal: { kind: 'finish', outcome: 'unsupported', summary: 'x', unmet: [] }, receipt: { taskId: request.taskId, intentEpoch: request.intentEpoch, policyId: request.routingPolicyId, route: request.routing.route, model: request.routing.route === 'routine' ? 'test' : 'repair', reservedMicros: 1000, usage: { inputTokens: 100, outputTokens: 10, cachedInputTokens: 0, cacheWriteTokens: 0, estimatedCostMicros: 10 } } }), imageEdit: async () => ({ pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, summary: 'x', measurements: {}, chargedMicros: 1, costStatus: 'upper-bound' }) }, runner: { available: async () => true, experiment: async () => ({ kind: 'candidate', pixels: { width: 1, height: 1, rgbaBase64: 'AAAAAA==' }, report: { summary: 'x', measurements: {} } }), cancel: async () => undefined } });
      expect(service.pairUri).toBe('http://127.0.0.1:48732#' + 'a'.repeat(64));
      expect(() => createGeneralImageWorkerService({ token: 'bad', backend: {} as never, runner: {} as never })).toThrow();
    });
  });
});

describe('serviceScheduler', () => {
  describe('General Image worker scheduling', () => {
    it('does not let cancellation of an intermediate waiter bypass the running task', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const first = await scheduler.acquireTask('task', new AbortController().signal);
      const cancelled = new AbortController();
      const middle = scheduler.acquireTask('task', cancelled.signal);
      let thirdEntered = false;
      const third = scheduler.acquireTask('task', new AbortController().signal).then(release => { thirdEntered = true; return release; });
      cancelled.abort();
      await expect(middle).rejects.toMatchObject({ name: 'AbortError' });
      await Promise.resolve();
      expect(thirdEntered).toBe(false);
      first();
      const releaseThird = await third;
      expect(thirdEntered).toBe(true);
      releaseThird();
    });

    it('holds exclusive task work until all competing sources drain and preserves queue order', async () => {
      const scheduler = new GeneralImageServiceScheduler({ layerSourceConcurrency: 2 });
      const { signal } = new AbortController();
      const first = await scheduler.acquireTask('task', signal, 'layer-source');
      const second = await scheduler.acquireTask('task', signal, 'layer-source');
      const exclusiveEntered = vi.fn();
      const exclusive = scheduler.acquireTask('task', signal).then(release => {
        exclusiveEntered();
        return release;
      });
      const sourceEntered = vi.fn();
      const source = scheduler.acquireTask('task', signal, 'layer-source').then(release => {
        sourceEntered();
        return release;
      });

      first();
      const independent = await scheduler.acquireTask('independent', signal);
      independent();
      expect(scheduler.isTaskIdle('task')).toBe(false);
      expect(exclusiveEntered).not.toHaveBeenCalled();
      expect(sourceEntered).not.toHaveBeenCalled();

      second();
      const releaseExclusive = await exclusive;
      expect(sourceEntered).not.toHaveBeenCalled();
      releaseExclusive();
      (await source)();
      expect(scheduler.isTaskIdle('task')).toBe(true);
    });

    it('admits a queued layer source when its preceding exclusive waiter aborts', async () => {
      const scheduler = new GeneralImageServiceScheduler({ layerSourceConcurrency: 2 });
      const { signal } = new AbortController();
      const first = await scheduler.acquireTask('task', signal, 'layer-source');
      const controller = new AbortController();
      const exclusive = scheduler.acquireTask('task', controller.signal);
      const source = scheduler.acquireTask('task', signal, 'layer-source');

      controller.abort();
      await expect(exclusive).rejects.toMatchObject({ name: 'AbortError' });
      (await source)();
      expect(scheduler.isTaskIdle('task')).toBe(false);
      first();
      expect(scheduler.isTaskIdle('task')).toBe(true);
    });

    it('releases an aborted pool waiter without occupying a model slot', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      scheduler.setModelLimit(1);
      const first = await scheduler.acquireModel(new AbortController().signal);
      const cancelled = new AbortController();
      const middle = scheduler.acquireModel(cancelled.signal);
      const third = scheduler.acquireModel(new AbortController().signal);
      cancelled.abort();
      await expect(middle).rejects.toMatchObject({ name: 'AbortError' });
      first();
      const releaseThird = await third;
      releaseThird();
      const fourth = await scheduler.acquireModel(new AbortController().signal);
      fourth();
    });

    it('allows independent model work while local compute is occupied', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const local = await scheduler.acquireNative(new AbortController().signal);
      const model = await scheduler.acquireModel(new AbortController().signal);
      model();
      local();
    });
    it('runs queued interactive native work before background jobs without sharing the permit', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const { signal } = new AbortController();
      const running = await scheduler.acquireNative(signal, true);
      const background = vi.fn();
      const queued = scheduler.acquireNative(signal, true).then(release => { background(); return release; });
      const interactive = scheduler.acquireNative(signal);
      running();
      const releaseInteractive = await interactive;
      expect(background).not.toHaveBeenCalled();
      releaseInteractive();
      const releaseBackground = await queued;
      expect(background).toHaveBeenCalledOnce();
      releaseBackground();
    });
    it('bounds remote image work independently of local compute and removes aborted waiters', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const first = await scheduler.acquireImage(new AbortController().signal);
      const second = await scheduler.acquireImage(new AbortController().signal);
      const third = await scheduler.acquireImage(new AbortController().signal);
      const fourth = await scheduler.acquireImage(new AbortController().signal);
      const abort = new AbortController();
      const waiting = scheduler.acquireImage(abort.signal);
      const local = await scheduler.acquireNative(new AbortController().signal);
      abort.abort();
      await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
      local(); first(); second(); third(); fourth();
      const next = await scheduler.acquireImage(new AbortController().signal);
      next();
    });

    it('queues the fourth sandbox independently of the three running sandboxes', async () => {
      const scheduler = new GeneralImageServiceScheduler({ sandboxConcurrency: 3 });
      const { signal } = new AbortController();
      const releases = await Promise.all(Array.from({ length: 3 }, () => scheduler.acquireSandbox(signal)));
      const queued = vi.fn();
      const waiting = scheduler.acquireSandbox(signal).then(release => { queued(); return release; });
      await Promise.resolve();
      expect(queued).not.toHaveBeenCalled();
      const native = await scheduler.acquireNative(signal);
      native();
      releases[0]!();
      const release = await waiting;
      expect(queued).toHaveBeenCalledOnce();
      release();
      releases.forEach(done => done());
    });

    it.each(['acquireSam', 'acquireNative'] as const)('keeps the configured local queue for %s', async acquire => {
      const scheduler = new GeneralImageServiceScheduler({ maxLocalResourceWaiters: 20 });
      const { signal } = new AbortController();
      const first = await scheduler[acquire](signal);
      const waiting = Array.from({ length: 20 }, () => scheduler[acquire](signal).then(release => release()));
      await expect(scheduler[acquire](signal)).rejects.toBeInstanceOf(GeneralImageSchedulerBusyError);
      first();
      await Promise.all(waiting);
    });

    it('keeps task ordering independent of the single-child SAM queue', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const taskA = await scheduler.acquireTask('a', new AbortController().signal);
      const sam = await scheduler.acquireSam(new AbortController().signal);
      const taskB = await scheduler.acquireTask('b', new AbortController().signal);
      expect(scheduler.isTaskIdle('a')).toBe(false);
      expect(scheduler.isTaskIdle('b')).toBe(false);
      taskB(); sam(); taskA();
      expect(scheduler.isTaskIdle('a')).toBe(true);
      expect(scheduler.isTaskIdle('b')).toBe(true);
    });

    it.each(['acquireSam', 'acquireNative'] as const)('serializes %s owners with idempotent release', async acquire => {
      const scheduler = new GeneralImageServiceScheduler();
      const first = await scheduler[acquire](new AbortController().signal);
      const order: number[] = [];
      const second = scheduler[acquire](new AbortController().signal).then(release => { order.push(2); return release; });
      const third = scheduler[acquire](new AbortController().signal).then(release => { order.push(3); return release; });
      await Promise.resolve();
      expect(order).toEqual([]);
      first(); first();
      const releaseSecond = await second;
      expect(order).toEqual([2]);
      releaseSecond();
      const releaseThird = await third;
      expect(order).toEqual([2, 3]);
      releaseThird();
    });

    it('removes each repeatedly aborted task waiter without consuming queue capacity or releasing its owner', async () => {
      const scheduler = new GeneralImageServiceScheduler({ maxQueuedPerTask: 1 });
      const owner = await scheduler.acquireTask('task', new AbortController().signal);
      for (let i = 0; i < 20; i += 1) {
        const controller = new AbortController();
        const removeListener = vi.spyOn(controller.signal, 'removeEventListener');
        const waiting = scheduler.acquireTask('task', controller.signal);
        controller.abort(); controller.abort();
        await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
        expect(removeListener).toHaveBeenCalledWith('abort', expect.any(Function));
        expect(scheduler.isTaskIdle('task')).toBe(false);
      }
      let entered = false;
      const next = scheduler.acquireTask('task', new AbortController().signal).then(release => { entered = true; return release; });
      await Promise.resolve();
      expect(entered).toBe(false);
      owner();
      (await next)();
      expect(scheduler.isTaskIdle('task')).toBe(true);
    });

    it('rejects task overflow with a typed busy error while independent tasks progress', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const first = await scheduler.acquireTask('busy', new AbortController().signal);
      const second = scheduler.acquireTask('busy', new AbortController().signal);
      const third = scheduler.acquireTask('busy', new AbortController().signal);
      await expect(scheduler.acquireTask('busy', new AbortController().signal)).rejects.toBeInstanceOf(GeneralImageSchedulerBusyError);
      const independent = await scheduler.acquireTask('other', new AbortController().signal);
      independent();
      expect(scheduler.isTaskIdle('other')).toBe(true);
      expect(scheduler.isTaskIdle('busy')).toBe(false);
      first();
      (await second)();
      (await third)();
      expect(scheduler.isTaskIdle('busy')).toBe(true);
    });

    it('bounds resource waiters to eight and immediately reuses a cancelled queue position', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const owner = await scheduler.acquireNative(new AbortController().signal);
      const controllers = Array.from({ length: 8 }, () => new AbortController());
      const queued = controllers.map(controller => scheduler.acquireNative(controller.signal));
      await expect(scheduler.acquireNative(new AbortController().signal)).rejects.toMatchObject({ name: 'GeneralImageSchedulerBusyError', resource: 'native' });
      controllers[3].abort();
      await expect(queued[3]).rejects.toMatchObject({ name: 'AbortError' });
      const replacement = scheduler.acquireNative(new AbortController().signal);
      owner();
      for (let i = 0; i < queued.length; i += 1) if (i !== 3) (await queued[i])();
      (await replacement)();
    });

    it('refuses pre-aborted signals without creating task ownership', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const controller = new AbortController();
      controller.abort();
      await expect(scheduler.acquireTask('task', controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
      await expect(scheduler.acquireNative(controller.signal)).rejects.toMatchObject({ name: 'AbortError' });
      expect(scheduler.isTaskIdle('task')).toBe(true);
    });

    it('removes the final task queue only after its active owner releases', async () => {
      const scheduler = new GeneralImageServiceScheduler();
      const controller = new AbortController();
      const owner = await scheduler.acquireTask('task', controller.signal);
      controller.abort();
      expect(scheduler.isTaskIdle('task')).toBe(false);
      owner(); owner();
      expect(scheduler.isTaskIdle('task')).toBe(true);
      const next = await scheduler.acquireTask('task', new AbortController().signal);
      expect(scheduler.isTaskIdle('task')).toBe(false);
      next();
      expect(scheduler.isTaskIdle('task')).toBe(true);
    });

  });
});
