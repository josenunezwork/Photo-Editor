// @ts-check
// The gate's production build records what it was built from, so `npm run pins -- --reuse-dist dist` can measure the
// bundle baseline on the same bytes instead of running a second `vite build` on an identical tree.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, posix, resolve } from 'node:path';

export const BUILD_STAMP = 'node_modules/.cache/gimpshop-gate/build-stamp.json';
const ROOT_INPUTS = /^(?:index\.html|package(?:-lock)?\.json|tsconfig[\w.-]*\.json|(?:vite|tailwind|postcss)\.config\.[cm]?[jt]s|\.env(?:\..*)?)$/;
const INPUT_FOLDERS = ['src', 'public'];

/** @param {string} root @param {string} folder @param {number} [depth] folders to descend into below `folder` @returns {string[]} */
function filesBelow(root, folder, depth = Infinity) {
  if (!existsSync(resolve(root, folder))) return [];
  return readdirSync(resolve(root, folder), { withFileTypes: true }).flatMap(entry => {
    const path = `${folder}/${entry.name}`;
    if (entry.name === '.DS_Store') return [];
    return entry.isDirectory() ? (depth > 0 ? filesBelow(root, path, depth - 1) : []) : entry.isFile() ? [path] : [];
  }).sort();
}

/** Environment that decides what Vite emits; an absent output folder means the default `dist`.
 * @param {Record<string, string | undefined>} env
 */
export function buildEnvironment(env) {
  const picked = Object.fromEntries(Object.entries(env)
    .filter(([key, value]) => value !== undefined && /^(?:VITE_|GIMPSHOP_(?!(?:LANDER|BUILD_CACHE)$))|^NODE_ENV$/.test(key)).sort());
  return { ...picked, GIMPSHOP_BUILD_OUT_DIR: env.GIMPSHOP_BUILD_OUT_DIR ?? 'dist' };
}

/** Repository files the Vite config imports, transitively, by any relative specifier (a superset is harmless).
 * @param {string} root
 */
export function viteConfigImports(root) {
  const found = new Set();
  const pending = readdirSync(root).filter(name => /^vite\.config\.[cm]?[jt]s$/.test(name));
  for (let file; (file = pending.pop()) !== undefined;) {
    if (!existsSync(resolve(root, file))) continue;
    for (const match of readFileSync(resolve(root, file), 'utf8').matchAll(/['"](\.{1,2}\/[^'"\s]+)['"]/g)) {
      const path = posix.normalize(posix.join(posix.dirname(file), match[1]));
      if (path.startsWith('..') || path.startsWith('src/')) continue;
      for (const candidate of [path, ...['.ts', '.mts', '.js', '.mjs', '.json'].map(extension => path + extension)]) {
        if (found.has(candidate) || !statSync(resolve(root, candidate), { throwIfNoEntry: false })?.isFile()) continue;
        found.add(candidate);
        pending.push(candidate);
      }
    }
  }
  return [...found].sort();
}

/** A digest of everything the production build reads: source, public assets, root configs, env files, and the
 * repository scripts the Vite config imports.
 * @param {string} root @param {string[]} [extra] further inputs to include
 */
export function buildInputDigest(root, extra = []) {
  // The WASM modules that src imports by relative path.
  const native = filesBelow(root, 'native', 1).filter(file => file.endsWith('.wasm'));
  const files = [...native, ...readdirSync(root).filter(name => ROOT_INPUTS.test(name)), ...INPUT_FOLDERS.flatMap(folder => filesBelow(root, folder)), ...viteConfigImports(root), ...extra];
  const hash = createHash('sha256');
  for (const file of [...new Set(files)].sort()) {
    hash.update(`${file}\0`);
    hash.update(existsSync(resolve(root, file)) ? readFileSync(resolve(root, file)) : '<absent>');
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** A digest of every emitted file, so a dist something rewrote after the build is never reused. @param {string} dist */
export function distDigest(dist) {
  if (!existsSync(dist)) return 'absent';
  const hash = createHash('sha256');
  for (const file of filesBelow(dist, '.')) {
    hash.update(`${file}\0`);
    hash.update(readFileSync(resolve(dist, file)));
    hash.update('\0');
  }
  return hash.digest('hex');
}

/** @param {string} root @param {{ inputs: string, dist: string, env: Record<string, string> }} stamp */
export function writeBuildStamp(root, stamp) {
  const path = resolve(root, BUILD_STAMP);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify({ schema: 1, ...stamp, distDigest: distDigest(resolve(root, stamp.dist)) }, null, 2)}\n`);
}

/**
 * Whether `dir` holds a gate build of exactly this tree for this environment; returns a reason when it does not.
 * @param {string} root @param {string} dir @param {Record<string, string | undefined>} env @param {string[]} [extra]
 * @returns {string | null}
 */
export function distReuseRefusal(root, dir, env, extra = []) {
  const path = resolve(root, BUILD_STAMP);
  if (!existsSync(path)) return 'no gate build stamp';
  let stamp;
  try { stamp = JSON.parse(readFileSync(path, 'utf8')); } catch { return 'unreadable gate build stamp'; }
  if (stamp?.schema !== 1) return 'unknown gate build stamp';
  if (resolve(root, stamp.dist) !== resolve(root, dir)) return `stamp names ${stamp.dist}, not ${dir}`;
  if (!existsSync(resolve(root, dir))) return `${dir} is absent`;
  if (JSON.stringify(stamp.env) !== JSON.stringify(buildEnvironment(env))) return 'build environment differs';
  if (stamp.inputs !== buildInputDigest(root, extra)) return 'build inputs changed since the gate build';
  if (stamp.distDigest !== distDigest(resolve(root, dir))) return `${dir} changed since the gate build`;
  return null;
}
