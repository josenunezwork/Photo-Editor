import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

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
