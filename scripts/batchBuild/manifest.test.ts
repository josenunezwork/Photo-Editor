import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BUILDS_FOLDER, buildFolders, markRunning, pruneBuilds, staleReason as staleReasonFor, unmarkRunning, writeManifest } from './manifest.mjs';
import { globbedFiles } from './build.mjs';

let root = '';
let folder = '';
const env = { NODE_ENV: 'development' };
const file = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const later = () => Date.now() + 60_000;
const settings = 'evaluated';
const staleReason = (from: string, build: string, environment: Record<string, string>, now = settings, commit = 'one') => staleReasonFor(from, build, commit, environment, () => now);

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'batch-manifest-'));
  folder = join(root, BUILDS_FOLDER, 'a');
  file('package-lock.json', '{}');
  file('node_modules/.package-lock.json', '{ "lockfileVersion": 3 }');
  file('src/a.ts', 'a');
  file('src/lib/contract/index.ts', 'c');
  file('src/lib/tsconfig.json', '{}');
  file('node_modules/pack/package.json', '{}');
  file(`${BUILDS_FOLDER}/a/catalogue/cli.mjs`, 'built');
  writeManifest({ root, folder, commit: 'one', inputs: ['src/a.ts', 'src/lib/contract/index.ts', 'node_modules/pack/package.json'], absent: ['src/maybe/tool.ts'], extensions: ['.js', '.vue'], settings, startedMs: later(), env });
});
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

it('accepts a build only while nothing it was made from has changed', () => {
  markRunning(folder);
  file('src/a.test.ts', 'not code a batch runs');
  file('src/notes.txt', 'nor this');
  expect(staleReason(root, folder, env)).toBeNull();
});

it.each<[string, () => void, string]>([
  ['an edited source file', () => file('src/a.ts', 'b'), 'src/a.ts changed'],
  ['a deleted source file', () => rmSync(join(root, 'src/a.ts')), 'added to or removed from src'],
  ...['mts', 'mjs', 'js', 'jsx', 'tsx', 'json', 'vue'].map((ending): [string, () => void, string] => [`a.${ending} beside a.ts`, () => file(`src/a.${ending}`, 'b'), 'added to or removed from src']),
  ['a file without an ending beside a.ts', () => file('src/a', 'b'), 'added to or removed from src'],
  ['packages of a folder of its own', () => file('src/lib/node_modules/pack/index.js', 'b'), 'added to or removed from src/lib'],
  ['a compiler setting of a folder', () => file('src/lib/tsconfig.json', '{ "extends": "x" }'), 'src/lib/tsconfig.json changed'],
  ['an edited package.json of a package', () => file('node_modules/pack/package.json', '{ "main": "other.js" }'), 'node_modules/pack/package.json changed'],
  ['a file that would be imported instead of a folder', () => file('src/lib/contract.ts', 'b'), 'added to or removed from src/lib'],
  ['a file that would be imported instead of a folder at the top', () => file('src.ts', 'b'), 'added to or removed from the checkout'],
  ['a file the code looked for and did not find', () => file('src/maybe/tool.ts', 'b'), 'src/maybe/tool.ts changed'],
  ['another lockfile', () => file('package-lock.json', '{ }'), 'package-lock.json changed'],
  ['newly installed packages', () => file('node_modules/.package-lock.json', '{}'), '.package-lock.json changed'],
  ['a new environment file', () => file('.env.local', 'VITE_X=1'), '.env.local changed'],
  ['a damaged built file', () => file(`${BUILDS_FOLDER}/a/catalogue/cli.mjs`, 'buil'), 'damaged'],
  ['a missing built file', () => rmSync(join(folder, 'catalogue/cli.mjs')), 'damaged'],
  ['an unfinished build', () => rmSync(join(folder, 'manifest.json')), 'not finished'],
])('refuses a build after %s', (_name, change, reason) => {
  change();
  expect(staleReason(root, folder, env)).toContain(reason);
});

it('refuses a build for another commit, another environment or other evaluated settings', () => {
  expect(staleReason(root, folder, env, settings, 'two')).toContain('another commit');
  expect(staleReason(root, folder, { ...env, VITE_X: '1' })).toContain('environment');
  expect(staleReason(root, folder, env, 'evaluated otherwise')).toContain('settings');
  expect(staleReason(root, folder, { ...env, OTHER: '1' })).toBeNull();
});

it('refuses a build copied from another checkout, whose files name that checkout', () => {
  const copy = mkdtempSync(join(tmpdir(), 'batch-manifest-copy-'));
  try {
    cpSync(root, copy, { recursive: true });
    expect(staleReason(copy, join(copy, BUILDS_FOLDER, 'a'), env)).toContain('another folder');
  } finally { rmSync(copy, { recursive: true, force: true }); }
});

it.each(['package-lock.json', 'node_modules/.package-lock.json'])('does not record a build when %s does not say what is installed', lockfile => {
  rmSync(join(root, lockfile));
  expect(() => writeManifest({ root, folder, commit: 'one', inputs: ['src/a.ts'], settings, startedMs: later(), env })).toThrow(`there is no ${lockfile}`);
});

it('does not record a build whose source changed while it was being made', () => {
  expect(() => writeManifest({ root, folder, commit: 'one', inputs: ['src/a.ts'], settings, startedMs: 0, env })).toThrow('changed while');
  const startedMs = later();
  file('src/lib/contract.ts', 'appeared');
  utimesSync(join(root, 'src/lib/contract.ts'), startedMs / 1000 + 1, startedMs / 1000 + 1);
  expect(() => writeManifest({ root, folder, commit: 'one', inputs: ['src/lib/contract/index.ts'], settings, startedMs, env })).toThrow('src/lib/contract.ts changed while');
  expect(() => writeManifest({ root, folder, commit: 'one', inputs: ['src/gone.ts'], settings, startedMs: startedMs + 60_000, env })).toThrow('src/gone.ts changed while');
});

it('removes old builds but never one a live run uses', () => {
  for (const name of ['b', 'c', 'd']) file(`${BUILDS_FOLDER}/${name}/manifest.json`, '{}');
  markRunning(folder);
  const before = buildFolders(root);
  pruneBuilds(root);
  const after = buildFolders(root);
  expect(after).toContain(folder);
  expect(after).toEqual(expect.arrayContaining(before.slice(0, 2)));
  expect(after.length).toBeLessThan(before.length);
});

it('removes an unfinished build unless a live run is still making it', () => {
  const [making, failed] = ['making', 'failed'].map(name => join(root, BUILDS_FOLDER, name)) as [string, string];
  for (const one of [making, failed]) mkdirSync(one);
  expect(markRunning(making)).toBe(true);
  pruneBuilds(root);
  expect([folder, making, failed].map(one => existsSync(one))).toEqual([true, true, false]);
  unmarkRunning(making);
  pruneBuilds(root);
  expect(existsSync(making)).toBe(false);
  expect(markRunning(making)).toBe(false);
  expect(existsSync(making)).toBe(false);
});

it('refuses a damaged record instead of failing on it', () => {
  const record = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8')) as Record<string, unknown>;
  for (const part of Object.keys(record)) {
    file(`${BUILDS_FOLDER}/a/manifest.json`, JSON.stringify({ ...record, [part]: undefined }));
    expect(staleReason(root, folder, env), part).not.toBeNull();
  }
  for (const text of ['', 'null', '[]', '7', '{}']) {
    file(`${BUILDS_FOLDER}/a/manifest.json`, text);
    expect(staleReason(root, folder, env), text).not.toBeNull();
  }
});

it('cleans up around a build it cannot look into, and lists none where another run removed the cache', () => {
  for (const name of ['b', 'c', 'd']) file(`${BUILDS_FOLDER}/${name}/running`, 'a file, not a folder of marks');
  mkdirSync(join(root, BUILDS_FOLDER, 'e'));
  expect(() => pruneBuilds(root)).not.toThrow();
  // Unknown is not unused.
  expect(['b', 'c', 'd', 'e'].map(name => existsSync(join(root, BUILDS_FOLDER, name)))).toEqual([true, true, true, false]);
  rmSync(join(root, BUILDS_FOLDER), { recursive: true });
  expect(buildFolders(root)).toEqual([]);
});

it('knows the files a glob of one path looks for, and stops on a glob it cannot follow', () => {
  expect(globbedFiles('x.ts', "import.meta.glob<T>('/src/none.ts', { eager: true }); import.meta.glob(\n  '/src/a.ts', { eager: true },\n)")).toEqual(['src/none.ts', 'src/a.ts']);
  for (const glob of ["import.meta.glob('./*.ts')", "import.meta\n  .glob('./*.ts')", "import.meta /* */ . glob<T>('/src/none.ts', { eager: true })", "import.meta.glob(['/src/none.ts'], { eager: true })"]) expect(() => globbedFiles('x.ts', glob), glob).toThrow('x.ts uses import.meta.glob');
  expect(globbedFiles('x.ts', 'globalThis.x = import.meta.url')).toEqual([]);
});
