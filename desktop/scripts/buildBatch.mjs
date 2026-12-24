// Builds the folder batch that ships inside the desktop app: the command line's `catalogue:release` and its workers as
// one split esbuild bundle, the page Prepare opens, and what that code reads at run time, laid out as in the repo under
// `.tmp/desktop-batch/`. No line of the release is written again: four modules that need a Node program, a browser or a
// dev server are answered by `src/batchChild/`, and `import.meta.url` is turned to the copied source file, so every
// helper, model and WebAssembly file is found where that code looks for it.
//
// The sources of the bundle are copied too. The release makes its own version out of them at run time (releaseReuse.ts),
// learns shared logos in threads that load them (prepareMarkGuard.ts) and names its decoder by them (localMethod.ts).

import { execFileSync } from 'node:child_process';
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as nodePath from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { importWarnings, isExcluded, isHoldoutPath } from './buildEngine.mjs';

export const BATCH_OUT = '.tmp/desktop-batch';
/** The same names as BATCH_PROGRAMS in src/batch/protocol.ts. */
export const BATCH_ENTRIES = ['releaseCli', 'batchPhotoWorker', 'releaseQualifyWorker', 'methodWorker', 'releasePersonCheck', 'sharedObjectModel', 'roleProgramCatalogue'];
/** Prepare's page, and `run.ts`, which the release reads for its version. */
const PAGE_ENTRY = 'scripts/catalogue/editorRuntime.ts';
/** Folders whose Python and `.mjs` helpers are started or read by path. */
const HELPER_DIRS = ['scripts/catalogue', 'scripts/generalImageWorker'];
const REPLACED = { 'node:child_process': 'childProcess.ts', '@playwright/test': 'pages.ts', vite: 'pageServer.ts' };

const BANNER = `import{createRequire as __batchRequire}from'node:module';import{dirname as __batchDirname}from'node:path';import{fileURLToPath as __batchPath}from'node:url';const require=__batchRequire(import.meta.url);const __batchUrl=file=>new URL('../'+file,import.meta.url).href,__batchDir=file=>__batchDirname(__batchPath(__batchUrl(file)));`;

/** A source file with its own address in the batch folder in place of the bundle's. */
export function atItsPlace(source, file) {
  return source.replaceAll('import.meta.url', `__batchUrl(${JSON.stringify(file)})`).replaceAll('import.meta.dirname', `__batchDir(${JSON.stringify(file)})`);
}

/** The files a source opens by address: workers, WebAssembly, models and texts. No bundler follows these. */
export function openedByAddress(source) {
  return [...source.matchAll(/new URL\(\s*['"`]([^'"`$]+\.\w+)['"`]\s*,\s*import\.meta\.url/gu)].map(match => match[1]);
}

const slashes = path => path.split(nodePath.sep).join('/');

function batchPlugin(root, children, seen) {
  return { name: 'gimpshop-batch', setup(builder) {
    builder.onResolve({ filter: /^(?:node:child_process|@playwright\/test|vite)$/ }, args =>
      args.importer.startsWith(children + nodePath.sep) ? undefined : { path: nodePath.join(children, REPLACED[args.path]) });
    // `./x.worker?worker&url` and `./x.tflite?url`: only a browser follows them; the version counts their bytes.
    builder.onResolve({ filter: /\?/ }, async (args) => {
      const found = await builder.resolve(args.path.split('?')[0], { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer });
      if (found.errors.length) return { errors: found.errors };
      seen.add(found.path);
      return { path: found.path, namespace: 'data' };
    });
    builder.onLoad({ filter: /./, namespace: 'data' }, () => ({ contents: 'export default ""', loader: 'js' }));
    builder.onLoad({ filter: /\.(?:wasm|glsl|frag|vert|png|jpe?g|webp|css|svg|tflite|onnx|woff2)$/ }, (args) => { seen.add(args.path); return { contents: 'export default ""', loader: 'js' }; });
    builder.onLoad({ filter: /\.(?:tsx?|mjs)$/ }, (args) => {
      const file = slashes(nodePath.relative(root, args.path));
      if (file.startsWith('..') || file.includes('node_modules/') || args.path.startsWith(children + nodePath.sep)) return undefined;
      seen.add(args.path);
      return { contents: atItsPlace(readFileSync(args.path, 'utf8'), file), loader: nodePath.extname(args.path).slice(1).replace('mjs', 'js') };
    });
  } };
}

/** Every package folder the bundle leaves outside, with what those packages need themselves. */
function packageFolders(root, names) {
  const found = new Map();
  const add = (name, from) => {
    let at = from;
    while (!existsSync(nodePath.join(at, 'node_modules', name, 'package.json'))) {
      const up = nodePath.dirname(at);
      if (up === at) return false;
      at = up;
    }
    const folder = nodePath.join(at, 'node_modules', name);
    if (found.has(folder)) return true;
    found.set(folder, slashes(nodePath.relative(root, folder)));
    const manifest = JSON.parse(readFileSync(nodePath.join(folder, 'package.json'), 'utf8'));
    for (const needed of Object.keys(manifest.dependencies ?? {})) if (!add(needed, folder)) throw new Error(`buildBatch: ${name} needs ${needed}, which is not installed`);
    // esbuild's program for this Mac.
    for (const optional of Object.keys(manifest.optionalDependencies ?? {})) add(optional, folder);
    return true;
  };
  for (const name of names) if (!add(name, root)) throw new Error(`buildBatch: ${name} is not installed`);
  return found;
}

const packageOf = specifier => specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');

async function main() {
  const desktopDir = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
  const root = nodePath.dirname(desktopDir), out = nodePath.join(root, BATCH_OUT);
  const children = nodePath.join(desktopDir, 'src', 'batchChild');
  if (isHoldoutPath(root)) throw new Error('buildBatch: the repo path names a held-out folder');
  rmSync(out, { recursive: true, force: true });

  const { build } = await import('esbuild');
  const seen = new Set();
  const options = {
    absWorkingDir: root, bundle: true, platform: 'node', format: 'esm', target: 'node24', packages: 'external', splitting: true, metafile: true,
    // Bare Node has no `import.meta.env`, and shared editor code reads it.
    define: { 'import.meta.env': '{"DEV":false,"PROD":true,"SSR":true,"MODE":"production","BASE_URL":"/"}' },
    alias: { '@': nodePath.join(root, 'src') }, logLevel: 'silent', plugins: [batchPlugin(root, children, seen)],
  };
  const result = await build({ ...options, outdir: nodePath.join(out, 'bundle'), outExtension: { '.js': '.mjs' }, entryNames: '[name]', chunkNames: 'chunk-[hash]', banner: { js: BANNER },
    entryPoints: [nodePath.join(children, 'start.ts'), ...BATCH_ENTRIES.map(name => `scripts/catalogue/${name}.ts`)] });
  const bad = importWarnings(result.warnings);
  if (bad.length > 0) throw new Error(`buildBatch: ${bad.map(warning => warning.text).join('; ')}`);
  // Read only for the list of its sources.
  const page = await build({ ...options, write: false, outdir: 'out', platform: 'neutral', entryPoints: [PAGE_ENTRY, 'scripts/catalogue/run.ts'] });

  // The page, as the command line's own dev server gives it, but made in advance. Its settings are here and not in the
  // web app's vite.config.ts, which decides how the editor is split.
  const vite = await import(pathToFileURL(nodePath.join(root, 'node_modules/vite/dist/node/index.js')).href);
  await vite.build({
    configFile: false, root, publicDir: false, logLevel: 'error', base: '/', resolve: { alias: { '@': nodePath.join(root, 'src') } }, worker: { format: 'es' },
    build: { outDir: nodePath.join(out, 'page'), emptyOutDir: true, target: 'esnext', minify: false, assetsInlineLimit: 0,
      rollupOptions: { input: { page: nodePath.join(root, PAGE_ENTRY) }, preserveEntrySignatures: 'strict', output: { entryFileNames: 'page.js' } } },
  });

  // JSON files are loaded by esbuild itself, so only its own list names them.
  for (const input of [result, page].flatMap(made => Object.keys(made.metafile.inputs))) if (input.endsWith('.json')) seen.add(nodePath.join(root, input));

  const files = new Set(['package-lock.json']);
  for (const path of seen) {
    files.add(slashes(nodePath.relative(root, path)));
    if (!/\.(?:tsx?|mjs)$/u.test(path)) continue;
    for (const target of openedByAddress(readFileSync(path, 'utf8'))) {
      const opened = nodePath.resolve(nodePath.dirname(path), target);
      if (existsSync(opened)) files.add(slashes(nodePath.relative(root, opened)));
    }
  }
  const tracked = execFileSync('git', ['ls-files', '-z', '--', ...HELPER_DIRS], { cwd: root, encoding: 'utf8' }).split('\0');
  for (const file of tracked) if (/\.(?:py|mjs)$/u.test(file) && !isExcluded(file) && HELPER_DIRS.includes(nodePath.posix.dirname(file))) files.add(file);
  for (const file of files) {
    if (file.startsWith('..') || isHoldoutPath(file)) throw new Error(`buildBatch: refusing ${file}`);
    if (file.includes('node_modules/')) continue;
    mkdirSync(nodePath.dirname(nodePath.join(out, file)), { recursive: true });
    copyFileSync(nodePath.join(root, file), nodePath.join(out, file));
  }

  const outside = Object.values(result.metafile.outputs).flatMap(output => output.imports).filter(entry => entry.external && !entry.path.startsWith('node:'));
  const builtin = new Set(createRequire(import.meta.url)('node:module').builtinModules);
  const names = new Set(outside.map(entry => packageOf(entry.path)).filter(name => !builtin.has(name)));
  for (const [from, to] of packageFolders(root, names)) cpSync(from, nodePath.join(out, to), { recursive: true });
  const size = execFileSync('du', ['-sm', out], { encoding: 'utf8' }).split('\t')[0];
  process.stdout.write(`buildBatch: ${String(files.size)} files, packages ${[...names].sort().join(', ')}, ${size} MB\n`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === nodePath.resolve(process.argv[1])) {
  main().catch((error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
