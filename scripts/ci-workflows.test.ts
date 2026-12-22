// @vitest-environment node
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';

interface WorkflowStep {
  if?: string;
  'continue-on-error'?: unknown;
  name?: string;
  run?: string;
  uses?: string;
  env?: Record<string, string>;
}

interface WorkflowJob {
  name?: string;
  if?: string;
  needs?: string[];
  steps: WorkflowStep[];
}

interface Workflow {
  on: Record<string, unknown>;
  concurrency: { group: string };
  jobs: Record<string, WorkflowJob>;
}

const { load } = createRequire(import.meta.url)('js-yaml') as { load(source: string): Workflow };
const workflow = (name: string) => load(readFileSync(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8'));
const ci = workflow('ci');
const nightly = workflow('nightly');
const staticDeploy = workflow('deploy-static');

describe('automatic verification workflows', () => {
  it.each([['CI', ci], ['Nightly', nightly], ['Static deploy', staticDeploy]] as const)(
    'keeps browser suites and the UI census out of %s', (_name, config) => {
      for (const job of Object.values(config.jobs)) {
        for (const step of job.steps) {
          expect(step.run ?? '').not.toMatch(/npm run (?:test:e2e|ui:census)|playwright test|check-startup-timing\.ts/);
        }
      }
    },
  );

  it('requires static checks, unit shards and hosted database proof for the merge verdict', () => {
    expect(ci.on).toHaveProperty('workflow_dispatch');
    expect(ci.concurrency.group).toBe('ci-${{ github.event_name }}-${{ github.ref }}');
    expect(Object.keys(ci.jobs).sort()).toEqual(['hosted-database', 'static', 'unit', 'verdict']);
    expect(ci.jobs.verdict).toMatchObject({ name: 'build-and-test', if: 'always()', needs: ['static', 'unit', 'hosted-database'] });
    expect(ci.jobs.static.steps).toContainEqual(expect.objectContaining({ run: 'npm run typecheck' }));
    expect(ci.jobs.unit.steps).toContainEqual(expect.objectContaining({ run: 'npm run test:ci -- --shard=${{ matrix.shard }}/8' }));
    expect(ci.jobs['hosted-database'].steps).toContainEqual(expect.objectContaining({ run: 'supabase test db' }));
  });

  it('preserves full nightly unit coverage and Chromium provisioning for browser-backed units', () => {
    expect(nightly.on).toHaveProperty('schedule');
    expect(nightly.on).toHaveProperty('workflow_dispatch');
    expect(Object.keys(nightly.jobs).sort()).toEqual(['agentic-artifact', 'artifacts', 'unit-coverage']);
    for (const [job, command] of [
      [ci.jobs.unit, 'npm run test:ci -- --shard=${{ matrix.shard }}/8'],
      [nightly.jobs['unit-coverage'], 'npm run test:coverage:ci'],
    ] as const) {
      const test = job.steps.findIndex(step => step.run === command);
      expect(test).toBeGreaterThan(-1);
      for (const install of ['npx playwright install-deps chromium', 'npx playwright install --with-deps chromium']) {
        const index = job.steps.findIndex(step => step.run === install);
        expect(index).toBeGreaterThan(-1);
        expect(index).toBeLessThan(test);
      }
    }
  });

  it('requires successful CI for the selected SHA and checks the same build that it publishes', () => {
    const deploy = staticDeploy.jobs.deploy;
    expect(deploy.needs).toBeUndefined();
    const order = [
      'Require successful CI for the selected SHA',
      'Build the standalone artifact',
      'Enforce JavaScript and approved-WASM artifact budgets',
      'Inspect standalone client privacy boundary',
      'Guard the artifact is the offline build, not the hosted kill switch',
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
});
