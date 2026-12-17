// Builds the app at a commit (or as it stands in this folder) and serves it on a loopback port.
// Builds are cached per set of source files, outside the repo, so every worktree shares one base build.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, utimesSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, extname, join, normalize } from 'node:path';

/** Resolved: Vite names files wrongly when its root is reached through a link, as macOS's temp folder is. */
const CACHE = join(realpathSync(tmpdir()), 'gimpshop-lane-check');
const KEEP_BUILDS = 12;
/**
 * Top-level entries that never feed the browser app build. `tests` is excluded at the git level so photo fixtures
 * are never read, listed, or unpacked. Every other folder in git — `src`, `native`, `public`, `scripts`, root
 * configs, and any new top-level folder added later — is tracked automatically by both hashing and unpacking.
 */
const EXCLUDED_TOP = new Set([
  'tests', 'docs', '.artifacts', '.tmp', '.codex', '.claude', '.github', '.vscode',
  'desktop', 'supabase', 'automation-agent-kit', 'experiments', 'lanes', 'out',
  'runtime', 'samples', 'LICENSE',
]);
const isExcludedTop = (name) => name === '' || EXCLUDED_TOP.has(name) || name.endsWith('.md');
const PATHSPECS = ['.', ...[...EXCLUDED_TOP].map((name) => `:(exclude)${name}`), ':(exclude,glob)*.md', ':(exclude)scripts/laneCheck'];
const CONFIG = join(import.meta.dirname, 'vite.hooks.config.mjs');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };

export function refuseHeldOut(path) {
  if (/hold-?out|held-?out/iu.test(String(path))) throw new Error('Refused: this path names held-out data.');
  return path;
}

const git = (root, ...args) => execFileSync('git', ['-C', root, '-c', 'core.quotePath=false', ...args], { encoding: 'utf8', maxBuffer: 1 << 28 });

/** Tests and these checkers are not in the app, so editing them never causes a build. */
const inApp = (line) => line !== '' && !/\.test\.|scripts\/laneCheck\//u.test(line);

/** Describes the app source set at `ref` (`null` = working tree including uncommitted edits) and computes its cache key. */
export function describeApp(root, ref = null) {
  const commit = git(root, 'rev-parse', '--verify', `${ref ?? 'HEAD'}^{commit}`).trim();
  // `git ls-tree` rejects `:(exclude)` pathspecs, so read top-level names from the tree object first (never touching `tests/`).
  const topEntries = git(root, 'ls-tree', '--name-only', commit).split('\n').filter((name) => !isExcludedTop(name));
  const tree = topEntries.length ? git(root, 'ls-tree', '-r', commit, '--', ...topEntries).split('\n').filter(inApp).join('\n') : '';
  const hash = createHash('sha256').update(readFileSync(CONFIG)).update('\0').update(tree);
  const list = (...args) => git(root, ...args, '--', ...PATHSPECS).split('\n').filter(inApp).map(refuseHeldOut);
  const edited = ref === null ? [...new Set([...list('diff', '--name-only', 'HEAD'), ...list('ls-files', '--others', '--exclude-standard')])].sort() : [];
  for (const file of edited) {
    hash.update('\0').update(file).update('\0').update(existsSync(join(root, file)) ? readFileSync(join(root, file)) : 'deleted');
  }
  return { commit, edited, key: hash.digest('hex').slice(0, 16), name: commit.slice(0, 10) + (edited.length ? '+edits' : '') };
}

function run(command, args, options) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] });
    let tail = '';
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => { tail = (tail + chunk).slice(-3000); });
    child.once('error', reject);
    child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${command} ${args[0]} failed (${code}):\n${tail}`))));
  });
}

/** Unpacks the tracked app sources at `about.commit` into `work` and overlays any uncommitted edits from `root`. */
export async function unpackSource(root, about, work) {
  mkdirSync(work, { recursive: true });
  await new Promise((resolve, reject) => {
    const archive = spawn('git', ['-C', root, 'archive', about.commit, '--', ...PATHSPECS], { stdio: ['ignore', 'pipe', 'pipe'] });
    const extract = spawn('tar', ['-x', '-C', work], { stdio: ['pipe', 'ignore', 'pipe'] });
    let tail = '';
    for (const stream of [archive.stderr, extract.stderr]) stream.on('data', (chunk) => { tail = (tail + chunk).slice(-3000); });
    archive.stdout.pipe(extract.stdin);
    let settled = false;
    const fail = (error) => { if (!settled) { settled = true; reject(error); } };
    archive.once('error', fail);
    extract.once('error', fail);
    let archiveCode = null;
    let extractCode = null;
    const finish = () => {
      if (archiveCode === null || extractCode === null || settled) return;
      settled = true;
      if (archiveCode === 0 && extractCode === 0) resolve();
      else reject(new Error(`unpackSource failed (git=${archiveCode}, tar=${extractCode}):\n${tail}`));
    };
    archive.once('close', (code) => { archiveCode = code ?? 1; finish(); });
    extract.once('close', (code) => { extractCode = code ?? 1; finish(); });
  });
  for (const file of about.edited) {
    const dest = join(work, file);
    rmSync(dest, { force: true });
    if (existsSync(join(root, file))) {
      mkdirSync(dirname(dest), { recursive: true });
      cpSync(join(root, file), dest);
    }
  }
}

/** Returns `{ name, dir, cached }`; the same source files are only ever built once. */
export async function buildApp(root, ref, log) {
  const about = describeApp(root, ref);
  if (!running.has(about.key)) running.set(about.key, build(root, about, log));
  return { ...about, ...(await running.get(about.key)) };
}
const running = new Map();

async function build(root, about, log) {
  const dir = join(CACHE, about.key);
  if (existsSync(join(dir, 'index.html'))) {
    utimesSync(dir, new Date(), new Date());
    return { dir, cached: true };
  }
  log(`building ${about.name} (about a minute; cached afterwards)`);
  const work = join(CACHE, `work-${about.key}-${process.pid}`);
  try {
    // A copy, never the folder itself: the build writes `dist`, and someone may be editing here.
    await unpackSource(root, about, work);
    symlinkSync(join(root, 'node_modules'), join(work, 'node_modules'));
    await run('nice', [process.execPath, join(work, 'node_modules/vite/bin/vite.js'), 'build', '--config', CONFIG], {
      cwd: work, env: { ...process.env, GIMPSHOP_FAST_BUILD: '1', VITE_GIMPSHOP_DRIVER: 'true', LANE_CHECK_SOURCE: work },
    });
    if (!existsSync(dir)) renameSync(join(work, 'dist'), dir);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  const builds = readdirSync(CACHE).filter((name) => /^[0-9a-f]{16}$/u.test(name)).map((name) => ({ path: join(CACHE, name), at: statSync(join(CACHE, name)).mtimeMs }));
  for (const old of builds.sort((a, b) => b.at - a.at).slice(KEEP_BUILDS)) rmSync(old.path, { recursive: true, force: true });
  return { dir, cached: false };
}

/** A plain file server; the app needs nothing else. */
export function serve(dir) {
  const server = createServer((request, response) => {
    const path = normalize(decodeURIComponent(new URL(request.url, 'http://x').pathname));
    const file = join(dir, path === '/' ? 'index.html' : path);
    if (!file.startsWith(dir) || !existsSync(file) || statSync(file).isDirectory()) { response.writeHead(404).end(); return; }
    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cross-origin-opener-policy': 'same-origin', 'cache-control': path.includes('-lazy/') || path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-store' });
    response.end(readFileSync(file));
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${server.address().port}/`, stop: () => { server.closeAllConnections(); server.close(); } })));
}
