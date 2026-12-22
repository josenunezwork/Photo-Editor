import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { EXCUSED, auditGateProblems } from './ci-audit-gate.mjs';
import { resolveAgentRunBuildFlags } from './agent-run-build-flags';
import { resolve } from 'node:path';
import { inspectClientPrivacyDist } from './inspect-client-privacy-dist';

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

describe('deploy-workflow', () => {
  // Production deploys stay paused until the owner sets the repository variable HOSTED_AUTO_DEPLOY to 'true'
  // (2026-12-08): the fleet lands on main every few minutes, so a green CI run must not release by itself.

  const deploy = readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');

  it('skips the production deploy job unless HOSTED_AUTO_DEPLOY is true', () => {
    const condition = deploy.match(/^ {4}if: >-\n((?: {6}.+\n)+)/mu)?.[1] ?? '';
    expect(condition.split('\n')[0]?.trim()).toBe("vars.HOSTED_AUTO_DEPLOY == 'true' &&");
    expect(condition).toContain("github.event.workflow_run.conclusion == 'success'");
    // Exactly one job-level condition: a second `if:` cannot reopen the deploy around the pause.
    expect(deploy.match(/^ {4}if:/gmu)).toHaveLength(1);
  });

  it('builds production with the Node version CI tested', () => {
    const runtime = JSON.parse(readFileSync(new URL('./featureProjects/workingSet/entry-runtime.json', import.meta.url), 'utf8'));
    const versions = [...deploy.matchAll(/^\s+node-version:\s*(\S+)\s*$/gmu)].map(match => match[1]);
    expect(versions.length).toBeGreaterThan(0);
    for (const version of versions) expect(version).toBe(String(runtime.node).replace(/^v/u, ''));
  });
});

describe('agent-run-build-flags', () => {
  describe('resolveAgentRunBuildFlags', () => {
    it('ships Agent Run in builds while keeping the companion dev-server-only', () => {
      expect(resolveAgentRunBuildFlags('build', {})).toEqual({
        __AGENT_RUNS__: true,
        __LOCAL_AI_COMPANION__: false,
        __AGENTIC_PROVIDERS__: false,
      });
      expect(resolveAgentRunBuildFlags('build', { GIMPSHOP_LOCAL_AI: '1' })).toEqual({
        __AGENT_RUNS__: true,
        __LOCAL_AI_COMPANION__: false,
        __AGENTIC_PROVIDERS__: false,
      });
    });

    it('preserves the explicitly enabled serve-mode companion', () => {
      expect(resolveAgentRunBuildFlags('serve', { GIMPSHOP_LOCAL_AI: '1' })).toEqual({
        __AGENT_RUNS__: true,
        __LOCAL_AI_COMPANION__: true,
        __AGENTIC_PROVIDERS__: false,
      });
    });

    it('allows only the Agent Run UI to be opted out', () => {
      expect(resolveAgentRunBuildFlags('serve', {
        GIMPSHOP_AGENT_RUNS: '0',
        GIMPSHOP_LOCAL_AI: '1',
      })).toEqual({
        __AGENT_RUNS__: false,
        __LOCAL_AI_COMPANION__: true,
        __AGENTIC_PROVIDERS__: false,
      });
    });

    it('enables the BYO-key browser transports only on the exact agentic opt-in', () => {
      // ADR 0046. This flag is what dead-code-eliminates every provider endpoint
      // string out of the standalone and hosted artifacts, so it fails closed on
      // anything but the literal opt-in — including truthy near-misses.
      for (const value of ['1', 'yes', 'TRUE ', '', 'false', undefined]) {
        const flags = resolveAgentRunBuildFlags('build', { VITE_AGENTIC_BUILD: value });
        expect(flags.__AGENTIC_PROVIDERS__).toBe(value === 'TRUE ');
      }
      expect(resolveAgentRunBuildFlags('build', { VITE_AGENTIC_BUILD: 'true' })).toEqual({
        __AGENT_RUNS__: true,
        __LOCAL_AI_COMPANION__: false,
        __AGENTIC_PROVIDERS__: true,
      });
      // The agentic artifact is a production build, not a dev affordance: unlike
      // the companion flag it is not restricted to `serve`.
      expect(resolveAgentRunBuildFlags('serve', { VITE_AGENTIC_BUILD: 'true' })
        .__AGENTIC_PROVIDERS__).toBe(true);
    });
  });
});

describe('ci-agentic-artifact-gate', () => {
const ROOT = resolve(import.meta.dirname, '..');
const CI = readFileSync(resolve(ROOT, '.github/workflows/nightly.yml'), 'utf8');
const PACKAGE_JSON = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};

const AGENTIC_BUILD_STEP = '- name: Build the agentic artifact';
const AGENTIC_BOUNDARIES_STEP = '- name: Check the agentic segmentation and chunk boundaries';
const AGENTIC_PRIVACY_STEP = 'run: npm run agentic:inspect:dist';

describe('the agentic artifact gate in CI', () => {
  it('builds the agentic artifact in its own directory after the standalone artifact checks', () => {
    const start = CI.indexOf(AGENTIC_BUILD_STEP);
    expect(start).toBeGreaterThan(CI.indexOf('run: npm run privacy:inspect:dist'));
    expect(start).toBeGreaterThan(CI.indexOf('run: npx vite-node scripts/check-bundle-budget.ts'));
    const build = CI.slice(start, CI.indexOf('- name:', start + AGENTIC_BUILD_STEP.length));
    expect(build).toContain('run: npm run build');
    expect(build).toContain('GIMPSHOP_BUILD_OUT_DIR: dist-agentic');
    expect(build).toContain("VITE_AGENTIC_BUILD: 'true'");
    expect(build).not.toMatch(/^\s+if:/mu);
    expect(build).not.toContain('secrets.');
  });

  it('checks the segmentation, chunk and privacy boundaries of that artifact', () => {
    const start = CI.indexOf(AGENTIC_BOUNDARIES_STEP);
    const privacy = CI.indexOf(AGENTIC_PRIVACY_STEP);
    expect(start).toBeGreaterThan(CI.indexOf(AGENTIC_BUILD_STEP));
    expect(privacy).toBeGreaterThan(start);
    const boundaryChecks = CI.slice(start, privacy);
    expect(boundaryChecks).toContain('scripts/check-segmentation-lazy-boundary.ts dist-agentic');
    expect(boundaryChecks).toContain('scripts/check-chunk-evaluation.ts dist-agentic');
    const privacyStep = CI.slice(CI.lastIndexOf('- name:', privacy), privacy);
    expect(privacyStep).toContain('GIMPSHOP_PRIVACY_DIST: dist-agentic');
  });

  it('keeps the agentic CSP stamp off the standalone artifact', () => {
    // `closeBundle()` in vite.config.ts rewrites `<GIMPSHOP_BUILD_OUT_DIR>/_headers` with the
    // current mode's CSP, and Vite fires `closeBundle` on vite-node server shutdown — not only
    // after a real build. Without this variable the agentic inspection stamps the agentic CSP onto
    // `dist/_headers`, and the standalone artifact silently stops matching its own policy
    // (reproduced 3/3: `agentic:inspect:dist` then `privacy:inspect:dist` fails on `_headers`).
    const stepStart = CI.lastIndexOf('- name:', CI.indexOf(AGENTIC_PRIVACY_STEP));
    const step = CI.slice(stepStart, CI.indexOf(AGENTIC_PRIVACY_STEP) + AGENTIC_PRIVACY_STEP.length);
    expect(step).toContain('GIMPSHOP_BUILD_OUT_DIR: dist-agentic');
    expect(readFileSync(resolve(ROOT, 'vite.config.ts'), 'utf8'))
      .toContain("const buildOutDir = process.env.GIMPSHOP_BUILD_OUT_DIR ?? 'dist';");
  });

  it('retains the agentic inspection mode', () => {
    expect(PACKAGE_JSON.scripts['agentic:inspect:dist']).toContain('VITE_AGENTIC_BUILD=true');
  });

  it('honours GIMPSHOP_PRIVACY_DIST, which is how the inspector reaches those bytes', () => {
    // The inspector's CLI resolves its directory from this variable; if that ever stops being
    // true the CI step above would silently re-inspect `dist/` under the agentic policy and pass.
    const inspector = readFileSync(resolve(ROOT, 'scripts/inspect-client-privacy-dist.ts'), 'utf8');
    expect(inspector).toContain('process.env.GIMPSHOP_PRIVACY_DIST');
    expect(inspectClientPrivacyDist({ dist: resolve(ROOT, 'dist-agentic-absent'), mode: 'agentic' }))
      .toEqual(['Build artifact directory is missing: ' + resolve(ROOT, 'dist-agentic-absent')]);
  });
});
});
