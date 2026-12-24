import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BUILDS_FOLDER, buildFolders, markRunning, pruneBuilds, staleReason, writeManifest } from './manifest.mjs';
import { withSourceAddress } from './build.mjs';

let root = '';
let folder = '';
const env = { NODE_ENV: 'development' };
const file = (path: string, text: string) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const later = () => Date.now() + 60_000;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'batch-manifest-'));
  folder = join(root, BUILDS_FOLDER, 'a');
  file('package-lock.json', '{}');
  file('src/a.ts', 'a');
  file(`${BUILDS_FOLDER}/a/catalogue/cli.mjs`, 'built');
  writeManifest({ root, folder, inputs: ['src/a.ts'], startedMs: later(), env });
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
  ['a file that would be imported instead', () => file('src/a.tsx', 'b'), 'added to or removed from src'],
  ['newly installed packages', () => file('node_modules/.package-lock.json', '{}'), '.package-lock.json changed'],
  ['a new environment file', () => file('.env.local', 'VITE_X=1'), '.env.local changed'],
  ['a damaged built file', () => file(`${BUILDS_FOLDER}/a/catalogue/cli.mjs`, 'buil'), 'damaged'],
  ['a missing built file', () => rmSync(join(folder, 'catalogue/cli.mjs')), 'damaged'],
  ['an unfinished build', () => rmSync(join(folder, 'manifest.json')), 'not finished'],
])('refuses a build after %s', (_name, change, reason) => {
  change();
  expect(staleReason(root, folder, env)).toContain(reason);
});

it('refuses a build for another environment', () => {
  expect(staleReason(root, folder, { ...env, VITE_X: '1' })).toContain('environment');
});

it('refuses a build copied from another checkout, whose files name that checkout', () => {
  const copy = mkdtempSync(join(tmpdir(), 'batch-manifest-copy-'));
  try {
    cpSync(root, copy, { recursive: true });
    expect(staleReason(copy, join(copy, BUILDS_FOLDER, 'a'), env)).toContain('another folder');
  } finally { rmSync(copy, { recursive: true, force: true }); }
});

it('does not record a build whose source changed while it was being made', () => {
  expect(() => writeManifest({ root, folder, inputs: ['src/a.ts'], startedMs: 0, env })).toThrow('changed while');
});

it('removes old builds but never one a live run uses', () => {
  for (const name of ['b', 'c', 'd']) mkdirSync(join(root, BUILDS_FOLDER, name));
  markRunning(folder);
  const before = buildFolders(root);
  pruneBuilds(root);
  const after = buildFolders(root);
  expect(after).toContain(folder);
  expect(after).toEqual(expect.arrayContaining(before.slice(0, 2)));
  expect(after.length).toBeLessThan(before.length);
});

it('gives code its source address, and stops on a glob it cannot follow', () => {
  expect(withSourceAddress('/r', '/r/scripts/a b.ts', 'import.meta.url; import.meta.dirname; import.meta.env.DEV'))
    .toBe('"file:///r/scripts/a%20b.ts"; "/r/scripts"; import.meta.env.DEV');
  expect(withSourceAddress(root, join(root, 'x.ts'), "import.meta.glob<T>('/src/none.ts', { eager: true })")).toBe('{}');
  expect(withSourceAddress(root, join(root, 'x.ts'), "import.meta.glob<T>(\n  '/src/a.ts', { eager: true },\n)")).toContain('import * as __eagerModule0 from');
  expect(() => withSourceAddress(root, join(root, 'x.ts'), "import.meta.glob('./*.ts')")).toThrow('import.meta.glob');
});
