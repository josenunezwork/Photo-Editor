import { createHash } from 'node:crypto';
import { readFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { APPROVED_LITERT_RUNTIME_ARTIFACTS } from './check-bundle-budget';
import { parseHeaderRules } from './check-isolation-headers';
import { LITERT_LOADER_SOURCE_SHA256, minifyLiteRtLoader, minifyLiteRtRuntime, withoutIsolation } from './minify-litert-runtime';

const root = resolve(import.meta.dirname, '..');
const names = Object.keys(LITERT_LOADER_SOURCE_SHA256) as (keyof typeof LITERT_LOADER_SOURCE_SHA256)[];
const digest = (source: string) => createHash('sha256').update(source).digest('hex');

interface Runtime {
  readonly calledRun: boolean;
  readonly HEAPU8: Uint8Array;
  readonly _malloc: (bytes: number) => number;
  readonly _free: (pointer: number) => void;
  readonly getThreadCount: () => number;
}

async function initialize(source: string, name: string): Promise<Runtime> {
  const module = { exports: {} };
  const directory = resolve(root, 'public/litert-wasm');
  runInNewContext(source, {
    module, exports: module.exports, require: createRequire(import.meta.url),
    __filename: resolve(directory, name), __dirname: directory,
    process, console, Buffer, setTimeout, clearTimeout, TextDecoder,
    // The threaded build starts a worker for each core and reports that many threads; none are needed to start it.
    navigator: { hardwareConcurrency: 0 },
  });
  const factory = module.exports as (options: object) => Promise<Runtime>;
  return factory({
    wasmBinary: await readFile(resolve(directory, name.replace(/\.js$/, '.wasm'))),
    print: () => undefined,
    printErr: () => undefined,
  });
}

describe('LiteRT production loader formatting', () => {
  it.each(names)('keeps %s byte-identical upstream and pins its compact production output', async (name) => {
    const source = await readFile(resolve(root, 'public/litert-wasm', name), 'utf8');
    const upstream = await readFile(resolve(root, 'node_modules/@litertjs/core/wasm', name), 'utf8');
    expect(source).toBe(upstream);
    const compact = await minifyLiteRtLoader(source, name);
    expect(digest(compact)).toBe(APPROVED_LITERT_RUNTIME_ARTIFACTS[`litert-wasm/${name}`]);
    expect(gzipSync(source).length - gzipSync(compact).length).toBeGreaterThan(15_000);

    const originalRuntime = await initialize(source, name);
    const compactRuntime = await initialize(compact, name);
    expect(Object.keys(compactRuntime).sort()).toEqual(Object.keys(originalRuntime).sort());
    for (const runtime of [originalRuntime, compactRuntime]) {
      expect(runtime.calledRun).toBe(true);
      expect(runtime.getThreadCount()).toBe(name.includes('threaded') ? 0 : 1);
      const pointer = runtime._malloc(4);
      expect(pointer).toBeGreaterThan(0);
      runtime.HEAPU8.set([0, 127, 128, 255], pointer);
      expect(Array.from(runtime.HEAPU8.subarray(pointer, pointer + 4))).toEqual([0, 127, 128, 255]);
      runtime._free(pointer);
    }
  });

  it('rejects unreviewed source bytes before minification', async () => {
    await expect(minifyLiteRtLoader('unreviewed', names[0]!)).rejects.toThrow('differs from the reviewed upstream file');
  });

  it('formats only the built copies in the configured output directory', async () => {
    const outDir = await mkdtemp(resolve(tmpdir(), 'litert-minify-'));
    try {
      const directory = resolve(outDir, 'litert-wasm');
      await mkdir(directory);
      for (const name of names) {
        await writeFile(resolve(directory, name), await readFile(resolve(root, 'public/litert-wasm', name)));
      }
      const untouched = { 'unreviewed.js': '// untouched', 'pair.wasm': 'binary placeholder' };
      for (const [name, bytes] of Object.entries(untouched)) await writeFile(resolve(directory, name), bytes);
      const plugin = minifyLiteRtRuntime();
      expect(plugin.apply).toBe('build');
      const hook = plugin.writeBundle;
      if (typeof hook !== 'function') throw new Error('Expected writeBundle hook');
      await hook.call({} as ThisParameterType<typeof hook>, { dir: outDir } as Parameters<typeof hook>[0], {});
      for (const name of names) {
        expect(digest(await readFile(resolve(directory, name), 'utf8')))
          .toBe(APPROVED_LITERT_RUNTIME_ARTIFACTS[`litert-wasm/${name}`]);
        expect(digest(await readFile(resolve(root, 'public/litert-wasm', name), 'utf8')))
          .toBe(LITERT_LOADER_SOURCE_SHA256[name]);
      }
      for (const [name, bytes] of Object.entries(untouched)) expect(await readFile(resolve(directory, name), 'utf8')).toBe(bytes);
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });

  it('drops only the isolation lines, and the rules they leave empty, from a hosted build', async () => {
    const headers = await readFile(resolve(root, 'public/_headers'), 'utf8');
    const kept = [...parseHeaderRules(headers)]
      .map(([path, lines]) => [path, lines.filter((line) => !line.startsWith('Cross-Origin-Embedder-Policy:'))] as const)
      .filter(([, lines]) => lines.length > 0);
    expect(kept.length).toBeGreaterThan(5);
    expect([...parseHeaderRules(withoutIsolation(headers))]).toEqual(kept);
    expect(withoutIsolation(headers)).not.toMatch(/Embedder|\n\n\n/);
    expect(withoutIsolation(headers)).toContain('/assets/*\n  Cache-Control: public, max-age=31536000, immutable\n\n/icon.svg\n');
    const stepOne = headers.replace('/icon.svg\n', '/worker-lazy/*\n  Cross-Origin-Embedder-Policy: require-corp\n\n/icon.svg\n');
    expect(withoutIsolation(stepOne)).toBe(withoutIsolation(headers));
    const outDir = await mkdtemp(resolve(tmpdir(), 'litert-hosted-'));
    const before = process.env.VITE_HOSTED_ACCESS_ENABLED;
    try {
      await stage(outDir);
      for (const [hosted, expected] of [['', headers], ['true', withoutIsolation(headers)]] as const) {
        process.env.VITE_HOSTED_ACCESS_ENABLED = hosted;
        await writeFile(resolve(outDir, '_headers'), headers);
        await run(minifyLiteRtRuntime(), outDir);
        expect(await readFile(resolve(outDir, '_headers'), 'utf8')).toBe(expected);
      }
    } finally {
      if (before === undefined) delete process.env.VITE_HOSTED_ACCESS_ENABLED; else process.env.VITE_HOSTED_ACCESS_ENABLED = before;
      await rm(outDir, { recursive: true, force: true });
    }
  });

  it('fails a standalone build whose _headers sends the isolation header twice', async () => {
    const outDir = await mkdtemp(resolve(tmpdir(), 'litert-folders-'));
    const before = process.env.VITE_HOSTED_ACCESS_ENABLED;
    try {
      delete process.env.VITE_HOSTED_ACCESS_ENABLED;
      await stage(outDir);
      await writeFile(resolve(outDir, '_headers'), await readFile(resolve(root, 'public/_headers'), 'utf8'));
      await run(minifyLiteRtRuntime(), outDir);
      const headers = await readFile(resolve(outDir, '_headers'), 'utf8');
      await writeFile(resolve(outDir, '_headers'), `${headers}\n/litert-wasm/*\n  Cross-Origin-Embedder-Policy: require-corp\n`);
      await expect(run(minifyLiteRtRuntime(), outDir)).rejects.toThrow('must not repeat Cross-Origin-Embedder-Policy on /litert-wasm/*');
    } finally {
      if (before === undefined) delete process.env.VITE_HOSTED_ACCESS_ENABLED; else process.env.VITE_HOSTED_ACCESS_ENABLED = before;
      await rm(outDir, { recursive: true, force: true });
    }
  });

  async function stage(outDir: string, bytes?: (name: (typeof names)[number]) => Promise<string>): Promise<string> {
    const directory = resolve(outDir, 'litert-wasm');
    await mkdir(directory);
    for (const name of names) {
      await writeFile(resolve(directory, name), bytes ? await bytes(name) : await readFile(resolve(root, 'public/litert-wasm', name)));
    }
    return directory;
  }
  const run = async (plugin: ReturnType<typeof minifyLiteRtRuntime>, dir: string) => {
    const hook = plugin.writeBundle;
    if (typeof hook !== 'function') throw new Error('Expected writeBundle hook');
    await hook.call({} as ThisParameterType<typeof hook>, { dir } as Parameters<typeof hook>[0], {});
    // A build closes the bundle next; the shipped `_headers` is checked there.
    const close = plugin.closeBundle;
    if (!close || typeof close === 'function') throw new Error('Expected an ordered closeBundle hook');
    await close.handler.call({} as ThisParameterType<typeof close.handler>);
  };

  it('uses the directory Vite wrote to, not a config-time one, and tolerates a re-run', async () => {
    const outDir = await mkdtemp(resolve(tmpdir(), 'litert-minify-'));
    const stale = await mkdtemp(resolve(tmpdir(), 'litert-stale-'));
    try {
      const directory = await stage(outDir);
      const plugin = minifyLiteRtRuntime(stale);
      await run(plugin, outDir);
      const first = await Promise.all(names.map((n) => readFile(resolve(directory, n), 'utf8')));
      await run(plugin, outDir);
      const second = await Promise.all(names.map((n) => readFile(resolve(directory, n), 'utf8')));
      expect(second).toEqual(first);
      names.forEach((n, i) => expect(digest(first[i]!)).toBe(APPROVED_LITERT_RUNTIME_ARTIFACTS[`litert-wasm/${n}`]));
    } finally {
      await rm(outDir, { recursive: true, force: true });
      await rm(stale, { recursive: true, force: true });
    }
  });

  it('still fails when the built copy is neither the pinned source nor its minified form', async () => {
    const outDir = await mkdtemp(resolve(tmpdir(), 'litert-minify-'));
    try {
      await stage(outDir, async (name) => `${await readFile(resolve(root, 'public/litert-wasm', name), 'utf8')}\n// tampered`);
      await expect(run(minifyLiteRtRuntime(), outDir)).rejects.toThrow('differs from the reviewed upstream file');
    } finally {
      await rm(outDir, { recursive: true, force: true });
    }
  });
});
