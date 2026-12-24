import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { checkedOutCommit, refuseUntracked } from './checkout.mjs';

let base = '';
let root = '';
const file = (path: string, text = '') => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.test', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, encoding: 'utf8' }).trim();
const commitAll = () => { git('init', '-q'); git('add', '.gitignore', 'src', 'scripts', 'native', 'tests', 'tsconfig.json'); git('commit', '-qm', 'one'); };

beforeEach(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'batch-checkout-')));
  root = join(base, 'checkout');
  file('.gitignore', 'node_modules\n.DS_Store\n__pycache__/\n*.tsbuildinfo\n*.local\n.env*\n');
  for (const path of ['src/a.ts', 'scripts/b.ts', 'native/c.wasm', 'tests/d.ts']) file(path);
  file('tsconfig.json', '{ /* a comment */ "references": [] }');
  file('node_modules/@scope/pack/index.js');
});
afterEach(() => { rmSync(base, { recursive: true, force: true }); });

it('names the commit of a clean checkout, whatever lies outside the code or was left there by Finder, Python and tsc', () => {
  commitAll();
  for (const path of ['src/.DS_Store', '.DS_Store', 'scripts/tools/__pycache__/x.pyc', 'tsconfig.tsbuildinfo', '.env.local', 'notes/x.ts', 'tests/d.ts']) file(path, 'x');
  expect(checkedOutCommit(root)).toEqual({ commit: git('rev-parse', 'HEAD') });
});

it.each<[string, () => void, string]>([
  ['a modified file', () => file('src/a.ts', 'x'), 'src/a.ts is not committed'],
  ['a staged file', () => { file('src/a.ts', 'x'); git('add', 'src/a.ts'); }, 'src/a.ts is not committed'],
  ['a deleted file', () => rmSync(join(root, 'scripts/b.ts')), 'scripts/b.ts is not committed'],
  ['an untracked file', () => file('desktop/new file.ts'), 'desktop/new file.ts is not committed'],
  ['an ignored file', () => file('src/a.local'), 'src/a.local is ignored by git'],
  ['an ignored folder of packages', () => file('src/node_modules/pack/index.js'), 'src/node_modules/ is ignored by git'],
  ['a modified settings file', () => file('tsconfig.json', '{}'), 'tsconfig.json is not committed'],
  ['a deleted settings file', () => rmSync(join(root, 'tsconfig.json')), 'tsconfig.json is not committed'],
  ['a new settings file', () => file('vite.config.mts'), 'vite.config.mts is not committed'],
  ['two changes', () => { file('src/a.ts', 'x'); file('native/c.wasm', 'x'); }, ', nor are 1 more'],
  ['no git', () => rmSync(join(root, '.git'), { recursive: true }), 'git cannot say'],
])('refuses a checkout with %s', (_name, change, reason) => {
  commitAll();
  change();
  expect(checkedOutCommit(root).reason).toContain(reason);
});

const refusal = async (files = ['src/a.ts']) => {
  try { await refuseUntracked(root, files.map(path => join(root, path)), [join(root, 'tsconfig.json')]); return null; } catch (error) { return (error as Error).message; }
};

it.each<[string, () => string[] | void, string | null]>([
  ['nothing', () => ['src/a.ts', 'native/c.wasm', 'node_modules/@scope/pack/index.js', 'tsconfig.json'], null],
  ['a linked file', () => { symlinkSync('a.ts', join(root, 'src/link.ts')); }, 'src/link.ts is a symbolic link'],
  ['a linked folder', () => { symlinkSync('../src', join(root, 'scripts/linked')); }, 'scripts/linked is a symbolic link'],
  ['a linked settings file', () => { symlinkSync('tsconfig.json', join(root, 'jsconfig.json')); }, 'jsconfig.json is a symbolic link'],
  ['a linked package', () => { symlinkSync(base, join(root, 'node_modules/@scope/linked')); }, 'node_modules/@scope/linked is a symbolic link'],
  ['a package linked inside another', () => { file('node_modules/@scope/pack/node_modules/x/index.js'); symlinkSync(base, join(root, 'node_modules/@scope/pack/node_modules/y')); }, 'is a symbolic link'],
  ['a module outside the checkout', () => { writeFileSync(join(base, 'out.ts'), ''); return ['../out.ts']; }, 'is outside the checkout'],
  ['a module of a folder git was not asked about', () => ['tests/d.ts'], 'tests/d.ts is in a folder'],
  ['settings that extend others', () => file('tsconfig.json', '{ "extends": "./base.json" }'), 'tsconfig.json takes settings from another file'],
  ['settings that refer to others', () => file('tsconfig.json', '{ "references": [{ "path": "x" }] }'), 'tsconfig.json takes settings from another file'],
  ['unreadable settings', () => file('tsconfig.json', '{'), 'tsconfig.json takes settings from another file'],
  ['no settings', () => rmSync(join(root, 'tsconfig.json')), 'there is no tsconfig.json'],
])('stops a build over %s', async (_name, change, reason) => {
  const files = change() ?? undefined;
  const said = await refusal(files);
  if (reason === null) expect(said).toBeNull(); else expect(said).toContain(reason);
});
