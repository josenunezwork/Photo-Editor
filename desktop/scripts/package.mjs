// Builds the unsigned (ad hoc) desktop app into `.tmp/desktop-out`. It runs the steps from
// `packagePlan.mjs` in order and stops at the first one that fails, on that step's own exit code.
// It never publishes, never notarises and never uses a signing identity from the keychain.

import { spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, statSync, statfsSync } from 'node:fs';
import { homedir, tmpdir, userInfo } from 'node:os';
import { createRequire } from 'node:module';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXPECTED_FUSES, asarPaths, failedChecks, filesNaming, isHoldoutPath, missingChecks, openArgs, packageEnv, packagePlan, updaterFindings } from './packagePlan.mjs';

const desktopDir = nodePath.resolve(nodePath.dirname(fileURLToPath(import.meta.url)), '..');
const root = nodePath.dirname(desktopDir);
const env = packageEnv(process.env);
const startedAt = Date.now();

function fail(step, message, code = 1) {
  process.stderr.write(`package: step "${step}" failed: ${message}\n`);
  process.exit(code);
}

function freeGiB() {
  const stats = statfsSync(root);
  return (stats.bavail * stats.bsize) / 2 ** 30;
}

function directorySize(path) {
  let total = 0;
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = nodePath.join(path, entry.name);
    if (entry.isDirectory()) total += directorySize(child);
    else if (entry.isFile()) total += statSync(child).size;
  }
  return total;
}

async function readFuses(app) {
  let fuses;
  try {
    fuses = createRequire(nodePath.join(desktopDir, 'package.json'))('@electron/fuses');
  } catch {
    fail('read-fuses', '@electron/fuses is not resolvable from desktop/node_modules; BLOCKED, fuses unverified', 3);
  }
  const wire = await fuses.getCurrentFuseWire(app);
  const readout = {};
  for (const [name, expected] of Object.entries(EXPECTED_FUSES)) {
    const state = wire[fuses.FuseV1Options[name]];
    // FuseState: ENABLE = 49, DISABLE = 48 (a character each); anything else is not a set bool.
    const actual = state === 49 ? true : state === 48 ? false : state;
    readout[name] = actual;
    if (actual !== expected) fail('read-fuses', `${name} is ${String(actual)}, expected ${String(expected)}`);
  }
  process.stdout.write(`fuses: ${JSON.stringify(readout)}\n`);
}

function listFiles(path) {
  const found = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const child = nodePath.join(path, entry.name);
    if (entry.isDirectory()) found.push(...listFiles(child));
    else found.push(child);
  }
  return found;
}

function lastJsonLine(text) {
  const line = text.trim().split('\n').at(-1) ?? '';
  let parsed = null;
  try { parsed = JSON.parse(line); } catch { /* reported by the caller */ }
  return { line, parsed };
}

/** Starts the app with `--smoke` and returns the child plus what it printed. */
function startSmoke(binary, extraArgs) {
  const child = spawn(binary, ['--smoke', ...extraArgs], { env, stdio: ['ignore', 'pipe', 'inherit'] });
  const run = { child, stdout: '', exit: null, exited: null };
  child.stdout.on('data', chunk => { run.stdout += String(chunk); });
  run.exited = new Promise(resolve => child.on('exit', (code) => { run.exit = code ?? -1; resolve(code); }));
  return run;
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function launchServicesSmoke(step) {
  const dir = mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-ls-smoke-'));
  try {
    const out = nodePath.join(dir, 'stdout.txt');
    const err = nodePath.join(dir, 'stderr.txt');
    // Pre-create both files: `open --stdout` needs them to exist.
    for (const file of [out, err]) spawnSync('touch', [file]);
    const result = spawnSync('open', openArgs(step.app, out, err), { env, stdio: 'inherit', timeout: 210_000 });
    if (result.error) fail(step.id, result.error.message);
    const { line, parsed } = lastJsonLine(readFileSync(out, 'utf8'));
    process.stdout.write(`smoke-launchservices: ${line}\n`);
    if (result.status !== 0) fail(step.id, `open exit code ${String(result.status ?? result.signal)}; ${failedChecks(parsed)}`, result.status ?? 1);
    if (parsed === null || parsed.ok !== true) fail(step.id, `the LaunchServices smoke line is not {"ok":true}; ${failedChecks(parsed)}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function checkNoBuilder(step) {
  const files = listFiles(step.app), found = filesNaming(files, { home: homedir(), account: userInfo().username }, file => (lstatSync(file).isSymbolicLink() ? Buffer.from(readlinkSync(file)) : readFileSync(file)));
  if (found.length > 0) fail(step.id, `${String(found.length)} files name this Mac's account: ${found.slice(0, 8).map(file => nodePath.relative(step.app, file)).join(', ')}`);
  process.stdout.write(`no-builder: ${String(files.length)} files, none names this Mac's account\n`);
}

function checkNoUpdater(step) {
  const files = listFiles(step.app);
  const asar = nodePath.join(step.app, 'Contents', 'Resources', 'app.asar');
  const findings = updaterFindings(files, existsSync(asar) ? asarPaths(readFileSync(asar)) : null);
  if (findings.length > 0) fail(step.id, findings.join('; '));
  process.stdout.write(`no-updater: ${String(files.length)} files, asar clean\n`);
}

async function singleInstance(step) {
  const dir = mkdtempSync(nodePath.join(tmpdir(), 'gimpshop-si-'));
  let first = null;
  try {
    first = startSmoke(step.binary, ['--smoke-user-data', dir]);
    // Chromium's SingletonLock appears in the data folder once the first instance holds the lock.
    for (let waited = 0; waited < 20_000 && !readdirSync(dir).includes('SingletonLock') && first.exit === null; waited += 100) await sleep(100);
    if (first.exit !== null) fail(step.id, 'the first instance ended before the second started');
    const second = startSmoke(step.binary, ['--smoke-user-data', dir]);
    const outcome = await Promise.race([second.exited.then(() => 'exited'), sleep(5000).then(() => 'timeout')]);
    if (outcome !== 'exited') {
      second.child.kill('SIGTERM');
      fail(step.id, 'the second instance did not exit within 5 s');
    }
    // A second window would mean `run()` started, which prints a smoke line; it must print nothing.
    if (second.stdout.trim() !== '') fail(step.id, 'the second instance ran (it printed a smoke line)');
    process.stdout.write(`single-instance: second exited ${String(second.exit)} with no output while the first was running\n`);
  } finally {
    if (first !== null) {
      await Promise.race([first.exited, sleep(190_000)]);
      if (first.exit === null) first.child.kill('SIGTERM');
    }
    rmSync(dir, { recursive: true, force: true });
  }
}

console.log(`free disk before: ${freeGiB().toFixed(1)} GiB`);
for (const step of packagePlan({ root, desktopDir })) {
  process.stdout.write(`package: ${step.id}\n`);
  if (step.kind === 'guard') {
    for (const path of [...step.paths, ...process.argv.slice(2)]) {
      if (isHoldoutPath(path)) fail(step.id, 'a path names a held-out folder');
    }
  } else if (step.kind === 'exists') {
    if (!existsSync(step.path)) fail(step.id, `${step.path} is missing`);
  } else if (step.kind === 'no-builder') {
    checkNoBuilder(step);
  } else if (step.kind === 'fuses') {
    await readFuses(step.app);
  } else if (step.kind === 'launchservices') {
    await launchServicesSmoke(step);
  } else if (step.kind === 'no-updater') {
    checkNoUpdater(step);
  } else if (step.kind === 'single-instance') {
    await singleInstance(step);
  } else if (step.kind === 'report') {
    const size = directorySize(step.app);
    console.log(`app: ${step.app}`);
    console.log(`size: ${(size / 2 ** 20).toFixed(0)} MiB`);
    if (!existsSync(step.engine)) fail(step.id, `${step.engine} is missing`);
    console.log(`engine: ${(directorySize(step.engine) / 2 ** 20).toFixed(1)} MiB`);
    console.log(`free disk after: ${freeGiB().toFixed(1)} GiB`);
    console.log(`time: ${((Date.now() - startedAt) / 1000).toFixed(0)} s`);
  } else {
    const result = spawnSync(step.command, step.args, {
      cwd: step.cwd,
      env: { ...env, ...step.env },
      stdio: step.expectJson ? ['ignore', 'pipe', 'inherit'] : 'inherit',
      encoding: 'utf8',
    });
    if (result.error) fail(step.id, result.error.message);
    const { line, parsed } = step.expectJson ? lastJsonLine(String(result.stdout)) : { line: '', parsed: null };
    // Printed before the exit code is judged: a smoke that exits 1 has already said which check failed.
    if (step.expectJson) process.stdout.write(`smoke: ${line}\n`);
    if (result.status !== 0) {
      const why = step.expectJson ? `; ${failedChecks(parsed)}` : '';
      fail(step.id, `exit code ${String(result.status ?? result.signal)}${why}`, result.status ?? 1);
    }
    if (step.expectJson) {
      if (parsed === null || parsed.ok !== true) fail(step.id, `the smoke line is not {"ok":true}; ${failedChecks(parsed)}`);
      const missing = missingChecks(parsed, step.requireChecks);
      if (missing.length > 0) fail(step.id, `required smoke checks are not true: ${missing.join(', ')}`);
    }
  }
}
