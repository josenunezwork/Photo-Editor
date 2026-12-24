// @ts-check
// Takes the code of every module the batch workers can load, exactly as vite-node would give it to them, and builds the
// page Prepare works in, into one folder, so that a batch does not translate the source again in each of its twenty or so
// processes. Run by built.ts in a process of its own:
//   node scripts/batchBuild/build.mjs <empty folder under node_modules/.cache/gimpshop-batch>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build as buildPage, createServer } from 'vite';
import { cleanUrl, isInternalRequest, isNodeBuiltin, normalizeModuleId, normalizeRequestId, toFilePath } from 'vite-node/utils';
import { extractSourceMap } from 'vite-node/source-map';
import { checkedOutCommit, refuseUntracked } from './checkout.mjs';
import { EDITOR_PAGE_MODULE, editorPageSettings } from './editorPage.mjs';
import { CODE_FILE, INDEX_FILE, MAPS_FILE, foldersAbove, markRunning, writeManifest } from './manifest.mjs';
import { openSourceRoute, settingsDigest } from './sourceRoute.mjs';
import { WORKERS } from './workers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const FOUND_BUILD_MODULE = 'scripts/batchBuild/foundBuild.ts';

const EAGER_GLOB = /import\.meta\.glob(?:<\w+>)?\(\s*'(\/[^'*?{}[\]!]+)'\s*,\s*\{ eager: true \},?\s*\)/g;

/**
 * The files a source looks for with an eager `import.meta.glob` of one plain path. They may not exist: one that appears
 * later changes what the code does. Any other glob stops the build, because a new match would go unnoticed. Vite expands
 * one in any spelling and in packages too, so the two words are enough to stop; no module of the workers has both.
 * @param {string} path @param {string} source
 */
export function globbedFiles(path, source) {
  const rest = source.replace(EAGER_GLOB, '');
  if (/\bmeta\b/.test(rest) && /\bglob\b/.test(rest)) throw new Error(`${path} uses import.meta.glob in a way the batch build does not know`);
  return [...source.matchAll(EAGER_GLOB)].map(match => match[1]?.slice(1) ?? '');
}

/** The imports vite-node left in a module's code whose names are written out. The others are asked for when they run (run.mjs). @param {string} code */
const importsOf = code => [...code.matchAll(/\b__vite_ssr_(?:dynamic_)?import__\(\s*("(?:[^"\\]|\\.)*")/g)].map(match => /** @type {string} */ (JSON.parse(match[1] ?? '""')));

/** The package.json that decides how Node reads a package's file. @param {string} path */
function packageOf(path) {
  for (let folder = dirname(path); folder.includes('/node_modules/'); folder = dirname(folder)) if (existsSync(join(folder, 'package.json'))) return [join(folder, 'package.json')];
  return [];
}

/**
 * Every module the workers can reach, asked of the source route itself, so no rule of its own decides which file an import
 * means. Returns the files read and the settings it read them with.
 * @param {string} root @param {string} folder
 */
async function takeWorkers(root, folder) {
  const { server, node } = await openSourceRoute(root);
  try {
    /** @type {Record<string, { externalize: string } | { code: [number, number], map: [number, number] }>} */
    const modules = {};
    /** @type {Record<string, Record<string, string>>} */
    const resolved = {};
    /** @type {Set<string>} */
    const inputs = new Set([...server.config.configFileDependencies, server.config.configFile ?? '']);
    /** Files Vite made the code of, unlike a package's that Node loads itself. @type {string[]} */
    const transformed = [];
    /** @type {{ bytes: Buffer[], size: number }[]} */
    const [code, maps] = /** @type {const} */ ([{ bytes: [], size: 0 }, { bytes: [], size: 0 }]);
    /** @param {{ bytes: Buffer[], size: number }} file @param {string} text @returns {[number, number]} */
    const append = (file, text) => {
      const bytes = Buffer.from(text);
      file.bytes.push(bytes);
      file.size += bytes.length;
      return [file.size - bytes.length, bytes.length];
    };
    const seen = new Set();
    /** The address ViteNodeRunner would ask for: the same steps as its `_resolveUrl`. @param {string} name @param {string} importer */
    const address = async (name, importer) => {
      const id = normalizeRequestId(name, server.config.base);
      if (isInternalRequest(id) || isNodeBuiltin(id) || id.startsWith('data:')) return { id, path: id };
      const { path, exists } = toFilePath(id, root);
      if (exists) return { id, path };
      const found = await node.resolveId(id, importer);
      // Left out, so the worker asks again and fails, or finds it, as from source.
      if (!found || found.meta?.['vite:alias']?.noResolved) return null;
      (resolved[normalizeModuleId(importer)] ??= {})[id] = found.id;
      const target = normalizeRequestId(found.id, server.config.base);
      return { id: target, path: target };
    };
    /** @param {{ id: string, path: string }} wanted @returns {Promise<void>} */
    const take = async ({ id, path }) => {
      const key = normalizeModuleId(path);
      if (seen.has(key)) return;
      seen.add(key);
      const file = cleanUrl(key);
      const { code: text, externalize } = await node.fetchModule(id);
      if (externalize) {
        modules[key] = { externalize };
        if (isNodeBuiltin(key)) return;
        if (!isAbsolute(file) || !existsSync(file)) throw new Error(`${file} is not a file of this checkout`);
        for (const one of [file, ...packageOf(file)]) inputs.add(one);
        return;
      }
      if (text === undefined) throw new Error(`${file} has no code`);
      if (isAbsolute(file) && existsSync(file)) {
        inputs.add(file);
        transformed.push(file);
      } else if (key !== '/@vite/env') throw new Error(`${file} is not a file of this checkout`);
      if (relative(root, file) === FOUND_BUILD_MODULE) {
        const replaced = await server.ssrTransform(`export const foundBuild = ${JSON.stringify(folder)};`, null, file);
        modules[key] = { code: append(code, replaced?.code ?? ''), map: [0, 0] };
        return;
      }
      const map = extractSourceMap(text);
      modules[key] = { code: append(code, map ? text.slice(0, text.lastIndexOf('\n\n//# ')) : text), map: map ? append(maps, JSON.stringify(map)) : [0, 0] };
      await Promise.all(importsOf(text).map(async name => { const next = await address(name, path); if (next) await take(next); }));
    };
    for (const id of ['/@vite/env', ...WORKERS.map(worker => `/@fs${join(root, worker)}`)]) await take({ id, path: id });
    // Data a plugin read to make a module's code.
    for (const path of server.environments.ssr.pluginContainer.watchFiles) if (isAbsolute(path)) inputs.add(path);
    writeFileSync(join(folder, CODE_FILE), Buffer.concat(code.bytes));
    writeFileSync(join(folder, MAPS_FILE), Buffer.concat(maps.bytes));
    writeFileSync(join(folder, INDEX_FILE), JSON.stringify({ root, base: server.config.base, mode: server.config.mode, envDir: server.config.envDir, modules, resolved }));
    return { transformed, inputs: [...inputs].filter(Boolean).map(path => resolve(root, path)), settings: settingsDigest(server.config), extensions: server.config.resolve.extensions };
  } finally { await server.close(); }
}

/**
 * The page the Prepare editor runs in, as Vite's development server gives it but bundled. Each import is also put to that
 * server, and a build that would take another file stops. Returns the files read.
 * @param {string} root @param {string} folder @returns {Promise<string[]>}
 */
async function buildEditorPage(root, folder) {
  /** @type {Set<string>} */
  const read = new Set();
  const source = await createServer({ ...editorPageSettings(root), logLevel: 'silent', appType: 'custom', server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: [] } });
  /** @returns {import('vite').Plugin} */
  const reader = () => ({
    name: 'batch-inputs',
    enforce: 'pre',
    async resolveId(name, importer, options) {
      if (!importer || name.includes('\0') || importer.includes('\0') || name.includes('?')) return null;
      const [here, there] = await Promise.all([this.resolve(name, importer, { ...options, skipSelf: true }), source.environments.client.pluginContainer.resolveId(name, importer)]);
      if (here && there && cleanUrl(here.id) !== cleanUrl(there.id)) throw new Error(`${importer} imports ${name}, which is ${there.id} from source and ${here.id} in a build`);
      return here;
    },
    moduleParsed(module) { read.add(module.id); },
    // `new URL('x.wasm', import.meta.url)` copies a file that is never a module.
    generateBundle(_options, files) {
      for (const file of Object.values(files)) if (file.type === 'asset') for (const name of file.originalFileNames) read.add(resolve(root, name));
    },
  });
  try {
    await buildPage({
      ...editorPageSettings(root), mode: 'development', base: '/', publicDir: false, logLevel: 'silent',
      plugins: [reader()], worker: { format: 'es', plugins: () => [reader()] },
      build: { outDir: join(folder, 'page'), emptyOutDir: true, target: 'esnext', minify: false, assetsInlineLimit: 0,
        rollupOptions: { input: join(root, EDITOR_PAGE_MODULE), preserveEntrySignatures: 'strict', output: { entryFileNames: 'page.js' } } },
    });
  } finally { await source.close(); }
  return [...read].map(id => cleanUrl(id.replace(/^\0+/, ''))).filter(path => isAbsolute(path) && existsSync(path));
}

/** What stopped the build, as one line. A bundler's message names the file after its first line. @param {unknown} error */
const reasonLine = error => (error instanceof Error ? error.message : String(error)).replaceAll(ROOT + '/', '').replace(/\s+/g, ' ').trim().slice(0, 400);

/** @param {string} folder */
async function main(folder) {
  const startedMs = Date.now();
  const env = { ...process.env };
  markRunning(folder);
  const { commit, reason } = checkedOutCommit(ROOT);
  if (reason !== undefined) throw new Error(reason);
  const [workers, page] = await Promise.all([takeWorkers(ROOT, folder), buildEditorPage(ROOT, folder)]);
  const read = [...new Set([...workers.inputs, ...page])];
  const inputs = read.map(path => relative(ROOT, path));
  await refuseUntracked(ROOT, read, foldersAbove(inputs).flatMap(above => ['tsconfig.json', 'jsconfig.json'].map(name => join(ROOT, above, name))).filter(path => existsSync(path)));
  const code = [...new Set([...workers.transformed, ...page])].filter(path => /\.(?:[cm]?tsx?|[cm]?jsx?)$/.test(path));
  const absent = code.flatMap(path => globbedFiles(relative(ROOT, path), readFileSync(path, 'utf8')));
  if (checkedOutCommit(ROOT).commit !== commit) throw new Error('the checkout changed while the batch files were being built');
  writeManifest({
    root: ROOT, folder, commit, inputs, absent,
    extensions: workers.extensions, settings: workers.settings, startedMs, env,
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { await main(resolve(process.argv[2] ?? '')); } catch (error) {
    console.log(reasonLine(error));
    process.exit(1);
  }
}
