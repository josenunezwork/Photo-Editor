/**
 * The HEIC decoder (libheif, ~650 kB gzip) stays out of every worker file. Worker builds are IIFE, which inlines each
 * `import()`, so a lazy import in source is not enough: the worker build rewrites the decoder import in
 * `foreignImageDecode.ts` to the page's precached decoder file, and refuses any other libheif import.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { libheifFromPageChunk, libheifPageChunkFileName, sharedChunkFileName } from '../vite.config';

const root = resolve(import.meta.dirname, '..');
const decodeModule = resolve(root, 'src/lib/image/foreignImageDecode.ts');
const keepWorker = resolve(root, 'src/ui/projects/project-methods-lazy/projectMethodKeep.worker.ts');

/** Value (non-type) static import and re-export specifiers, plus literal `import()` targets when `dynamic` is set. */
function importSpecifiers(source: string, dynamic: boolean): string[] {
  const found: string[] = [];
  for (const match of source.matchAll(/^\s*(?:import|export)\s+(?!type\b)[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/gm)) found.push(match[1]!);
  for (const match of source.matchAll(/^\s*import\s*['"]([^'"]+)['"]/gm)) found.push(match[1]!);
  if (dynamic) for (const match of source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)) found.push(match[1]!);
  return found;
}

function resolveSource(specifier: string, importer: string): string | null {
  const base = specifier.startsWith('@/') ? resolve(root, 'src', specifier.slice(2))
    : specifier.startsWith('.') ? resolve(dirname(importer), specifier) : null;
  if (base === null) return null;
  for (const candidate of [base, `${base}.ts`, `${base}.tsx`, resolve(base, 'index.ts')]) {
    if (/\.tsx?$/.test(candidate) && existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Every source file the entry reaches, and each package import with the file that makes it. With `dynamic`, literal
 * `import()` edges are followed too: that is the graph an IIFE worker build inlines into one file.
 */
function importGraph(entry: string, dynamic: boolean): { files: Set<string>; packages: Set<string> } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const pending = [entry];
  while (pending.length) {
    const file = pending.pop()!;
    if (files.has(file)) continue;
    files.add(file);
    for (const specifier of importSpecifiers(readFileSync(file, 'utf8'), dynamic)) {
      const next = resolveSource(specifier, file);
      if (next) pending.push(next);
      else if (!specifier.startsWith('.') && !specifier.startsWith('@/')) packages.add(`${specifier} <- ${file.slice(root.length + 1)}`);
    }
  }
  return { files, packages };
}

function errorContext() {
  return { error: (message: string): never => { throw new Error(message); } };
}

function callHook(plugin: Plugin, hook: 'transform' | 'resolveId', ...args: unknown[]): unknown {
  const handler = plugin[hook] as unknown as (this: unknown, ...rest: unknown[]) => unknown;
  return handler.call(errorContext(), ...args);
}

describe('HEIC decoder worker boundary', () => {
  it('is not in the keep worker\'s static import graph', () => {
    const graph = importGraph(keepWorker, false);
    expect(graph.files.size).toBeGreaterThan(50);
    expect(graph.files.has(decodeModule)).toBe(false);
    expect([...graph.packages].filter(name => name.includes('libheif'))).toEqual([]);
  });

  it('reaches libheif in the keep worker\'s inlined graph only through the import the worker build rewrites', () => {
    const graph = importGraph(keepWorker, true);
    // The keep worker does decode HEIC sources (open path -> toBrowserDecodableImageFile -> import('./foreignImageDecode')).
    expect(graph.files.has(decodeModule)).toBe(true);
    expect([...graph.packages].filter(name => name.includes('libheif')))
      .toEqual(['libheif-js/libheif-wasm/libheif-bundle.mjs <- src/lib/image/foreignImageDecode.ts']);
  });

  it('names the page decoder file from the package bytes and keeps it to libheif alone', () => {
    expect(libheifPageChunkFileName()).toMatch(/^assets\/libheif-bundle-[0-9a-f]{8}\.js$/);
    const facade = '/project/node_modules/libheif-js/libheif-wasm/libheif-bundle.mjs';
    expect(sharedChunkFileName({ name: 'libheif-bundle', facadeModuleId: facade, moduleIds: [facade] })).toBe(libheifPageChunkFileName());
    expect(() => sharedChunkFileName({ name: 'libheif-bundle', facadeModuleId: facade, moduleIds: [facade, '/project/src/x.ts'] }))
      .toThrow(/only libheif-js/);
  });

  it('rewrites the worker build\'s decoder import to the page file and refuses any other libheif import', () => {
    const plugin = libheifFromPageChunk();
    const source = readFileSync(decodeModule, 'utf8');
    const result = callHook(plugin, 'transform', source, decodeModule) as { code: string };
    expect(result.code).not.toContain("import('libheif-js");
    expect(result.code).toContain(`new URL('../${libheifPageChunkFileName()}', self.location.href).href`);
    expect(callHook(plugin, 'transform', source, resolve(root, 'src/lib/image/open.ts'))).toBeNull();
    expect(() => callHook(plugin, 'transform', source.replace("import('libheif-js/", "import('libheif-js-other/"), decodeModule))
      .toThrow(/no longer contains/);
    expect(() => callHook(plugin, 'resolveId', 'libheif-js/libheif-wasm/libheif-bundle.mjs', '/project/src/x.worker.ts'))
      .toThrow(/must load the HEIC decoder through foreignImageDecode/);
    expect(callHook(plugin, 'resolveId', 'fflate', '/project/src/x.ts')).toBeNull();
  });

  it('loads the config without reading the decoder package, so eval scripts run where libheif-js is not installed', async () => {
    vi.resetModules();
    vi.doMock('node:fs', async (importOriginal) => {
      const actual = await importOriginal<typeof import('node:fs')>();
      const guard = (read: typeof actual.readFileSync): typeof actual.readFileSync =>
        ((path: Parameters<typeof actual.readFileSync>[0], ...rest: unknown[]) => {
          if (String(path).includes('libheif-js')) throw Object.assign(new Error(`ENOENT: ${String(path)}`), { code: 'ENOENT' });
          return (read as (...args: unknown[]) => unknown)(path, ...rest);
        }) as typeof actual.readFileSync;
      return { ...actual, default: { ...actual, readFileSync: guard(actual.readFileSync) }, readFileSync: guard(actual.readFileSync) };
    });
    try {
      const config = await import('../vite.config');
      expect(typeof config.default).not.toBe('undefined');
      expect(() => config.libheifPageChunkFileName()).toThrow(/ENOENT/);
    } finally {
      vi.doUnmock('node:fs');
      vi.resetModules();
    }
  });
});
