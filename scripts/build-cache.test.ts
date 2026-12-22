import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createRequire } from 'node:module';
import postcss from 'postcss';
import tailwind from 'tailwindcss';
import type { Plugin, ResolvedConfig } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { buildEnvironment } from './gate/buildStamp.mjs';
import { BUILD_CACHE_ENV, buildCache, buildCacheFolder, pruneMinified, readMinified, rememberedTailwind, writeMinified } from './build-cache';

const root = resolve(import.meta.dirname, '..');
const { defaultExtractor } = createRequire(import.meta.url)('tailwindcss/lib/lib/defaultExtractor') as { defaultExtractor: (context: object) => (line: string) => string[] };
const folders: string[] = [];
const temporary = (): string => {
  const folder = mkdtempSync(join(tmpdir(), 'build-cache-'));
  folders.push(folder);
  return folder;
};
afterEach(() => { for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true }); });

type Render = (code: string, chunk: unknown, output: { format: string; sourcemap?: boolean }, meta: unknown) => Promise<unknown>;

/** The wrapped `renderChunk` of a stand-in for Vite's Terser plugin, and the calls that reached it. */
function wrapped(folder: string, terserOptions: Record<string, unknown> = { compress: { passes: 2 } }): { render: Render; minify: ReturnType<typeof vi.fn> } {
  const minify = vi.fn(async (code: string) => ({ code: `min(${code})`, map: { mappings: 'AAAA' } }));
  const terser = { name: 'vite:terser', renderChunk: minify as unknown };
  const plugin = buildCache(root, { [BUILD_CACHE_ENV]: folder });
  (plugin.configResolved as (config: ResolvedConfig) => void)({ build: { minify: 'terser', terserOptions }, plugins: [terser] } as unknown as ResolvedConfig);
  return { render: terser.renderChunk as Render, minify };
}

describe('the cache of minified chunks', () => {
  it('returns the stored result for the same chunk, in a later build too', async () => {
    const folder = temporary();
    const first = wrapped(folder);
    const result = await first.render('let a', null, { format: 'es' }, null);
    expect(await first.render('let a', null, { format: 'es' }, null)).toEqual(result);
    expect(first.minify).toHaveBeenCalledTimes(1);
    const later = wrapped(folder, { compress: { passes: 2 }, maxWorkers: 3 });
    expect(await later.render('let a', null, { format: 'es' }, null)).toEqual(result);
    expect(later.minify).not.toHaveBeenCalled();
  });

  it('minifies again when the text, the options, the format or the source map setting differs', async () => {
    const folder = temporary();
    await wrapped(folder).render('let a', null, { format: 'es' }, null);
    const same = wrapped(folder);
    await same.render('let b', null, { format: 'es' }, null);
    await same.render('let a', null, { format: 'iife' }, null);
    await same.render('let a', null, { format: 'es', sourcemap: true }, null);
    expect(same.minify).toHaveBeenCalledTimes(3);
    const options = wrapped(folder, { compress: { passes: 1 } });
    await options.render('let a', null, { format: 'es' }, null);
    expect(options.minify).toHaveBeenCalledTimes(1);
  });

  it('ignores a stored result whose bytes changed', () => {
    const folder = temporary();
    writeMinified(folder, 'key', { code: 'const a=1' });
    expect(readMinified(folder, 'key')).toEqual({ code: 'const a=1' });
    writeFileSync(join(folder, 'key'), readFileSync(join(folder, 'key'), 'utf8').replace('a=1', 'a=2'));
    expect(readMinified(folder, 'key')).toBeNull();
    writeFileSync(join(folder, 'key'), '');
    expect(readMinified(folder, 'key')).toBeNull();
  });

  it('drops the least recently used results above the limit', () => {
    const folder = temporary();
    mkdirSync(folder, { recursive: true });
    ['old', 'middle', 'new'].forEach((name, index) => {
      writeFileSync(join(folder, name), 'x'.repeat(100));
      utimesSync(join(folder, name), index + 1, index + 1);
    });
    pruneMinified(folder, 250);
    expect(readdirSync(folder).sort()).toEqual(['middle', 'new']);
  });

  it('is used only by a build that asks for it, and never makes a dist look like another build', () => {
    expect(buildCacheFolder(root, {})).toBeNull();
    expect(buildCacheFolder(root, { [BUILD_CACHE_ENV]: '0' })).toBeNull();
    expect(buildCacheFolder(root, { [BUILD_CACHE_ENV]: '1' })).toBe(resolve(root, 'node_modules/.cache/gimpshop-build'));
    expect(buildEnvironment({ [BUILD_CACHE_ENV]: '1' })).toEqual(buildEnvironment({}));
    const terser: Partial<Plugin> = { name: 'vite:terser', renderChunk: () => null };
    const before = terser.renderChunk;
    (buildCache(root, {}).configResolved as (config: ResolvedConfig) => void)({ build: { minify: 'terser' }, plugins: [terser] } as unknown as ResolvedConfig);
    expect(terser.renderChunk).toBe(before);
  });
});

describe('the remembered Tailwind scan', () => {
  const extractor = (line: string): string[] => line.split(/[\s"]+/);
  const config = { content: ['./src/**/*.tsx'] };
  type Content = { transform: { tsx: (text: string) => string }; extract: { tsx: (line: string) => string[] } };
  /** What Tailwind collects from a file: each trimmed line of the transformed text through the extractor. */
  const collected = (scan: ReturnType<typeof rememberedTailwind>, text: string): Set<string> => {
    const { transform, extract } = scan.config.content as unknown as Content;
    return new Set(transform.tsx(text).split('\n').flatMap(line => extract.tsx(line.trim())));
  };
  const direct = (text: string): Set<string> => new Set(text.split('\n').flatMap(line => extractor(line.trim())));

  it('gives Tailwind the candidates it would extract itself, read or remembered', () => {
    const folder = temporary();
    const texts = ['  <div className="flex p-2">\n  </div>', 'const a = "flex";\n\n', ''];
    const reads = vi.fn(extractor);
    const cold = rememberedTailwind(folder, config, reads, '1');
    for (const text of texts) expect(collected(cold, text)).toEqual(direct(text));
    cold.save();
    reads.mockClear();
    const warm = rememberedTailwind(folder, config, reads, '1');
    for (const text of texts) expect(collected(warm, text)).toEqual(direct(text));
    expect(reads).not.toHaveBeenCalled();
    expect(collected(warm, 'new text')).toEqual(new Set(['new', 'text']));
    collected(rememberedTailwind(folder, config, reads, '2'), texts[0]!);
    expect(reads).toHaveBeenCalled();
  });

  it('builds the CSS Tailwind builds from the files themselves', async () => {
    const folder = temporary();
    writeFileSync(join(folder, 'a.tsx'), 'export const A = () => <div className="hover:p-[3px] w-1/2 before:content-[\'a b\']">{x ? "mt-4" : \'mb-1.5\'}</div>;');
    const plain = { content: [join(folder, '*.tsx')] };
    const css = async (used: Parameters<typeof tailwind>[0]): Promise<string> => (await postcss([tailwind(used)]).process('@tailwind utilities;', { from: undefined })).css;
    const expected = await css(plain);
    expect(expected).toContain('.mt-4');
    const cache = temporary();
    const lines = defaultExtractor({ tailwindConfig: { prefix: '', separator: ':' } });
    const cold = rememberedTailwind(cache, plain, lines, '1');
    expect(await css(cold.config)).toBe(expected);
    cold.save();
    expect(await css(rememberedTailwind(cache, plain, () => { throw new Error('read again'); }, '1').config)).toBe(expected);
  });
});
