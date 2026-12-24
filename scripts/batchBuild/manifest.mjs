// @ts-check
// What a set of built batch files was made from, and whether that is still what is on disk. Built files are used only
// when every source file, every folder listing, the installed packages, Vite's settings, Node and the environment are byte for byte the
// ones recorded; anything else, or a file that cannot be read, makes them unusable.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, posix } from 'node:path';

export const BUILDS_FOLDER = 'node_modules/.cache/gimpshop-batch';
const MANIFEST = 'manifest.json';
const RUNNING = 'running';
const SCHEMA = 'gimpshop-batch-build-v2';
/** Complete builds kept besides those a live run uses: this one, and the one before for switching back and forth. */
const KEPT_BUILDS = 2;
/** Read by the builders or by package resolution without being in any module graph. A missing one is recorded as missing. */
const ALWAYS = ['package.json', 'package-lock.json', 'node_modules/.package-lock.json', 'tsconfig.json',
  '.env', '.env.local', '.env.development', '.env.development.local',
  'scripts/batchBuild/build.mjs', 'scripts/batchBuild/manifest.mjs', 'scripts/batchBuild/workers.mjs'];

/**
 * @typedef {{ schema: string, root: string, node: string, arch: string, environmentNames: string[], environment: string,
 *   files: Record<string, string>, folders: Record<string, string>, outputs: Record<string, string> }} Manifest
 */

/** @param {string | Uint8Array} bytes */
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

/** @param {string} path */
function fileDigest(path) {
  try { return sha256(readFileSync(path)); } catch { return 'missing'; }
}

/**
 * The code files in a folder: an added one can change what an extensionless import resolves to, although no file that
 * was read has changed. Test files are never imported, and other names cannot be resolved to.
 * @param {string} path
 */
const codeFiles = path => readdirSync(path).filter(name => /\.(?:[cm]?[jt]sx?|json|css)$/.test(name) && !/\.test\.tsx?$/.test(name)).sort();

/** @param {string} path */
function folderDigest(path) {
  try { return sha256(JSON.stringify(codeFiles(path))); } catch { return 'missing'; }
}

/**
 * Every folder an import of these files goes through, up to the checkout itself: `x.ts` beside the folder `x` wins over `x/index.ts`.
 * @param {string[]} paths
 */
function foldersAbove(paths) {
  /** @type {Set<string>} */
  const folders = new Set(['.']);
  for (const path of paths) for (let folder = posix.dirname(path); !folders.has(folder); folder = posix.dirname(folder)) folders.add(folder);
  return [...folders].sort();
}

/**
 * The environment values that end up in the code: the bundler's own, and `names`, those vite.config.ts reads. Hashed, so none is stored.
 * @param {Record<string, string | undefined>} env @param {string[]} names
 */
function environmentDigest(env, names) {
  return sha256(JSON.stringify(Object.entries(env).filter(([key]) => key === 'NODE_ENV' || key.startsWith('VITE_') || names.includes(key)).sort()));
}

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
 * @param {{ root: string, folder: string, inputs: Iterable<string>, absent?: Iterable<string>, environmentNames?: Iterable<string>, startedMs: number, env: Record<string, string | undefined> }} build
 *   `inputs` and `absent`, files the code looks for that do not exist, are paths relative to `root`
 */
export function writeManifest({ root, folder, inputs, absent = [], environmentNames = [], startedMs, env }) {
  const read = new Set(inputs);
  const paths = [...new Set([...read, ...absent, ...ALWAYS])].sort();
  const folders = foldersAbove(paths.filter(path => !path.startsWith('node_modules/'))).filter(path => existsSync(join(root, path)));
  const names = [...new Set(environmentNames)].sort();
  for (const path of new Set([...paths, ...folders.flatMap(above => codeFiles(join(root, above)).map(name => posix.join(above, name)))])) {
    const stat = statSync(join(root, path), { throwIfNoEntry: false });
    if (stat ? Math.max(stat.mtimeMs, stat.ctimeMs) >= startedMs : read.has(path)) throw new Error(`${path} changed while the batch files were being built`);
  }
  /** @type {Manifest} */
  const manifest = {
    schema: SCHEMA, root: realpathSync(root), node: process.version, arch: process.arch,
    environmentNames: names, environment: environmentDigest(env, names),
    files: Object.fromEntries(paths.map(path => [path, fileDigest(join(root, path))])),
    folders: Object.fromEntries(folders.map(path => [path, folderDigest(join(root, path))])),
    outputs: Object.fromEntries(filesBelow(folder).sort().map(path => [path, fileDigest(join(folder, path))])),
  };
  writeFileSync(join(folder, MANIFEST), JSON.stringify(manifest));
}

/**
 * Why the build in `folder` may not be used now, or null when it is exactly what building again would give.
 * @param {string} root @param {string} folder @param {Record<string, string | undefined>} env @returns {string | null}
 */
export function staleReason(root, folder, env) {
  /** @type {Manifest} */
  let manifest;
  try { manifest = JSON.parse(readFileSync(join(folder, MANIFEST), 'utf8')); } catch { return 'it was not finished'; }
  if (manifest.schema !== SCHEMA) return 'it was made by another version';
  // Built files name the checkout they were made in. A copied node_modules brings them along, and they would run that one.
  if (manifest.root !== realpathSync(root)) return 'it was made in another folder';
  if (manifest.node !== process.version || manifest.arch !== process.arch) return 'Node changed';
  if (manifest.environment !== environmentDigest(env, manifest.environmentNames)) return 'the environment changed';
  for (const [path, digest] of Object.entries(manifest.folders)) if (folderDigest(join(root, path)) !== digest) return `files were added to or removed from ${path === '.' ? 'the checkout' : path}`;
  for (const [path, digest] of Object.entries(manifest.files)) if (fileDigest(join(root, path)) !== digest) return `${path} changed`;
  for (const [path, digest] of Object.entries(manifest.outputs)) if (fileDigest(join(folder, path)) !== digest) return `its file ${path} is damaged`;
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
  rmSync(join(folder, RUNNING, String(process.pid)), { force: true });
}

/** @param {string} folder */
function inUse(folder) {
  const running = join(folder, RUNNING);
  if (!existsSync(running)) return false;
  return readdirSync(running).some(pid => {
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
    if (!inUse(folder)) rmSync(folder, { recursive: true, force: true });
  }
}
