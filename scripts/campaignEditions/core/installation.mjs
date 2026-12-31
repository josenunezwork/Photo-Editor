/** Closed local producer domain. A lock contains hashes only, never executable or lookup paths. */
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, readlink, realpath } from 'node:fs/promises';
import { dirname, join, relative, resolve, sep } from 'node:path';
import os from 'node:os';

export const SOURCE_DIRECTORIES = ['scripts/campaignEditions/core', 'scripts/campaignEditions/layouts', 'scripts/campaignEditions/sheets',
  'scripts/catalogCards', 'scripts/graphicsIntake', 'scripts/graphicsPack', 'scripts/dataMerge'];
export const SOURCE_FILES = ['scripts/campaignEditions/run.mjs', 'scripts/campaignEditions/cli.ts', 'scripts/campaignEditions/types.ts',
  'src/lib/shell/copyFormat.ts', 'src/lib/guards.ts', 'src/lib/dimensions.ts', 'src/lib/image/pngDecoder.ts', 'src/lib/image/pngPixels.ts',
  'src/lib/marketplace/resample.ts', 'src/lib/marketplace/color.ts', 'src/lib/marketplace/types.ts',
  'src/lib/color/color.ts', 'src/lib/mathUtils.ts'];
export const PACKAGES = ['@esbuild/darwin-arm64', '@rollup/rollup-darwin-arm64', '@types/estree', 'cac', 'debug',
  'es-module-lexer', 'esbuild', 'fflate', 'fsevents', 'jpeg-js', 'ms', 'nanoid', 'pathe', 'picocolors', 'picomatch',
  'playwright', 'playwright-core', 'pngjs', 'postcss', 'rollup', 'source-map-js', 'tinyglobby', 'vite', 'vite-node'];
const sha = value => createHash('sha256').update(value).digest('hex');
const digest = value => sha(JSON.stringify(value));
const identity = s => [s.dev, s.ino, s.mode, s.nlink, s.size, s.mtimeNs, s.ctimeNs].join(':');
const inside = (root, path) => { const r = relative(root, path); return !r.startsWith(`..${sep}`) && r !== '..' && !r.startsWith(sep); };
const production = name => /\.(?:[cm]?[jt]s|[jt]sx|json)$/u.test(name)
  && name !== 'installation-lock.json' && !/\.(test|test-support)\./u.test(name);

const campaignCommand = 'node scripts/campaignEditions/run.mjs';
const lifecycle = ['precampaign:editions', 'campaign:editions', 'postcampaign:editions'];
// Static imports run before run.mjs clears npm's environment; retain only the dispatch evidence.
const npmDispatch = ['npm_lifecycle_event', 'npm_lifecycle_script', 'npm_package_json'].map(key => process.env[key]);
// Conditional exports/imports use property order; sorting metadata can change Node resolution.
const objectText = entries => `{${[...entries].map(([key, value]) => `${JSON.stringify(key)}:${value.text}`).join(',')}}`;

/** Preserve number lexemes and all data; reject ambiguous keys before projecting the fixed npm dispatch. */
function strictJson(bytes) {
  if (bytes.length > 4 * 1024 ** 2) throw new Error('producer-json-cap');
  const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  let offset = 0, count = 0;
  const fail = () => { throw new Error('producer-json-refused'); };
  const space = () => { while (/[\t\n\r ]/u.test(text[offset] ?? '\0')) offset++; };
  function string() {
    const match = /^"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[\da-fA-F]{4}))*"/u.exec(text.slice(offset));
    if (!match) return fail();
    offset += match[0].length; return JSON.parse(match[0]);
  }
  function value(depth = 0) {
    if (++count > 100000 || depth > 64) return fail();
    space(); const start = text[offset++];
    if (start === '{' || start === '[') {
      const entries = new Map(), values = [], end = start === '{' ? '}' : ']';
      space();
      if (text[offset] !== end) for (;;) {
        if (start === '{') {
          space(); const key = string();
          if (entries.has(key) || ['__proto__', 'prototype', 'constructor'].includes(key)) return fail();
          space(); if (text[offset++] !== ':') return fail();
          entries.set(key, value(depth + 1));
        } else values.push(value(depth + 1).text);
        space(); if (text[offset] !== ',') break; offset++;
      }
      if (text[offset++] !== end) return fail();
      return start === '{' ? { entries, text: objectText(entries) } : { text: `[${values.join(',')}]` };
    }
    offset--;
    if (start === '"') { const scalar = string(); return { scalar, text: JSON.stringify(scalar) }; }
    const match = /^(?:true|false|null|-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?)/u.exec(text.slice(offset));
    if (!match) return fail();
    offset += match[0].length; return { text: match[0] };
  }
  const result = value(); space(); if (offset !== text.length) return fail(); return result;
}

/** Only other npm script entries are irrelevant after run.mjs fixes the environment and dispatch. */
export function canonicalPackageMetadata(bytes) {
  const metadata = strictJson(bytes), scripts = metadata.entries?.get('scripts')?.entries;
  if (!scripts || [...scripts.values()].some(value => typeof value.scalar !== 'string')) throw new Error('producer-scripts-refused');
  if (scripts.get('campaign:editions')?.scalar !== campaignCommand
    || lifecycle.some(key => key !== 'campaign:editions' && scripts.has(key) && scripts.get(key).scalar !== '')) {
    throw new Error('producer-dispatch-refused');
  }
  metadata.entries.set('scripts', { text: objectText([...scripts].filter(([key]) => lifecycle.includes(key))) });
  return Buffer.from(objectText(metadata.entries));
}

/** Hash each installed byte once with one bounded buffer; later fences compare identities and membership. */
export async function captureInstallation(root) {
  const files = [], directories = [], links = [], absent = [], scopes = [];
  let total = 0, count = 0;
  async function stat(path) {
    if (++count > 12000) throw new Error('producer-entry-cap');
    return lstat(path, { bigint: true });
  }
  async function file(path, label, canonicalize) {
    const before = await stat(path);
    if (!before.isFile() || before.size > 768n * 1024n ** 2n) throw new Error('producer-file-refused');
    if (canonicalize && (before.nlink !== 1n || before.size > 4n * 1024n ** 2n)) throw new Error('producer-metadata-refused');
    total += Number(before.size); if (total > 1024 ** 3) throw new Error('producer-byte-cap');
    const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      if (identity(await handle.stat({ bigint: true })) !== identity(before)) throw new Error('producer-file-replaced');
      const hash = createHash('sha256'), buffer = Buffer.allocUnsafe(1024 * 1024);
      const metadata = canonicalize ? Buffer.alloc(Number(before.size)) : null;
      let offset = 0;
      while (offset < Number(before.size)) {
        const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, Number(before.size) - offset), offset);
        if (!bytesRead) throw new Error('producer-short-read'); hash.update(buffer.subarray(0, bytesRead));
        if (metadata) buffer.copy(metadata, offset, 0, bytesRead); offset += bytesRead;
      }
      if (identity(await handle.stat({ bigint: true })) !== identity(before)) throw new Error('producer-changed');
      files.push({ path, state: identity(before) });
      if (metadata) { const canonical = canonicalize(metadata); return [label, canonical.length, sha(canonical)]; }
      return [label, Number(before.size), hash.digest('hex')];
    } finally { await handle.close(); }
  }
  async function directory(path, label, filter = () => true, depth = 0, domain = path) {
    if (depth > 16) throw new Error('producer-depth-cap');
    const state = await stat(path);
    if (!state.isDirectory()) throw new Error('producer-directory-refused');
    const names = (await readdir(path)).sort(), records = [];
    directories.push({ path, state: identity(state), names });
    for (const name of names) {
      if (!filter(name)) continue;
      const child = join(path, name), s = await stat(child), key = `${label}/${name}`;
      if (s.isSymbolicLink()) {
        if (filter === production) throw new Error('producer-source-link');
        const target = await readlink(child);
        if (!inside(domain, await realpath(child))) throw new Error('producer-link-escape');
        links.push({ path: child, state: identity(s), target }); records.push([key, 'link', target]);
      } else if (s.isDirectory()) records.push(...await directory(child, key, filter, depth + 1, domain));
      else records.push(await file(child, key));
    }
    return records;
  }
  if (process.platform !== 'darwin' || process.arch !== 'arm64') return { descriptor: null, reason: 'unsupported-platform', unchanged: async () => {} };
  root = resolve(root);
  if (npmDispatch.some(value => value !== undefined)
    && (npmDispatch[0] !== 'campaign:editions' || npmDispatch[1] !== campaignCommand || npmDispatch[2] !== join(root, 'package.json'))) {
    throw new Error('producer-npm-dispatch-refused');
  }
  if (await realpath(root) !== root || await realpath(join(root, 'node_modules')) !== join(root, 'node_modules')) throw new Error('producer-resolution-link');
  async function requireAbsent(path) {
    try { await stat(path); } catch (error) { if (error.code === 'ENOENT') { absent.push(path); return; } throw error; }
    throw new Error('producer-resolution-override');
  }
  // A nearer package scope or node_modules can redirect Node/Vite without changing the pinned source.
  const parents = new Set();
  for (const name of [...SOURCE_DIRECTORIES, ...SOURCE_FILES.map(dirname)]) {
    for (let path = join(root, name); path !== root; path = dirname(path)) parents.add(path);
  }
  for (const path of [...parents].sort()) {
    const state = await stat(path);
    if (!state.isDirectory() || await realpath(path) !== path) throw new Error('producer-resolution-link');
    scopes.push({ path, state: identity(state) });
    await requireAbsent(join(path, 'package.json')); await requireAbsent(join(path, 'node_modules'));
  }
  // Vite tries these siblings before or alongside .ts; none may silently shadow individually pinned helpers.
  for (const name of SOURCE_FILES) for (const extension of ['.mjs', '.js', '.mts', '.ts', '.jsx', '.tsx', '.json', '.cjs', '.cts']) {
    const alternate = name.replace(/\.[^.]+$/u, extension);
    if (alternate !== name) await requireAbsent(join(root, alternate));
  }
  const source = [];
  for (const dir of SOURCE_DIRECTORIES) source.push(...await directory(join(root, dir), dir, production));
  for (const name of SOURCE_FILES) source.push(await file(join(root, name), name));
  const packages = [];
  const packageRoots = PACKAGES.map(name => join(root, 'node_modules', name));
  for (const [index, path] of packageRoots.entries()) {
    if (await realpath(path) !== path) throw new Error('producer-resolution-link');
    packages.push(...await directory(path, PACKAGES[index]));
  }
  packages.push(await file(join(root, 'package-lock.json'), 'package-lock.json', bytes => { strictJson(bytes); return bytes; }));
  packages.push(await file(join(root, 'package.json'), 'package.json:fixed-dispatch-v1', canonicalPackageMetadata));
  // The fixed renderer launches Playwright's bundled headless shell; bind both registered distributions.
  const { registry } = await import('playwright-core/lib/coreBundle');
  const native = [];
  for (const name of ['chromium', 'chromium-headless-shell']) {
    const executable = registry.registry.findExecutable(name)?.executablePath();
    if (!executable) throw new Error('producer-native-unavailable');
    const base = name === 'chromium' ? resolve(dirname(executable), '../../../..') : dirname(executable);
    if (!inside(join(os.homedir(), 'Library/Caches/ms-playwright'), base)) throw new Error('producer-native-location-refused');
    native.push(...await directory(base, name));
  }
  const node = await file(await realpath(process.execPath), 'node');
  const system = await file('/System/Library/CoreServices/SystemVersion.plist', 'SystemVersion.plist');
  const descriptor = { version: 1, source: digest(source.sort()), dependencies: digest(packages.sort()), native: digest(native.sort()),
    node: node[2], versions: { ...process.versions }, platform: process.platform, arch: process.arch,
    os: { release: os.release(), version: os.version(), system: system[2], cpu: os.cpus()[0]?.model ?? '' }, loader: 'campaign-fixed-v1' };
  const fingerprint = digest(descriptor);
  const lockPath = join(root, 'scripts/campaignEditions/core/installation-lock.json');
  const lockState = await lstat(lockPath, { bigint: true });
  if (!lockState.isFile() || lockState.nlink !== 1n || lockState.size > 1024n) throw new Error('producer-lock-refused');
  const lockFile = await open(lockPath, constants.O_RDONLY | constants.O_NOFOLLOW), lockBytes = Buffer.alloc(Number(lockState.size));
  try {
    let offset = 0;
    while (offset < lockBytes.length) {
      const { bytesRead } = await lockFile.read(lockBytes, offset, lockBytes.length - offset, offset);
      if (!bytesRead) throw new Error('producer-lock-short-read'); offset += bytesRead;
    }
    if (identity(await lockFile.stat({ bigint: true })) !== identity(lockState)) throw new Error('producer-lock-changed');
  } finally { await lockFile.close(); }
  files.push({ path: lockPath, state: identity(lockState) });
  strictJson(lockBytes);
  const lock = JSON.parse(lockBytes.toString('utf8'));
  // The supported installation is deliberately explicit. Editable or unknown installations render cold.
  const qualified = lock.version === 1 && Object.keys(lock).sort().join(',') === 'fingerprint,version' && lock.fingerprint === fingerprint;
  async function unchanged() {
    if (await realpath(root) !== root || await realpath(join(root, 'node_modules')) !== join(root, 'node_modules')) throw new Error('producer-resolution-link');
    for (const path of packageRoots) if (await realpath(path) !== path) throw new Error('producer-resolution-link');
    for (const path of absent) {
      try { await lstat(path); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }
      throw new Error('producer-resolution-changed');
    }
    for (const item of scopes) if (identity(await lstat(item.path, { bigint: true })) !== item.state) throw new Error('producer-scope-changed');
    for (const item of files) if (identity(await lstat(item.path, { bigint: true })) !== item.state) throw new Error('producer-changed');
    for (const item of directories) if (identity(await lstat(item.path, { bigint: true })) !== item.state
      || JSON.stringify((await readdir(item.path)).sort()) !== JSON.stringify(item.names)) throw new Error('producer-tree-changed');
    for (const item of links) if (identity(await lstat(item.path, { bigint: true })) !== item.state || await readlink(item.path) !== item.target) throw new Error('producer-link-changed');
    if (lockBytes.toString('utf8') !== JSON.stringify(lock, null, 2) + '\n') throw new Error('producer-lock-noncanonical');
  }
  await unchanged();
  return { descriptor: qualified ? { ...descriptor, fingerprint } : null, observed: { ...descriptor, fingerprint },
    reason: qualified ? null : 'unqualified-installation', hashedBytes: total, entries: count, unchanged };
}
