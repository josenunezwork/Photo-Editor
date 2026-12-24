// @ts-check
// Builds the workers a batch starts and the page Prepare works in, into one folder, so that a batch does not translate
// the source again in each of its twenty or so processes. Run by built.ts in a process of its own:
//   node scripts/batchBuild/build.mjs <empty folder under node_modules/.cache/gimpshop-batch>
// The built code does what the source does under vite-node: same development flags, packages loaded from node_modules, and
// `import.meta.url` naming the source file, so models, WebAssembly and Python helpers are found where they are.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as bundle } from 'esbuild';
import { build as buildPage, loadConfigFromFile } from 'vite';
import { markRunning, writeManifest } from './manifest.mjs';
import { WORKERS } from './workers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const EDITOR_PAGE_MODULE = 'scripts/catalogue/editorRuntime.ts';
const FOUND_BUILD_MODULE = 'scripts/batchBuild/foundBuild.ts';

const EAGER_GLOB = /import\.meta\.glob(?:<\w+>)?\(\s*'(\/[^'*?{}[\]!]+)'\s*,\s*\{ eager: true \},?\s*\)/g;

/** The files a source looks for with `import.meta.glob`. They may not exist: one that appears later changes what the code does. @param {string} source */
export const globbedFiles = source => [...source.matchAll(EAGER_GLOB)].map(match => match[1]?.slice(1) ?? '');

/**
 * Source text with what vite-node would have put in: where the file is, and the modules an eager `import.meta.glob` of
 * one plain path names. Anything else of `import.meta.glob` stops the build, and the run then uses the source.
 * @param {string} root @param {string} path @param {string} source
 */
export function withSourceAddress(root, path, source) {
  /** @type {string[]} */
  const imports = [];
  const text = source
    .replace(EAGER_GLOB, (_match, named) => {
      const file = join(root, named);
      if (!existsSync(file)) return '{}';
      const name = `__eagerModule${imports.length}`;
      imports.push(`import * as ${name} from ${JSON.stringify(file)};`);
      return `{ ${JSON.stringify(named)}: ${name} }`;
    })
    .replace(/\bimport\.meta\.(url|dirname|filename)\b/g, (_match, part) => JSON.stringify(
      part === 'url' ? pathToFileURL(path).href : part === 'dirname' ? dirname(path) : path));
  if (/\bimport\.meta\.glob\s*[<(]/.test(text)) throw new Error(`${relative(root, path)} uses import.meta.glob in a way the batch build does not know`);
  return imports.join('') + text;
}

/**
 * What vite-node takes from the repository's Vite settings: aliases, defines, the files they were read from and the
 * environment variables those name. Its plugins are not taken (README.md).
 * @param {string} root
 */
async function viteSettings(root) {
  const loaded = await loadConfigFromFile({ command: 'serve', mode: 'development' }, undefined, root, 'silent');
  if (!loaded) throw new Error('The Vite settings were not found');
  const files = [...new Set([loaded.path, ...loaded.dependencies])].map(path => resolve(root, path));
  const alias = loaded.config.resolve?.alias ?? {};
  /** @type {readonly { find: string | RegExp, replacement: string }[]} */
  const aliases = Array.isArray(alias) ? alias : Object.entries(alias).map(([find, replacement]) => ({ find, replacement }));
  const define = Object.fromEntries(Object.entries(loaded.config.define ?? {})
    .map(([name, value]) => [name, typeof value === 'string' ? value : JSON.stringify(value) ?? 'undefined']));
  const environmentNames = files.flatMap(path => [...readFileSync(path, 'utf8').matchAll(/\b\w*env(?:\.|\[')([A-Za-z_]\w*)/gi)].map(match => match[1] ?? ''));
  return { files, aliases, define, environmentNames };
}

/** The workers. Returns the source files read. @param {string} root @param {string} folder @param {Awaited<ReturnType<typeof viteSettings>>} settings @returns {Promise<string[]>} */
async function buildWorkers(root, folder, { aliases, define }) {
  /** @type {string[]} */
  const data = [];
  const result = await bundle({
    absWorkingDir: root, entryPoints: [...WORKERS], outdir: folder, outbase: 'scripts', outExtension: { '.js': '.mjs' }, chunkNames: 'chunks/[name]-[hash]',
    bundle: true, splitting: true, platform: 'node', format: 'esm', target: 'esnext', packages: 'external',
    logLevel: 'silent', metafile: true,
    // The commit is not compared with the disk, so a build names none.
    define: { ...define, 'import.meta.env': 'batchBuildEnvironment', __BUILD_SHA__: '"batch"' },
    banner: { js: 'const batchBuildEnvironment = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("VITE_"))),'
      + ' BASE_URL: "/", MODE: "development", DEV: process.env.NODE_ENV !== "production", PROD: process.env.NODE_ENV === "production", SSR: true };' },
    plugins: [{ name: 'batch', setup(build) {
      build.onResolve({ filter: /./ }, async args => {
        if (args.pluginData === 'aliased' || args.kind === 'entry-point') return undefined;
        const alias = aliases.find(({ find }) => typeof find === 'string' ? args.path === find || args.path.startsWith(find + '/') : args.path.search(find) >= 0);
        if (!alias || args.path.includes('?')) return undefined;
        return build.resolve(args.path.replace(alias.find, alias.replacement), { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: 'aliased' });
      });
      // `./model.tflite?url`, `./x.worker?worker&url`: browser modules that share a file with code a batch does use.
      build.onResolve({ filter: /\?/ }, async args => {
        const found = await build.resolve(args.path.split('?')[0] ?? '', { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer });
        return found.errors.length ? { errors: found.errors } : { path: found.path, namespace: 'address' };
      });
      build.onLoad({ filter: /./, namespace: 'address' }, args => {
        data.push(args.path);
        return { contents: `export default ${JSON.stringify('/' + relative(root, args.path))}` };
      });
      build.onLoad({ filter: /\.(?:tsx?|mjs|js)$/ }, args => {
        if (relative(root, args.path) === FOUND_BUILD_MODULE) return { contents: `export const foundBuild = ${JSON.stringify(folder)};`, loader: 'js' };
        const source = readFileSync(args.path, 'utf8');
        if (!source.includes('import.meta')) return undefined;
        return { contents: withSourceAddress(root, args.path, source), loader: args.path.endsWith('.tsx') ? 'tsx' : args.path.endsWith('.ts') ? 'ts' : 'js' };
      });
    } }],
  });
  return [...Object.keys(result.metafile.inputs).filter(path => !path.includes(':')).map(path => resolve(root, path)), ...data];
}

/** The page the Prepare editor runs in, as Vite's development server gives it but bundled. @param {string} root @param {string} folder @returns {Promise<string[]>} */
async function buildEditorPage(root, folder) {
  /** @type {Set<string>} */
  const read = new Set();
  /** @returns {import('vite').Plugin} */
  const reader = () => ({
    name: 'batch-inputs',
    moduleParsed(module) { read.add(module.id); },
    // `new URL('x.wasm', import.meta.url)` copies a file that is never a module.
    generateBundle(_options, files) {
      for (const file of Object.values(files)) if (file.type === 'asset') for (const name of file.originalFileNames) read.add(resolve(root, name));
    },
  });
  await buildPage({
    configFile: false, root, mode: 'development', base: '/', publicDir: false, logLevel: 'silent',
    resolve: { alias: { '@': join(root, 'src') } }, plugins: [reader()], worker: { format: 'es', plugins: () => [reader()] },
    build: { outDir: join(folder, 'page'), emptyOutDir: true, target: 'esnext', minify: false, assetsInlineLimit: 0,
      rollupOptions: { input: join(root, EDITOR_PAGE_MODULE), preserveEntrySignatures: 'strict', output: { entryFileNames: 'page.js' } } },
  });
  return [...read].map(id => id.replace(/^\0+/, '').replace(/\?.*$/, '')).filter(path => path.startsWith(root + '/') && existsSync(path));
}

/** What stopped the build, as one line. A bundler's message names the file after its first line. @param {unknown} error */
const reasonLine = error => (error instanceof Error ? error.message : String(error)).replaceAll(ROOT + '/', '').replace(/\s+/g, ' ').trim().slice(0, 400);

/** @param {string} folder */
async function main(folder) {
  const startedMs = Date.now();
  const env = { ...process.env };
  markRunning(folder);
  const settings = await viteSettings(ROOT);
  const inputs = [...settings.files, ...(await Promise.all([buildWorkers(ROOT, folder, settings), buildEditorPage(ROOT, folder)])).flat()];
  const own = inputs.filter(path => /\.(?:tsx?|mjs|js)$/.test(path) && !path.includes('/node_modules/'));
  writeManifest({
    root: ROOT, folder, inputs: inputs.map(path => relative(ROOT, path)), absent: own.flatMap(path => globbedFiles(readFileSync(path, 'utf8'))),
    environmentNames: settings.environmentNames, startedMs, env,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(resolve(process.argv[2] ?? '')); } catch (error) {
    console.log(reasonLine(error));
    process.exit(1);
  }
}
