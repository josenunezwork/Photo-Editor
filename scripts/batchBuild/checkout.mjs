// @ts-check
// Track or refuse: built batch files are made and used only for a commit that is checked out unchanged, from files that
// commit (or the lockfile) names. Whatever does not fit is refused, so there is no list here of ways the code could change.
import { spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

/** The folders git answers for. A module from anywhere else in the checkout stops the build. */
const CODE_FOLDERS = ['src', 'scripts', 'desktop', 'native'];
/** Asked for by name because a deleted one is not in the listing of the checkout's own files. */
const ROOT_CONFIG = ['package.json', 'package-lock.json', 'vite.config.ts', 'tsconfig.json', 'postcss.config.js', 'tailwind.config.js'];
/** Ignored files Finder, Python and tsc leave everywhere, and no import can mean. Any other ignored file counts as a change. */
const LEFTOVER = /(?:^|\/)(?:\.DS_Store|__pycache__\/|[^/]+\.tsbuildinfo)$/;

/** The files directly in the checkout. `.env` files are not here: the manifest holds their contents. @param {string} root */
const rootFiles = root => readdirSync(root, { withFileTypes: true })
  .filter(entry => !entry.isDirectory() && entry.name !== '.git' && !entry.name.startsWith('.env')).map(entry => entry.name);

/**
 * The commit that is checked out, or why its built files may not be used: git cannot say, or a code file differs from it.
 * @param {string} root @returns {{ commit: string, reason?: undefined } | { commit?: undefined, reason: string }}
 */
export function checkedOutCommit(root) {
  // A git hook sets GIT_DIR and GIT_INDEX_FILE, which may name another checkout.
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('GIT_')));
  const asked = spawnSync('git', ['--no-optional-locks', '--literal-pathspecs', '-c', 'core.fsmonitor=false', '-c', 'core.trustctime=true', '-c', 'core.checkStat=default',
    'status', '--porcelain=v2', '--branch', '-z', '--no-renames', '--ignore-submodules=none', '--untracked-files=all', '--ignored=matching',
    '--', ...CODE_FOLDERS, ...new Set([...ROOT_CONFIG, ...rootFiles(root)])], { cwd: root, encoding: 'utf8', env, maxBuffer: 1 << 28 });
  const records = asked.status === 0 ? asked.stdout.split('\0').filter(Boolean) : [];
  const commit = records.map(record => /^# branch\.oid ([0-9a-f]{40,64})$/.exec(record)?.[1]).find(Boolean);
  if (!commit) return { reason: 'git cannot say which commit is checked out' };
  const changed = records.filter(record => !record.startsWith('# ') && !(record.startsWith('! ') && LEFTOVER.test(record.slice(2))));
  if (!changed.length) return { commit };
  const [first = ''] = changed;
  // `1 .M N... 100644 100644 100644 <hash> <hash> path`, `? path`, `! path`; an unmerged path has two fields more.
  const path = first.split(' ').slice({ 1: 8, u: 10 }[first[0] ?? ''] ?? 1).join(' ');
  return { reason: `${path} ${first.startsWith('!') ? 'is ignored by git' : 'is not committed'}${changed.length > 1 ? `, nor are ${changed.length - 1} more` : ''}` };
}

/** Symbolic links among the packages of a `node_modules` folder, as `npm link` makes them. @param {string} folder @returns {string[]} */
function linkedPackages(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).filter(entry => !entry.name.startsWith('.')).flatMap(entry => {
    const path = join(folder, entry.name);
    if (entry.isSymbolicLink()) return [path];
    if (!entry.isDirectory()) return [];
    return entry.name.startsWith('@') ? linkedPackages(path) : linkedPackages(join(path, 'node_modules'));
  });
}

/** Every symbolic link an import could go through. @param {string} root */
function links(root) {
  const folders = CODE_FOLDERS.map(name => join(root, name)).filter(path => existsSync(path));
  return [...[...folders, join(root, 'node_modules'), ...rootFiles(root).map(name => join(root, name))].filter(path => lstatSync(path).isSymbolicLink()),
    ...folders.flatMap(folder => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(entry => entry.isSymbolicLink()).map(entry => join(entry.parentPath, entry.name))),
    ...linkedPackages(join(root, 'node_modules'))];
}

/**
 * Stops a build that read anything neither the commit nor the lockfile holds: a linked file, one outside the checkout or
 * its code folders, a compiler setting taken from another file.
 * @param {string} root @param {readonly string[]} files whole paths of what the build read @param {readonly string[]} tsconfigs whole paths of those above its modules
 */
export async function refuseUntracked(root, files, tsconfigs) {
  const [link] = links(root);
  if (link) throw new Error(`${relative(root, link)} is a symbolic link`);
  for (const path of files) {
    const [top = '', ...below] = relative(root, path).split(sep);
    if (top === '..' || (existsSync(path) && realpathSync(path) !== path)) throw new Error(`${path} is outside the checkout`);
    if (below.length && top !== 'node_modules' && !CODE_FOLDERS.includes(top)) throw new Error(`${relative(root, path)} is in a folder the batch build does not follow`);
  }
  // Without one here, Vite takes one from a folder above the checkout.
  if (!existsSync(join(root, 'tsconfig.json'))) throw new Error('there is no tsconfig.json');
  const { default: ts } = await import('typescript');
  for (const path of tsconfigs) {
    const { config, error } = ts.parseConfigFileTextToJson(basename(path), readFileSync(path, 'utf8'));
    if (error || config?.extends || config?.references?.length) throw new Error(`${relative(root, path)} takes settings from another file`);
  }
}
