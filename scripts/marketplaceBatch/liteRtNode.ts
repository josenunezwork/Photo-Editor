// Loads the browser's own LiteRT runtime (the same `@litertjs/core` package and WASM files the editor ships) inside
// Node, so a command-line run and the browser execute one model file on one runtime. LiteRT's loader expects a
// browser or worker global scope: it calls `importScripts` (or adds a <script>) and then reads `self.ModuleFactory`.
// Node provides neither, so this adapter supplies both for the duration of the load and evaluates the vendored
// script from disk. Nothing is fetched; inference runs on this machine's CPU through WASM.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { runInThisContext } from 'node:vm';

export interface LiteRtNodeTensor { delete(): void; data(): Promise<Float32Array | Uint8Array | Int32Array> }
export interface LiteRtNodeCompiledModel { delete(): void; run(input: { delete(): void }): Promise<LiteRtNodeTensor[]> }
export interface LiteRtNodeModule {
  loadLiteRt(path: string): Promise<unknown>;
  loadAndCompile(model: Uint8Array, options: { accelerator: 'wasm' }): Promise<LiteRtNodeCompiledModel>;
  Tensor: new (data: Float32Array, shape: number[]) => { delete(): void };
}

/** The directory holding the package's WASM pair; the same files `public/litert-wasm/` copies for the browser. */
export function liteRtWasmDirectory(): string {
  const require = createRequire(import.meta.url);
  return join(dirname(require.resolve('@litertjs/core/package.json')), 'wasm');
}

let loading: Promise<LiteRtNodeModule> | null = null;

/** One page-global LiteRT per process, as in the browser: concurrent callers share the first load. */
export function loadLiteRtInNode(): Promise<LiteRtNodeModule> {
  loading ??= (async () => {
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
    host.importScripts = (url: string): void => { runInThisContext(readFileSync(url.startsWith('file:') ? new URL(url) : url, 'utf8'), { filename: url }); };
    // LiteRT probes for a WebGPU device while loading; Node has none, and CPU inference is the intended path here.
    const warn = console.warn;
    console.warn = (...args: unknown[]) => { if (!(typeof args[0] === 'string' && args[0].startsWith('Failed to create default WebGPU device'))) warn(...args); };
    try {
      const module = (await import('@litertjs/core')) as unknown as LiteRtNodeModule;
      await module.loadLiteRt(directory + '/');
      return module;
    } finally {
      console.warn = warn;
      if (!hadImport) delete host.importScripts;
      if (!hadSelf) delete host.self;
      if (!hadRequire) delete host.require;
      if (!hadDirname) delete host.__dirname;
    }
  })();
  void loading.catch(() => { loading = null; });
  return loading;
}
