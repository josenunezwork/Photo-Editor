// Both ends of a LiteRT worker: the page starts it and watches its threads, and the worker loads LiteRT and compiles on them.

/** How a model worker tells the page that its threads are working, finished, or broken. */
type LiteRtThreadState = 'busy' | 'idle' | 'failed';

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

/** `threads` is for a worker whose model runs on the CPU for seconds; it applies on a cross-origin isolated page. */
export function createLiteRtWorker(workerUrl: string, { threads = false } = {}): Worker {
  // LiteRT uses importScripts; import the shared ESM graph inside a classic worker in both build modes.
  if (typeof URL.createObjectURL !== 'function') return new Worker(workerUrl, { type: 'module' });
  const url = new URL(workerUrl, globalThis.location.href).toString();
  const threaded = threads && globalThis.crossOriginIsolated && !threadsRetired;
  const bootstrap = URL.createObjectURL(new Blob([
    `${threaded ? 'self.gimpshopLiteRtThreads = true; ' : ''}const queued = []; self.onmessage = event => queued.push(event); import(${JSON.stringify(url)}).then(() => { const handle = self.onmessage; for (const event of queued) handle(event); }).catch(error => { throw error; });`,
  ], { type: 'text/javascript' }));
  try {
    const worker = new Worker(bootstrap);
    if (threaded) watchThreads(worker);
    return worker;
  } finally { URL.revokeObjectURL(bootstrap); }
}

interface Disposable { delete(): void }
interface CpuModel<Input, Output> extends Disposable { run(input: Input): Promise<Output> }
interface LiteRtLoader { loadLiteRt(path: string, options?: { threads?: boolean }): Promise<unknown> }
interface LiteRtCompiler<Input, Output> {
  loadAndCompile(model: Uint8Array, options: { accelerator: 'wasm'; cpuOptions?: { numThreads: number } }): Promise<CpuModel<Input, Output>>;
}
interface RuntimeHost {
  Module?: Record<string, unknown>;
  ModuleFactory?: unknown;
  Worker: typeof Worker;
  /** Set by `createLiteRtWorker`, and only where a stuck thread can be noticed from outside. */
  gimpshopLiteRtThreads?: boolean;
  postMessage(message: { liteRtThreads: LiteRtThreadState }): void;
}

/** Long enough for the 9.4 MB build on a slow line; the one-thread build takes over after it. */
const THREAD_START_LIMIT_MS = 30_000;
/** A deleted model's threads return to the pool a moment later, as messages. */
const THREAD_RETURN_MS = 1_000;
/** The name emscripten gives its pthread workers. */
const POOL_WORKER = 'em-pthread';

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
 * from, so it is told where the `.wasm` is.
 */
function prepareModule(wasmUrl: string, options: Record<string, unknown> = {}): void {
  const { Module } = host();
  host().Module = {
    ...(/^[a-z]+:/i.test(wasmUrl) ? { locateFile: (path: string) => new URL(path, wasmUrl).href } : {}),
    ...Module,
    print: (line: string) => routeLiteRtLog(line, 'out'),
    printErr: (line: string) => routeLiteRtLog(line, 'err'),
    mainScriptUrlOrBlob: undefined,
    ...options,
  };
}

/**
 * Starts the threaded build, or rejects and leaves the scope as it was. Emscripten waits for its pool without a limit
 * and does not listen for a pool worker that fails to start, so this race is what ends a start that cannot finish.
 */
async function loadThreaded(module: LiteRtLoader, wasmUrl: string, threads: number): Promise<void> {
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
  prepareModule(wasmUrl, { mainScriptUrlOrBlob: new URL('litert_wasm_threaded_internal.js', wasmUrl).href });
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
  }
}

/** Reports to the page around work that could wait on a thread, so a wait that never ends is ended from there. */
async function watched<T>(work: () => Promise<T>): Promise<T> {
  host().postMessage({ liteRtThreads: 'busy' });
  try { return await work(); }
  finally { host().postMessage({ liteRtThreads: 'idle' }); }
}

/** LiteRT itself owns one runtime per page or worker; never ask it to load twice. */
export function loadWasmOnce(module: LiteRtLoader, wasmUrl: string): Promise<void> {
  let paths = loadedWasm.get(module); if (!paths) { paths = new Map(); loadedWasm.set(module, paths); }
  const existing = paths.get(wasmUrl); if (existing) return existing;
  const threads = host().gimpshopLiteRtThreads && globalThis.crossOriginIsolated ? liteRtThreadCount() : 1;
  const loadOne = async () => { prepareModule(wasmUrl); await module.loadLiteRt(wasmUrl); };
  const attempt = threads === 1 ? loadOne() : watched(() => loadThreaded(module, wasmUrl, threads)).then(
    () => { threadPools.set(module, { threads, held: false }); },
    (error: unknown) => { noteOneThread(error); return loadOne(); },
  );
  paths.set(wasmUrl, attempt);
  void attempt.catch(() => { if (paths!.get(wasmUrl) === attempt) paths!.delete(wasmUrl); });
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
