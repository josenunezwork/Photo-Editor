import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Plugin as PostcssPlugin } from 'postcss';
import type { Config as TailwindConfig } from 'tailwindcss';
import type { Plugin } from 'vite';

/** `1` keeps the results in this checkout's node_modules/.cache; any other value names a folder checkouts share. */
export const BUILD_CACHE_ENV = 'GIMPSHOP_BUILD_CACHE';
const LOCAL_FOLDER = 'node_modules/.cache/gimpshop-build';
/** One build's results are about 35 MB; this keeps roughly the last ten distinct builds. */
export const MINIFY_CACHE_LIMIT_BYTES = 400 * 1024 * 1024;

/** The cache folder a build was asked to use, or null: only the check builds (scripts/gate/build.mjs, refresh-pins) ask. */
export function buildCacheFolder(root: string, env: Record<string, string | undefined>): string | null {
  const value = env[BUILD_CACHE_ENV]?.trim() ?? '';
  if (value === '' || value === '0') return null;
  return value === '1' ? resolve(root, LOCAL_FOLDER) : resolve(root, value);
}

interface Minified { readonly code: string; readonly map?: unknown }

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/** A stored result, or null when it is absent or its bytes are not the ones written (a torn or edited file). */
export function readMinified(folder: string, key: string): Minified | null {
  const path = join(folder, key);
  try {
    const text = readFileSync(path, 'utf8');
    const line = text.indexOf('\n');
    const body = text.slice(line + 1);
    if (text.slice(0, line) !== sha256(body)) return null;
    const now = new Date();
    utimesSync(path, now, now);
    return JSON.parse(body) as Minified;
  } catch { return null; }
}

export function writeMinified(folder: string, key: string, result: Minified): void {
  const body = JSON.stringify({ code: result.code, map: result.map });
  mkdirSync(folder, { recursive: true });
  // Written beside its name and renamed, so a build running at the same time never reads half a result.
  const temporary = join(folder, `.${key}.${randomUUID()}`);
  writeFileSync(temporary, `${sha256(body)}\n${body}`);
  renameSync(temporary, join(folder, key));
}

/** Deletes the least recently used results above `limit` bytes. */
export function pruneMinified(folder: string, limit = MINIFY_CACHE_LIMIT_BYTES): void {
  let names: string[];
  try { names = readdirSync(folder); } catch { return; }
  const files = names.flatMap((name) => {
    const stat = statSync(join(folder, name), { throwIfNoEntry: false });
    return stat?.isFile() ? [{ name, bytes: stat.size, used: stat.mtimeMs }] : [];
  }).sort((a, b) => b.used - a.used);
  let kept = 0;
  for (const file of files) {
    kept += file.bytes;
    if (kept > limit) rmSync(join(folder, file.name), { force: true });
  }
}

interface Scan { readonly words: readonly string[]; readonly files: Readonly<Record<string, string>> }

/**
 * Tailwind's own configuration, with the class candidates of each file remembered by the file's text. Tailwind runs its
 * extractor over every line under src/, about 100 MB, on every build. What it uses is the set of all candidates, which it
 * sorts, so handing it each file's stored candidates one per line gives the CSS that reading the file again would.
 */
export function rememberedTailwind(folder: string, config: TailwindConfig, extractor: (line: string) => string[], version: string): { config: TailwindConfig; save: () => void } {
  if (!Array.isArray(config.content)) throw new Error('build cache: expected Tailwind content to be a list of globs.');
  const path = join(folder, `tailwind-${sha256(JSON.stringify([1, version, config.separator, config.prefix])).slice(0, 16)}`);
  const name = path.slice(folder.length + 1);
  /** Loaded at the first file and dropped by `save`: the build's own heap is close to Node's limit. */
  let open: { stored: Scan; words: string[]; indexOf: Map<string, number>; files: Record<string, string>; read: number } | null = null;
  const load = (): NonNullable<typeof open> => {
    let stored: Scan = { words: [], files: {} };
    try { stored = JSON.parse(readMinified(folder, name)?.code ?? '') as Scan; } catch { /* None yet: every file is read. */ }
    const words = [...stored.words];
    return { stored, words, indexOf: new Map(words.map((word, index) => [word, index])), files: {}, read: 0 };
  };
  const candidates = (text: string): string[] => {
    const { stored, words, indexOf, files } = open ??= load();
    const key = sha256(text);
    const known = files[key] ?? stored.files[key];
    if (known !== undefined) {
      files[key] = known;
      return known === '' ? [] : known.split(' ').map(index => words[parseInt(index, 36)]!);
    }
    open.read++;
    const found = new Set(text.split('\n').flatMap(line => extractor(line.trim())));
    files[key] = [...found].map((word) => {
      let index = indexOf.get(word);
      if (index === undefined) { index = words.push(word) - 1; indexOf.set(word, index); }
      return index.toString(36);
    }).join(' ');
    return [...found];
  };
  // Tailwind trims each line it hands to an extractor; the bars keep a candidate's own spaces.
  const transform = (text: string): string => candidates(text).map(word => `|${word}|`).join('\n');
  const extract = (line: string): string[] => line === '' ? [] : [line.slice(1, -1)];
  return {
    config: { ...config, content: { files: config.content, transform: { ts: transform, tsx: transform }, extract: { ts: extract, tsx: extract } } },
    save() {
      if (open === null) return;
      const { words, files, read } = open;
      open = null;
      if (read === 0) return;
      // Words of files that are gone stay until they outnumber the rest; then the record starts again.
      if (words.length > 2 * new Set(Object.values(files).flatMap(row => row.split(' '))).size) rmSync(path, { force: true });
      else writeMinified(folder, name, { code: JSON.stringify({ words, files }) });
    },
  };
}

type RenderChunk = (this: unknown, code: string, chunk: unknown, output: { format: string; sourcemap?: unknown }, meta: unknown) => Promise<Minified | null>;

/**
 * Remembers what Terser made of each chunk. Terser is a pure function of the chunk text, its options and its version,
 * and all of them are in the key, so a remembered chunk is byte for byte the one Terser would return again. The whole
 * text counts, including Rollup's placeholders for other chunks' names: Terser picks short names by letter frequency.
 *
 * It wraps Vite's own `vite:terser` plugin instead of replacing it, so the options stay Vite's. Vite resolves a separate
 * plugin list for each worker build, so this plugin is listed there as well.
 */
export function buildCache(root: string, env: Record<string, string | undefined> = process.env): Plugin {
  const folder = buildCacheFolder(root, env);
  const require = createRequire(join(root, 'package.json'));
  let hits = 0, misses = 0;
  return {
    name: 'gimpshop-build-cache',
    apply: 'build',
    // The plugins postcss.config.js names, in its order, with Tailwind's scan remembered. Vite then does not load the file.
    async config() {
      if (folder === null) return;
      const load = async (file: string) => ((await import(pathToFileURL(join(root, file)).href)) as { default: unknown }).default;
      const { plugins } = await load('postcss.config.js') as { plugins: Record<string, object> };
      if (Object.keys(plugins.tailwindcss ?? { none: 0 }).length !== 0) throw new Error('build cache: expected postcss.config.js to use Tailwind with its default options.');
      const config = await load('tailwind.config.js') as TailwindConfig;
      const { defaultExtractor } = require('tailwindcss/lib/lib/defaultExtractor') as { defaultExtractor: (context: object) => (line: string) => string[] };
      const extractor = defaultExtractor({ tailwindConfig: { prefix: '', separator: ':', ...config } });
      const remembered = rememberedTailwind(folder, config, extractor, (require('tailwindcss/package.json') as { version: string }).version);
      return { css: { postcss: { plugins: Object.entries(plugins).flatMap(([name, options]) => {
        const make = require(name) as (options: object) => PostcssPlugin;
        return name === 'tailwindcss' ? [make(remembered.config), { postcssPlugin: 'gimpshop-build-cache', Once: remembered.save }] : [make(options)];
      }) } } };
    },
    configResolved(config) {
      if (folder === null || config.build.minify !== 'terser') return;
      const terser = config.plugins.find(plugin => plugin.name === 'vite:terser') as { renderChunk?: unknown } | undefined;
      if (typeof terser?.renderChunk !== 'function') throw new Error('build cache: this Vite has no vite:terser renderChunk to wrap.');
      const minify = terser.renderChunk as RenderChunk;
      // `maxWorkers` changes only how many threads Terser gets.
      const { maxWorkers: _threads, ...options } = config.build.terserOptions;
      const versions = ['terser', 'vite'].map(name => (require(`${name}/package.json`) as { version: string }).version);
      terser.renderChunk = async function (this: unknown, code, chunk, output, meta) {
        const key = sha256(JSON.stringify([1, versions, options, output.format, Boolean(output.sourcemap), code]));
        const stored = readMinified(folder, key);
        if (stored) { hits++; return stored; }
        const result = await minify.call(this, code, chunk, output, meta);
        if (result) { misses++; writeMinified(folder, key, result); }
        return result;
      } satisfies RenderChunk;
    },
    closeBundle() {
      if (folder === null || hits + misses === 0) return;
      console.log(`build cache: ${String(hits)} chunks reused, ${String(misses)} minified`);
      pruneMinified(folder);
    },
  };
}
