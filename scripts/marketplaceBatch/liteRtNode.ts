// Loads the browser's own LiteRT runtime (the same `@litertjs/core` package and WASM files the editor ships) inside
// Node, so a command-line run and the browser execute one model file on one runtime. LiteRT's loader expects a
// browser or worker global scope: it calls `importScripts` (or adds a <script>) and then reads `self.ModuleFactory`.
// Node provides neither, so this adapter supplies both for the duration of the load and evaluates the vendored
// script from disk. Nothing is fetched; inference runs on this machine's CPU through WASM.
//
// The package ships a threaded build too. Its pthreads are Node worker threads that load the build's JS by path, and
// the package is `"type": "module"`, so Node would read that file as ES module and the worker would fail with
// "require is not defined". The adapter therefore keeps one copy of that JS (only the JS; the workers receive the
// compiled WASM from this thread) under a `.cjs` name in the model cache, keyed by package version and checked
// against the package file's SHA-256 on every load, and points emscripten's `mainScriptUrlOrBlob` at it. A `.cjs`
// file is CommonJS whatever the nearest package.json says, so no folder copy or package.json shim is needed.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { availableParallelism, homedir } from 'node:os';
import { dirname, isAbsolute, join, normalize, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runInThisContext } from 'node:vm';

export interface LiteRtNodeTensor { delete(): void; data(): Promise<Float32Array | Uint8Array | Int32Array> }
export interface LiteRtNodeCompiledModel { delete(): void; run(input: { delete(): void }): Promise<LiteRtNodeTensor[]> }
export interface LiteRtNodeCompileOptions { accelerator: 'wasm'; cpuOptions?: { numThreads?: number } }
export interface LiteRtNodeModule {
  loadLiteRt(path: string, options?: { threads?: boolean }): Promise<unknown>;
  unloadLiteRt(): void;
  loadAndCompile(model: Uint8Array, options: LiteRtNodeCompileOptions): Promise<LiteRtNodeCompiledModel>;
  Tensor: new (data: Float32Array, shape: number[]) => { delete(): void };
}

const THREADED_JS = 'litert_wasm_threaded_internal.js';
const HOLDOUT_PATH_RE = /held-?out|hold-?out/iu;

/** Opt-in switch for the macOS native PyTorch MPS IS-Net runner on CLI Method runs; defaults off (LiteRT WASM). */
export const OBJECT_MODEL_NATIVE_ENV = 'GIMPSHOP_OBJECT_MODEL_NATIVE';
/** Optional explicit Python executable for the native IS-Net runner; otherwise `sam31-python` from engine.json is used. */
export const OBJECT_MODEL_NATIVE_PYTHON_ENV = 'GIMPSHOP_OBJECT_MODEL_NATIVE_PYTHON';

function isTrustedAbsolutePath(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 1024 && isAbsolute(value)
    && !value.includes('\0') && !HOLDOUT_PATH_RE.test(value) && normalize(value) === value;
}

/**
 * True only on macOS when `GIMPSHOP_OBJECT_MODEL_NATIVE` is explicitly enabled (`on`, `1`, or `true`).
 * Defaults off everywhere so LiteRT WASM remains the byte-identical reference until saved-Look equivalence is settled.
 */
export function isNativeObjectModelEnabled(env: NodeJS.ProcessEnv = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'darwin') return false;
  const raw = env[OBJECT_MODEL_NATIVE_ENV]?.trim().toLowerCase();
  return raw === 'on' || raw === '1' || raw === 'true';
}

export interface NativeObjectModelLookupDeps {
  readonly isFile?: (path: string) => boolean;
  readonly readText?: (path: string) => string | null;
  readonly home?: string;
}

const defaultIsFile = (path: string): boolean => {
  try { return statSync(path).isFile(); } catch { return false; }
};
const defaultReadText = (path: string): string | null => {
  try { return readFileSync(path, 'utf8'); } catch { return null; }
};

/**
 * Resolves the Python executable for the CLI native IS-Net runner, or null when the switch is off, non-macOS, or no
 * trusted executable is configured. Checks `GIMPSHOP_OBJECT_MODEL_NATIVE_PYTHON` first, then `sam31-python` /
 * `lama-python` in `~/.config/gimpshop/engine.json` (`GIMPSHOP_ENGINE_SETTINGS`).
 */
export function resolveNativeObjectModelPython(
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  deps: NativeObjectModelLookupDeps = {},
): string | null {
  if (!isNativeObjectModelEnabled(env, platform)) return null;
  const isFile = deps.isFile ?? defaultIsFile;
  const explicit = env[OBJECT_MODEL_NATIVE_PYTHON_ENV]?.trim();
  if (explicit) return isTrustedAbsolutePath(explicit) && isFile(explicit) ? explicit : null;
  const settingsPath = env.GIMPSHOP_ENGINE_SETTINGS?.trim() || join(deps.home ?? homedir(), '.config', 'gimpshop', 'engine.json');
  if (HOLDOUT_PATH_RE.test(settingsPath)) return null;
  const text = (deps.readText ?? defaultReadText)(settingsPath);
  if (text === null) return null;
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { return null; }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  for (const key of ['sam31-python', 'lama-python'] as const) {
    const candidate = record[key];
    if (isTrustedAbsolutePath(candidate) && isFile(candidate)) return candidate;
  }
  return null;
}

/**
 * Resolves the repository's read-only `desktop/native/isnetNative.py` script, or null when absent or untrusted.
 */
export function resolveNativeObjectModelRunnerPath(
  repoRoot?: string,
  isFile: (path: string) => boolean = defaultIsFile,
): string | null {
  const root = repoRoot ? resolve(repoRoot) : resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const candidate = normalize(join(root, 'desktop', 'native', 'isnetNative.py'));
  return isTrustedAbsolutePath(candidate) && isFile(candidate) ? candidate : null;
}

/** `GIMPSHOP_MODEL_CACHE` moves the cache; otherwise it sits beside other per-user caches. */
export function localModelCacheDirectory(env: NodeJS.ProcessEnv = process.env): string {
  return env.GIMPSHOP_MODEL_CACHE ? resolve(env.GIMPSHOP_MODEL_CACHE) : join(homedir(), '.cache', 'gimpshop', 'models');
}

/** The directory holding the package's WASM pair; the same files `public/litert-wasm/` copies for the browser. */
export function liteRtWasmDirectory(): string {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve('@litertjs/core/package.json')), 'wasm');
}

/** The most threads that one process takes unasked: the measured knee for the object model. */
const MOST_THREADS = 8;

/**
 * Threads for the shared runtime: `max(1, min(8, floor(cores / 2)))`, so two commands at once never ask for more
 * than the cores. Whoever starts many workers gives each its share (`applyLiteRtThreadsForWorkers`).
 * `GIMPSHOP_OBJECT_MODEL_THREADS` overrides it with a whole number (at most 16); `off` or 0 selects the
 * single-thread build. One thread also means the single-thread build: the threaded one would only add its worker memory.
 */
export function liteRtNodeThreadCount(env: NodeJS.ProcessEnv = process.env, cores = availableParallelism()): number {
  const raw = env.GIMPSHOP_OBJECT_MODEL_THREADS?.trim().toLowerCase();
  if (raw === 'off') return 0;
  if (raw && /^\d+$/.test(raw)) return Math.min(16, Number(raw));
  return Math.max(1, Math.min(MOST_THREADS, Math.floor(cores / 2)));
}

/**
 * The thread count for each of `workers` parallel method workers: `clamp(floor(cores / workers), 1, 8)`, so one worker
 * on an 18-core machine runs 8 threads and eighteen run 1 each. Returns `undefined` when the person set
 * `GIMPSHOP_OBJECT_MODEL_THREADS` (any value, including `off`): that always wins.
 */
export function liteRtNodeThreadsForWorkers(workers: number, env: NodeJS.ProcessEnv = process.env, cores = availableParallelism()): number | undefined {
  if (env.GIMPSHOP_OBJECT_MODEL_THREADS?.trim()) return undefined;
  return Math.max(1, Math.min(MOST_THREADS, Math.floor(cores / Math.max(1, workers))));
}

/**
 * Sets `GIMPSHOP_OBJECT_MODEL_THREADS` for the workers forked from now on (they inherit the environment) and returns
 * the function that restores the previous state. A no-op when the person already set it.
 */
export function applyLiteRtThreadsForWorkers(workers: number, env: NodeJS.ProcessEnv = process.env, cores = availableParallelism()): () => void {
  const threads = liteRtNodeThreadsForWorkers(workers, env, cores);
  if (threads === undefined) return () => {};
  const before = env.GIMPSHOP_OBJECT_MODEL_THREADS;
  env.GIMPSHOP_OBJECT_MODEL_THREADS = String(threads);
  return () => { if (before === undefined) delete env.GIMPSHOP_OBJECT_MODEL_THREADS; else env.GIMPSHOP_OBJECT_MODEL_THREADS = before; };
}

/** The threaded loader as a `.cjs` file in the cache, rewritten when it is missing or differs from the package's. */
export function threadedLoaderScript(cacheDirectory = localModelCacheDirectory()): string {
  const directory = liteRtWasmDirectory();
  const source = readFileSync(join(directory, THREADED_JS));
  const digest = createHash('sha256').update(source).digest('hex');
  const require = createRequire(import.meta.url);
  const version = (require('@litertjs/core/package.json') as { version: string }).version;
  const folder = join(cacheDirectory, `litert-${version}-${digest.slice(0, 12)}`);
  const path = join(folder, THREADED_JS.replace(/\.js$/, '.cjs'));
  try {
    if (createHash('sha256').update(readFileSync(path)).digest('hex') === digest) return path;
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  mkdirSync(folder, { recursive: true });
  const part = `${path}.${process.pid}.part`;
  writeFileSync(part, source);
  renameSync(part, path);
  return path;
}

export interface LoadLiteRtInNodeOptions {
  /** 0 loads the single-thread build; N ≥ 1 loads the threaded build with an N-worker pool. Default: the env/core formula. */
  readonly threads?: number;
  /** Test seam: the pthread worker script. A broken script exercises the single-thread fallback. */
  readonly workerScript?: string;
  /** Where the `.cjs` worker copy lives. Default: the model cache. */
  readonly cacheDirectory?: string;
}

let loading: Promise<LiteRtNodeModule> | null = null;
let loadedThreads = 0;
let terminateWorkers = null as (() => void) | null;

/** Threads the loaded runtime runs a model on: 1 for the single-thread build (or before any load). */
export function liteRtNodeThreads(): number { return Math.max(1, loadedThreads); }

/** How long the threaded build may take to start its workers before the single-thread build replaces it. */
const THREAD_START_LIMIT_MS = 20_000;

/**
 * One page-global LiteRT per process, as in the browser: concurrent callers share the first load, and the first
 * caller's options decide the build. Models compiled without `cpuOptions` run on one thread, so callers that did not
 * ask for threads compute exactly as before. When the threaded build does not start (its workers fail to load, the
 * runtime refuses threads, or the start takes too long) the single-thread build replaces it, with one stderr line.
 */
export function loadLiteRtInNode(options: LoadLiteRtInNodeOptions = {}): Promise<LiteRtNodeModule> {
  loading ??= (async () => {
    const threads = options.threads ?? liteRtNodeThreadCount();
    let module = (await import('@litertjs/core')) as unknown as LiteRtNodeModule;
    if (threads > 0) {
      const startup = { fail: null as ((error: unknown) => void) | null };
      try {
        const script = options.workerScript ?? threadedLoaderScript(options.cacheDirectory);
        const failed = new Promise<never>((_, reject) => { startup.fail = reject; });
        await withNodeHost({ threads, workerScript: script, startup }, () => withinLimit(Promise.race([module.loadLiteRt(liteRtWasmDirectory() + '/', { threads: true }), failed]), THREAD_START_LIMIT_MS));
        startup.fail = null;
        loadedThreads = threads;
        return wrapCompile(module);
      } catch (error) {
        startup.fail = () => undefined;
        terminateWorkers?.(); terminateWorkers = null;
        console.error(`LiteRT threads did not start (${(error instanceof Error ? error.message : String(error)).split('\n')[0]}); using the single-thread build.`);
        // A load stuck on its workers cannot be unloaded, and the package allows one load per instance: take a fresh one.
        try { module.unloadLiteRt(); } catch {
          const entry = createRequire(import.meta.url).resolve('@litertjs/core');
          module = (await import(/* @vite-ignore */ `${pathToFileURL(entry).href}?single-thread`)) as LiteRtNodeModule;
        }
      }
    }
    await withNodeHost({ threads: 0 }, () => module.loadLiteRt(liteRtWasmDirectory() + '/'));
    loadedThreads = 0;
    return wrapCompile(module);
  })();
  void loading.catch(() => { loading = null; });
  return loading;
}

/**
 * Ends the runtime and its worker threads so the process can exit. Compiled models from it are invalid afterwards;
 * the next `loadLiteRtInNode` loads a fresh runtime.
 */
export async function unloadLiteRtInNode(): Promise<void> {
  const pending = loading; loading = null;
  if (!pending) return;
  const module = await pending.catch(() => null);
  if (!module) return;
  module.unloadLiteRt();
  terminateWorkers?.(); terminateWorkers = null;
  loadedThreads = 0;
}

function wrapCompile(module: LiteRtNodeModule): LiteRtNodeModule {
  return {
    loadLiteRt: module.loadLiteRt,
    unloadLiteRt: module.unloadLiteRt,
    Tensor: module.Tensor,
    loadAndCompile: (model, compile) => module.loadAndCompile(model, { ...compile, cpuOptions: { numThreads: 1, ...compile.cpuOptions } }),
  };
}

function withinLimit<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const limit = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no start within ${ms / 1000} s`)), ms); timer.unref(); });
  return Promise.race([work, limit]).finally(() => clearTimeout(timer));
}

async function withNodeHost<T>(setup: { threads: number; workerScript?: string; startup?: { fail: ((error: unknown) => void) | null } }, work: () => Promise<T>): Promise<T> {
  // The DOM typings declare `self`; in Node it is an ordinary, absent global this adapter supplies and removes.
  const host = globalThis as unknown as Record<string, unknown> & { Module?: Record<string, unknown> };
  const hadSelf = 'self' in host, hadImport = 'importScripts' in host, hadRequire = 'require' in host, hadDirname = '__dirname' in host;
  const directory = liteRtWasmDirectory();
  if (!hadSelf) host.self = globalThis;
  // Emscripten's Node branch reads its .wasm with `require('node:fs')` relative to `__dirname`, both CommonJS globals.
  if (!hadRequire) host.require = createRequire(join(directory, 'loader.cjs'));
  if (!hadDirname) host.__dirname = directory;
  // The emscripten loader sees Node and would otherwise print runtime notes through console.error.
  host.Module = { ...host.Module, print: () => undefined, printErr: (line: string) => { if (/^(?:ERROR|FATAL):/.test(line)) console.error(line); } };
  const navigatorHost = (globalThis as { navigator?: object }).navigator;
  const workers: { terminate(): unknown }[] = [];
  let WorkerBefore: unknown;
  if (setup.threads > 0) {
    // Emscripten's pthread workers load this script, and it sizes its pool from navigator.hardwareConcurrency (every
    // core, each worker instantiating the module). Pin the pool to the threads this process will use.
    host.Module.mainScriptUrlOrBlob = setup.workerScript;
    if (navigatorHost) Object.defineProperty(navigatorHost, 'hardwareConcurrency', { value: setup.threads, configurable: true });
    // Emscripten assigns globalThis.Worker = worker_threads.Worker while loading; a setter keeps track of each worker
    // it makes so `unloadLiteRtInNode` can end them (pool workers are unref'd, running pthreads are not).
    WorkerBefore = Object.getOwnPropertyDescriptor(host, 'Worker');
    Object.defineProperty(host, 'Worker', {
      configurable: true,
      get: () => undefined,
      set: (Base: new (...args: unknown[]) => { terminate(): unknown; on(event: 'error', listener: (error: unknown) => void): unknown; listenerCount(event: 'error'): number }) => {
        const startup = setup.startup;
        const Tracked = class extends Base {
          constructor(...args: unknown[]) {
            super(...args);
            workers.push(this);
            // Emscripten's handler rethrows a worker error, which would end the process; while the runtime is
            // starting, the error instead fails the start so the single-thread build can take over.
            // A worker whose script fails to load errors before emscripten listens, so this listener catches that too.
            this.on('error', (error: unknown) => { if (startup?.fail) startup.fail(error); else if (this.listenerCount('error') === 1) throw error; });
            let handler = null as ((error: unknown) => void) | null;
            Object.defineProperty(this, 'onerror', {
              configurable: true,
              get: () => (error: unknown) => { if (startup?.fail) startup.fail(error); else handler?.(error); },
              set: (next: (error: unknown) => void) => { handler = next; },
            });
          }
        };
        Object.defineProperty(host, 'Worker', { configurable: true, writable: true, value: Tracked });
      },
    });
  } else delete host.Module.mainScriptUrlOrBlob;
  host.importScripts = (url: string): void => { runInThisContext(readFileSync(url.startsWith('file:') ? new URL(url) : url, 'utf8'), { filename: url }); };
  // LiteRT probes for a WebGPU device while loading; Node has none, and CPU inference is the intended path here.
  const warn = console.warn;
  console.warn = (...args: unknown[]) => { if (!(typeof args[0] === 'string' && args[0].startsWith('Failed to create default WebGPU device'))) warn(...args); };
  try {
    return await work();
  } finally {
    console.warn = warn;
    if (navigatorHost && setup.threads > 0) delete (navigatorHost as { hardwareConcurrency?: number }).hardwareConcurrency;
    if (setup.threads > 0) {
      // Emscripten reads `Worker` again whenever its pool runs short, so the tracked class stays once it is set.
      if (Object.getOwnPropertyDescriptor(host, 'Worker')?.set) {
        if (WorkerBefore) Object.defineProperty(host, 'Worker', WorkerBefore as PropertyDescriptor); else delete host.Worker;
      }
      terminateWorkers = () => { for (const worker of workers.splice(0)) void worker.terminate(); };
    }
    if (!hadImport) delete host.importScripts;
    if (!hadSelf) delete host.self;
    if (!hadRequire) delete host.require;
    if (!hadDirname) delete host.__dirname;
  }
}
