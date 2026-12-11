// Builds the unsigned (ad hoc) desktop app into `.tmp/desktop-out`. It runs the steps from
// `packagePlan.mjs` in order and stops at the first one that fails, on that step's own exit code.
// It never publishes, never notarises and never uses a signing identity from the keychain.

import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, statSync, statfsSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as nodePath from 'node:path';
import { fileURLToPath } from 'node:url';

import { EXPECTED_FUSES, isHoldoutPath, packageEnv, packagePlan } from './packagePlan.mjs';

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

console.log(`free disk before: ${freeGiB().toFixed(1)} GiB`);
for (const step of packagePlan({ root, desktopDir })) {
  process.stdout.write(`package: ${step.id}\n`);
  if (step.kind === 'guard') {
    for (const path of [...step.paths, ...process.argv.slice(2)]) {
      if (isHoldoutPath(path)) fail(step.id, 'a path names a held-out folder');
    }
  } else if (step.kind === 'exists') {
    if (!existsSync(step.path)) fail(step.id, `${step.path} is missing`);
  } else if (step.kind === 'fuses') {
    await readFuses(step.app);
  } else if (step.kind === 'report') {
    const size = directorySize(step.app);
    console.log(`app: ${step.app}`);
    console.log(`size: ${(size / 2 ** 20).toFixed(0)} MiB`);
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
    if (result.status !== 0) fail(step.id, `exit code ${String(result.status ?? result.signal)}`, result.status ?? 1);
    if (step.expectJson) {
      const line = String(result.stdout).trim().split('\n').at(-1) ?? '';
      process.stdout.write(`smoke: ${line}\n`);
      let parsed = null;
      try { parsed = JSON.parse(line); } catch { /* reported below */ }
      if (parsed === null || parsed.ok !== true) fail(step.id, 'the smoke line is not {"ok":true}');
    }
  }
}
