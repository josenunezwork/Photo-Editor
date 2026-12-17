// Both ends of a LiteRT worker: the page starts it and watches its threads, and the worker loads LiteRT and compiles on them.
import { asModelStartFailure, describeLoadFailure, modelStartError, type ModelStartEnd } from '@/lib/segmentation/modelStart';

/** How a model worker tells the page that its threads are working, finished, or broken. */
type LiteRtThreadState = 'busy' | 'idle' | 'failed';

/**
 * How a model worker tells the page where its start is. Its script loaded (`ready`) or did not (`failed`, `offline` when
 * the server could not be reached). Its runtime's bytes are arriving (`fetching`, never timed), all of them are here and
 * the runtime is starting (`loading`, timed), or that start is over, whichever way it went (`loaded`). A runtime that
 * fails to start is the worker's own answer to give, since some workers fall back without it.
 */
type LiteRtStartState = 'ready' | 'failed' | 'fetching' | 'loading' | 'loaded';
interface LiteRtStartMessage {
  readonly liteRtStart: LiteRtStartState;
  readonly reason?: string;
  readonly offline?: boolean;
  /** `fetching`: bytes of the current runtime file received so far. */
  readonly loaded?: number;
}
/** How many of the worker's downloads are open (createLiteRtWorker.ts `trackWorkerFetches`). */
interface LiteRtFetchMessage { readonly liteRtFetches: number }

/**
 * A runtime's start, from all of its bytes being here to its being ready, has a minute. Counted in checks, as threads
 * are, so a laptop that slept is not a stuck start, and only while the worker has no download open.
 */
const START_CHECK_MS = 5_000, START_CHECKS = 12;

/** A model run takes seconds. This long without an answer means its threads are stuck. */
const THREAD_CHECK_MS = 5_000, THREAD_CHECKS = 12;
/** Set after a thread failure, for the life of the page: later workers use one thread. */
let threadsRetired = false;

/**
 * A worker waiting on a stuck thread cannot time itself out, so the page does. The worker then fails like any other and
 * its owner starts a new one, on one thread. Counted in checks, so a laptop that slept through a run is not a stuck one.
 */
function watchThreads(worker: Worker): void {
  let timer = undefined as ReturnType<typeof setInterval> | undefined;
  const retire = (message: string) => {
    threadsRetired = true;
    clearInterval(timer);
    worker.dispatchEvent(new ErrorEvent('error', { message }));
  };
  worker.addEventListener('message', (event: MessageEvent<{ liteRtThreads?: LiteRtThreadState } | null>) => {
    const state = event.data?.liteRtThreads;
    if (!state) return;
    event.stopImmediatePropagation();
    clearInterval(timer);
    if (state === 'failed') { retire('An on-device model failed on several threads.'); return; }
    if (state === 'idle') return;
    let checks = 0;
    timer = setInterval(() => { if (++checks === THREAD_CHECKS) retire('An on-device model stopped answering.'); }, THREAD_CHECK_MS);
  });
  const terminate = worker.terminate.bind(worker);
  worker.terminate = () => { clearInterval(timer); terminate(); };
}

interface StartScope {
  onmessage: ((event: MessageEvent) => void) | null;
  postMessage(message: LiteRtStartMessage): void;
  close(): void;
}
type LoadFailure = { readonly offline: boolean; readonly reason: string };

/**
 * The worker's first code, run from its source text, so it names nothing from this module. Messages that arrive while
 * the script loads wait, then go to the script's handler in order. Loading the script is a download and is not timed. A
 * script that cannot load (offline before it was stored, a 404, a damaged file) is reported with whether the server
 * could be reached, and the worker closes: a failed import in a worker is not an error event the page sees, so without
 * the report every request would wait forever.
 */
export function startWorkerScript(scope: StartScope, load: () => Promise<unknown>, describe: (error: unknown) => Promise<LoadFailure>): void {
  const queued: MessageEvent[] = [];
  const queue = (event: MessageEvent) => { queued.push(event); };
  scope.onmessage = queue;
  load().then(() => {
    scope.postMessage({ liteRtStart: 'ready' });
    const handle = scope.onmessage;
    if (handle && handle !== queue) for (const event of queued) handle(event);
  }, async (error: unknown) => {
    const said = await describe(error).catch(() => ({ offline: false, reason: String(error) }));
    scope.postMessage({ liteRtStart: 'failed', reason: said.reason || 'The model worker did not load.', offline: said.offline });
    scope.close();
  });
}

/**
 * Ends a start the worker reports as failed at once, as an `error` event whose message says why (modelStart.ts). Times
 * only a runtime's start, once all of its bytes are here: a download that is still moving, or may still move, is never
 * a failure, and the clock waits while the worker has any download open, so it never ends a worker that is downloading a
 * model. Owners already end their requests and drop the worker on `error`, so their next request starts a new one:
 * trying again needs no reload.
 */
function watchStart(worker: Worker): void {
  let timer = undefined as ReturnType<typeof setInterval> | undefined, over = false, downloads = 0;
  const stopTimer = () => { clearInterval(timer); timer = undefined; };
  const fail = (end: ModelStartEnd, reason: string) => {
    if (over) return;
    over = true; stopTimer();
    worker.dispatchEvent(new ErrorEvent('error', { message: modelStartError(end, reason).message }));
    worker.terminate();
  };
  const time = () => {
    stopTimer();
    let checks = 0;
    timer = setInterval(() => {
      if (downloads > 0) { checks = 0; return; }
      if (++checks === START_CHECKS) fail('timed-out', 'The model runtime did not start in time.');
    }, START_CHECK_MS);
  };
  worker.addEventListener('message', (event: MessageEvent<Partial<LiteRtStartMessage & LiteRtFetchMessage> | null>) => {
    const data = event.data;
    if (typeof data?.liteRtFetches === 'number') { event.stopImmediatePropagation(); downloads = data.liteRtFetches; return; }
    const state = data?.liteRtStart;
    if (!state) return;
    event.stopImmediatePropagation();
    if (state === 'failed') fail(data?.offline ? 'offline' : 'failed', data?.reason ?? 'The model worker did not load.');
    else if (state === 'loading') time();
    else stopTimer();
  });
  const terminate = worker.terminate.bind(worker);
  worker.terminate = () => { over = true; stopTimer(); terminate(); };
}

/** `threads` is for a worker whose model runs on the CPU for seconds; it applies on a cross-origin isolated page. */
export function createLiteRtWorker(workerUrl: string, { threads = false } = {}): Worker {
  // LiteRT uses importScripts; import the shared ESM graph inside a classic worker in both build modes.
  if (typeof URL.createObjectURL !== 'function') return new Worker(workerUrl, { type: 'module' });
  const url = JSON.stringify(new URL(workerUrl, globalThis.location.href).toString());
  const threaded = threads && globalThis.crossOriginIsolated && !threadsRetired;
  const bootstrap = URL.createObjectURL(new Blob([
    `${threaded ? 'self.gimpshopLiteRtThreads = true; ' : ''}self.gimpshopLiteRtStart = true; `
    + `(${startWorkerScript.toString()})(self, () => import(${url}), error => (${describeLoadFailure.toString()})(${url}, error));`,
  ], { type: 'text/javascript' }));
  try {
    const worker = new Worker(bootstrap);
    watchStart(worker);
    if (threaded) watchThreads(worker);
    return worker;
  } finally { URL.revokeObjectURL(bootstrap); }
}

interface FetchScope {
  fetch: typeof fetch;
  postMessage(message: LiteRtFetchMessage): void;
  gimpshopLiteRtFetches?: true;
}
type Reads = Record<'arrayBuffer' | 'blob' | 'bytes' | 'formData' | 'json' | 'text', ((...args: unknown[]) => Promise<unknown>) | undefined>;

/**
 * Counts this worker's open downloads for the page: a fetch while it waits for its answer, and its body while it is
 * being read, until the end, a failure or a cancel. While any is open the page's start clock waits; a read that has
 * stalled stays open, since it may still move. A body nobody is reading is not a download in progress, so it does not
 * hold the clock: upscale fetches its model beside the runtime start and reads it only once the runtime has started.
 */
export function trackWorkerFetches(scope: FetchScope): void {
  if (scope.gimpshopLiteRtFetches) return;
  scope.gimpshopLiteRtFetches = true;
  const original = scope.fetch.bind(scope);
  let open = 0;
  const change = (by: number) => { open += by; scope.postMessage({ liteRtFetches: open }); };
  scope.fetch = async (...args: Parameters<typeof fetch>) => {
    change(1);
    let response: Response;
    try { response = await original(...args); } finally { change(-1); }
    const body = response.body;
    if (!response.ok || !body) return response;
    const reads = response as unknown as Reads;
    // A runtime may read a whole body through its own reader; that read is already counted.
    let whole = false;
    for (const name of ['arrayBuffer', 'blob', 'bytes', 'formData', 'json', 'text'] as const) {
      const read = reads[name];
      if (read) reads[name] = (...more: unknown[]) => { whole = true; change(1); return read.apply(response, more).finally(() => change(-1)); };
    }
    const getReader = body.getReader.bind(body) as () => ReadableStreamDefaultReader<Uint8Array>;
    (body as { getReader: () => ReadableStreamDefaultReader<Uint8Array> }).getReader = () => {
      const reader = getReader();
      if (whole) return reader;
      const next = reader.read.bind(reader), cancel = reader.cancel.bind(reader);
      let reading = false;
      const close = () => { if (reading) { reading = false; change(-1); } };
      reader.read = () => {
        if (!reading) { reading = true; change(1); }
        return next().then(part => { if (part.done) close(); return part; }, (error: unknown) => { close(); throw error; });
      };
      reader.cancel = (reason?: unknown) => { close(); return cancel(reason); };
      return reader;
    };
    return response;
  };
}

interface Disposable { delete(): void }
interface CpuModel<Input, Output> extends Disposable { run(input: Input): Promise<Output> }
interface LiteRtLoader {
  loadLiteRt(path: string, options?: { threads?: boolean }): Promise<unknown>;
  /** LiteRT's own check, which picks the build it loads; the bytes fetched first must be that build's. */
  supportsFeature?(feature: 'relaxedSimd'): Promise<boolean>;
}
interface LiteRtCompiler<Input, Output> {
  loadAndCompile(model: Uint8Array, options: { accelerator: 'wasm'; cpuOptions?: { numThreads: number } }): Promise<CpuModel<Input, Output>>;
}
interface RuntimeHost {
  Module?: Record<string, unknown>;
  ModuleFactory?: unknown;
  Worker: typeof Worker;
  fetch: typeof fetch;
  /** Set by `createLiteRtWorker`, and only where a stuck thread can be noticed from outside. */
  gimpshopLiteRtThreads?: boolean;
  /** Set by `createLiteRtWorker`: the page times this worker's runtime start. */
  gimpshopLiteRtStart?: boolean;
  postMessage(message: { liteRtThreads: LiteRtThreadState } | LiteRtStartMessage | LiteRtFetchMessage): void;
}

/** Long enough to start the threaded build; its bytes are already here. The one-thread build takes over after it. */
const THREAD_START_LIMIT_MS = 30_000;
/** A deleted model's threads return to the pool a moment later, as messages. */
const THREAD_RETURN_MS = 1_000;
/** The name emscripten gives its pthread workers. */
const POOL_WORKER = 'em-pthread';
/** At most one progress report per this many bytes of a runtime file. */
const PROGRESS_BYTES = 256 * 1024;
/** How long a worker that downloaded a runtime file waits for the service worker to have stored it for the next one. */
const STORE_WAIT_MS = 2_000, STORE_CHECK_MS = 100;

const loadedWasm = new WeakMap<LiteRtLoader, Map<string, Promise<void>>>();
/** Present once a module runs the threaded build. One model at a time holds the pool. */
const threadPools = new WeakMap<object, { readonly threads: number; held: boolean }>();

const host = () => globalThis as unknown as RuntimeHost;

/**
 * Threads for one CPU model: half the cores, at most four, so the page, the GPU process and other workers keep the rest.
 * Four is where the object model stops gaining. One on a device that reports 4 GB or less: the model alone needs about
 * 1.4 GB, and each thread adds to it. Browsers that do not report memory are not limited.
 */
export function liteRtThreadCount(device: { readonly hardwareConcurrency?: number; readonly deviceMemory?: number } = navigator): number {
  if (device.deviceMemory !== undefined && device.deviceMemory <= 4) return 1;
  return Math.max(1, Math.min(4, Math.floor((device.hardwareConcurrency || 1) / 2)));
}

/**
 * One line the LiteRT runtime writes to stdout or stderr. Emscripten sends stderr to `console.error`
 * by default, so the native runtime's start-up notes ("INFO: Creating LiteRT environment", "WARNING:
 * NPU accelerator could not be loaded") read as page errors on every idle warm-up. Its own INFO,
 * VERBOSE, DEBUG and WARNING lines are diagnostics and go to `console.debug`; an ERROR or FATAL line,
 * or any unprefixed stderr text (an Emscripten abort), stays an error. A failed load still rejects
 * `loadLiteRt` and reaches the caller as an error regardless of what was logged.
 */
export function routeLiteRtLog(line: string, stream: 'out' | 'err', sink: Pick<Console, 'debug' | 'error'> = console): void {
  if (/^(?:INFO|VERBOSE|DEBUG|WARNING):/.test(line) || (stream === 'out' && !/^(?:ERROR|FATAL):/.test(line))) sink.debug(line);
  else sink.error(line);
}

const noteOneThread = (error: unknown): void => routeLiteRtLog(`WARNING: On-device models use one thread: ${String(error)}`, 'err');

/**
 * Emscripten reads its options from the global `Module`, once per load. In a worker it cannot tell where its script came
 * from, so it is told where the `.wasm` is. Returns the options, so bytes handed over in them can be let go afterwards.
 */
function prepareModule(wasmUrl: string, options: Record<string, unknown> = {}): Record<string, unknown> {
  const { Module } = host();
  const prepared = {
    ...(/^[a-z]+:/i.test(wasmUrl) ? { locateFile: (path: string) => new URL(path, wasmUrl).href } : {}),
    ...Module,
    print: (line: string) => routeLiteRtLog(line, 'out'),
    printErr: (line: string) => routeLiteRtLog(line, 'err'),
    mainScriptUrlOrBlob: undefined,
    ...options,
  };
  host().Module = prepared;
  return prepared;
}

/** The script and `.wasm` that LiteRT itself picks for this path and browser (its `load`). */
async function runtimeFiles(module: LiteRtLoader, wasmUrl: string, threaded: boolean): Promise<{ readonly js: string; readonly wasm: string }> {
  const base = new URL(wasmUrl, (globalThis as { location?: { href: string } }).location?.href);
  let js = base.href;
  if (!base.pathname.endsWith('.js')) {
    const name = threaded ? 'litert_wasm_threaded_internal'
      : await module.supportsFeature?.('relaxedSimd') === false ? 'litert_wasm_compat_internal' : 'litert_wasm_internal';
    js = new URL(`${name}.js`, base.href.endsWith('/') ? base.href : `${base.href}/`).href;
  }
  return { js, wasm: js.replace(/\.js$/, '.wasm') };
}

/** A fetch that errored, as a model-start failure that says whether the server could be reached. */
async function loadFailure(url: string, error: unknown): Promise<Error> {
  const { offline, reason } = await describeLoadFailure(url, error);
  return modelStartError(offline ? 'offline' : 'failed', `${url.slice(url.lastIndexOf('/') + 1)}: ${reason}`);
}

/**
 * A service worker stores what it served a moment after the last byte, so a worker waiting its turn for the file can
 * read that copy rather than the line. The wait is only for such a worker: with none, or once none is left, it ends.
 */
async function untilStored(url: string, othersWaiting: () => Promise<boolean>): Promise<void> {
  const entry = globalThis.performance?.getEntriesByName?.(url, 'resource').at(-1) as PerformanceResourceTiming | undefined;
  if (!entry?.workerStart || typeof caches === 'undefined') return;
  for (let waited = 0; waited < STORE_WAIT_MS; waited += STORE_CHECK_MS) {
    if (!(await othersWaiting())) return;
    if (await caches.match(url).catch(() => undefined)) return;
    await new Promise(resolve => setTimeout(resolve, STORE_CHECK_MS));
  }
}

/**
 * One runtime file, read whole and never timed, with progress for the page. A fetch that errors ends at once with its
 * reason; one that stalls keeps waiting, as any download does, until its owner gives up. Workers that start together
 * take turns per file (Web Locks), so the first downloads it and the rest read the copy the service worker stored.
 */
async function fetchRuntimeFile(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const locks = (globalThis as { navigator?: { locks?: LockManager } }).navigator?.locks;
  const name = `gimpshop-litert-runtime ${url}`;
  const othersWaiting = async () => Boolean((await locks?.query?.().catch(() => undefined))?.pending?.some(lock => lock.name === name));
  const read = async (): Promise<Uint8Array<ArrayBuffer>> => {
    host().postMessage({ liteRtStart: 'fetching', loaded: 0 });
    let response: Response;
    try { response = await host().fetch(url, { credentials: 'same-origin' }); } catch (error) { throw await loadFailure(url, error); }
    if (!response.ok || !response.body) {
      await response.body?.cancel().catch(() => undefined);
      throw await loadFailure(url, new Error(`HTTP ${response.status}`));
    }
    const reader = response.body.getReader(), parts: Uint8Array[] = [];
    let loaded = 0, told = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        parts.push(value);
        loaded += value.byteLength;
        if (loaded - told >= PROGRESS_BYTES) { told = loaded; host().postMessage({ liteRtStart: 'fetching', loaded }); }
      }
    } catch (error) { throw await loadFailure(url, error); }
    const bytes = new Uint8Array(loaded);
    let at = 0;
    for (const part of parts) { bytes.set(part, at); at += part.byteLength; }
    await untilStored(url, othersWaiting);
    return bytes;
  };
  return locks ? locks.request(name, read) : read();
}

/** The runtime's bytes, script first so that its `importScripts` later reads a stored copy. Returns the `.wasm`. */
async function fetchRuntime(module: LiteRtLoader, wasmUrl: string, threaded: boolean): Promise<Uint8Array<ArrayBuffer>> {
  const files = await runtimeFiles(module, wasmUrl, threaded);
  await fetchRuntimeFile(files.js);
  return fetchRuntimeFile(files.wasm);
}

/**
 * Starts the threaded build, or rejects and leaves the scope as it was. Emscripten waits for its pool without a limit
 * and does not listen for a pool worker that fails to start, so this race is what ends a start that cannot finish.
 */
async function loadThreaded(module: LiteRtLoader, wasmUrl: string, threads: number, wasmBinary?: Uint8Array): Promise<void> {
  const scope = host(), BaseWorker = scope.Worker, pool: Worker[] = [];
  const start = { over: false, fail: null as ((error: Error) => void) | null };
  const failed = new Promise<never>((_, reject) => { start.fail = reject; });
  void failed.catch(() => undefined);
  const timer = setTimeout(() => start.fail!(new Error('LiteRT threads did not start in time.')), THREAD_START_LIMIT_MS);
  scope.Worker = class extends BaseWorker {
    constructor(url: string | URL, options?: WorkerOptions) {
      const pooled = options?.name === POOL_WORKER;
      // A thread beyond the pool starts only when this worker returns to its event loop, and the runtime would wait for
      // it here instead. Refusing it turns that deadlock into an error.
      if (pooled && start.over) throw new Error('LiteRT asked for more threads than it started.');
      super(url, options);
      if (!pooled) return;
      pool.push(this);
      this.addEventListener('error', event => {
        if (start.over) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        start.fail!(new Error('A LiteRT thread failed to start.'));
      });
    }
  };
  // `loadLiteRt` takes the factory from the global scope and can be retried only if the factory itself rejects.
  let factory: unknown;
  Object.defineProperty(scope, 'ModuleFactory', {
    configurable: true,
    get: () => typeof factory === 'function' ? (options: unknown) => Promise.race([(factory as (options: unknown) => unknown)(options), failed]) : factory,
    set: (next: unknown) => { factory = next; },
  });
  // Emscripten sizes its pool from the core count, and LiteRT gives that many threads to a model that does not say.
  const claimCores = (value: number) => Object.defineProperty(navigator, 'hardwareConcurrency', { value, configurable: true });
  claimCores(threads);
  // Without its own address, emscripten starts its threads from this worker's, which is not the runtime.
  const options = prepareModule(wasmUrl, {
    mainScriptUrlOrBlob: new URL('litert_wasm_threaded_internal.js', wasmUrl).href,
    ...(wasmBinary ? { wasmBinary } : {}),
  });
  try {
    await module.loadLiteRt(wasmUrl, { threads: true });
    // Models that do not ask for threads stay on one.
    claimCores(1);
  } catch (error) {
    for (const worker of pool) worker.terminate();
    scope.Worker = BaseWorker;
    delete (navigator as { hardwareConcurrency?: number }).hardwareConcurrency;
    throw error;
  } finally {
    start.over = true;
    clearTimeout(timer);
    delete scope.ModuleFactory;
    delete options.wasmBinary;
  }
}

/** Reports to the page around work that could wait on a thread, so a wait that never ends is ended from there. */
async function watched<T>(work: () => Promise<T>): Promise<T> {
  host().postMessage({ liteRtThreads: 'busy' });
  try { return await work(); }
  finally { host().postMessage({ liteRtThreads: 'idle' }); }
}

/**
 * LiteRT itself owns one runtime per page or worker; never ask it to load twice. Inside a started worker its bytes are
 * fetched first, untimed, and the page times only its start. A load that fails (offline, a 404, a damaged file,
 * WebAssembly blocked) rejects with a model-start failure (modelStart.ts) and is tried again on the next call.
 */
export function loadWasmOnce(module: LiteRtLoader, wasmUrl: string): Promise<void> {
  let paths = loadedWasm.get(module); if (!paths) { paths = new Map(); loadedWasm.set(module, paths); }
  const existing = paths.get(wasmUrl); if (existing) return existing;
  const timed = host().gimpshopLiteRtStart === true;
  const threads = host().gimpshopLiteRtThreads && globalThis.crossOriginIsolated ? liteRtThreadCount() : 1;
  const begin = () => { if (timed) host().postMessage({ liteRtStart: 'loading' }); };
  const loadOne = async () => {
    const wasmBinary = timed ? await fetchRuntime(module, wasmUrl, false) : undefined;
    begin();
    const options = prepareModule(wasmUrl, wasmBinary ? { wasmBinary } : {});
    try { await module.loadLiteRt(wasmUrl); } finally { delete options.wasmBinary; }
  };
  const loadPool = async () => {
    const wasmBinary = timed ? await fetchRuntime(module, wasmUrl, true) : undefined;
    begin();
    await watched(() => loadThreaded(module, wasmUrl, threads, wasmBinary));
  };
  const attempt = (threads === 1 ? loadOne() : loadPool().then(
    () => { threadPools.set(module, { threads, held: false }); },
    (error: unknown) => { noteOneThread(error); return loadOne(); },
  )).catch((error: unknown) => { throw asModelStartFailure(error); });
  paths.set(wasmUrl, attempt);
  void attempt.catch(() => { if (paths!.get(wasmUrl) === attempt) paths!.delete(wasmUrl); })
    .finally(() => { if (timed) host().postMessage({ liteRtStart: 'loaded' }); });
  return attempt;
}

/**
 * Compiles for the CPU, on threads when this worker has them free and on one otherwise. Both give the same numbers. A
 * second model gets one thread while the first holds the pool, because two would need more threads than were started.
 */
export async function compileForCpu<Input, Output>(module: LiteRtCompiler<Input, Output>, bytes: Uint8Array): Promise<CpuModel<Input, Output>> {
  const pool = threadPools.get(module);
  if (!pool || pool.held) return module.loadAndCompile(bytes, { accelerator: 'wasm' });
  pool.held = true;
  const model = await watched(() => module.loadAndCompile(bytes, { accelerator: 'wasm', cpuOptions: { numThreads: pool.threads } }))
    .catch((error: unknown) => {
      // Its threads may still be running, so the pool stays held.
      noteOneThread(error);
      return null;
    });
  if (!model) return module.loadAndCompile(bytes, { accelerator: 'wasm' });
  return {
    run: input => watched(() => model.run(input)).catch((error: unknown) => {
      host().postMessage({ liteRtThreads: 'failed' });
      throw error;
    }),
    delete() {
      model.delete();
      setTimeout(() => { pool.held = false; }, THREAD_RETURN_MS);
    },
  };
}

// Inside a started worker, before any of its downloads begin: the page's start clock must know about them.
if (host().gimpshopLiteRtStart === true) trackWorkerFetches(host());
