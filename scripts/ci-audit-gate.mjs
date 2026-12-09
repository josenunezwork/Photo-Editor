// @ts-check
// The dependency audit CI gates on. Every installed package counts, dev tooling included: the deploy job
// installs the whole tree and builds the shipped bundle with it while holding production credentials.
// A high or critical advisory fails the gate unless its package is named in EXCUSED with the reason it cannot
// be fixed yet. The list only shrinks: an excused package that no longer has a high or critical advisory also
// fails, so the excuse is removed the day the fix lands.
//
// Usage: node scripts/ci-audit-gate.mjs            (runs `npm audit --json`)
//        node scripts/ci-audit-gate.mjs report.json (reads a saved report; used by the tests)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/** @type {Readonly<Record<string, string>>} */
export const EXCUSED = Object.freeze({
  // GHSA-5gmw-xhrv-c9v3, GHSA-85c8-ppgw-ccpr: prototype pollution through worker options. tinypool only runs
  // inside the test runner (never in the build or the shipped bundle); the fix needs vitest 5, a breaking major.
  tinypool: 'test-runner worker pool; fixed only by the vitest 5 major',
  vitest: 'flagged through tinypool; the fix is the vitest 5 major',
});

const BLOCKING = new Set(['high', 'critical']);

/**
 * @param {{ vulnerabilities?: Record<string, { severity: string }> } | null} report `npm audit --json` output
 * @param {Readonly<Record<string, string>>} [excused]
 * @returns {string[]} one line per problem; empty when the gate passes
 */
export function auditGateProblems(report, excused = EXCUSED) {
  if (!report || typeof report.vulnerabilities !== 'object') return ['npm audit returned no vulnerability report'];
  const problems = [];
  const blocking = new Set();
  for (const [name, entry] of Object.entries(report.vulnerabilities)) {
    if (!BLOCKING.has(entry.severity)) continue;
    blocking.add(name);
    if (!(name in excused)) problems.push(`${name}: ${entry.severity} advisory (run npm audit for details)`);
  }
  for (const name of Object.keys(excused)) {
    if (!blocking.has(name)) problems.push(`${name}: no longer has a high or critical advisory; remove it from EXCUSED`);
  }
  return problems;
}

function main() {
  const saved = process.argv[2];
  const text = saved
    ? readFileSync(saved, 'utf8')
    : spawnSync('npm', ['audit', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).stdout;
  let report;
  try { report = JSON.parse(text); } catch { report = null; }
  const problems = auditGateProblems(report);
  for (const [name, reason] of Object.entries(EXCUSED)) console.log(`excused ${name}: ${reason}`);
  if (problems.length) {
    console.error(`Dependency audit gate failed:\n${problems.map(line => `  - ${line}`).join('\n')}`);
    process.exit(1);
  }
  console.log('Dependency audit gate passed: no unexcused high or critical advisory.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
