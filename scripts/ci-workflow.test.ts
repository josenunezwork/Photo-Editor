import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { EXCUSED, auditGateProblems } from './ci-audit-gate.mjs';

// GitHub CI is the full-suite signal for main (the lander and the post-merge gate on the Mac run typechecks
// and related tests only). These pins keep the per-push workflow able to finish and to run the whole corpus.
// The repo has no YAML parser, so the checks read the workflow text by job section.

const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
const runtime = JSON.parse(
  readFileSync(new URL('./featureProjects/workingSet/entry-runtime.json', import.meta.url), 'utf8'),
) as { node: string };

/** The text of one top-level job, from its `  name:` key to the next two-space key. */
function jobText(name: string): string {
  const start = ci.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name}`).toBeGreaterThan(0);
  const rest = ci.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/u);
  return next < 0 ? rest : rest.slice(0, next + 1);
}

describe('per-push CI workflow', () => {
  it('cancels superseded pull-request runs but never a push run on main', () => {
    // Main moves every few minutes and a run takes about ten: cancelling pushes left no run finishing.
    const cancel = ci.match(/^ {2}cancel-in-progress: (.+)$/mu)?.[1];
    expect(cancel).toBe("${{ github.event_name == 'pull_request' }}");
  });

  it('uses the Node version the qualified local commands require, in every job', () => {
    const versions = [...ci.matchAll(/node-version: (\S+)/gu)].map(match => `v${match[1]}`);
    expect(versions.length).toBeGreaterThanOrEqual(3);
    for (const version of versions) expect(version).toBe(runtime.node);
  });

  it('gives the unit shards an isolated engine Python and full history', () => {
    const unit = jobText('unit');
    expect(unit).toMatch(/uses: actions\/checkout@\S+\n\s+with:\n\s+fetch-depth: 0\n/u);
    expect(unit).toContain('uses: actions/setup-python@');
    expect(unit).toMatch(/numpy==\S+ scipy==\S+/u);
    expect(unit).toContain('ENGINE_GUARD_PYTHON=');
  });
});

describe('dependency audit gate', () => {
  const report = (entries: Record<string, string>) => ({
    vulnerabilities: Object.fromEntries(Object.entries(entries).map(([name, severity]) => [name, { severity }])),
  });
  const excusedNow = Object.fromEntries(Object.keys(EXCUSED).map(name => [name, 'critical']));

  it('is the step CI runs, and that step can fail the job', () => {
    expect(ci).toMatch(/- name: Audit dependencies\n\s+run: node scripts\/ci-audit-gate\.mjs\n/u);
    expect(ci).not.toMatch(/continue-on-error:\s*true/u);
  });

  it('fails on an unexcused high or critical advisory, dev tooling included', () => {
    expect(auditGateProblems(report({ ...excusedNow, 'some-dev-tool': 'high' }))).toEqual([
      'some-dev-tool: high advisory (run npm audit for details)',
    ]);
    expect(auditGateProblems(report({ ...excusedNow, other: 'moderate' }))).toEqual([]);
  });

  it('only shrinks: an excused package without a blocking advisory fails', () => {
    const [first] = Object.keys(EXCUSED);
    const rest = Object.fromEntries(Object.entries(excusedNow).filter(([name]) => name !== first));
    expect(auditGateProblems(report(rest))).toEqual([
      `${first!}: no longer has a high or critical advisory; remove it from EXCUSED`,
    ]);
  });

  it('fails closed when npm audit gives no report', () => {
    expect(auditGateProblems(null)).toEqual(['npm audit returned no vulnerability report']);
  });
});
