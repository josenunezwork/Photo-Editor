import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { EXCUSED, auditGateProblems } from './ci-audit-gate.mjs';

// GitHub CI is the full-suite signal for main (the lander and the post-merge gate on the Mac run typechecks
// and related tests only). These pins keep its workflows able to finish and to run the whole corpus. They read the
// workflow text by job section, so comments and exact step lines count too.

const read = (file: string) => readFileSync(new URL(`../.github/${file}`, import.meta.url), 'utf8');
const ci = read('workflows/ci.yml');
const setup = read('actions/setup/action.yml');
const staticChecks = read('workflows/static-checks.yml');
const JOB_FILES = ['ci', 'push-checks', 'static-checks', 'hosted-database', 'nightly', 'deploy-static'];

/** The text of one top-level job, from its `  name:` key to the next two-space key. */
function jobText(source: string, name: string): string {
  const start = source.indexOf(`\n  ${name}:\n`);
  expect(start, `job ${name}`).toBeGreaterThan(0);
  const rest = source.slice(start + 1);
  const next = rest.slice(1).search(/\n {2}[a-z][\w-]*:\n/u);
  return next < 0 ? rest : rest.slice(0, next + 1);
}
const jobNames = (source: string) => [...source.slice(source.indexOf('\njobs:\n')).matchAll(/\n {2}([a-z][\w-]*):(?=\n)/gu)].map(match => match[1] ?? '');

describe('CI workflows', () => {
  it('cancels superseded pull-request runs but never a run on main', () => {
    // Main moves every few minutes: cancelling running work there left no run finishing.
    expect(ci.match(/^ {2}cancel-in-progress: (.+)$/mu)?.[1]).toBe("${{ github.event_name == 'pull_request' }}");
    expect(read('workflows/push-checks.yml').match(/^ {2}cancel-in-progress: (.+)$/mu)?.[1]).toBe('false');
  });

  it('takes Node from the one recorded version, in every workflow that installs the project', () => {
    expect(setup).toContain('scripts/featureProjects/workingSet/entry-runtime.json');
    expect(setup).toContain('node-version: ${{ steps.node.outputs.version }}');
    for (const file of JOB_FILES) {
      const source = read(`workflows/${file}.yml`);
      expect(source, file).not.toMatch(/node-version:|actions\/setup-node@|run: npm ci$/mu);
    }
    // The hosted deploy types the number itself, so it is compared; a new workflow has to join one of the two.
    const runtime = JSON.parse(readFileSync(new URL('./featureProjects/workingSet/entry-runtime.json', import.meta.url), 'utf8')) as { node: string };
    const typed = [...read('workflows/deploy.yml').matchAll(/node-version: (\S+)/gu)].map(match => `v${match[1]}`);
    expect(typed).toEqual([runtime.node]);
    expect(readdirSync(new URL('../.github/workflows/', import.meta.url)).sort()).toEqual([...JOB_FILES, 'deploy'].map(file => `${file}.yml`).sort());
  });

  it.each([['ci', 'unit'], ['push-checks', 'related-tests'], ['nightly', 'unit-coverage']])(
    'gives the unit tests of %s an isolated engine Python, Chromium and full history', (file, name) => {
      const job = jobText(read(`workflows/${file}.yml`), name);
      expect(job).toMatch(/uses: actions\/checkout@\S+\n\s+with:\n\s+fetch-depth: 0\n\s+filter: blob:none\n/u);
      expect(job).toMatch(/uses: \.\/\.github\/actions\/setup\n\s+with:\n\s+engine-python: 'true'\n\s+chromium: 'true'\n/u);
    });

  it('installs that Python where every resolver finds it', () => {
    expect(setup).toContain('uses: actions/setup-python@');
    expect(setup).toMatch(/numpy==\S+ scipy==\S+/u);
    expect(setup).toContain('ENGINE_GUARD_PYTHON=');
  });

  it('checks import path case before the type-check', () => {
    // A wrong-case import passes on macOS and fails only on this Linux runner.
    const step = staticChecks.indexOf('- name: Validate import path case\n        run: npm run import-case:check\n');
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(staticChecks.indexOf('- name: Type-check\n'));
    const scripts = (JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    }).scripts;
    expect(scripts['import-case:check']).toBe('vite-node scripts/check-import-case.ts');
  });

  it('caps every job with timeout-minutes, so a hung step cannot hold the runner and the queue for 6 h', () => {
    // Run 48358445437: a unit shard never exited after its report and every later main push queued behind it.
    for (const file of JOB_FILES) {
      const source = read(`workflows/${file}.yml`);
      for (const name of jobNames(source)) {
        const job = jobText(source, name);
        // A job that calls a workflow cannot carry a ceiling; the called file is in this list.
        if (/^ {4}uses: \.\/\.github\/workflows\//mu.test(job)) continue;
        const minutes = Number(job.match(/^ {4}timeout-minutes: (\d+)$/mu)?.[1]);
        expect(minutes, `${file} ${name} timeout-minutes`).toBeGreaterThan(0);
        expect(minutes, `${file} ${name} timeout-minutes`).toBeLessThanOrEqual(name === 'unit-coverage' ? 350 : 60);
      }
    }
  });

  it('gives the static checks full history, which the retired source-pin check reads', () => {
    expect(staticChecks).toMatch(/uses: actions\/checkout@\S+\n\s+with:\n\s+fetch-depth: 0\n\s+filter: blob:none\n/u);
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
    expect(staticChecks).toMatch(/- name: Audit dependencies\n\s+run: node scripts\/ci-audit-gate\.mjs\n/u);
    for (const file of JOB_FILES) expect(read(`workflows/${file}.yml`), file).not.toMatch(/continue-on-error/u);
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
