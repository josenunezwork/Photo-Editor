import { mkdir, mkdtemp, readdir, lstat, rm, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer, type ViteDevServer } from 'vite';
import dependencyPin from './dependencies.json';
import { rendererPackage, checkDispatch } from './package.mjs';
import { isCommittedSource, readCommittedEditorSource, type CommittedFile } from './editorSource.mjs';
import { closeServer } from './serverLifecycle';
import { read } from '../../productFeatures/io';
import { demand, sha256 } from '../../productFeatures/contract';

export const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
let committedSource: ReturnType<typeof readCommittedEditorSource> | undefined;
/** Read once: a commit made while the command runs must not change what its files are compared with. */
const editorSource = () => committedSource ??= readCommittedEditorSource(repo);
const ignoredDependencies = new Set(['.cache', '.vite', '.vite-temp', '.bin']);

/** Bind actual installed runtime bytes as well as the lock; an npm metadata claim is insufficient. */
export async function dependencies(root = join(repo, 'node_modules')) {
  const rows: Array<{ path: string; sha256: string; bytes: number }> = [];
  let bytes = 0;
  const visit = async (folder: string, prefix = '') => {
    const info = await lstat(folder); demand(info.isDirectory() && !info.isSymbolicLink(), 'dependency directory must be local and unlinked');
    for (const name of (await readdir(folder)).sort()) {
      if ((!prefix && ignoredDependencies.has(name)) || (name === '.bin' && prefix.endsWith('node_modules/'))) continue;
      const path = prefix + name, full = join(folder, name), stat = await lstat(full);
      demand(!stat.isSymbolicLink(), 'linked dependency refused');
      if (stat.isDirectory()) await visit(full, path + '/');
      else {
        demand(stat.isFile() && stat.nlink === 1 && rows.length < 50000, 'dependency shape cap');
        bytes += stat.size; demand(bytes <= 1024 ** 3, 'dependency byte cap');
        rows.push({ path, sha256: sha256(await read(full, 128 * 1024 ** 2)), bytes: stat.size });
      }
    }
  };
  await visit(root);
  rows.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const result = { version: 1, files: rows.length, bytes, sha256: sha256(JSON.stringify(rows)) };
  demand(JSON.stringify(result) === JSON.stringify(dependencyPin), 'qualified installed runtime dependencies mismatch');
  return result;
}

async function sourceBytes(root: string, file: CommittedFile, served = false) {
  let bytes = await read(join(root, file.path), 32 * 1024 ** 2);
  if (file.path === 'package.json') {
    if (!served) checkDispatch(bytes);
    bytes = rendererPackage(bytes);
  }
  demand(isCommittedSource(file, bytes), `qualified editor source mismatch: ${file.path}`);
  return bytes;
}

export async function checkSource(root = repo) {
  const { files, missing } = editorSource();
  demand(missing.length === 0, `qualified editor source mismatch: ${missing[0]}`);
  // Sanity limits on the list, not a size budget: the editor passed 4,096 source files on 2026-12-17.
  demand(files.length <= 8192 && files.reduce((n, f) => n + f.bytes, 0) <= 128 * 1024 ** 2, 'editor source closure cap');
  for (const f of files) await sourceBytes(root, f);
}

/** A private immutable source copy owns its server, optimizer cache and lifecycle. */
export async function openServer(checkStop: () => void) {
  checkStop(); await checkSource(); const runtime = await dependencies(); checkStop();
  const { revision, files } = editorSource();
  let lockSha256 = '';
  // Vite treats files beneath node_modules as optimizable dependencies; source must stay outside it.
  const parent = join(repo, 'scripts/featureProjects/workingSet/.cache');
  await mkdir(parent, { recursive: true });
  const temporary = await mkdtemp(join(parent, 'run-')), source = join(temporary, 'source');
  let server: ViteDevServer | undefined;
  let http: Server | undefined;
  let closing: Promise<void> | undefined;
  const close = () => closing ??= closeServer(server, () => rm(temporary, { recursive: true, force: true }), async () => {
    if (http?.listening) {
      http.closeAllConnections();
      await new Promise<void>((done, reject) => http!.close(error => error ? reject(error) : done()));
    }
  });
  try {
    for (const f of files) {
      checkStop(); const bytes = await sourceBytes(repo, f);
      if (f.path === 'package-lock.json') lockSha256 = sha256(bytes);
      const path = join(source, f.path); await mkdir(dirname(path), { recursive: true });
      await writeFile(path, bytes, { flag: 'wx', mode: 0o400 });
    }
    // The frozen ordinary config resolves bare dependencies through this checkout's node_modules.
    demand(!['GIMPSHOP_LOCAL_AI', 'GIMPSHOP_MCP', 'VITE_AGENTIC_BUILD', 'VITE_HOSTED_ACCESS_ENABLED'].some(k => process.env[k] && process.env[k] !== '0' && process.env[k] !== 'false'), 'external editor mode is not qualified');
    server = await createServer({ root: source, configFile: join(source, 'vite.config.ts'), envFile: false,
      cacheDir: join(temporary, 'cache'), logLevel: 'error', clearScreen: false,
      resolve: { alias: [{ find: /^ag-psd$/, replacement: join(repo, 'node_modules/ag-psd/src/index.ts') }] },
      server: { middlewareMode: true, open: false, hmr: false, watch: null,
        fs: { strict: true, allow: [source, join(repo, 'node_modules')] } } });
    // Middleware mode leaves signal handling to the command, so Vite cannot exit before our fences/cleanup.
    http = createHttpServer(server.middlewares);
    await new Promise<void>((done, reject) => { http!.once('error', reject); http!.listen(0, '127.0.0.1', done); }); checkStop();
    const address = http.address(); demand(address && typeof address !== 'string' && address.address === '127.0.0.1', 'owned loopback server required');
    const verify = async () => { await checkSource(); for (const f of files) await sourceBytes(source, f, true); await dependencies(); checkStop(); };
    return { url: `http://127.0.0.1:${address.port}`, close, verify,
      identity: { sourceDigest: sha256(JSON.stringify({ revision, files })), dependencyDigest: runtime.sha256, lockSha256,
        entry: process.env.FEATURE_WORKING_SET_ENTRY ? JSON.parse(process.env.FEATURE_WORKING_SET_ENTRY) as Record<string, unknown> : null,
        rendererPackageVersion: process.env.npm_package_version ?? null, qualifiedBase: revision, editorRevision: revision, sourceFiles: files.length, sourceBytes: files.reduce((n, f) => n + f.bytes, 0) } };
  } catch (error) { await close(); throw error; }
}

export async function workingSetIdentity() {
  const root = dirname(fileURLToPath(import.meta.url)), rows = [];
  for (const name of (await readdir(root)).sort()) {
    if ((!name.endsWith('.ts') && !name.endsWith('.mjs') && !name.endsWith('.json')) || name.includes('.test.')) continue;
    rows.push({ name, sha256: sha256(await read(join(root, name), 4 * 1024 ** 2)) });
  }
  return sha256(JSON.stringify(rows));
}
