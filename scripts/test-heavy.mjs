#!/usr/bin/env node
// @ts-check
// Runs the heavy tier: `*.heavy.test.ts(x)` files, which the default Vitest configuration leaves out.
//   npm run test:heavy                      every heavy test (nightly, `gate:full`)
//   npm run test:heavy -- --changed [base]  only heavy tests a change since [base] (default origin/main) can affect
//   npm run test:heavy -- --list [...]      print the files and run nothing
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { matchingContractTests } from './gate/contractLinks.mjs';
import { referencedFiles } from './gate/relatedTests.mjs';

const PIN_FILES = new Set(['scripts/gate/contractLinks.json', 'scripts/bundle-baseline.json', 'scripts/bundle-growth-allowances.json', 'scripts/featureProjects/workingSet/editor-source.json']);

/** @param {string[]} args */
const git = (...args) => {
  const child = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (child.status !== 0) throw new Error(child.stderr);
  return child.stdout.split('\n').filter(Boolean);
};

/**
 * The heavy tests a change can affect: a test that changed, that names a changed file (an import, a mock, a program or
 * fixture it starts by path; see also contractLinks.json), or that names a module importing a changed file of that
 * module's own folder. It stops there: followed further, the shared stores and image-engine modules would select most of
 * the tier on most changes. The nightly run covers what this leaves out.
 * @param {{ tests: string[], changed: string[], root?: string }} input
 */
export function relatedHeavyTests({ tests, changed, root = process.cwd() }) {
  // Pins and the test registry change with nearly every landing, and no heavy case judges them.
  const wanted = new Set(changed.filter(file => !PIN_FILES.has(file)));
  const linked = new Set(matchingContractTests(changed));
  /** @type {Map<string, Set<string>>} */
  const known = new Map();
  const named = (/** @type {string} */ file) => {
    let found = known.get(file);
    if (!found) {
      const path = resolve(root, file);
      found = /\.(?:[cm]?[jt]sx?|py)$/.test(file) && existsSync(path) ? referencedFiles(file, readFileSync(path, 'utf8'), root) : new Set();
      known.set(file, found);
    }
    return found;
  };
  const covers = (/** @type {string} */ file) => wanted.has(file)
    || [...named(file)].some(inner => wanted.has(inner) && inner.startsWith(`${dirname(file)}/`));
  return tests.filter(test => wanted.has(test) || linked.has(test) || [...named(test)].some(covers));
}

/**
 * Whether a red run failed only on Vitest's fixed 60 s report timeout: a long synchronous test holds its worker past it,
 * and the run exits 1 with every test passed.
 * @param {string} output
 */
export function onlyReportTimeouts(output) {
  const caught = Number(/Vitest caught (\d+) unhandled errors?/.exec(output)?.[1] ?? 0);
  const timeouts = output.match(/^Error: \[vitest-worker\]: Timeout calling "onTaskUpdate"/gm)?.length ?? 0;
  const files = /^ *Test Files +(.*)$/m.exec(output)?.[1] ?? 'failed';
  return caught > 0 && timeouts === caught && files.includes('passed') && !files.includes('failed');
}

async function main() {
  const args = process.argv.slice(2);
  const list = args.includes('--list');
  const rest = args.filter(arg => arg !== '--list');
  if (rest.length > 2 || (rest.length && rest[0] !== '--changed')) throw new Error('Usage: npm run test:heavy -- [--list] [--changed [base]]');
  let files = git('ls-files', '--cached', '--others', '--exclude-standard', '--', '*.heavy.test.ts', '*.heavy.test.tsx').filter(file => existsSync(file));
  if (rest.length) {
    const base = rest[1] ?? 'origin/main';
    const changed = [...git('diff', '--name-only', '--no-renames', `${base}...HEAD`), ...git('diff', '--name-only', '--no-renames', 'HEAD'),
      ...git('ls-files', '--others', '--exclude-standard')];
    files = relatedHeavyTests({ tests: files, changed });
  }
  if (!files.length) { console.log('No heavy test applies to this change.'); return; }
  console.log(`Heavy tests: ${files.length}\n${files.join('\n')}`);
  if (list) return;
  const run = spawn('npx', ['vitest', 'run', ...files, '--maxWorkers=2'], { stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, HEAVY_TESTS: '1', NO_COLOR: '1' } });
  let output = '';
  run.stdout.on('data', chunk => { output += chunk; process.stdout.write(chunk); });
  run.stderr.on('data', chunk => { output += chunk; process.stderr.write(chunk); });
  const code = await new Promise(done => run.on('close', status => done(status ?? 1)));
  if (code !== 0 && onlyReportTimeouts(output)) console.log('Heavy tests: every test passed; only Vitest\'s own report timeout fired.');
  else process.exitCode = code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
