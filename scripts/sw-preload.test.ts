import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import { offlinePreloadPlugin, rewriteServiceWorkerVersion } from './sw-build';

interface CacheQueryEvent {
  data: { type: string; urls: unknown };
  ports: { postMessage: (value: boolean) => void }[];
  waitUntil: (promise: Promise<void>) => void;
}

function workerQuery(cached: ReadonlySet<string>) {
  // Like a browser, every listener of a type runs: sw.js answers messages in more than one place.
  const handlers: { type: string; handler: (event: CacheQueryEvent) => void }[] = [];
  const match = vi.fn(async (url: string) => cached.has(url) ? { status: 200 } : undefined);
  const open = vi.fn(async () => ({ match }));
  runInNewContext(readFileSync('public/sw.js', 'utf8'), {
    self: {
      addEventListener: (type: string, handler: (event: CacheQueryEvent) => void) => handlers.push({ type, handler }),
      location: { origin: 'https://editor.test' },
      registration: { scope: 'https://editor.test/' },
    },
    caches: { open }, URL,
  });
  return {
    open, match,
    async query(urls: unknown, type = 'GIMPSHOP_PRELOAD_CACHED') {
      const postMessage = vi.fn();
      const waiting: Promise<void>[] = [];
      for (const { type: listened, handler } of handlers) {
        if (listened === 'message') handler({ data: { type, urls }, ports: [{ postMessage }], waitUntil: (promise) => { waiting.push(promise); } });
      }
      await Promise.all(waiting);
      return postMessage;
    },
  };
}

describe('worker preload cache query', () => {
  const url = 'https://editor.test/assets/editor.js';
  it('admits only complete closures in the active cache, with the same Vary policy as fetch', async () => {
    const worker = workerQuery(new Set([url]));
    expect(await worker.query([url])).toHaveBeenCalledWith(true);
    expect(worker.open).toHaveBeenCalledWith(`gimpshop-shell:${encodeURIComponent('https://editor.test/')}:gimpshop-dev`);
    expect(worker.match).toHaveBeenCalledWith(url, { ignoreVary: true });
    expect(await worker.query([url, 'https://editor.test/agent-lazy/run.js'])).toHaveBeenCalledWith(false);
  });

  it.each([null, ['https://foreign.test/run.js'], [url + '?token=secret'], [5], ['invalid'], Array(2049).fill(url)])('refuses invalid query %s without opening the cache', async (urls) => {
    const worker = workerQuery(new Set([url]));
    expect(await worker.query(urls)).toHaveBeenCalledWith(false);
    expect(worker.open).not.toHaveBeenCalled();
  });

  it('ignores unrelated messages and refuses storage errors', async () => {
    const worker = workerQuery(new Set([url]));
    expect(await worker.query([url], 'unrelated')).not.toHaveBeenCalled();
    worker.open.mockRejectedValueOnce(new Error('storage unavailable'));
    expect(await worker.query([url])).toHaveBeenCalledWith(false);
  });
});

describe('Vite preload integration', () => {
  it('includes emitted singleton targets without changing HTML or resurrecting removed CSS chunks', async () => {
    const plugin = offlinePreloadPlugin();
    if (typeof plugin.config !== 'function' || typeof plugin.generateBundle !== 'function') throw new Error('Expected build hooks');
    const config = await Reflect.apply(plugin.config, {}, [{}, { command: 'build', mode: 'production' }]);
    const resolve = config.build.modulePreload.resolveDependencies;
    Reflect.apply(plugin.generateBundle, {}, [{}, { leaf: { type: 'chunk', fileName: 'agent-lazy/leaf.js' } }]);
    expect(resolve('agent-lazy/leaf.js', [], { hostType: 'js' })).toEqual(['agent-lazy/leaf.js']);
    expect(resolve('agent-lazy/leaf.js', ['agent-lazy/leaf.js', 'assets/shared.js'], { hostType: 'js' })).toEqual(['agent-lazy/leaf.js', 'assets/shared.js']);
    expect(resolve('removed-css.js', [], { hostType: 'js' })).toEqual([]);
    expect(resolve('agent-lazy/leaf.js', [], { hostType: 'html' })).toEqual([]);
  });

  it('never calls the preload or import on a cache miss, and permits cached and online loads', async () => {
    const transform = offlinePreloadPlugin().transform;
    if (typeof transform !== 'function') throw new Error('Expected a transform function');
    const result = await Reflect.apply(transform, {}, [
      'const assetsURL = (dep, importer) => new URL(dep, importer).href; export const __vitePreload = (load) => load().catch(error => { captureError(error); throw error; });',
      '\0vite/preload-helper.js',
    ]);
    const requireCachedPreload = vi.fn(async (_urls: string[]) => undefined);
    const context = {
      navigator: { onLine: false }, document: { baseURI: 'https://editor.test/' }, URL,
      captureError: vi.fn(),
      loadWithCachedPreload: (load: () => Promise<string>, urls: string[], unavailable: (error: unknown) => Promise<string>) =>
        context.navigator.onLine ? load() : requireCachedPreload(urls).then(load, unavailable),
      preload: null as unknown as (load: () => Promise<string>, deps: string[], importer: string) => Promise<string>,
    };
    runInNewContext(result.code.replace(/^import[^\n]+\n/u, '').replace('export const __vitePreload =', 'globalThis.preload ='), context);
    const load = vi.fn(async () => 'loaded');
    requireCachedPreload.mockRejectedValueOnce(new Error('uncached'));
    await expect(context.preload(load, ['../agent-lazy/run.js'], 'https://editor.test/assets/entry.js')).rejects.toThrow('uncached');
    expect(load).not.toHaveBeenCalled();
    expect(context.captureError).toHaveBeenCalledTimes(1);
    expect(requireCachedPreload).toHaveBeenCalledWith(['https://editor.test/agent-lazy/run.js']);
    await expect(context.preload(load, ['../agent-lazy/run.js'], 'https://editor.test/assets/entry.js')).resolves.toBe('loaded');
    expect(load).toHaveBeenCalledTimes(1);
    requireCachedPreload.mockClear();
    context.navigator.onLine = true;
    await expect(context.preload(load, [], 'https://editor.test/assets/entry.js')).resolves.toBe('loaded');
    expect(load).toHaveBeenCalledTimes(2);
    expect(requireCachedPreload).not.toHaveBeenCalled();
  });

  it('preflights a module worker without invoking the DOM preload helper', async () => {
    const transform = offlinePreloadPlugin().transform;
    if (typeof transform !== 'function') throw new Error('Expected a transform function');
    const result = await Reflect.apply(transform, {}, [
      'const assetsURL = (dep, importer) => new URL(dep, importer).href; export const __vitePreload = () => { throw new Error("DOM helper reached"); };',
      '\0vite/preload-helper.js',
    ]);
    const preflight = vi.fn().mockRejectedValueOnce(new Error('uncached')).mockResolvedValue(undefined);
    const context = {
      URL,
      loadWithCachedPreload: (load: () => Promise<string>, urls: string[], unavailable: (error: unknown) => Promise<string>) => preflight(urls).then(load, unavailable),
      preload: null as unknown as (load: () => Promise<string>, deps: string[], importer: string) => Promise<string>,
    };
    runInNewContext(result.code.replace(/^import[^\n]+\n/u, '').replace('export const __vitePreload =', 'globalThis.preload ='), context);
    const load = vi.fn(async () => 'ready');
    await expect(context.preload(load, ['../worker-lazy/codec.js'], 'https://editor.test/assets/worker.js')).rejects.toThrow('uncached');
    expect(load).not.toHaveBeenCalled();
    await expect(context.preload(load, ['../worker-lazy/codec.js'], 'https://editor.test/assets/worker.js')).resolves.toBe('ready');
    expect(preflight).toHaveBeenLastCalledWith(['https://editor.test/worker-lazy/codec.js']);
  });

  it('guards the generated helper without replacing Vite resource loading or touching other modules', async () => {
    const plugin = offlinePreloadPlugin();
    const transform = plugin.transform;
    if (typeof transform !== 'function') throw new Error('Expected a transform function');
    const invoke = (source: string, id: string) => Reflect.apply(transform, {}, [source, id]);
    expect(await invoke('export const normal = 1;', 'normal.ts')).toBeUndefined();
    const result = await invoke('export const __vitePreload = function(load) { return load(); }', '\0vite/preload-helper.js');
    expect(result.code).toContain('const vitePreload = function(load) { return load(); }');
    expect(result.code).toContain("loadWithCachedPreload(() => typeof document === 'undefined' ? load() : vitePreload(load, deps, importer)");
    expect(result.code).toContain('(deps || []).map');
    expect(result.code).toContain("error => typeof document === 'undefined' ? Promise.reject(error) : vitePreload(() => Promise.reject(error), [], importer)");
    expect(() => invoke('changed helper', '\0vite/preload-helper.js')).toThrow('Vite preload helper changed');
  });
});

describe('worker activation', () => {
  it('drops only obsolete build caches in the worker’s own scope', async () => {
    const handlers = new Map<string, (event: { waitUntil: (promise: Promise<void>) => void }) => void>();
    const scope = 'https://editor.test/photos/';
    const version = 'gimpshop-ff38c6b62';
    const active = `gimpshop-shell:${encodeURIComponent(scope)}:${version}`;
    const obsolete = `gimpshop-shell:${encodeURIComponent(scope)}:gimpshop-de063aadd`;
    const keys = new Set([
      active,
      obsolete,
      'catalogue-viewer-test-offline-v1',
      'gimpshop-local-models-v1',
      'gimpshop-de063aadd',
      `gimpshop-shell:${encodeURIComponent('https://editor.test/photos/archive/')}:gimpshop-de063aadd`,
      `gimpshop-shell:${encodeURIComponent('https://editor.test/')}:gimpshop-dev`,
    ]);
    const remove = vi.fn(async (key: string) => keys.delete(key));
    const claim = vi.fn(async () => undefined);
    const worker = rewriteServiceWorkerVersion(readFileSync('public/sw.js', 'utf8'), version);
    runInNewContext(worker, {
      self: { addEventListener: (type: string, handler: (event: { waitUntil: (promise: Promise<void>) => void }) => void) => handlers.set(type, handler),
        registration: { scope }, clients: { claim, matchAll: async () => [] } },
      caches: { keys: async () => [...keys], delete: remove, open: async () => ({ put: async () => undefined }) }, Response, URL,
    });
    const activate = handlers.get('activate');
    if (!activate) throw new Error('Expected a worker activation handler');
    await new Promise<void>((resolve) => activate({ waitUntil: resolve }));
    expect(claim).toHaveBeenCalledOnce();
    expect(keys.has('catalogue-viewer-test-offline-v1')).toBe(true);
    expect(remove.mock.calls).toEqual([[obsolete]]);
  });
});
