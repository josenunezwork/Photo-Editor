// @ts-check
// The dependency audit CI gates on. Every installed package counts, dev tooling included: the deploy job
// installs the whole tree and builds the shipped bundle with it while holding production credentials.
// A high or critical advisory fails the gate unless its GHSA id is in EXCUSED with the reason it cannot be fixed
// yet. The list only shrinks: an excused advisory the audit no longer reports also fails, so the excuse is removed
// the day the fix lands.
//
// Usage: node scripts/ci-audit-gate.mjs            (runs `npm audit --json`)
//        node scripts/ci-audit-gate.mjs report.json (reads a saved report)
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Advisories the gate lets through, by GHSA id, each with the reason it cannot be fixed yet. Keyed by advisory,
 * not package, so a new advisory on an excused package still fails.
 * @type {Readonly<Record<string, string>>}
 */
export const EXCUSED = Object.freeze({
  // tinypool runs only inside the test runner (never in the build or the shipped bundle); both fixes need vitest 5,
  // a breaking major. vitest itself is flagged only through tinypool.
  'GHSA-5gmw-xhrv-c9v3': 'tinypool prototype pollution via worker options; fixed only by the vitest 5 major',
  'GHSA-85c8-ppgw-ccpr': 'tinypool prototype pollution via run() options; fixed only by the vitest 5 major',
});

const BLOCKING = new Set(['high', 'critical']);

/**
 * @typedef {{ url?: string; severity?: string; title?: string }} Advisory
 * @typedef {{ severity: string; via?: Array<string | Advisory> }} Vulnerability
 */

/** @param {Advisory} advisory @returns {string} */
const advisoryId = advisory => advisory.url?.match(/GHSA-[\w-]+$/u)?.[0] ?? advisory.url ?? advisory.title ?? 'unknown advisory';

/**
 * @param {{ vulnerabilities?: Record<string, Vulnerability> } | null} report `npm audit --json` output
 * @param {Readonly<Record<string, string>>} [excused]
 * @returns {string[]} one line per problem; empty when the gate passes
 */
export function auditGateProblems(report, excused = EXCUSED) {
  if (!report || typeof report.vulnerabilities !== 'object') return ['npm audit returned no vulnerability report'];
  const entries = Object.entries(report.vulnerabilities);
  const blockingNames = new Set(entries.filter(([, entry]) => BLOCKING.has(entry.severity)).map(([name]) => name));
  const problems = [];
  const seen = new Set();
  for (const [name, entry] of entries) {
    let explained = false;
    for (const via of entry.via ?? []) {
      if (typeof via === 'string') {
        if (blockingNames.has(via) && via !== name) explained = true;
        continue;
      }
      if (!BLOCKING.has(via.severity ?? '')) continue;
      explained = true;
      const id = advisoryId(via);
      seen.add(id);
      if (!Object.hasOwn(excused, id)) problems.push(`${name}: ${via.severity} advisory ${id} (run npm audit for details)`);
    }
    // A package rated high or critical whose rating no advisory in the report explains fails closed.
    if (BLOCKING.has(entry.severity) && !explained) problems.push(`${name}: ${entry.severity} with no advisory to excuse`);
  }
  for (const id of Object.keys(excused)) {
    if (!seen.has(id)) problems.push(`${id}: no longer reported as high or critical; remove it from EXCUSED`);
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
  for (const [id, reason] of Object.entries(EXCUSED)) console.log(`excused ${id}: ${reason}`);
  if (problems.length) {
    console.error(`Dependency audit gate failed:\n${problems.map(line => `  - ${line}`).join('\n')}`);
    process.exit(1);
  }
  console.log('Dependency audit gate passed: no unexcused high or critical advisory.');
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
