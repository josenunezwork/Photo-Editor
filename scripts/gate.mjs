// @ts-check
/**
 * The landing gate, fast version — the only gate (owner decision, 2026-09-17).
 *
 * Runs, in order and stopping at the first red: `verify` (types, lint, docs, UI, automation,
 * hosted and build gates), `test:parallel` (the complete unit corpus on the qualified
 * fresh-worker runner — the same discovery and the same case count as the serial command),
 * `test:e2e`, `test:e2e:agent-run`, `ui:census`, and the bundle budget. Every step is a child
 * `npm run` / `npx` with inherited stdio, so its output is what you would see running it by
 * hand; this file adds only the clock. It prints one `=== <step> ... ===` pair per step with the
 * step's wall time, a per-step summary at the end, and a final `GATE_RESULT=GREEN` or
 * `GATE_RESULT=RED:<step>` line, which is the line an orchestrator greps for.
 *
 * No step is skipped and no flag weakens one. A test that passes serially and fails here is a
 * finding about the test or about shared state, never a reason to drop it: reproduce it alone
 * (`docs/agents/verify-baseline.md` §3) and, for an order-dependent failure, with the serial
 * command `npx vitest run --no-file-parallelism`, which stays available for exactly that.
 */
import { spawnSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';

/** @type {ReadonlyArray<{ name: string, command: string, args: readonly string[] }>} */
const STEPS = [
  { name: 'verify', command: NPM, args: ['run', 'verify'] },
  { name: 'test-parallel', command: NPM, args: ['run', 'test:parallel'] },
  { name: 'e2e-default', command: NPM, args: ['run', 'test:e2e'] },
  { name: 'e2e-agent-run', command: NPM, args: ['run', 'test:e2e:agent-run'] },
  { name: 'ui-census', command: NPM, args: ['run', 'ui:census'] },
  { name: 'bundle-budget', command: NPX, args: ['vite-node', 'scripts/check-bundle-budget.ts'] },
];

const clock = () => new Date().toTimeString().slice(0, 8);
/** @param {number} ms */
const duration = (ms) => {
  const seconds = Math.round(ms / 1000);
  return `${Math.floor(seconds / 60).toString()}m${(seconds % 60).toString().padStart(2, '0')}s`;
};

const gateStarted = Date.now();
/** @type {Array<{ name: string, ms: number, code: number }>} */
const results = [];
let failed = null;

for (const step of STEPS) {
  console.log(`\n=== ${step.name} — ${clock()} — ${[step.command, ...step.args].join(' ')} ===`);
  const started = Date.now();
  const child = spawnSync(step.command, [...step.args], { cwd: ROOT, stdio: 'inherit', env: process.env });
  const ms = Date.now() - started;
  // A signal death (OOM kill, Ctrl-C) has no exit code; report it as red, never as green.
  const code = child.status ?? (child.error ? 1 : 128);
  results.push({ name: step.name, ms, code });
  console.log(`=== ${step.name} exit=${code.toString()} in ${duration(ms)} — ${clock()} ===`);
  if (child.error) console.error(child.error);
  if (code !== 0) { failed = step.name; break; }
}

console.log('\nGate steps:');
for (const result of results) {
  console.log(`  ${result.name.padEnd(14)} ${duration(result.ms).padStart(7)}  ${result.code === 0 ? 'green' : `red (exit ${result.code.toString()})`}`);
}
const skipped = STEPS.slice(results.length).map((step) => step.name);
if (skipped.length) console.log(`  not run: ${skipped.join(', ')}`);
console.log(`  total          ${duration(Date.now() - gateStarted).padStart(7)}`);
console.log(failed ? `GATE_RESULT=RED:${failed}` : 'GATE_RESULT=GREEN');
process.exitCode = failed ? 1 : 0;
