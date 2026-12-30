// @vitest-environment node
import { readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

import { releaseQualification } from './ci/releaseQualification.mjs';

interface WorkflowStep {
  id?: string;
  if?: string;
  'continue-on-error'?: unknown;
  name?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

interface WorkflowJob {
  name?: string;
  if?: string;
  needs?: string | string[];
  uses?: string;
  strategy?: { matrix: { shard: number[] } };
  with?: Record<string, unknown>;
  outputs?: Record<string, string>;
  steps: WorkflowStep[];
}

interface Workflow {
  name: string;
  on: Record<string, unknown>;
  concurrency: { group: string };
  jobs: Record<string, WorkflowJob>;
}

const { load } = createRequire(import.meta.url)('js-yaml') as { load(source: string): Workflow };
// A job that calls another workflow has no steps of its own.
const workflow = (name: string) => {
  const config = load(readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8'));
  for (const job of Object.values(config.jobs)) job.steps ??= [];
  return config;
};
/** Runs a github-script verdict step against made-up job results; returns the failure it reported, or null. */
async function verdict(job: WorkflowJob, needs: Record<string, { result: string; outputs?: Record<string, string> }>) {
  let failure: string | null = null;
  const core = { info() {}, notice() {}, setFailed(message: string) { failure = message; } };
  const script = job.steps[0]!.with!.script as string;
  await new Function('core', 'process', `return (async () => {${script}})()`)(core, { env: { NEEDS: JSON.stringify(needs) } });
  return failure as string | null;
}
const ci = workflow('ci');
const push = workflow('push-checks');
const staticChecks = workflow('static-checks');
const hostedDatabase = workflow('hosted-database');
const nightly = workflow('nightly');
const staticDeploy = workflow('deploy-static');

describe('automatic verification workflows', () => {
  it.each([['CI', ci], ['Push checks', push], ['Static checks', staticChecks], ['Hosted database', hostedDatabase], ['Nightly', nightly], ['Static deploy', staticDeploy]] as const)(
    'keeps browser suites and the UI census out of %s', (_name, config) => {
      for (const job of Object.values(config.jobs)) {
        for (const step of job.steps) {
          expect(step.run ?? '').not.toMatch(/npm run (?:test:e2e|ui:census)|playwright test|check-startup-timing\.ts/);
        }
      }
    },
  );

  it('publishes through Cloudflare, never a GitHub Pages workflow', () => {
    const workflowsDir = new URL('../.github/workflows/', import.meta.url);
    const offenders = readdirSync(workflowsDir)
      .filter((file) => /\.ya?ml$/u.test(file))
      .filter((file) => /actions\/deploy-pages@/u.test(readFileSync(new URL(file, workflowsDir), 'utf8')));
    expect(offenders, 'Cloudflare is the canonical host; do not add a GitHub Pages publisher').toEqual([]);
  });

  it('requires static checks, unit shards and hosted database proof for the merge verdict', () => {
    expect(ci.on).toHaveProperty('workflow_dispatch');
    expect(ci.concurrency.group).toBe('ci-${{ github.event_name }}-${{ github.ref }}');
    expect(Object.keys(ci.jobs).sort()).toEqual(['hosted-database', 'static', 'unit', 'verdict']);
    expect(ci.jobs.verdict).toMatchObject({ name: 'build-and-test', if: 'always()', needs: ['static', 'unit', 'hosted-database'] });
    expect(ci.jobs.static).toEqual({ uses: './.github/workflows/static-checks.yml', steps: [] });
    expect(ci.jobs['hosted-database']).toEqual({ uses: './.github/workflows/hosted-database.yml', steps: [] });
    expect(staticChecks.jobs.checks.steps).toContainEqual(expect.objectContaining({ run: 'npm run typecheck' }));
    expect(ci.jobs.unit.steps).toContainEqual(expect.objectContaining({ run: 'npm run test:ci -- --shard=${{ matrix.shard }}/12' }));
    // One missing shard number would drop a twelfth of the corpus from the proof without a red job.
    expect(ci.jobs.unit.strategy?.matrix.shard).toEqual(Array.from({ length: 12 }, (_, index) => index + 1));
    expect(hostedDatabase.jobs.database.steps).toContainEqual(expect.objectContaining({ run: 'supabase test db' }));
  });

  it('has no lighter mode of the full proof: not on push, and red when any job was skipped', async () => {
    // A push run with the heavy shards skipped would have the same name and sha as the proof a release looks for.
    expect(Object.keys(ci.on).sort()).toEqual(['pull_request', 'schedule', 'workflow_call', 'workflow_dispatch']);
    expect((ci.on.schedule as { cron: string }[]).map(entry => entry.cron)).toEqual(['23 8,20 * * *']);
    for (const name of ['static', 'unit', 'hosted-database']) expect(ci.jobs[name]).not.toHaveProperty('if');
    const green = { static: { result: 'success' }, unit: { result: 'success' }, 'hosted-database': { result: 'success' } };
    expect(await verdict(ci.jobs.verdict!, green)).toBeNull();
    for (const job of Object.keys(green)) {
      for (const result of ['failure', 'cancelled', 'skipped']) {
        expect(await verdict(ci.jobs.verdict!, { ...green, [job]: { result } })).toContain(`${job}: ${result}`);
      }
    }
  });

  it('keeps the push checks a separate workflow that cannot be taken for that proof', async () => {
    expect(push.on).toHaveProperty('push');
    // deploy.yml follows a workflow by its display name, so no other file may carry it.
    const names = readdirSync(new URL('../.github/workflows/', import.meta.url)).map(file => workflow(file.replace(/\.ya?ml$/u, '')).name);
    expect(names.filter(name => name === 'CI')).toEqual(['CI']);
    expect(push.jobs['related-tests']!.strategy?.matrix.shard).toEqual([1, 2]);
    for (const job of Object.values(push.jobs)) expect(job.name).not.toBe('build-and-test');
    expect(push.jobs.verdict).toMatchObject({ if: 'always()', needs: ['scope', 'static', 'related-tests', 'hosted-database'] });
    for (const name of ['deploy', 'deploy-static']) {
      expect(readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8')).not.toMatch(/workflow_id: '(?!ci\.yml)|workflows: \[(?!CI\])/u);
    }
    const green = (hosted: string) => ({
      scope: { result: 'success', outputs: { hosted } }, static: { result: 'success' }, 'related-tests': { result: 'success' }, 'hosted-database': { result: 'success' },
    });
    const skipped = { 'hosted-database': { result: 'skipped' } };
    expect(await verdict(push.jobs.verdict!, green('true'))).toBeNull();
    expect(await verdict(push.jobs.verdict!, { ...green('false'), ...skipped })).toBeNull();
    expect(await verdict(push.jobs.verdict!, { ...green('true'), ...skipped })).toContain('hosted-database: skipped');
    expect(await verdict(push.jobs.verdict!, { ...green('false'), 'related-tests': { result: 'skipped' } })).toContain('related-tests: skipped');
  });

  it('preserves full nightly unit coverage', () => {
    expect(nightly.on).toHaveProperty('schedule');
    expect(nightly.on).toHaveProperty('workflow_dispatch');
    expect(Object.keys(nightly.jobs).sort()).toEqual(['agentic-artifact', 'artifacts', 'unit-coverage']);
    expect(nightly.jobs['unit-coverage'].steps).toContainEqual(
      expect.objectContaining({ run: 'npm run test:coverage:ci -- --parallel --testTimeout=90000' }));
  });

  it.each(['artifacts', 'agentic-artifact'])('runs every check of the nightly %s build, also after a red one', (name) => {
    const { steps } = nightly.jobs[name]!;
    const build = steps.findIndex(step => step.run === 'npm run build');
    expect(steps[build]).toMatchObject({ id: 'build' });
    const checks = steps.slice(build + 1);
    expect(checks.length).toBeGreaterThanOrEqual(2);
    for (const step of checks) expect(step.if, step.name).toBe("${{ !cancelled() && steps.build.outcome == 'success' }}");
  });

  it('requires successful CI for the selected SHA and checks the same build that it publishes', () => {
    const deploy = staticDeploy.jobs.deploy;
    expect(deploy.needs).toEqual(['qualify', 'full-ci']);
    // Both ways in need a green full run; a skipped or failed one leaves neither.
    expect(deploy.if).toBe("!cancelled() && needs.qualify.result == 'success' && (needs.qualify.outputs.proven == 'true' || needs.full-ci.result == 'success')");
    expect(staticDeploy.jobs['full-ci']).toEqual({
      needs: 'qualify', if: "needs.qualify.outputs.proven == 'false'", uses: './.github/workflows/ci.yml', steps: [],
    });
    const order = [
      'Build the standalone artifact',
      'Enforce JavaScript and approved-WASM artifact budgets',
      'Inspect standalone client privacy boundary',
      'Guard the artifact is the offline build, not the hosted kill switch',
      'Confirm that the CI proof still stands',
      'Deploy the offline build to the static Cloudflare Pages project',
      'Check that the live page matches the live service worker',
    ].map(name => deploy.steps.findIndex(step => step.name === name));
    expect(order[0]).toBeGreaterThanOrEqual(0);
    for (let index = 1; index < order.length; index++) expect(order[index]).toBeGreaterThan(order[index - 1]);
    expect(deploy.steps.filter(step => step.run === 'npm run build')).toHaveLength(1);
    // A step that may fail quietly or be skipped is not a check.
    expect(deploy).not.toHaveProperty('continue-on-error');
    for (const index of order) {
      expect(deploy.steps[index]).not.toHaveProperty('continue-on-error');
      expect(deploy.steps[index]).not.toHaveProperty('if');
    }
    const live = deploy.steps[order.at(-1)!];
    expect(live.run).toBe('npx vite-node scripts/smoke-static-deployment.ts');
    expect(live.env?.DEPLOYMENT_URL).toBe('${{ steps.deploy.outputs.deployment-url }}');
    expect(workflow('deploy').jobs).toHaveProperty('deploy');
  });

  it('reads the proof again before the upload, so a re-run release cannot use an outdated answer', async () => {
    const step = staticDeploy.jobs.deploy!.steps.find(entry => entry.name === 'Confirm that the CI proof still stands')!;
    expect(step.env).toEqual({ FULL_CI_RESULT: '${{ needs.full-ci.result }}' });
    const sha = 'a'.repeat(40);
    const upload = async (fullCi: string, ...conclusions: string[]) => {
      let failure: string | null = null;
      const core = { info() {}, setFailed(message: string) { failure = message; } };
      const runs = conclusions.map((conclusion, id) => ({
        id, event: 'schedule', status: 'completed', conclusion, head_sha: sha, created_at: `2026-12-2${id}T08:23:00Z`, html_url: 'run', head_repository: { full_name: 'o/r' },
      }));
      const script = (step.with!.script as string).replace(/await import\([^)]*\)/u, 'qualificationModule');
      await new Function('core', 'process', 'context', 'github', 'qualificationModule', `return (async () => {${script}})()`)(
        core, { env: { FULL_CI_RESULT: fullCi, GITHUB_WORKSPACE: '' } }, { sha, repo: { owner: 'o', repo: 'r' } },
        { paginate: () => Promise.resolve(runs), rest: { actions: {} } }, { releaseQualification });
      return failure === null;
    };
    expect(await upload('skipped', 'success')).toBe(true);
    expect(await upload('success')).toBe(true);
    expect(await upload('skipped', 'success', 'failure')).toBe(false);
    expect(await upload('success', 'failure')).toBe(false);
    for (const result of ['skipped', 'failure', 'cancelled', '']) expect(await upload(result)).toBe(false);
  });

  describe('release qualification', () => {
    const sha = 'a'.repeat(40);
    const run = (over: object) => ({
      id: 1, event: 'schedule', status: 'completed', conclusion: 'success', head_sha: sha,
      created_at: '2026-12-22T08:23:00Z', html_url: 'https://example.test/run', head_repository: { full_name: 'o/r' }, ...over,
    });
    const decide = (...runs: ReturnType<typeof run>[]) => releaseQualification({ runs, sha, repository: 'o/r' }).decision;

    it('is proven only by a green full run of the exact commit', () => {
      expect(decide(run({}))).toBe('proven');
      expect(decide(run({ event: 'workflow_dispatch' }))).toBe('proven');
    });

    it('asks for a full run when none exists, and never counts another commit, repository or event', () => {
      expect(decide()).toBe('run-full');
      for (const over of [{ head_sha: 'b'.repeat(40) }, { head_repository: { full_name: 'fork/r' } }, { head_repository: null }, { event: 'pull_request' }, { event: 'push' }]) {
        expect(decide(run(over))).toBe('run-full');
      }
    });

    it('blocks on a newest run that is not green, also behind an older green one', () => {
      for (const over of [{ conclusion: 'failure' }, { conclusion: 'cancelled' }, { conclusion: 'skipped' }, { conclusion: 'neutral' }, { status: 'in_progress', conclusion: null }]) {
        expect(decide(run({}), run({ id: 2, created_at: '2026-12-22T20:23:00Z', ...over }))).toBe('blocked');
      }
      expect(decide(run({ conclusion: 'failure' }), run({ id: 2, created_at: '2026-12-22T20:23:00Z' }))).toBe('proven');
      // An older run that was started again after the green one, and is red or still running now.
      for (const over of [{ conclusion: 'failure' }, { status: 'in_progress', conclusion: null }]) {
        expect(decide(run({ ...over, run_started_at: '2026-12-22T21:00:00Z' }), run({ id: 2, created_at: '2026-12-22T20:23:00Z' }))).toBe('blocked');
      }
    });
  });
});
