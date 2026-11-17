import { createHash } from 'node:crypto';
import { readFile, mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';

import { APPROVED_LITERT_RUNTIME_ARTIFACTS } from './check-bundle-budget';
import { LITERT_LOADER_SOURCE_SHA256, minifyLiteRtLoader, minifyLiteRtRuntime } from './minify-litert-runtime';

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
      expect(runtime.getThreadCount()).toBe(1);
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
      const plugin = minifyLiteRtRuntime(outDir);
      expect(plugin.apply).toBe('build');
      const hook = plugin.writeBundle;
      if (typeof hook !== 'function') throw new Error('Expected writeBundle hook');
      await hook.call({} as ThisParameterType<typeof hook>, {} as Parameters<typeof hook>[0], {});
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
});
