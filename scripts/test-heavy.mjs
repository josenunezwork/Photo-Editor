#!/usr/bin/env node
// @ts-check
// Runs the heavy tier: `*.heavy.test.ts(x)` files, which the default Vitest configuration leaves out.
//   npm run test:heavy                      every heavy test (nightly)
//   npm run test:heavy -- --changed [base]  only heavy tests that changed, or whose directly imported module changed
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** @param {string[]} args */
const git = (...args) => {
  const child = spawnSync('git', args, { encoding: 'utf8' });
  if (child.status !== 0) throw new Error(child.stderr);
  return child.stdout.split('\n').filter(Boolean);
};

/** Paths, without extension, of the local modules a test names (imports, mocks). @param {string} file */
const directModules = file => [...readFileSync(file, 'utf8').matchAll(/['"]((?:@|\.{1,2})\/[^'"]+)['"]/g)]
  .map(([, name]) => (name.startsWith('@/') ? `src/${name.slice(2)}` : join(dirname(file), name)).replace(/\.[cm]?[jt]sx?$/, ''));

const args = process.argv.slice(2);
let files = git('ls-files', '--cached', '--others', '--exclude-standard', '--', 'src/**/*.heavy.test.ts', 'src/**/*.heavy.test.tsx');
if (args[0] === '--changed') {
  const base = args[1] ?? 'origin/main';
  const changed = new Set([...git('diff', '--name-only', `${base}...HEAD`), ...git('diff', '--name-only', 'HEAD')]
    .flatMap(file => [file, file.replace(/(?:\/index)?\.[cm]?[jt]sx?$/, '')]));
  files = files.filter(file => changed.has(file) || directModules(file).some(module => changed.has(module)));
}
if (!files.length) {
  console.log('No heavy test applies to this change.');
} else {
  const run = spawnSync('npx', ['vitest', 'run', ...files, '--maxWorkers=2'], { stdio: 'inherit', env: { ...process.env, HEAVY_TESTS: '1' } });
  process.exitCode = run.status ?? 1;
}
