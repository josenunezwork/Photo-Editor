/**
 * The HEIC decoder (libheif) is one first-use file plus its `.wasm`, shared by the page and workers (ADR 0011). Worker
 * builds are IIFE, which inlines each `import()`, so a lazy import in source is not enough: the worker build rewrites
 * the loader import in `foreignImageDecode.ts` to the page's decoder file, and refuses any other libheif import.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { buildPrecacheManifest } from './sw-build';
import { libheifFromPageChunk, libheifGluePlugin, libheifPageChunkFileName, pageAssetFileName, sharedChunkFileName } from '../vite.config';

const root = resolve(import.meta.dirname, '..');
const decodeModule = resolve(root, 'src/lib/image/foreignImageDecode.ts');
const loaderModule = resolve(root, 'src/lib/image/libheifWasm.ts');
const glueModule = resolve(root, 'node_modules/libheif-js/libheif-wasm/libheif.js');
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

function callHook(plugin: Plugin, hook: 'transform' | 'resolveId' | 'generateBundle', ...args: unknown[]): unknown {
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
      .toEqual(['libheif-js/libheif-wasm/libheif.js <- src/lib/image/libheifWasm.ts']);
  });

  it('puts the decoder file and its binary in the first-use root, out of the install precache', () => {
    expect(libheifPageChunkFileName()).toMatch(/^heic-lazy\/libheif-[0-9a-f]{8}\.js$/);
    const binary = pageAssetFileName({ names: ['libheif.wasm'] });
    expect(binary).toBe('heic-lazy/[name]-[hash][extname]');
    const iccBinary = pageAssetFileName({ names: ['icc_transform.wasm'] });
    expect(iccBinary).toBe('heic-lazy/[name]-[hash][extname]');
    expect(pageAssetFileName({ names: ['filters.wasm'] })).toBe('assets/[name]-[hash][extname]');
    // About 2 MB of sample photos, fetched on the first press; Start's own two tiles are small and always there.
    expect(pageAssetFileName({ names: ['sample-photo-dog.jpg'] })).toBe('menu-rare-lazy/[name]-[hash][extname]');
    expect(pageAssetFileName({ names: ['sample-tile-photo.webp'] })).toBe('assets/[name]-[hash][extname]');
    const emitted = [
      libheifPageChunkFileName(),
      binary.replace('[name]-[hash][extname]', 'libheif-12345678.wasm'),
      iccBinary.replace('[name]-[hash][extname]', 'icc_transform-12345678.wasm'),
    ];
    expect(JSON.parse(buildPrecacheManifest(emitted))).toEqual(['./', './index.html']);
  });

  it('keeps the decoder file to its loader and libheif, with no import of another chunk', () => {
    const chunk = { name: 'libheifWasm', facadeModuleId: loaderModule };
    expect(sharedChunkFileName({ ...chunk, moduleIds: [loaderModule, glueModule] })).toBe(libheifPageChunkFileName());
    expect(() => sharedChunkFileName({ ...chunk, moduleIds: [loaderModule, glueModule, '/project/src/x.ts'] })).toThrow(/only its loader and libheif/);
    const check = (imports: string[]) => callHook(libheifGluePlugin(), 'generateBundle', {}, {
      'heic-lazy/x.js': { type: 'chunk', facadeModuleId: loaderModule, imports, dynamicImports: [] },
    });
    expect(() => check([])).not.toThrow();
    expect(() => check(['assets/vendor-12345678.js'])).toThrow(/must import no other chunk; it imports assets\/vendor-12345678\.js/);
  });

  it('rewrites the worker build\'s decoder import to the page file and refuses any other libheif import', () => {
    const plugin = libheifFromPageChunk();
    const source = readFileSync(decodeModule, 'utf8');
    const result = callHook(plugin, 'transform', source, decodeModule) as { code: string };
    expect(result.code).not.toContain("import('./libheifWasm')");
    expect(result.code).toContain(`new URL('../${libheifPageChunkFileName()}#' + performance.now(), self.location.href).href`);
    expect(callHook(plugin, 'transform', source, resolve(root, 'src/lib/image/open.ts'))).toBeNull();
    expect(() => callHook(plugin, 'transform', source.replace("import('./libheifWasm')", "import('./otherLoader')"), decodeModule))
      .toThrow(/no longer contains/);
    for (const specifier of ['libheif-js/libheif-wasm/libheif-bundle.mjs', '@/lib/image/libheifWasm']) {
      expect(() => callHook(plugin, 'resolveId', specifier, '/project/src/x.worker.ts'), specifier)
        .toThrow(/must load the HEIC decoder through foreignImageDecode/);
    }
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
