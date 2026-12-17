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

  it('checks import path case in the static job, before the type-check', () => {
    // A wrong-case import passes on macOS and fails only on this Linux runner.
    const staticJob = jobText('static');
    const step = staticJob.indexOf('- name: Validate import path case\n        run: npm run import-case:check\n');
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(staticJob.indexOf('- name: Type-check\n'));
    const scripts = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    }).scripts;
    expect(scripts['import-case:check']).toBe('vite-node scripts/check-import-case.ts');
  });

  it('caps every job with timeout-minutes, so a hung step cannot hold the runner and the queue for 6 h', () => {
    // Run 48358445437: a unit shard never exited after its report and every later main push queued behind it.
    const jobsSection = ci.slice(ci.indexOf('\njobs:\n'));
    const jobs = [...jobsSection.matchAll(/\n {2}([a-z][\w-]*):\n/gu)].map(match => match[1] ?? '');
    expect(jobs).toEqual(['static', 'unit', 'hosted-database', 'verdict']);
    for (const job of jobs) {
      const minutes = Number(jobText(job).match(/^ {4}timeout-minutes: (\d+)$/mu)?.[1]);
      expect(minutes, `${job} timeout-minutes`).toBeGreaterThan(0);
      expect(minutes, `${job} timeout-minutes`).toBeLessThanOrEqual(60);
    }
  });

  it('gives the static job full history, which the retired source-pin check reads', () => {
    expect(jobText('static')).toMatch(/uses: actions\/checkout@\S+\n\s+with:\n\s+fetch-depth: 0\n\s+filter: blob:none\n/u);
  });
});

describe('dependency audit gate', () => {
  const advisory = (id: string, severity: string) => ({ url: `https://github.com/advisories/${id}`, severity });
  type Entry = { severity: string; via: Array<string | { url: string; severity: string }> };
  // A fresh report per call: one test adds an advisory to an excused package's entry.
  const report = (extra: Record<string, Entry>) => ({
    vulnerabilities: {
      ...Object.fromEntries(Object.keys(EXCUSED).map((id): [string, Entry] => [`pkg-${id}`, {
        severity: 'critical', via: [advisory(id, 'critical')],
      }])),
      ...extra,
    },
  });

  it('is the step CI runs, and that step can fail the job', () => {
    expect(ci).toMatch(/- name: Audit dependencies\n\s+run: node scripts\/ci-audit-gate\.mjs\n/u);
    expect(ci).not.toMatch(/continue-on-error/u);
  });

  it('passes the excused advisories alone, and a package flagged only through them', () => {
    const [first] = Object.keys(EXCUSED);
    expect(auditGateProblems(report({ runner: { severity: 'critical', via: [`pkg-${first!}`] } }))).toEqual([]);
  });

  it('fails on an unexcused high or critical advisory, dev tooling and excused packages included', () => {
    const [first] = Object.keys(EXCUSED);
    expect(auditGateProblems(report({ 'some-dev-tool': { severity: 'high', via: [advisory('GHSA-aaaa-bbbb-cccc', 'high')] } })))
      .toEqual(['some-dev-tool: high advisory GHSA-aaaa-bbbb-cccc (run npm audit for details)']);
    // A new advisory on a package that already has an excused one is not covered by that excuse.
    const again = report({});
    again.vulnerabilities[`pkg-${first!}`]!.via.push(advisory('GHSA-dddd-eeee-ffff', 'critical'));
    expect(auditGateProblems(again)).toEqual([`pkg-${first!}: critical advisory GHSA-dddd-eeee-ffff (run npm audit for details)`]);
    expect(auditGateProblems(report({ other: { severity: 'moderate', via: [advisory('GHSA-1111-2222-3333', 'moderate')] } })))
      .toEqual([]);
  });

  it('fails closed on a blocking rating no advisory explains, and on no report', () => {
    expect(auditGateProblems(report({ odd: { severity: 'high', via: ['missing-package'] } })))
      .toEqual(['odd: high with no advisory to excuse']);
    expect(auditGateProblems(null)).toEqual(['npm audit returned no vulnerability report']);
  });

  it('only shrinks: an excused advisory the audit no longer reports fails', () => {
    const [first] = Object.keys(EXCUSED);
    const gone = report({});
    delete gone.vulnerabilities[`pkg-${first!}`];
    expect(auditGateProblems(gone)).toEqual([`${first!}: no longer reported as high or critical; remove it from EXCUSED`]);
  });
});
