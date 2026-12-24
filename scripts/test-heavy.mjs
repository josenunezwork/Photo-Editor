#!/usr/bin/env node
// @ts-check
// Runs the heavy tier: `*.heavy.test.ts(x)` files, which the default Vitest configuration leaves out.
//   npm run test:heavy                      every heavy test (nightly, `gate:full`)
//   npm run test:heavy -- --changed [base]  only heavy tests a change since [base] (default origin/main) can affect
//   npm run test:heavy -- --list [...]      print the files and run nothing
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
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
  // `2 passed (3)`: the third file never reported, so it is not known to have passed.
  const files = /^ *Test Files +(.*) \((\d+)\)$/m.exec(output);
  const count = (/** @type {string} */ state) => Number(new RegExp(`(\\d+) ${state}`).exec(files?.[1] ?? '')?.[1] ?? 0);
  return caught > 0 && timeouts === caught && count('passed') > 0 && count('failed') === 0
    && count('passed') + count('skipped') === Number(files?.[2]);
}

/**
 * The files a red run must blame, from Vitest's JSON report: those that failed and those that never reported. All of
 * them when there is no report.
 * @param {string[]} files
 * @param {string} report
 * @param {string} root
 */
export function failedHeavyFiles(files, report, root) {
  /** @type {{ name: string, status: string }[]} */
  let results = [];
  try { results = JSON.parse(report).testResults ?? []; } catch { return files; }
  const passed = new Set(results.filter(result => result.status === 'passed').map(result => relative(root, result.name)));
  return files.filter(file => !passed.has(file));
}

/**
 * Stops a process and everything it started. A wrapper around npx may give its child a process group of its own, so the
 * tree is walked instead of signalling one group.
 * @param {number} pid
 */
function killTree(pid) {
  const rows = spawnSync('ps', ['-axo', 'pid=,ppid='], { encoding: 'utf8' }).stdout.trim().split('\n').map(row => row.trim().split(/\s+/).map(Number));
  const tree = [pid];
  for (const parent of tree) for (const [child, of] of rows) if (of === parent && child) tree.push(child);
  for (const id of tree) try { process.kill(id, 'SIGKILL'); } catch { /* already gone */ }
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
  const folder = mkdtempSync(join(tmpdir(), 'heavy-tests-')), report = join(folder, 'report.json');
  const stallMs = Number(process.env.HEAVY_TESTS_STALL_SECONDS ?? 1800) * 1000;
  const run = spawn('npx', ['vitest', 'run', ...files, '--maxWorkers=2', '--reporter=default', '--reporter=json', `--outputFile.json=${report}`],
    { stdio: ['inherit', 'pipe', 'pipe'], env: { ...process.env, HEAVY_TESTS: '1', NO_COLOR: '1' } });
  let output = '', stalled = false;
  // A test stuck in a synchronous loop blocks Vitest's own timeout, so silence is judged from outside.
  // Waiting for a machine-wide test slot is not a stall until it has lasted six times as long.
  let waits = 0;
  const stall = () => {
    if (output.trimEnd().split('\n').at(-1)?.startsWith('heavy: waiting for') && ++waits < 6) { timer = setTimeout(stall, stallMs); return; }
    stalled = true;
    if (run.pid) killTree(run.pid);
  };
  let timer = setTimeout(stall, stallMs);
  const heard = (/** @type {NodeJS.WriteStream} */ to) => (/** @type {Buffer} */ chunk) => {
    output += chunk; to.write(chunk); waits = 0;
    clearTimeout(timer); timer = setTimeout(stall, stallMs);
  };
  run.stdout.on('data', heard(process.stdout));
  run.stderr.on('data', heard(process.stderr));
  const code = await new Promise(done => run.on('close', status => done(status ?? 1)));
  clearTimeout(timer);
  const written = existsSync(report) ? readFileSync(report, 'utf8') : '';
  rmSync(folder, { recursive: true, force: true });
  if (code === 0) return;
  if (!stalled && onlyReportTimeouts(output)) { console.log('Heavy tests: every test passed; only Vitest\'s own report timeout fired.'); return; }
  process.exitCode = code;
  if (stalled) console.log(`Heavy tests: STALL, no output for ${stallMs / 1000} s; stopped.`);
  const failed = failedHeavyFiles(files, written, process.cwd());
  // The landing gate reads these lines to name what broke.
  for (const file of failed) console.log(`FAIL heavy-tests: ${file}`);
  if (!failed.length) console.log(`FAIL heavy-tests: vitest exit ${code} with every file passed (an error outside the tests, above)`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) await main();
