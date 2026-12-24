// @ts-check
// What a set of built batch files was made from, and whether that is still what is on disk. Built files belong to one commit
// (checkout.mjs) and are used only when that commit, the installed packages, Vite's evaluated settings, Node and the
// environment are the ones recorded. The files themselves are compared too, which also finds what git was told to overlook.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, posix } from 'node:path';

export const BUILDS_FOLDER = 'node_modules/.cache/gimpshop-batch';
const MANIFEST = 'manifest.json';
/** What run.mjs starts a worker from: where each module is, their code, and their source maps. */
export const [INDEX_FILE, CODE_FILE, MAPS_FILE] = /** @type {const} */ (['modules.json', 'modules.code', 'modules.maps']);
/** The end of every line that says a batch does without its built files. */
export const SOURCE_INSTEAD = 'This run reads the source instead, which starts slower.';
const RUNNING = 'running';
const SCHEMA = 'gimpshop-batch-build-v4';
/** Complete builds kept besides those a live run uses: this one, and the one before for switching back and forth. */
const KEPT_BUILDS = 2;
/** Read by the builders or by package resolution without being in any module graph. A missing one is recorded as missing. */
const ALWAYS = ['package.json',
  '.env', '.env.local', '.env.development', '.env.development.local',
  ...['build', 'checkout', 'editorPage', 'manifest', 'run', 'sourceRoute', 'workers'].map(name => `scripts/batchBuild/${name}.mjs`)];
/** What says which packages are installed. A build without either is not made. */
const LOCKFILES = ['package-lock.json', 'node_modules/.package-lock.json'];
/** Read for the files beside and below them, where there are any. */
const BESIDE = ['package.json', 'tsconfig.json', 'jsconfig.json'];

/**
 * @typedef {{ schema: string, root: string, commit: string, node: string, arch: string, extensions: string[], settings: string, environment: string,
 *   files: Record<string, string>, folders: Record<string, string>, outputs: Record<string, string> }} Manifest
 */

/** @param {string | Uint8Array} bytes */
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** @param {string} path */
function fileDigest(path) {
  try { return sha256(readFileSync(path)); } catch { return 'missing'; }
}

/**
 * The names in a folder an import could mean: an added one can change what an import resolves to, although no file that was
 * read has changed. Besides code files that is a name some code file has with an ending added (`digest` beside `digest.ts`:
 * the exact name wins) and a folder of packages. Test files are never imported.
 * @param {string} path @param {readonly string[]} extensions Vite's `resolve.extensions`
 */
function importableNames(path, extensions) {
  const names = readdirSync(path);
  const code = names.filter(name => (/\.(?:[cm]?[jt]sx?|json|css)$/.test(name) || extensions.includes(extname(name))) && !/\.test\.tsx?$/.test(name));
  const shortened = new Set(code.map(name => name.slice(0, -extname(name).length)));
  return [...new Set([...code, ...names.filter(name => shortened.has(name) || name === 'node_modules')])].sort();
}

/** @param {string} path @param {readonly string[]} extensions */
function folderDigest(path, extensions) {
  try { return sha256(JSON.stringify(importableNames(path, extensions))); } catch { return 'missing'; }
}

/**
 * Every folder an import of these files goes through, up to the checkout itself: `x.ts` beside the folder `x` wins over `x/index.ts`.
 * @param {string[]} paths
 */
export function foldersAbove(paths) {
  /** @type {Set<string>} */
  const folders = new Set(['.']);
  for (const path of paths) for (let folder = posix.dirname(path); !folders.has(folder); folder = posix.dirname(folder)) folders.add(folder);
  return [...folders].sort();
}

/**
 * The environment values Vite and vite-node read themselves. Those vite.config.ts reads show in its evaluated settings.
 * Hashed, so none is stored. @param {Record<string, string | undefined>} env
 */
const environmentDigest = env => sha256(JSON.stringify(Object.entries(env).filter(([key]) => key === 'NODE_ENV' || /^(?:npm_config_)?VITE_/.test(key)).sort()));

/** @param {string} folder @returns {string[]} */
function filesBelow(folder, prefix = '') {
  return readdirSync(join(folder, prefix), { withFileTypes: true }).flatMap(entry => {
    const name = prefix + entry.name;
    if (entry.isDirectory()) return name === RUNNING ? [] : filesBelow(folder, name + '/');
    return name === MANIFEST ? [] : [name];
  });
}

/**
 * Records a finished build. Refuses when anything it read changed after `startedMs`, or a file that could be imported
 * instead appeared: the files hashed here would then not be the ones in the build. The change time is checked too,
 * because a copy can keep an old modification time.
 * @param {{ root: string, folder: string, commit: string, inputs: Iterable<string>, absent?: Iterable<string>, extensions?: readonly string[], settings: string, startedMs: number, env: Record<string, string | undefined> }} build
 *   `inputs` and `absent`, files the code looks for that do not exist, are paths relative to `root`; `settings` is `settingsDigest` of the build's own
 */
export function writeManifest({ root, folder, commit, inputs, absent = [], extensions = [], settings, startedMs, env }) {
  const read = new Set([...inputs, ...LOCKFILES]);
  for (const path of LOCKFILES) if (!existsSync(join(root, path))) throw new Error(`there is no ${path}`);
  const named = [...new Set([...read, ...absent, ...ALWAYS])];
  const folders = foldersAbove(named.filter(path => !path.startsWith('node_modules/'))).filter(path => existsSync(join(root, path)));
  const paths = [...new Set([...named, ...folders.flatMap(above => BESIDE.map(name => posix.join(above, name)).filter(path => existsSync(join(root, path))))])].sort();
  for (const path of new Set([...paths, ...folders.flatMap(above => importableNames(join(root, above), extensions).map(name => posix.join(above, name)))])) {
    const stat = statSync(join(root, path), { throwIfNoEntry: false });
    if (stat?.isDirectory()) continue;
    if (stat ? Math.max(stat.mtimeMs, stat.ctimeMs) >= startedMs : read.has(path)) throw new Error(`${path} changed while the batch files were being built`);
  }
  /** @type {Manifest} */
  const manifest = {
    schema: SCHEMA, root: realpathSync(root), commit, node: process.version, arch: process.arch,
    extensions: [...extensions], settings, environment: environmentDigest(env),
    files: Object.fromEntries(paths.map(path => [path, fileDigest(join(root, path))])),
    folders: Object.fromEntries(folders.map(path => [path, folderDigest(join(root, path), extensions)])),
    outputs: Object.fromEntries(filesBelow(folder).sort().map(path => [path, fileDigest(join(folder, path))])),
  };
  writeFileSync(join(folder, MANIFEST), JSON.stringify(manifest));
}

/**
 * Why the build in `folder` may not be used now, or null when it is exactly what building again would give.
 * @param {string} root @param {string} folder @param {string} commit the one checked out unchanged now @param {Record<string, string | undefined>} env
 * @param {() => string} settingsNow `settingsDigest` of the settings now, asked last because it takes a process of its own
 * @returns {string | null}
 */
export function staleReason(root, folder, commit, env, settingsNow) {
  /** @type {Manifest} */
  let manifest;
  try { manifest = JSON.parse(readFileSync(join(folder, MANIFEST), 'utf8')); } catch { return 'it was not finished'; }
  if (manifest === null || typeof manifest !== 'object') return 'its record is damaged';
  if (manifest.schema !== SCHEMA) return 'it was made by another version';
  // Built files name the checkout they were made in. A copied node_modules brings them along, and they would run that one.
  if (manifest.root !== realpathSync(root)) return 'it was made in another folder';
  if (manifest.commit !== commit) return 'another commit is checked out';
  if (manifest.node !== process.version || manifest.arch !== process.arch) return 'Node changed';
  if (![manifest.files, manifest.folders, manifest.outputs].every(part => part && typeof part === 'object' && Object.keys(part).length) || !Array.isArray(manifest.extensions)) return 'its record is damaged';
  if (manifest.environment !== environmentDigest(env)) return 'the environment changed';
  for (const [path, digest] of Object.entries(manifest.folders)) if (folderDigest(join(root, path), manifest.extensions) !== digest) return `files were added to or removed from ${path === '.' ? 'the checkout' : path}`;
  for (const [path, digest] of Object.entries(manifest.files)) if (fileDigest(join(root, path)) !== digest) return `${path} changed`;
  for (const [path, digest] of Object.entries(manifest.outputs)) if (fileDigest(join(folder, path)) !== digest) return `its file ${path} is damaged`;
  if (manifest.settings !== settingsNow()) return 'the Vite settings changed';
  return null;
}

/** Build folders, newest first. @param {string} root @returns {string[]} */
export function buildFolders(root) {
  const parent = join(root, BUILDS_FOLDER);
  if (!existsSync(parent)) return [];
  return readdirSync(parent, { withFileTypes: true }).filter(entry => entry.isDirectory())
    .map(entry => join(parent, entry.name))
    .map(folder => ({ folder, made: statSync(folder, { throwIfNoEntry: false })?.birthtimeMs ?? 0 }))
    .sort((a, b) => b.made - a.made).map(({ folder }) => folder);
}

/**
 * Marks a build as used by this process, so no other run removes it. False when it is gone already.
 * Mark first, then check with `staleReason`: a removal that was under way is then seen as damage.
 * @param {string} folder
 */
export function markRunning(folder) {
  try {
    if (!existsSync(join(folder, RUNNING))) mkdirSync(join(folder, RUNNING));
  } catch (error) { if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EEXIST') return false; }
  try { writeFileSync(join(folder, RUNNING, String(process.pid)), ''); return true; } catch { return false; }
}

/** Takes this process's mark away. @param {string} folder */
export function unmarkRunning(folder) {
  try { rmSync(join(folder, RUNNING, String(process.pid)), { force: true }); } catch { /* A mark of a process that has ended counts for nothing. */ }
}

/** Whether a live run marked it. One that cannot be listed counts as used, unless it is gone. @param {string} folder */
function inUse(folder) {
  /** @type {string[]} */
  let running;
  try { running = readdirSync(join(folder, RUNNING)); } catch (error) { return /** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT'; }
  return running.some(pid => {
    try { process.kill(Number(pid), 0); return true; } catch (error) {
      return /** @type {NodeJS.ErrnoException} */ (error).code === 'EPERM';
    }
  });
}

/** Deletes builds that no live run uses: the unfinished ones, and the finished ones but the newest. @param {string} root */
export function pruneBuilds(root) {
  let finished = 0;
  for (const folder of buildFolders(root)) {
    if (existsSync(join(folder, MANIFEST)) && ++finished <= KEPT_BUILDS) continue;
    // Another run may be deleting the same one, and a folder that stays costs only disk.
    try { if (!inUse(folder)) rmSync(folder, { recursive: true, force: true }); } catch { continue; }
  }
}
