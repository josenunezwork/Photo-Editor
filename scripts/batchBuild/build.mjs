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
import { build as buildPage } from 'vite';
import { markRunning, writeManifest } from './manifest.mjs';
import { WORKERS } from './workers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const EDITOR_PAGE_MODULE = 'scripts/catalogue/editorRuntime.ts';
const FOUND_BUILD_MODULE = 'scripts/batchBuild/foundBuild.ts';

/**
 * Source text with what vite-node would have put in: where the file is, and the modules an eager `import.meta.glob` of
 * one plain path names. Anything else of `import.meta.glob` stops the build, and the run then uses the source.
 * @param {string} root @param {string} path @param {string} source
 */
export function withSourceAddress(root, path, source) {
  /** @type {string[]} */
  const imports = [];
  const text = source
    .replace(/import\.meta\.glob(?:<\w+>)?\(\s*'(\/[^'*?{}[\]!]+)'\s*,\s*\{ eager: true \},?\s*\)/g, (_match, named) => {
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

/** The workers. Returns the source files read. @param {string} root @param {string} folder @returns {Promise<string[]>} */
async function buildWorkers(root, folder) {
  const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
  /** @type {string[]} */
  const data = [];
  const result = await bundle({
    absWorkingDir: root, entryPoints: [...WORKERS], outdir: folder, outbase: 'scripts', outExtension: { '.js': '.mjs' }, chunkNames: 'chunks/[name]-[hash]',
    bundle: true, splitting: true, platform: 'node', format: 'esm', target: 'esnext', packages: 'external', alias: { '@': join(root, 'src') },
    logLevel: 'silent', metafile: true,
    define: { 'import.meta.env': 'batchBuildEnvironment', __APP_VERSION__: JSON.stringify(process.env.npm_package_version ?? version), __BUILD_SHA__: '"batch"' },
    banner: { js: 'const batchBuildEnvironment = { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => key.startsWith("VITE_"))),'
      + ' BASE_URL: "/", MODE: "development", DEV: process.env.NODE_ENV !== "production", PROD: process.env.NODE_ENV === "production", SSR: true };' },
    plugins: [{ name: 'batch', setup(build) {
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

/** @param {string} folder */
async function main(folder) {
  const startedMs = Date.now();
  const env = { ...process.env };
  markRunning(folder);
  const inputs = (await Promise.all([buildWorkers(ROOT, folder), buildEditorPage(ROOT, folder)])).flat();
  writeManifest({ root: ROOT, folder, inputs: inputs.map(path => relative(ROOT, path)), startedMs, env });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(resolve(process.argv[2] ?? '')); } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
