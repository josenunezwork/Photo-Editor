import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { EXCUSED, auditGateProblems } from './ci-audit-gate.mjs';
import { resolveAgentRunBuildFlags } from './agent-run-build-flags';
import { resolve } from 'node:path';
import { inspectClientPrivacyDist } from './inspect-client-privacy-dist';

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
const AGENTIC_BOUNDARIES_STEP = '- name: Evaluate every agentic chunk in the manifest';
const AGENTIC_PRIVACY_STEP = 'run: npm run agentic:inspect:dist';

describe('the agentic artifact gate in CI', () => {
  it('builds the agentic artifact in its own directory', () => {
    const start = CI.indexOf(AGENTIC_BUILD_STEP);
    expect(start).toBeGreaterThan(0);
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
    expect(boundaryChecks).toContain('scripts/check-chunk-evaluation.ts --whole-manifest dist-agentic');
    const privacyStep = CI.slice(CI.lastIndexOf('- name:', privacy), privacy);
    expect(privacyStep).toContain('GIMPSHOP_PRIVACY_DIST: dist-agentic');
  });

  it('runs in its own job, so a red standalone check cannot skip it', () => {
    const job = CI.indexOf('\n  agentic-artifact:\n');
    expect(job).toBeGreaterThan(CI.indexOf('run: npm run privacy:inspect:dist'));
    expect(CI.indexOf(AGENTIC_BUILD_STEP)).toBeGreaterThan(job);
    expect(CI.slice(job)).not.toMatch(/^\s+needs:/mu);
    // The chunk evaluation goes first: a cycle explains the other red checks.
    expect(CI.indexOf('check-chunk-evaluation.ts --whole-manifest dist-agentic')).toBeLessThan(CI.indexOf('check-segmentation-lazy-boundary.ts dist-agentic'));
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
