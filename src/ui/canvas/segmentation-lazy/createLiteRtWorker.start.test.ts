// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { describeLoadFailure, isModelStartFailure, needsConnection } from '@/lib/segmentation/modelStart';
import { loadWasmOnce, startWorkerScript, trackWorkerFetches } from './createLiteRtWorker';

const settle = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

/** A worker's global scope as the start code sees it. */
function workerScope() {
  const posted: unknown[] = [];
  const scope = { onmessage: null as ((event: MessageEvent) => void) | null, postMessage: (message: unknown) => { posted.push(message); }, close: vi.fn() };
  return { scope, posted, send: (data: unknown) => scope.onmessage!({ data } as MessageEvent) };
}

/** How each failed load reaches a worker's `import()` in Chromium, and what the server says when asked. */
const LOAD_FAILURES = {
  offline: { error: new TypeError('Failed to fetch dynamically imported module: http://localhost/w.js'), said: { offline: true, reason: 'Failed to fetch dynamically imported module: http://localhost/w.js' } },
  'a 404': { error: new TypeError('Failed to fetch dynamically imported module: http://localhost/w.js'), said: { offline: false, reason: 'Failed to fetch dynamically imported module: http://localhost/w.js (HTTP 404)' } },
  'a damaged file': { error: new SyntaxError('Unexpected token \'<\''), said: { offline: false, reason: 'Unexpected token \'<\' (the file arrived damaged or was refused)' } },
};

describe('the worker start code', () => {
  it('holds messages until the script loads, says it is ready, then hands them on in order', async () => {
    const { scope, posted, send } = workerScope();
    let loaded!: () => void;
    startWorkerScript(scope, () => new Promise<void>(resolve => { loaded = () => { scope.onmessage = handle; resolve(); }; }), vi.fn());
    const handle = vi.fn();
    send(1); send(2);
    loaded(); await settle();
    expect(posted).toEqual([{ liteRtStart: 'ready' }]);
    expect(handle.mock.calls.map(([event]) => (event as MessageEvent).data)).toEqual([1, 2]);
  });

  for (const [name, { error, said }] of Object.entries(LOAD_FAILURES)) {
    it(`reports a script that could not load (${name}) with its reason and whether the server answered, and closes`, async () => {
      const { scope, posted, send } = workerScope();
      const describeIt = vi.fn(async () => said);
      startWorkerScript(scope, () => Promise.reject(error), describeIt);
      send({ id: 1 });
      await settle();
      expect(describeIt).toHaveBeenCalledWith(error);
      expect(posted).toEqual([{ liteRtStart: 'failed', reason: said.reason, offline: said.offline }]);
      expect(scope.close).toHaveBeenCalledOnce();
    });
  }

  it('runs from its own source text, as the worker runs it, naming nothing from this module', async () => {
    const { scope, posted } = workerScope();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    new Function('self', 'load', 'describe', `(${startWorkerScript.toString()})(self, load, error => (${describeLoadFailure.toString()})('http://localhost/w.js', error));`)(
      scope, () => Promise.reject(new TypeError('offline')));
    await settle();
    expect(posted).toEqual([{ liteRtStart: 'failed', reason: 'offline', offline: true }]);
    vi.unstubAllGlobals();
  });

  it('ends its start as an ordinary failure, from its own source text, when the server never answers its question', async () => {
    vi.useFakeTimers();
    const { scope, posted } = workerScope();
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    new Function('self', 'load', 'describe', `(${startWorkerScript.toString()})(self, load, error => (${describeLoadFailure.toString()})('http://localhost/w.js', error));`)(
      scope, () => Promise.reject(new TypeError('Failed to fetch dynamically imported module')));
    await vi.advanceTimersByTimeAsync(4_900);
    expect(posted).toEqual([]);
    await vi.advanceTimersByTimeAsync(200);
    expect(posted).toEqual([{ liteRtStart: 'failed', reason: 'Failed to fetch dynamically imported module (the server did not answer in time)', offline: false }]);
    expect(scope.close).toHaveBeenCalledOnce();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

describe('why a file did not load', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const head = (answer: () => Promise<Response>) => { const fetch = vi.fn(answer); vi.stubGlobal('fetch', fetch); return fetch; };

  it('asks the server itself, past the service worker, and calls it offline only when the server cannot be reached', async () => {
    const fetch = head(async () => { throw new TypeError('Failed to fetch'); });
    await expect(describeLoadFailure('http://localhost/w.js', new TypeError('x'))).resolves.toEqual({ offline: true, reason: 'x' });
    expect(fetch).toHaveBeenCalledWith('http://localhost/w.js', expect.objectContaining({ method: 'HEAD', cache: 'no-store' }));
  });

  it('names a missing file by its status, and a file the server has as damaged or refused', async () => {
    head(async () => new Response(null, { status: 404 }));
    await expect(describeLoadFailure('http://localhost/w.js', new TypeError('x'))).resolves.toEqual({ offline: false, reason: 'x (HTTP 404)' });
    head(async () => new Response(null, { status: 200 }));
    await expect(describeLoadFailure('http://localhost/w.js', new SyntaxError('y'))).resolves.toEqual({ offline: false, reason: 'y (the file arrived damaged or was refused)' });
  });

  it('takes the browser at its word when it says it is offline', async () => {
    const fetch = head(async () => new Response(null));
    vi.stubGlobal('navigator', { onLine: false });
    await expect(describeLoadFailure('http://localhost/w.js', new TypeError('x'))).resolves.toEqual({ offline: true, reason: 'x' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

let workers: FakeWorker[], scripts: string[];
class FakeWorker extends EventTarget {
  terminated = 0;
  constructor() { super(); workers.push(this); }
  set onmessage(handler: (event: Event) => void) { this.addEventListener('message', handler); }
  terminate() { this.terminated++; }
}
const page = async () => { vi.resetModules(); return (await import('./createLiteRtWorker')).createLiteRtWorker; };
const say = (worker: Worker, data: unknown) => worker.dispatchEvent(new MessageEvent('message', { data }));
const errorsOf = (worker: Worker) => { const errors: string[] = []; worker.addEventListener('error', event => errors.push((event as ErrorEvent).message)); return errors; };

describe('the page end of a start', () => {
  beforeEach(() => {
    workers = []; scripts = [];
    vi.useFakeTimers();
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('Blob', class { constructor(parts: string[]) { scripts.push(parts.join('')); } });
    URL.createObjectURL = () => 'blob:x';
    URL.revokeObjectURL = () => undefined;
  });
  afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

  it('starts the worker with the start code and the server check, marked for a timed runtime start', async () => {
    (await page())('/w.js');
    expect(scripts[0]).toContain('self.gimpshopLiteRtStart = true;');
    expect(scripts[0]).toContain(startWorkerScript.name);
    expect(scripts[0]).toContain(describeLoadFailure.name);
  });

  it('ends a start whose script could not load offline at once, saying it needs a connection, and stops the worker', async () => {
    const worker = (await page())('/w.js'), errors = errorsOf(worker), heard = vi.fn();
    worker.onmessage = heard;
    say(worker, { liteRtStart: 'failed', reason: 'Failed to fetch dynamically imported module', offline: true });
    expect(errors).toHaveLength(1);
    expect(needsConnection(errors[0])).toBe(true);
    expect((worker as unknown as FakeWorker).terminated).toBe(1);
    expect(heard).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600_000);
    expect(errors).toHaveLength(1);
  });

  it('ends a start whose script is missing or damaged at once, without asking an online device for a connection', async () => {
    const worker = (await page())('/w.js'), errors = errorsOf(worker);
    say(worker, { liteRtStart: 'failed', reason: 'Failed to fetch dynamically imported module (HTTP 404)', offline: false });
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('(failed): Failed to fetch dynamically imported module (HTTP 404)');
    expect(needsConnection(errors[0])).toBe(false);
    expect((worker as unknown as FakeWorker).terminated).toBe(1);
  });

  it('never times a script or a runtime download, however long it takes', async () => {
    const worker = (await page())('/w.js'), errors = errorsOf(worker);
    vi.advanceTimersByTime(3_600_000);
    say(worker, { liteRtStart: 'ready' });
    say(worker, { liteRtStart: 'fetching', loaded: 0 });
    vi.advanceTimersByTime(3_600_000);
    say(worker, { liteRtStart: 'fetching', loaded: 262_144 });
    vi.advanceTimersByTime(3_600_000);
    expect(errors).toEqual([]);
    expect((worker as unknown as FakeWorker).terminated).toBe(0);
  });

  it('times a runtime start from when all its bytes are here, and ends one that takes a minute', async () => {
    const worker = (await page())('/w.js'), errors = errorsOf(worker);
    say(worker, { liteRtStart: 'loading' });
    vi.advanceTimersByTime(30_000);
    say(worker, { liteRtStart: 'loaded' });
    vi.advanceTimersByTime(600_000);
    expect(errors).toEqual([]);
    say(worker, { liteRtStart: 'loading' });
    vi.advanceTimersByTime(59_000);
    expect(errors).toEqual([]);
    vi.advanceTimersByTime(1_000);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/\(timed-out\): The model runtime did not start in time/);
    expect(needsConnection(errors[0])).toBe(false);
    expect((worker as unknown as FakeWorker).terminated).toBe(1);
  });

  it('never ends a worker that is downloading a model: the start clock waits while any download is open', async () => {
    const worker = (await page())('/w.js'), errors = errorsOf(worker), heard = vi.fn();
    worker.onmessage = heard;
    say(worker, { liteRtFetches: 1 });
    say(worker, { liteRtStart: 'loading' });
    vi.advanceTimersByTime(3_600_000);
    expect(errors).toEqual([]);
    say(worker, { liteRtFetches: 0 });
    vi.advanceTimersByTime(55_000);
    expect(errors).toEqual([]);
    vi.advanceTimersByTime(5_000);
    expect(errors).toHaveLength(1);
    expect(heard).not.toHaveBeenCalled();
  });

  it('stops timing a worker its owner ended', async () => {
    const worker = (await page())('/w.js'), failed = vi.fn();
    worker.addEventListener('error', failed);
    say(worker, { liteRtStart: 'loading' });
    worker.terminate();
    vi.advanceTimersByTime(600_000);
    expect(failed).not.toHaveBeenCalled();
  });
});

describe('a worker\'s downloads, as the page counts them', () => {
  const scope = (answer: Response | Error) => {
    const posted: number[] = [];
    const target = { fetch: vi.fn(async () => { if (answer instanceof Error) throw answer; return answer; }) as unknown as typeof fetch, postMessage: (message: { liteRtFetches: number }) => { posted.push(message.liteRtFetches); } };
    trackWorkerFetches(target);
    return { target, posted };
  };

  it('keeps a download open while it waits for its answer, and while its body is read to the end', async () => {
    const { target, posted } = scope(new Response(new Uint8Array(8)));
    const answer = target.fetch('/m.tflite');
    expect(posted).toEqual([1]);
    const reader = (await answer).body!.getReader();
    expect(posted).toEqual([1, 0]);
    const first = reader.read();
    expect(posted).toEqual([1, 0, 1]);
    await first;
    while (!(await reader.read()).done);
    expect(posted).toEqual([1, 0, 1, 0]);
  });

  it('closes it when the whole body is read at once, when it is cancelled, and when the fetch fails or answers with an error', async () => {
    let s = scope(new Response('x'));
    await (await s.target.fetch('/a')).arrayBuffer();
    expect(s.posted).toEqual([1, 0, 1, 0]);
    s = scope(new Response('x'));
    const reader = (await s.target.fetch('/a')).body!.getReader();
    void reader.read();
    await reader.cancel();
    expect(s.posted).toEqual([1, 0, 1, 0]);
    s = scope(new TypeError('Failed to fetch'));
    await expect(s.target.fetch('/a')).rejects.toThrow('Failed to fetch');
    expect(s.posted).toEqual([1, 0]);
    s = scope(new Response('missing', { status: 404 }));
    await s.target.fetch('/a');
    expect(s.posted).toEqual([1, 0]);
  });

  it('does not hold the start clock for a body nobody reads yet, and counts it again while it is read', async () => {
    // Upscale fetches its model beside the runtime start and reads it only once the runtime has started.
    const { target, posted } = scope(new Response(new Uint8Array(8)));
    const response = await target.fetch('/m.tflite');
    expect(posted.at(-1)).toBe(0);
    const whole = response.arrayBuffer();
    expect(posted.at(-1)).toBe(1);
    await whole;
    expect(posted.at(-1)).toBe(0);
  });

  it('keeps a read that has stalled open, since it may still move', async () => {
    const { target, posted } = scope(new Response(new ReadableStream<Uint8Array>({ pull: () => new Promise(() => {}) })));
    void (await target.fetch('/m.tflite')).body!.getReader().read();
    await new Promise(done => setTimeout(done, 0));
    expect(posted.at(-1)).toBe(1);
  });
});

describe('a runtime load', () => {
  const blocked = () => {
    let calls = 0;
    const module = { loadLiteRt: vi.fn(async () => {
      if (++calls === 1) throw new WebAssembly.CompileError('WebAssembly.instantiate(): Refused to compile or instantiate WebAssembly module');
    }) };
    return module;
  };
  afterEach(() => { vi.unstubAllGlobals(); });

  it('rejects a blocked WebAssembly as a model-start failure, and loads again on the next call', async () => {
    const module = blocked();
    await expect(loadWasmOnce(module, 'http://localhost/litert-wasm/')).rejects.toSatisfy(isModelStartFailure);
    await expect(loadWasmOnce(module, 'http://localhost/litert-wasm/')).resolves.toBeUndefined();
    expect(module.loadLiteRt).toHaveBeenCalledTimes(2);
  });

  /** A started worker, its messages to the page, and a server that answers each runtime file. */
  const started = (answer: (url: string, init?: RequestInit) => Promise<Response>) => {
    const posted: { liteRtStart?: string }[] = [], fetched: string[] = [];
    vi.stubGlobal('gimpshopLiteRtStart', true);
    vi.stubGlobal('postMessage', (message: { liteRtStart?: string }) => { posted.push(message); });
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => { fetched.push(`${init?.method ?? 'GET'} ${url}`); return answer(url, init); }));
    return { posted, fetched, states: () => posted.map(message => message.liteRtStart).filter(state => state && state !== 'fetching' || false) };
  };
  const WASM = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  const serve = async (url: string) => new Response(url.endsWith('.wasm') ? WASM : 'self.ModuleFactory = () => ({});');

  it('fetches the runtime\'s script and bytes first, untimed, then hands the bytes to the runtime and times only its start', async () => {
    const { posted, fetched, states } = started(serve);
    let given: unknown;
    const module = { supportsFeature: vi.fn(async () => true), loadLiteRt: vi.fn(async () => { given = (globalThis as { Module?: { wasmBinary?: unknown } }).Module?.wasmBinary; }) };
    await loadWasmOnce(module, 'http://localhost/litert-wasm/');
    await settle();
    expect(fetched).toEqual(['GET http://localhost/litert-wasm/litert_wasm_internal.js', 'GET http://localhost/litert-wasm/litert_wasm_internal.wasm']);
    expect(given).toEqual(WASM);
    expect(posted[0]).toEqual({ liteRtStart: 'fetching', loaded: 0 });
    expect(states()).toEqual(['loading', 'loaded']);
    expect((globalThis as { Module?: { wasmBinary?: unknown } }).Module?.wasmBinary).toBeUndefined();
  });

  it('fetches the build LiteRT itself picks for a browser without relaxed SIMD', async () => {
    const { fetched } = started(serve);
    await loadWasmOnce({ supportsFeature: async () => false, loadLiteRt: vi.fn(async () => undefined) }, 'http://localhost/litert-wasm');
    expect(fetched[1]).toBe('GET http://localhost/litert-wasm/litert_wasm_compat_internal.wasm');
  });

  it('ends at once, offline, when the runtime cannot be fetched and the server cannot be reached; the next call fetches again', async () => {
    let online = false;
    const { states } = started(async url => { if (!online) throw new TypeError('Failed to fetch'); return serve(url); });
    const module = { supportsFeature: async () => true, loadLiteRt: vi.fn(async () => undefined) };
    const error = await loadWasmOnce(module, 'http://localhost/litert-wasm/').catch((caught: unknown) => caught);
    expect(needsConnection(error)).toBe(true);
    expect(module.loadLiteRt).not.toHaveBeenCalled();
    online = true;
    await expect(loadWasmOnce(module, 'http://localhost/litert-wasm/')).resolves.toBeUndefined();
    await settle();
    expect(states()).toEqual(['loaded', 'loading', 'loaded']);
  });

  it('ends at once, without asking for a connection, when a runtime file is missing (404)', async () => {
    started(async (url, init) => url.endsWith('.wasm') || init?.method === 'HEAD' ? new Response(null, { status: 404 }) : serve(url));
    const error = await loadWasmOnce({ supportsFeature: async () => true, loadLiteRt: vi.fn() }, 'http://localhost/litert-wasm/').catch((caught: unknown) => caught);
    expect(isModelStartFailure(error)).toBe(true);
    expect(needsConnection(error)).toBe(false);
    expect(String(error)).toContain('litert_wasm_internal.wasm: HTTP 404 (HTTP 404)');
  });

  it('ends without asking for a connection when the runtime arrives damaged', async () => {
    started(serve);
    const module = { supportsFeature: async () => true, loadLiteRt: vi.fn(async () => { throw new WebAssembly.CompileError('WebAssembly.instantiate(): expected magic word'); }) };
    const error = await loadWasmOnce(module, 'http://localhost/litert-wasm/').catch((caught: unknown) => caught);
    expect(isModelStartFailure(error)).toBe(true);
    expect(needsConnection(error)).toBe(false);
  });

  it('lets workers that start together take turns on each runtime file, so one downloads it', async () => {
    const names: string[] = [];
    let turn = Promise.resolve();
    vi.stubGlobal('navigator', { onLine: true, locks: { request: (name: string, work: () => Promise<unknown>) => { names.push(name); const mine = turn.then(work); turn = mine.then(() => undefined, () => undefined); return mine; } } });
    started(serve);
    await loadWasmOnce({ supportsFeature: async () => true, loadLiteRt: vi.fn(async () => undefined) }, 'http://localhost/litert-wasm/');
    expect(names).toEqual(['gimpshop-litert-runtime http://localhost/litert-wasm/litert_wasm_internal.js', 'gimpshop-litert-runtime http://localhost/litert-wasm/litert_wasm_internal.wasm']);
  });

  it('waits for the service worker to store a runtime file only while another worker waits its turn for it', async () => {
    // Storage is full: the service worker never stores anything.
    const match = vi.fn(async (_url: string) => undefined);
    vi.stubGlobal('caches', { match });
    const entries = vi.spyOn(performance, 'getEntriesByName').mockReturnValue([{ workerStart: 1 } as unknown as PerformanceEntry]);
    const wasm = 'gimpshop-litert-runtime http://localhost/litert-wasm/litert_wasm_internal.wasm';
    // Another worker waits for the .wasm until it has seen two checks; nobody waits for the .js.
    vi.stubGlobal('navigator', { onLine: true, locks: {
      request: (_name: string, work: () => Promise<unknown>) => work(),
      query: async () => ({ held: [], pending: match.mock.calls.length < 2 ? [{ name: wasm }] : [] }),
    } });
    started(serve);
    await loadWasmOnce({ supportsFeature: async () => true, loadLiteRt: vi.fn(async () => undefined) }, 'http://localhost/litert-wasm/');
    expect(match.mock.calls.map(([url]) => url)).toEqual(['http://localhost/litert-wasm/litert_wasm_internal.wasm', 'http://localhost/litert-wasm/litert_wasm_internal.wasm']);
    entries.mockRestore();
  });
});
