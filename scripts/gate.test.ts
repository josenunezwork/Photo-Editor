import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, readFileSync, copyFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import qualification from '../tests/runner/dependency-qualification.json';
import {
  unitGroups, browserWorkers, TEST_GROUPS, AGENT_SPEC_PATTERN, assertClassified, changedFiles,
  classifyUnitTest, competingJobs, excludedUnitTests, importedFiles, isInfrastructure,
  listFiles, parseOptions, planGroups, testSteps, runSteps, failureReasons, staticSteps, UNIT_GUARDS, MAX_CHANGED_FILES, unitFallback, selectUnitFiles, scopeLine, relatedCoversCorpus,
  manifestChange, packageManifestChange, invokedScriptReferences, narrowRetry, failedBrowserTests,
} from './gate.mjs';

// A landing gate started with a named base exports it to this process; the fixtures below test the default base.
beforeEach(() => { delete process.env.GATE_BASE; delete process.env.GATE_UNIT_FILES; });

const selected = (paths: string[] | null, options = {}) => planGroups(options, paths).filter(group => group.selected).map(group => group.id);
const unitIds = TEST_GROUPS.filter(group => group.kind === 'unit').map(group => group.id);
const temporary: string[] = [];
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });
function temporaryRoot() {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), 'gate-test-')));
  temporary.push(root);
  return root;
}

describe('gate scope', () => {
  it('runs editor units by default and adds browser coverage on request', () => {
    const changes = ['src/ui/panels/ColorPanel.tsx'];
    expect(selected(changes)).toEqual(['editor-unit']);
    expect(selected(changes, { browser: true })).toEqual(['editor-unit', 'default-browser', 'ask-engine', 'ui-census']);
    expect(selected([])).toEqual(selected(['src/ui/panels/ColorPanel.tsx']));
  });
  it.each(['campaignEditions', 'campaignLocations', 'webDelivery', 'photoCrops', 'marketplaceBatch', 'featureAnnotate', 'cameraIntake', 'featureProjects', 'engine-eval'])(
    'includes offline coverage for changes under %s', folder => {
      expect(selected([`scripts/${folder}/changed.ts`])).toContain('offline-pipelines');
      expect(selected([`src/ui/${folder}.tsx`])).not.toContain('offline-pipelines');
    },
  );
  it('includes the offline root CLI without including similarly named editor files', () => {
    expect(selected(['scripts/ai-treatment-run.ts'])).toContain('offline-pipelines');
    expect(selected(['scripts/ai-treatment-run-other.ts'])).not.toContain('offline-pipelines');
  });
  it.each(['scripts/generalImageWorker/provider.ts', 'src/lib/automation/generalImage/types.ts', 'src/automationRuntime/generalImage/run.ts'])(
    'includes the worker for %s', path => {
      expect(selected([path])).toContain('engine-worker');
      expect(selected(['src/ui/panels/ColorPanel.tsx'])).not.toContain('engine-worker');
    },
  );
  it('includes offline marketplace checks when shared Python worker code changes', () => {
    expect(selected(['scripts/generalImageWorker/contactShadow.py'])).toContain('offline-pipelines');
    expect(selected(['src/ui/panels/ColorPanel.tsx'])).not.toContain('offline-pipelines');
  });
  it('includes imported contracts outside a group folder', () => {
    const dependencies = new Map([['engine-worker', new Set(['src/lib/guards.ts'])]]);
    expect(planGroups({}, ['src/lib/guards.ts'], dependencies).find(group => group.id === 'engine-worker')?.selected).toBe(true);
    expect(planGroups({}, ['src/lib/unrelated.ts'], dependencies).find(group => group.id === 'engine-worker')?.selected).toBe(false);
  });
  it('keeps Ask coverage while rejecting the retired browser group', () => {
    expect(selected(['src/ui/automation/agentRun/creative/Preview.tsx'], { browser: true })).toContain('ask-engine');
    expect(TEST_GROUPS.some(group => group.id === 'legacy-agent-run')).toBe(false);
    expect(() => parseOptions(['--only', 'legacy-agent-run'])).toThrow();
  });
  it('fails open when the base cannot be read', () => {
    expect(selected(null)).toEqual(unitIds);
    expect(selected([])).toEqual(['editor-unit']);
    expect(selected(Array.from({ length: MAX_CHANGED_FILES + 1 }, (_, index) => `src/${index}.ts`))).toEqual(unitIds);
  });
  it.each(['package.json', 'package-lock.json', 'vitest.config.ts', 'playwright.agent.config.ts', 'vite.config.ts', 'scripts/gate.mjs', 'scripts/gate-unit-shards.mjs', 'scripts/gate-unit-shards.test.ts', 'src/test/setup.ts', 'tests/runner/isolated-projects.ts'])(
    'fails open for infrastructure %s', path => {
      expect(isInfrastructure(path)).toBe(true);
      expect(selected([path])).toEqual(unitIds);
      expect(isInfrastructure(`docs/${path}`)).toBe(false);
    },
  );
  it('supports full and explicit group runs and rejects ambiguous or unknown flags', () => {
    expect(selected([], parseOptions(['--full']))).toEqual(unitIds);
    expect(selected([], parseOptions(['--full', '--browser']))).toEqual(TEST_GROUPS.map(group => group.id));
    for (const group of TEST_GROUPS) {
      expect(selected(null, parseOptions(['--only', group.id]))).toEqual([group.id]);
    }
    expect(parseOptions(['--allow-concurrent', '--plan'])).toMatchObject({ allowConcurrent: true, plan: true });
    for (const args of [['--full', '--only', 'editor-unit'], ['--only'], ['--only', 'missing'], ['--typo']]) {
      expect(() => parseOptions(args)).toThrow();
    }
  });
});

describe('test inventory', () => {
  it('classifies every script test, defaults a top-level one to the editor units and refuses a new pipeline directory', () => {
    expect(() => assertClassified(listFiles())).not.toThrow();
    expect(classifyUnitTest('scripts/new-test.test.ts')).toBe('editor-unit');
    expect(classifyUnitTest('scripts/engine-eval/eval.test.ts')).toBe('offline-pipelines');
    expect(classifyUnitTest('scripts/engine-eval/judge.test.ts')).toBe('offline-pipelines');
    expect(() => assertClassified(['scripts/newPipeline/new-test.test.ts'])).toThrow('Unclassified');
    expect(() => classifyUnitTest('scripts/not-a-test.ts')).toThrow('Not a test');
    expect(classifyUnitTest('tests/e2e/agent-run-live-score.test.ts')).toBe('editor-unit');
    expect(classifyUnitTest('tests/e2e/live-gemini-evidence-publication.test.ts')).toBe('editor-unit');
    const files = new Set(listFiles());
    for (const group of TEST_GROUPS.filter(group => group.kind === 'unit')) {
      for (const file of group.testFiles) expect(files.has(file), file).toBe(true);
    }
  });
  it('assigns each existing unit test once, preserving the full union', () => {
    const files = [...listFiles().filter(file => file.endsWith('.test.ts')), ...listFiles(undefined, 'src').filter(file => /\.test\.tsx?$/.test(file)), 'tests/e2e/agent-run-live-score.test.ts', 'tests/e2e/live-gemini-evidence-publication.test.ts'];
    const groups = TEST_GROUPS.filter(group => group.kind === 'unit').map(group => group.id);
    const partitions = groups.map(id => files.filter(file => classifyUnitTest(file) === id));
    expect(new Set(partitions.flat()).size).toBe(files.length);
    expect(partitions.flat().length).toBe(files.length);
    expect(excludedUnitTests(groups, listFiles())).toEqual([]);
    expect(excludedUnitTests(['editor-unit'], listFiles())).toContain('scripts/generalImageWorker/provider.test.ts');
    expect(excludedUnitTests(['offline-pipelines'], ['src/ui/App.test.tsx'])).toContain('src/ui/App.test.tsx');
    expect(excludedUnitTests(['editor-unit'], listFiles())).not.toContain('scripts/check-docs.test.ts');
  });
  it('retains the Ask and engine browser inventory', () => {
    const files = listFiles(undefined, 'tests/e2e').filter(file => AGENT_SPEC_PATTERN.test(file));
    expect(files.some(file => /cp-/.test(file))).toBe(true);
    expect(listFiles(undefined, 'tests/e2e').some(file => /general-image/.test(file))).toBe(true);
    expect(AGENT_SPEC_PATTERN.test('cp-composer-options.agent-run.browser.spec.ts')).toBe(true);
    for (const name of ['reviewed-procedure-v2', 'reviewed-procedure-v3', 'agent-run-evidence-ladder']) {
      expect(AGENT_SPEC_PATTERN.test(`${name}.browser.spec.ts`)).toBe(false);
    }
    expect(TEST_GROUPS.find(group => group.id === 'ask-engine')?.projects).toEqual(['chromium-agent-run']);
  });
  it('uses one unit invocation and the exact selected browser projects', () => {
    const runnable = TEST_GROUPS.filter(group => group.kind === 'unit' || group.command).map(group => group.id);
    const full = testSteps(runnable);
    expect(full).toHaveLength(3);
    expect(full.flatMap(step => step.name.split('+')).sort()).toEqual(runnable.sort());
    expect(full[0].env.GATE_UNIT_GROUPS).toBe('editor-unit,engine-worker,offline-pipelines');
    expect(full[1].args).toEqual(['run', 'test:e2e', '--', '--project=chromium-desktop', '--project=chromium-narrow', '--project=chromium-hosted']);
    expect(full[2].args).toContain('--project=chromium-agent-run');
    expect(full[2].args).not.toContain('--project=chromium-agent-run-legacy');
    const scoped = testSteps(['editor-unit', 'ask-engine']);
    expect(scoped).toHaveLength(2);
    expect(scoped[1].args).not.toContain('--project=chromium-agent-run-legacy');
  });
});

it('reads transitive local imports and retains deleted dependencies', () => {
  const root = temporaryRoot();
  mkdirSync(resolve(root, 'src'), { recursive: true });
  writeFileSync(resolve(root, 'src/a.ts'), "import './b'; import './deleted';");
  writeFileSync(resolve(root, 'src/b.ts'), "export { x } from '@/c';");
  writeFileSync(resolve(root, 'src/c.ts'), 'export const x = 1;');
  const dependencies = importedFiles(['src/a.ts'], root);
  expect(dependencies.has('src/c.ts')).toBe(true);
  expect(dependencies.has('src/deleted.ts')).toBe(true);
  expect(dependencies.has('src/unrelated.ts')).toBe(false);
});

it('collects branch, staged, unstaged, deleted and untracked changes against the merge base', () => {
  const root = temporaryRoot();
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  expect(changedFiles(root)).toBeNull();
  git('init', '-b', 'main');
  git('config', 'user.email', 'fixture@example.com'); git('config', 'user.name', 'Fixture');
  for (const file of ['staged', 'unstaged', 'deleted']) writeFileSync(resolve(root, file), 'base');
  git('add', '.'); git('commit', '-m', 'base'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  writeFileSync(resolve(root, 'branch'), 'branch'); git('add', 'branch'); git('commit', '-m', 'branch');
  writeFileSync(resolve(root, 'staged'), 'new'); git('add', 'staged');
  writeFileSync(resolve(root, 'unstaged'), 'new'); rmSync(resolve(root, 'deleted'));
  writeFileSync(resolve(root, 'untracked'), 'new');
  expect(changedFiles(root)).toEqual(['branch', 'deleted', 'staged', 'unstaged', 'untracked']);
  // A named base narrows the comparison to what changed since that commit; an unknown one is not trusted.
  git('add', '.'); git('commit', '-m', 'second');
  writeFileSync(resolve(root, 'later'), 'new');
  expect(changedFiles(root, 'HEAD')).toEqual(['later']);
  expect(changedFiles(root, 'no-such-ref')).toBeNull();
});

it('lists changes in a checkout with far more untracked files than one megabyte of names', () => {
  const root = temporaryRoot();
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  git('init', '-b', 'main');
  git('config', 'user.email', 'fixture@example.com'); git('config', 'user.name', 'Fixture');
  writeFileSync(resolve(root, 'base'), 'base');
  git('add', '.'); git('commit', '-m', 'base'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  const long = 'retained-evidence-'.repeat(11);
  for (let index = 0; index < 6_000; index++) writeFileSync(resolve(root, `${long}${index.toString()}`), '');
  expect(changedFiles(root)?.length).toBe(6_000);
});

it('detects competing processes without mistaking ancestor wrappers or prompt text for jobs', () => {
  const table = [
    '10 1 npm run gate', '11 10 node scripts/gate.mjs',
    '20 1 node /repo/node_modules/.bin/vitest run', '21 1 node /repo/node_modules/.bin/playwright test --config=p.ts',
    '22 1 node /repo/scripts/gate.mjs', '32 1 /opt/homebrew/bin/codex exec please run /opt/homebrew/bin/node /repo/scripts/gate.mjs', '23 1 codex exec please run playwright test',
    '30 1 node /Users/person/Photo Editor/node_modules/.bin/playwright test',
    '31 1 node /Users/person/Photo Editor/scripts/gate.mjs',
    '27 1 node (vitest)', '28 1 npm exec vitest run', '29 1 npm exec playwright test',
    '24 1 node /repo/node_modules/.bin/vite', '26 1 node /repo/codex exec prompt playwright test --workers=3', '25 1 node /repo/vitest.mjs run',
  ].join('\n');
  expect(competingJobs(table, 11).map(row => row.pid)).toEqual([20, 21, 22, 30, 31, 27, 28, 29, 25]);
  expect(competingJobs('11 1 node scripts/gate.mjs\n23 1 codex exec vitest run', 11)).toEqual([]);
});


it('uses the qualified browser default and rejects unqualified capacities', () => {
  expect(browserWorkers(3, {})).toBe(3);
  expect(browserWorkers(3, { E2E_WORKERS: '2' })).toBe(2);
  expect(browserWorkers(4, { E2E_WORKERS: '4' })).toBe(4);
  for (const count of ['0', '5', '6', 'no', '1.5']) {
    expect(() => browserWorkers(3, { E2E_WORKERS: count })).toThrow();
  }
});


function gateCli(args: string[], psBody = 'exit 0', npmBody = 'echo unit-groups=$GATE_UNIT_GROUPS', discoveryBody?: string, options: { reports?: boolean; env?: Record<string, string> } = {}) {
  const root = temporaryRoot();
  for (const folder of ['scripts', 'src', 'tests/runner', 'tests/e2e']) mkdirSync(resolve(root, folder), { recursive: true });
  for (const file of ['scripts/gate.mjs', 'scripts/gate-unit-shards.mjs', 'package.json', 'tests/runner/dependency-qualification.json']) copyFileSync(resolve(file), resolve(root, file));
  for (const [file] of UNIT_GUARDS) {
    mkdirSync(resolve(root, file, '..'), { recursive: true });
    writeFileSync(resolve(root, file), '');
  }
  const reportWriter = resolve(root, 'report.cjs');
  writeFileSync(reportWriter, `const fs = require('node:fs'); const path = require('node:path');
    const output = process.argv.find(arg => arg.startsWith('--outputFile='))?.slice('--outputFile='.length);
    if (output) fs.writeFileSync(output, JSON.stringify({ success: true, testResults: JSON.parse(process.env.GATE_UNIT_FILES).map(file => ({ name: path.resolve(${JSON.stringify(root)}, file), startTime: 0, endTime: 1, status: 'passed', assertionResults: [] })) }));`);
  const unitBody = `${options.reports === false ? '' : `'${process.execPath}' '${reportWriter}' "$@"\n`}${npmBody}`;
  const inventory = JSON.stringify(UNIT_GUARDS.map(([file]) => ({ file: resolve(root, file) })));
  const npxBody = `if [ "$1" = vitest ]; then ${discoveryBody ?? `printf '%s\\n' '${inventory}'`}; else ${unitBody}; fi`;
  for (const [name, body] of Object.entries({ ps: psBody, npm: unitBody, npx: npxBody })) {
    const file = resolve(root, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  }
  return spawnSync(process.execPath, [resolve(root, 'scripts/gate.mjs'), ...args], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, ...options.env, PATH: `${root}:${process.env.PATH}` },
  });
}

it('warns once for competing jobs and retains explicit strict admission', () => {
  const busy = 'echo "999999 1 node /other/node_modules/.bin/vitest run"';
  for (const flag of [[], ['--allow-concurrent']]) {
    const allowed = gateCli(['--only', 'editor-unit', ...flag], busy);
    expect(allowed.status).toBe(0);
    expect(allowed.stderr.split('\n').filter(line => line.startsWith('Warning'))).toHaveLength(1);
    expect(allowed.stderr).toContain('Warning: 1 competing gate/test job(s)');
    expect(allowed.stdout).toContain('GATE_RESULT=GREEN scope=only:editor-unit');
    expect(allowed.stdout).toContain('unit-groups=editor-unit');
    expect(allowed.stdout).toContain('RAN editor-unit');
  }
  const refused = gateCli(['--check-jobs'], busy);
  expect(refused.status).toBe(1);
  expect(refused.stderr).toContain('Another gate/test job is active');
  expect(refused.stdout).not.toContain('=== unit:');
  expect(gateCli(['--check-jobs', '--allow-concurrent'], busy).status).toBe(1);
  const quiet = gateCli(['--check-jobs']);
  expect(quiet.status).toBe(0);
  expect(quiet.stdout).toContain('No competing gate/test jobs.');
  expect(quiet.stdout).not.toContain('SELECT');
});

it('runs real-catalogue parity once after the landing batch and requires its report', () => {
  const catalogue = 'src/lib/automation/generalImage/methodLocalMarginText.catalogue.test.ts';
  const npmBody = 'printf "files=%s\\n" "$GATE_UNIT_FILES"';
  const completed = gateCli(['--full'], 'exit 0', npmBody);
  expect(completed.status, completed.stdout).toBe(0);
  const catalogueStart = `=== unit:real-catalogue: npm run test -- --no-file-parallelism ${catalogue}`;
  expect(completed.stdout).toContain(catalogueStart);
  expect(completed.stdout).toContain('=== chunk-evaluation exit=0');
  expect(completed.stdout.indexOf(catalogueStart)).toBeGreaterThan(completed.stdout.indexOf('=== chunk-evaluation exit=0'));
  const invocationFiles = completed.stdout.split('\n').filter(line => line.startsWith('files=') && line.includes(catalogue));
  expect(invocationFiles).toEqual([`files=${JSON.stringify([catalogue])}`]);
  expect(completed.stdout).toContain('unit=all(');

  const withoutCatalogueReport = 'if [ "$2" = test ]; then for arg do case "$arg" in --outputFile=*) rm "${arg#--outputFile=}" ;; esac; done; fi';
  const missing = gateCli(['--only', 'editor-unit'], 'exit 0', withoutCatalogueReport);
  expect(missing.status).toBe(1);
  expect(missing.stdout.match(/^=== unit:real-catalogue: /gm)).toHaveLength(1);
  expect(missing.stdout).toContain('FAIL editor-unit: unit:real-catalogue:');
  expect(missing.stdout).toContain('unit=unproven');
});

it('warns on unreadable process state unless strict admission is requested and supports fail-fast', () => {
  const unknown = gateCli(['--only', 'editor-unit'], 'exit 1');
  expect(unknown.status).toBe(0);
  expect(unknown.stderr).toContain('Warning: cannot inspect active jobs');
  expect(gateCli(['--check-jobs'], 'exit 1').status).toBe(1);
  const failed = gateCli(['--full', '--fail-fast'], 'exit 0', 'exit 2');
  expect(failed.status).toBe(1);
  expect(failed.stdout).toContain('GATE_RESULT=RED:pins scope=full');
  expect(failed.stdout).toContain('NOT RUN editor-unit');
  expect(failed.stdout).not.toContain('=== default-browser+hosted-browser:');
  expect(failed.stdout.trim().split('\n').at(-1)).toBe('scope=full unit=not-run browser=retired');
});

it.each([[], ['--full']].map(flags => ({ flags })))('omits retired groups from the plan without launching children ($flags)', ({ flags }) => {
  const plan = gateCli([...flags, '--plan']);
  expect(plan.status).toBe(0);
  expect(plan.stdout).toContain('SELECT offline-pipelines:');
  expect(plan.stdout).not.toMatch(/(?:default-browser|hosted-browser|ask-engine|ui-census|unit-groups=)/);
  expect(gateCli(['--unknown']).status).toBe(1);
});

it('defaults blank unit selectors to the full corpus and rejects unknown or empty members', () => {
  const all = TEST_GROUPS.filter(group => group.kind === 'unit').map(group => group.id);
  for (const value of [undefined, '', '   ']) expect(unitGroups(value)).toEqual(all);
  expect(unitGroups('engine-worker, engine-worker')).toEqual(['engine-worker']);
  for (const value of ['unknown', 'ask-engine', 'editor-unit,', ',']) expect(() => unitGroups(value)).toThrow();
});

it.each(['', 'editor-unit', 'engine-worker', 'offline-pipelines'])('the actual parallel config preserves the selected file union for %j', value => {
  const discover = () => execFileSync(process.execPath, [
    'node_modules/vitest/vitest.mjs', 'list', '--config', 'vitest.parallel.config.ts',
    '--file-parallelism', '--filesOnly', '--json',
  ], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 2 * 1024 * 1024, env: { ...process.env, GATE_UNIT_GROUPS: value } });
  // Unsupported platforms retain the runner's refusal instead of widening its admission.
  if (!qualification.candidatePlatforms.includes(process.platform)
    || !qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]))) {
    expect(discover).toThrow('requires a qualified runtime');
    return;
  }
  const discovered = (JSON.parse(discover()) as { file: string }[]).map(row => row.file.replace(`${process.cwd()}/`, '')).sort();
  const expected = [...listFiles(), ...listFiles(undefined, 'src'), 'tests/e2e/agent-run-live-score.test.ts', 'tests/e2e/live-gemini-evidence-publication.test.ts']
    .filter(file => /\.test\.tsx?$/.test(file) && unitGroups(value).includes(classifyUnitTest(file))).sort();
  expect(discovered).toEqual(expected);
});


describe('complete failure reporting', () => {
  const steps = ['first', 'build', 'last', 'bundle'].map(name => ({ name, command: 'fixture', args: [], env: {}, needsBuild: name === 'bundle' }));
  it('collects every independent failure and skips only build consumers', async () => {
    const result = await runSteps(steps, false, async step => ({ code: step.name === 'last' ? 0 : 1, output: `Error: ${step.name}` }));
    expect(result.results.map(row => row.name)).toEqual(['first', 'build', 'last']);
    expect(result.skipped).toEqual(['bundle']);
    expect(result.results.filter(row => row.code).map(row => row.reasons)).toEqual([['Error: first'], ['Error: build']]);
  });
  it('runs build consumers after a passing build and retains fail-fast on request', async () => {
    expect((await runSteps(steps, false, async () => ({ code: 0, output: '' }))).results).toHaveLength(4);
    expect((await runSteps(steps, true, async () => ({ code: 1, output: '' }))).results).toHaveLength(1);
    expect(parseOptions([]).failFast).toBe(false);
    expect(parseOptions(['--fail-fast']).failFast).toBe(true);
  });
  it('extracts failure identities and keeps an exit-code fallback', () => {
    expect(failureReasons('ok\nFAIL src/file.test.ts > example\nError: reason', 1)).toEqual(['FAIL src/file.test.ts > example', 'Error: reason']);
    expect(failureReasons('', 2)).toEqual(['exit 2']);
    expect(failureReasons('ordinary output', 2)).toEqual(['exit 2: ordinary output']);
    const timing = ['real 1.33', 'user 1.30', 'sys 0.03', '363593728 maximum resident set size',
      '0 average shared memory size', '0 average unshared data size', '0 average unshared stack size',
      '34266 page reclaims', '203 page faults', '0 swaps', '0 block input operations',
      '0 block output operations', '126 messages sent', '173 messages received', '403 signals received',
      '286 voluntary context switches', '12273 involuntary context switches',
      '1791129368 instructions retired', '1039955904 cycles elapsed', '52108392 peak memory footprint'].join('\n');
    const violation = '- On-demand Agent Run JavaScript is 376.30 kB gzip, over the 375.00 kB budget.';
    const policies = ['Budgets: entry and boot limits.', 'Boot-set shape guard: imports remain deferred.',
      'WASM budgets: exact artifacts.', 'Install precache: optional roots remain excluded.'].join('\n');
    for (const heading of ['Bundle-size budget exceeded:', 'Artifact validation failed:']) {
      expect(failureReasons(`${heading}\n${violation}\n\n${policies}\n${timing}`, 1)).toEqual([heading, violation]);
    }
    expect(failureReasons(`ordinary output\n${timing}`, 2)).toEqual(['exit 2: ordinary output']);
    expect(failureReasons(`ordinary output\n${timing}\nactual tool failure`, 2))
      .toEqual(['exit 2: ordinary output — actual tool failure']);
    expect(failureReasons('ordinary output\nreal 1.33\nuser 1.30\nsys 0.03\nlate diagnostic', 2))
      .toEqual(['exit 2: ordinary output — late diagnostic']);
    expect(failureReasons('check-ui-contract: 1 violation(s)\n\nsrc/engine/gl/program.ts:10\nrule: title-case\ninvalid program name', 1)).toContain('src/engine/gl/program.ts:10: rule: title-case — invalid program name');
    expect(staticSteps().map(step => step.name)).toContain('build');
    expect(staticSteps().map(step => step.name)).not.toContain('verify');
  });
});


describe('related unit planning', () => {
  const all = [...UNIT_GUARDS.map(([file]) => file), 'src/selected.test.ts', 'src/unrelated.test.ts'];
  it('always adds guards, deduplicates and omits unrelated tests', () => {
    const files = selectUnitFiles(['src/selected.test.ts', all[0]], all);
    expect(files).toContain('src/selected.test.ts');
    expect(files).not.toContain('src/unrelated.test.ts');
    for (const [guard, reason] of UNIT_GUARDS) { expect(files).toContain(guard); expect(reason.length).toBeGreaterThan(10); }
    expect(new Set(files).size).toBe(files.length);
    expect(selectUnitFiles([], all)).toHaveLength(UNIT_GUARDS.length);
    expect(() => selectUnitFiles([], all.slice(1))).toThrow('Missing required unit guard');
  });
  it('falls back for full, infrastructure, unknown and broad changes but keeps bounded source edits related', () => {
    expect(unitFallback({}, ['src/ordinary.ts'])).toBeNull();
    expect(unitFallback({}, Array.from({ length: MAX_CHANGED_FILES }, (_, i) => `src/${i}.ts`))).toBeNull();
    expect(unitFallback({}, Array.from({ length: MAX_CHANGED_FILES + 1 }, (_, i) => `src/${i}.ts`))).toContain('exceed');
    expect(unitFallback({ full: true }, [])).toBe('--full requested');
    expect(unitFallback({}, null)).toContain('unavailable');
    expect(unitFallback({}, ['vitest.config.ts'])).toContain('infrastructure');
    expect(unitFallback({}, ['public/_headers'])).toBe('public assets or browser policy changed');
    expect(unitFallback({}, ['src/assets/reference.png'])).toBe('non-module source assets changed');
  });
  it('states the actual unit and completed browser proof without claiming skipped checks', () => {
    expect(scopeLine('scoped', {related: true, selected: 214, total: 2140}, ['default-browser', 'ask-engine', 'ui-census', 'bundle-budget'], true))
      .toBe('scope=scoped unit=related(214/2140 files)+guards browser=default,ask census bundle');
    expect(scopeLine('scoped', {related: true, selected: 2, total: 10, proven: false}, [], true)).toBe('scope=scoped unit=unproven browser=none');
    expect(scopeLine('full', {related: false, selected: 2140, total: 2140}, [], false)).toBe('scope=full unit=all(2140/2140 files) browser=retired');
  });
});


it('uses exact unit paths without accidentally including similarly prefixed files', () => {
  process.env.GATE_UNIT_FILES = JSON.stringify(['src/a.test.ts']);
  expect(excludedUnitTests(['editor-unit'], ['src/a.test.ts', 'src/a.test.tsx', 'src/other.test.ts']))
    .toEqual(['src/a.test.tsx', 'src/other.test.ts']);
  delete process.env.GATE_UNIT_FILES;
  expect(excludedUnitTests(['editor-unit'], ['src/a.test.ts', 'src/a.test.tsx'])).toEqual([]);
});


it('pins mandatory safety families independently of the production table', () => {
  expect(UNIT_GUARDS.map(([file]) => file)).toEqual(expect.arrayContaining([
    'scripts/gate.test.ts', 'scripts/gate-unit-shards.test.ts', 'scripts/refresh-pins.test.ts', 'scripts/check-bundle-budget.test.ts',
    'scripts/check-bundle-budget.startupResidency.test.ts', 'scripts/chunk-policy.test.ts',
    'scripts/check-chunk-evaluation.test.ts',
    'scripts/vite.config.chunk-policy.test.ts', 'scripts/check-ui-contract.test.ts',
    'scripts/check-comment-conventions.test.ts', 'scripts/check-docs.test.ts',
    'scripts/check-docs-indexes.test.ts', 'scripts/check-section-maps.test.ts',
    'scripts/check-agent-parity.test.ts', 'scripts/check-automation-artifacts.test.ts',
    'scripts/check-hosted-readiness.test.ts', 'src/lib/security/cspPolicy.test.ts',
    'src/theme/tokens.contrast.test.ts',
    'scripts/inspect-client-privacy-dist.test.ts', 'src/lib/automation/agent/agentProviderTurn.test.ts',
    'src/lib/automation/provider/agentBrowserProviderTurn.test.ts',
    'src/engine/shaders/ops/composite.parity.browser.test.ts',
    'scripts/featureProjects/workingSet/entry.process.test.ts',
  ]));
});

it('the actual parallel config preserves exact file selection across source and process projects', () => {
  const exact = ['scripts/check-docs.test.ts', 'src/engine/blendModes.test.ts'];
  const discover = () => execFileSync(process.execPath, [
    'node_modules/vitest/vitest.mjs', 'list', '--config', 'vitest.parallel.config.ts',
    '--file-parallelism', '--filesOnly', '--json',
  ], { encoding: 'utf8', env: { ...process.env, GATE_UNIT_FILES: JSON.stringify(exact) } });
  if (!qualification.candidatePlatforms.includes(process.platform)
    || !qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]))) {
    expect(discover).toThrow('requires a qualified runtime');
    return;
  }
  expect((JSON.parse(discover()) as {file: string}[]).map(row => row.file.replace(`${process.cwd()}/`, '')).sort()).toEqual(exact.sort());
});


it('continues after discovery failure and honors fail-fast for that failure', () => {
  const continued = gateCli(['--full', '--browser'], 'exit 0', 'echo checked', 'exit 3');
  expect(continued.status).toBe(1);
  expect(continued.stdout).toContain('=== typecheck:');
  expect(continued.stdout).toContain('=== default-browser+hosted-browser:');
  expect(continued.stdout).toContain('GATE_RESULT=RED:unit-discovery');
  const stopped = gateCli(['--full', '--fail-fast'], 'exit 0', 'echo checked', 'exit 3');
  expect(stopped.status).toBe(1);
  expect(stopped.stdout).not.toContain('=== typecheck:');
  expect(stopped.stdout).toContain('unit=unproven');
});

it('reports multiple CLI failures in one run and does not claim unit proof', () => {
  const failed = gateCli(['--full', '--browser'], 'exit 0', 'echo Error: fixture; exit 2');
  expect(failed.status).toBe(1);
  expect(failed.stdout).toContain('=== default-browser+hosted-browser:');
  expect(failed.stdout).toContain('=== ask-engine:');
  expect(failed.stdout).toContain('SKIP bundle-budget: build failed');
  expect(failed.stdout).toContain('FAIL typecheck: Error: fixture');
  expect(failed.stdout).toContain('FAIL default-browser+hosted-browser: Error: fixture');
  expect(failed.stdout).toContain('unit=unproven browser=none');
});


it('does not turn an empty change set into full dependency discovery', () => {
  expect(selectUnitFiles([], UNIT_GUARDS.map(([file]) => file))).toHaveLength(UNIT_GUARDS.length);
});


it('uses the installed Vitest changed-file CLI through the qualified config', () => {
  if (!qualification.candidatePlatforms.includes(process.platform)
    || !qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]))) return;
  const selectedFile = 'src/engine/blendModes.test.ts';
  const output = execFileSync(process.execPath, [
    'node_modules/vitest/vitest.mjs', 'list', '--config', 'vitest.parallel.config.ts',
    '--file-parallelism', '--filesOnly', '--json', '--changed', 'HEAD',
  ], { encoding: 'utf8', env: { ...process.env, GATE_UNIT_GROUPS: 'editor-unit', GATE_UNIT_FILES: JSON.stringify([selectedFile]) } });
  const files = (JSON.parse(output) as { file: string }[]).map(row => row.file.replace(`${process.cwd()}/`, ''));
  expect(files.every(file => file === selectedFile && classifyUnitTest(file) === 'editor-unit')).toBe(true);
});


it('uses the complete corpus at ninety percent but retains selection below it', () => {
  expect(relatedCoversCorpus(90, 100)).toBe(true);
  expect(relatedCoversCorpus(100, 100)).toBe(true);
  expect(relatedCoversCorpus(89, 100)).toBe(false);
});


it('overlaps only an explicit adjacent pair and keeps fail-fast serial', async () => {
  const steps = ['unit', 'ask', 'census', 'bundle'].map(name => ({name, command: 'fixture', args: [], env: {}, overlapGroup: ['ask', 'census'].includes(name) ? 'ask-census' : undefined}));
  let active = 0, maximum = 0;
  const execute = async () => {
    active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setImmediate(resolve));
    active--; return {code: 0, output: ''};
  };
  expect((await runSteps(steps, false, execute)).results.map(result => result.name)).toEqual(['unit', 'ask', 'census', 'bundle']);
  expect(maximum).toBe(2);
  maximum = 0;
  await runSteps(steps, true, execute);
  expect(maximum).toBe(1);
});

it('does not count retained evidence files as a large change', () => {
  const evidence = Array.from({ length: 5_000 }, (_, index) => `.artifacts/retained/run/${index}.json`);
  expect(unitFallback({ full: false }, [...evidence, 'src/ui/layout/StatusBar.tsx'])).toBeNull();
  expect(unitFallback({ full: false }, Array.from({ length: 1_201 }, (_, index) => `src/lib/a${index}.ts`))).toContain('exceed');
});

it('does not treat a browser helper as unit-test infrastructure', () => {
  expect(isInfrastructure('tests/e2e/helpers.ts')).toBe(false);
  expect(isInfrastructure('tests/runner/isolated-projects.ts')).toBe(true);
});

it('reruns an overlapped step alone before counting it red, and keeps a repeated failure red', async () => {
  const pair = [
    { name: 'a', command: 'x', args: [], env: {}, overlapGroup: 'g' },
    { name: 'b', command: 'x', args: [], env: {}, overlapGroup: 'g' },
  ];
  const calls: string[] = [];
  const flaky = await runSteps(pair as never, false, async step => { calls.push(step.name); return { code: step.name === 'b' && calls.filter(name => name === 'b').length === 1 ? 1 : 0, output: '' }; });
  expect(flaky.results.map(result => result.code)).toEqual([0, 0]);
  expect(calls).toEqual(['a', 'b', 'b']);
  const real = await runSteps(pair as never, false, async step => ({ code: step.name === 'b' ? 1 : 0, output: '' }));
  expect(real.results.map(result => result.code)).toEqual([0, 1]);
});


it('refuses empty discovery and missing successful unit reports without claiming proof', () => {
  const empty = gateCli(['--full'], 'exit 0', 'echo checked', "printf '[]'");
  expect(empty.status).toBe(1);
  expect(empty.stdout).toContain('GATE_RESULT=RED:unit-discovery');
  const missing = gateCli(['--only', 'editor-unit'], 'exit 0', 'echo checked', undefined, { reports: false });
  expect(missing.status).toBe(1);
  expect(missing.stdout).toContain('unit=unproven');
  expect(missing.stdout).not.toContain('GATE_RESULT=GREEN');
});

it('refuses inherited pin writers and shared Vite debug dumps before launching work', () => {
  for (const key of ['UPDATE_MENU_TREE_PIN', 'UPDATE_RECIPE_SURFACE_PIN', 'UPDATE_EDITOR_COMMAND_PIN', 'UPDATE_EDITOR_STORE_SURFACE', 'VITE_NODE_DEBUG_DUMP']) {
    const result = gateCli(['--only', 'editor-unit'], 'exit 0', 'echo checked', undefined, { env: { [key]: '1' } });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('read-only unit execution');
    expect(result.stdout).not.toContain('=== unit:');
  }
});

it('overlaps independent lanes while retaining serial order and completed dependencies', async () => {
  const events: string[] = [];
  let releaseUnit!: () => void;
  const heldUnit = new Promise<void>(resolve => { releaseUnit = resolve; });
  const steps = [
    { name: 'static-first', serialGroup: 'static' }, { name: 'build', serialGroup: 'static' },
    { name: 'unit' }, { name: 'default-browser', after: ['build'] },
    { name: 'bundle', after: ['build'], needsBuild: true, serialGroup: 'artifacts' },
    { name: 'chunk', after: ['build'], needsBuild: true, serialGroup: 'artifacts' },
    { name: 'ask', after: ['default-browser', 'unit'] },
  ].map(step => ({ ...step, command: 'fixture', args: [], env: {}, overlapGroup: 'landing' }));
  const result = await runSteps(steps, false, async step => {
    events.push(`start:${step.name}`);
    if (step.name === 'unit') await heldUnit;
    if (step.name === 'default-browser') releaseUnit();
    await new Promise(resolve => setImmediate(resolve));
    events.push(`end:${step.name}`);
    return { code: 0, output: '' };
  });
  expect(result.results.map(row => row.name)).toEqual(steps.map(step => step.name));
  expect(events.indexOf('start:unit')).toBeLessThan(events.indexOf('end:static-first'));
  for (const [before, after] of [['end:static-first', 'start:build'], ['end:build', 'start:default-browser'], ['end:build', 'start:bundle'], ['end:bundle', 'start:chunk'], ['end:unit', 'start:ask'], ['end:default-browser', 'start:ask']]) {
    expect(events.indexOf(before)).toBeLessThan(events.indexOf(after));
  }
});

it('waits for every peer and dependent before retrying a failed overlapped step alone', async () => {
  let active = 0;
  const attempts = new Map<string, number>();
  const steps = [{ name: 'failure' }, { name: 'peer' }, { name: 'dependent', after: ['peer'] }]
    .map(step => ({ ...step, command: 'fixture', args: [], env: {}, overlapGroup: 'g' }));
  const result = await runSteps(steps, false, async step => {
    const attempt = (attempts.get(step.name) ?? 0) + 1; attempts.set(step.name, attempt);
    if (attempt > 1) expect(active).toBe(0);
    active++;
    await new Promise(resolve => setImmediate(resolve)); active--;
    return { code: step.name === 'failure' ? 1 : 0, output: 'Error: retained failure' };
  });
  expect(result.results.find(row => row.name === 'failure')?.code).toBe(1);
  expect(attempts.get('failure')).toBe(2);
  expect(attempts.get('dependent')).toBe(1);
});

it('releases skipped build consumers only after an isolated build recovery', async () => {
  let builds = 0;
  const calls: string[] = [];
  const steps = [{ name: 'build' }, { name: 'browser' }, { name: 'bundle', after: ['build'], needsBuild: true }]
    .map(step => ({ ...step, command: 'fixture', args: [], env: {}, overlapGroup: 'g' }));
  const result = await runSteps(steps, false, async step => {
    calls.push(step.name);
    return { code: step.name === 'build' && ++builds === 1 ? 1 : 0, output: '' };
  });
  expect(calls).toEqual(['build', 'browser', 'build', 'bundle']);
  expect(result.skipped).toEqual([]);
  expect(result.results.every(row => row.code === 0)).toBe(true);
});

it('collects thrown execution errors and rejects ambiguous or forward dependencies before work starts', async () => {
  const steps = ['a', 'b'].map(name => ({ name, command: 'fixture', args: [], env: {}, overlapGroup: 'g' }));
  const result = await runSteps(steps, false, async step => { if (step.name === 'a') throw new Error('spawn failed'); return { code: 0, output: '' }; });
  expect(result.results.map(row => row.code)).toEqual([1, 0]);
  expect(result.results[0].reasons).toEqual(['Error: spawn failed']);
  let calls = 0;
  const execute = async () => { calls++; return { code: 0, output: '' }; };
  await expect(runSteps([steps[0], steps[0]], false, execute)).rejects.toThrow('Duplicate');
  await expect(runSteps([{ ...steps[0], after: ['b'] }, steps[1]], false, execute)).rejects.toThrow('precede');
  expect(calls).toBe(0);
});

it('releases the single production build after typecheck while source checks retain their order', () => {
  const parallel = staticSteps({ full: true, parallel: true });
  expect(parallel.find(step => step.name === 'build')).toMatchObject({ after: ['typecheck'] });
  expect(parallel.find(step => step.name === 'build')?.serialGroup).toBeUndefined();
  expect(parallel.filter(step => step.name !== 'build').every(step => step.serialGroup === 'static')).toBe(true);
  expect(staticSteps({ full: true }).every(step => step.serialGroup === 'static')).toBe(true);
  expect(parallel.map(step => step.name)).toEqual(staticSteps({ full: true }).map(step => step.name));
});

it('runs browser commands and the desktop census only with explicit opt-in', () => {
  for (const flags of [[], ['--full']]) {
    const retired = gateCli(flags);
    expect(retired.status, retired.stdout).toBe(0);
    expect(retired.stdout).not.toMatch(/npm run (?:test:e2e|ui:census)/);
    expect(retired.stdout.trim().split('\n').at(-1)).toMatch(/browser=retired bundle$/);
    expect(retired.stdout).toContain('=== hosted:check exit=0');
  }
  const landing = gateCli(['--browser']);
  expect(landing.status, landing.stdout).toBe(0);
  expect(landing.stdout).toContain('npm run test:e2e -- --project=chromium-desktop');
  expect(landing.stdout).toContain('npm run test:e2e:agent-run -- --project=chromium-agent-run');
  expect(landing.stdout).toContain('ui:census -- --port 10900 --desktop-only');
  expect(landing.stdout.trim().split('\n').at(-1)).toMatch(/browser=default,hosted,ask census bundle$/);
  const full = gateCli(['--full', '--browser']);
  expect(full.stdout).toContain('ui:census -- --port 10900 ===');
  expect(full.stdout).not.toContain('--desktop-only');
});

it.each([
  ['default-browser', 'test:e2e -- --project=chromium-desktop --project=chromium-narrow'],
  ['hosted-browser', 'test:e2e -- --project=chromium-hosted'],
  ['ask-engine', 'test:e2e:agent-run -- --project=chromium-agent-run'],
  ['ui-census', 'ui:census -- --port 10900'],
])('runs only %s when selected for diagnosis', (group, command) => {
  const diagnostic = gateCli(['--only', group]);
  expect(diagnostic.status, diagnostic.stdout).toBe(0);
  expect(diagnostic.stdout.match(/^RAN .*$/gm)).toEqual([`RAN ${group}`]);
  expect(diagnostic.stdout).toContain(`=== ${group}: npm run ${command} ===`);
  expect(diagnostic.stdout).not.toContain('=== hosted:check:');
  expect(diagnostic.stdout.trim().split('\n').at(-1)).toContain('browser=retired');
});

it('defers documentation completeness while retaining truth checks in the landing command', () => {
  expect(staticSteps({ full: false }).find(step => step.name === 'docs:check')?.args).toEqual(['run', 'docs:check', '--', '--landing']);
  expect(staticSteps({ full: true }).find(step => step.name === 'docs:check')?.args).toEqual(['run', 'docs:check']);
  expect(staticSteps({ full: false }).find(step => step.name === 'docs:check')?.env).toEqual({ GATE_SCOPE: 'scoped' });
  expect(staticSteps({ full: true }).find(step => step.name === 'docs:check')?.env).toEqual({ GATE_SCOPE: 'full' });
});


describe('hosted gate scope', () => {
  it.each(['src/ui/hosted/HostedAccessGate.tsx', 'src/lib/hosted/api.test.ts', 'supabase/migrations/new.sql', 'tests/e2e/hosted-access.spec.ts', 'scripts/check-hosted-readiness.test.ts', 'src/lib/automation/provider/hostedAgentTransport.ts', '.github/workflows/deploy.yml', '.github/workflows/ci.yml', '.github/workflows/nightly.yml'])(
    'includes hosted journeys with browser opt-in for %s', path => {
      expect(selected([path])).not.toContain('hosted-browser');
      expect(selected([path], { browser: true })).toContain('hosted-browser');
    },
  );
  it('skips hosted static and browser checks for unrelated edits but retains both in full proof', () => {
    const landing = selected(['src/ui/panels/ColorPanel.tsx'], { browser: true });
    expect(landing).not.toContain('hosted-browser');
    expect(testSteps(landing).flatMap(step => step.args)).not.toContain('--project=chromium-hosted');
    expect(staticSteps({ full: false }).map(step => step.name)).not.toContain('hosted:check');
    const hosted = selected(['src/lib/hosted/api.ts'], { browser: true });
    expect(testSteps(hosted).flatMap(step => step.args)).toContain('--project=chromium-hosted');
    expect(scopeLine('scoped', { related: false, selected: 0, total: 0 }, ['hosted-browser'], true)).toContain('browser=hosted');
    expect(staticSteps({ full: false, hosted: true }).map(step => step.name)).toContain('hosted:check');
    expect(staticSteps({ full: true }).map(step => step.name)).toContain('hosted:check');
    expect(testSteps(selected([], { full: true, browser: true })).flatMap(step => step.args)).toContain('--project=chromium-hosted');
  });
  it('includes imported contracts through the existing dependency scope', () => {
    expect(planGroups({ browser: true }, ['src/lib/shared.ts'], new Map([['hosted-browser', new Set(['src/lib/shared.ts'])]]))
      .find(group => group.id === 'hosted-browser')?.selected).toBe(true);
  });
});

describe('package.json as shared infrastructure', () => {
  const manifest = (scripts: Record<string, string>, extra: Record<string, unknown> = {}) => JSON.stringify({
    name: 'fixture', type: 'module', dependencies: { react: '1.0.0' }, devDependencies: { vitest: '3.0.0' }, ...extra,
    scripts: { gate: 'node scripts/gate.mjs', verify: 'npm run typecheck && npm run build', typecheck: 'tsc', build: 'vite build', 'test:parallel': 'vitest run', ...scripts },
  });
  const base = manifest({});
  it('ignores an alias that no gate, Vitest or Playwright command runs', () => {
    expect(manifestChange(base, manifest({ 'photos:resize': 'node scripts/resize.mjs' }), ['test:parallel'])).toBeNull();
    expect(manifestChange(base, manifest({ build: 'vite build', 'docs:serve': 'vite' }), [])).toBeNull();
  });
  it('counts a script the gate reaches directly, through verify, through a hook or through a test reference', () => {
    expect(manifestChange(base, manifest({ typecheck: 'tsc --noEmit' }), [])).toBe('package.json script typecheck changed');
    expect(manifestChange(base, manifest({ prebuild: 'node scripts/stamp.mjs' }), [])).toBe('package.json script prebuild changed');
    expect(manifestChange(base, manifest({ 'test:parallel': 'vitest run --bail' }), ['test:parallel'])).toContain('test:parallel');
    expect(manifestChange(base, manifest({ 'automation:check': 'node a.mjs' }), ['automation:check'])).toContain('automation:check');
    // A script reached through a file another reached script runs counts; a tool's own usage text does not.
    const sources: Record<string, string> = { 'scripts/pins.mjs': "spawnSync('npm', ['run', 'automation:check'])" };
    const withPins = manifest({ pins: 'node scripts/pins.mjs', 'automation:check': 'node a.mjs' });
    const pinsBase = manifest({ pins: 'node scripts/pins.mjs', 'automation:check': 'node b.mjs' });
    expect(manifestChange(pinsBase, withPins, ['pins'], file => sources[file] ?? '')).toBe('package.json script automation:check changed');
    expect(manifestChange(pinsBase, withPins, [], file => sources[file] ?? '')).toBeNull();
    expect(invokedScriptReferences().has('method')).toBe(false);
    // A script the base reached and the edit detached still changed what runs.
    expect(manifestChange(base, manifest({ verify: 'npm run build' }), [])).toBe('package.json script verify changed');
  });
  it.each([
    ['dependencies', { dependencies: { react: '2.0.0' } }], ['devDependencies', { devDependencies: { vitest: '3.1.0' } }],
    ['overrides', { overrides: { esbuild: '1.0.0' } }], ['engines', { engines: { node: '>=24' } }], ['type', { type: 'commonjs' }],
  ])('always counts %s', (key, extra) => {
    const changed = manifest({}, extra);
    expect(manifestChange(base, changed, [])).toBe(`package.json ${key} changed`);
    expect(unitFallback({}, ['package.json'], manifestChange(base, changed, []))).toBe(`shared test infrastructure changed: package.json ${key} changed`);
    expect(selected(['package.json'])).toEqual(unitIds);
  });
  it('fails open for unreadable manifests and an unknown comparison', () => {
    expect(manifestChange('{', base, [])).toContain('could not be compared');
    expect(manifestChange('[]', base, [])).toContain('could not be compared');
    expect(unitFallback({}, ['package.json'])).toContain('package.json');
    expect(unitFallback({}, ['package.json', 'package-lock.json'], null)).toContain('package-lock.json');
  });
  it('reads script references from the gate, configs, runners and tests in this repository', () => {
    const references = invokedScriptReferences();
    for (const name of ['test:parallel', 'test:e2e', 'test:e2e:agent-run', 'pins', 'ui:census', 'automation:artifacts:check']) expect(references.has(name), name).toBe(true);
    const real = readFileSync('package.json', 'utf8');
    const parsed = JSON.parse(real) as { scripts: Record<string, string> };
    expect(manifestChange(real, JSON.stringify({ ...parsed, scripts: { ...parsed.scripts, 'zz:people-only-alias': 'echo hi' } }), references)).toBeNull();
    expect(manifestChange(real, JSON.stringify({ ...parsed, scripts: { ...parsed.scripts, typecheck: 'tsc --noEmit --pretty' } }), references)).toBe('package.json script typecheck changed');
  });
  it('gives a scoped plan for an alias-only diff and all units for a dependency change against the merge base', () => {
    const root = temporaryRoot();
    const git = (...args: string[]) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    git('init', '-b', 'main');
    git('config', 'user.email', 'fixture@example.com'); git('config', 'user.name', 'Fixture');
    writeFileSync(resolve(root, 'package.json'), base);
    git('add', '.'); git('commit', '-m', 'base'); git('update-ref', 'refs/remotes/origin/main', 'HEAD');
    writeFileSync(resolve(root, 'package.json'), manifest({ 'photos:resize': 'node scripts/resize.mjs' }));
    const changed = changedFiles(root);
    expect(changed).toEqual(['package.json']);
    const alias = packageManifestChange(root);
    expect(alias).toBeNull();
    expect(unitFallback({}, changed, alias)).toBeNull();
    expect(planGroups({}, changed, new Map(), alias).filter(group => group.selected).map(group => group.id)).toEqual(['editor-unit']);
    writeFileSync(resolve(root, 'package.json'), manifest({}, { devDependencies: { vitest: '4.0.0' } }));
    const dependency = packageManifestChange(root);
    expect(dependency).toBe('package.json devDependencies changed');
    expect(planGroups({}, changed, new Map(), dependency).filter(group => group.selected).map(group => group.id)).toEqual(unitIds);
    expect(packageManifestChange(root, 'no-such-ref')).toContain('merge base unavailable');
  });
});

describe('narrow reruns after a failure', () => {
  const report = (root: string, rows: [string, string][]) => {
    const path = resolve(root, 'shard.json');
    writeFileSync(path, JSON.stringify({ success: false, testResults: rows.map(([file, status]) => ({ name: resolve(root, file), status, assertionResults: [] })) }));
    return path;
  };
  const unitStep = (root: string, files: string[], path: string) => ({
    name: 'unit:source-1', command: 'npm', args: ['run', 'test:parallel', '--', '--reporter=json', `--outputFile=${path}`],
    env: { GATE_UNIT_FILES: JSON.stringify(files) }, unitFiles: files, unitReport: path, overlapGroup: 'landing',
  });
  const playwright = [
    'Running 120 tests using 3 workers', '  ✘  4 [chromium-desktop] › tests/e2e/editor-canary.spec.ts:40:3 › crop (3.1s)',
    '  2 failed', '    [chromium-desktop] › tests/e2e/editor-canary.spec.ts:40:3 › crop ──',
    '  1) [chromium-desktop] › tests/e2e/editor-canary.spec.ts:40:3 › crop at 1440 ─────',
    '  2) [chromium-narrow] › tests/e2e/responsive-canary.spec.ts:12:1 › stacks the dock ─────',
    '  3) [chromium-desktop] › tests/e2e/editor-canary.spec.ts:40:3 › crop at 1280 ─────', '  117 passed (4.0m)',
  ].join('\n');
  const browserStep = { name: 'default-browser', command: 'npm', args: ['run', 'test:e2e', '--', '--project=chromium-desktop', '--project=chromium-narrow', '--project=chromium-hosted'], env: {}, overlapGroup: 'landing' };

  it('reruns only the unit files without a passing verdict', () => {
    const root = temporaryRoot();
    const files = ['src/a.test.ts', 'src/b.test.ts', 'src/c.test.ts', 'src/d.test.ts'];
    const path = report(root, [['src/a.test.ts', 'passed'], ['src/b.test.ts', 'failed'], ['src/c.test.ts', 'passed']]);
    const narrowed = narrowRetry(unitStep(root, files, path), '', root);
    expect(narrowed.unitFiles).toEqual(['src/b.test.ts', 'src/d.test.ts']);
    expect(JSON.parse(narrowed.env.GATE_UNIT_FILES)).toEqual(['src/b.test.ts', 'src/d.test.ts']);
    expect(narrowed.unitReport).toBe(resolve(root, 'shard.rerun.json'));
    expect(narrowed.args).toContain(`--outputFile=${resolve(root, 'shard.rerun.json')}`);
    expect(narrowed.args).not.toContain(`--outputFile=${path}`);
  });
  it('reruns a whole shard when its report is missing or names no failure', () => {
    const root = temporaryRoot();
    const files = ['src/a.test.ts', 'src/b.test.ts'];
    const missing = unitStep(root, files, resolve(root, 'absent.json'));
    expect(narrowRetry(missing, '', root)).toBe(missing);
    const clean = unitStep(root, files, report(root, [['src/a.test.ts', 'passed'], ['src/b.test.ts', 'passed']]));
    expect(narrowRetry(clean, '', root)).toBe(clean);
  });
  it('reruns only the failed browser tests and their projects', () => {
    expect(failedBrowserTests(playwright)).toEqual([['chromium-desktop', 'tests/e2e/editor-canary.spec.ts:40'], ['chromium-narrow', 'tests/e2e/responsive-canary.spec.ts:12']]);
    expect(narrowRetry(browserStep, playwright).args).toEqual(['run', 'test:e2e', '--', '--project=chromium-desktop', '--project=chromium-narrow',
      'tests/e2e/editor-canary.spec.ts:40', 'tests/e2e/responsive-canary.spec.ts:12']);
    const agent = { ...browserStep, name: 'ask-engine', args: ['run', 'test:e2e:agent-run', '--', '--project=chromium-agent-run'] };
    expect(narrowRetry(agent, '  1) [chromium-agent-run] › tests/e2e/ask.agent-run.browser.spec.ts:9:1 › keeps ─').args)
      .toEqual(['run', 'test:e2e:agent-run', '--', '--project=chromium-agent-run', 'tests/e2e/ask.agent-run.browser.spec.ts:9']);
  });
  it('reruns a whole browser suite when tests were interrupted, unrun or never listed', () => {
    for (const output of [`${playwright}\n  40 did not run`, `${playwright}\n  1 interrupted`, 'Error: globalSetup failed', '']) {
      expect(narrowRetry(browserStep, output)).toBe(browserStep);
    }
    const census = { name: 'ui-census', command: 'npm', args: ['run', 'ui:census'], env: {} };
    expect(narrowRetry(census, playwright)).toBe(census);
  });
  it('a failed group reruns only its failed ids and still reruns before counting red', async () => {
    const root = temporaryRoot();
    const files = ['src/a.test.ts', 'src/b.test.ts'];
    const path = report(root, [['src/a.test.ts', 'passed'], ['src/b.test.ts', 'failed']]);
    const steps = [unitStep(root, files, path), browserStep];
    const calls: { name: string; files?: string; args: string[] }[] = [];
    const result = await runSteps(steps, false, async step => {
      calls.push({ name: step.name, files: step.env.GATE_UNIT_FILES, args: step.args });
      const first = calls.filter(call => call.name === step.name).length === 1;
      return { code: first ? 1 : 0, output: step.name === 'default-browser' ? playwright : 'FAIL src/b.test.ts' };
    }, (step, output) => narrowRetry(step, output, root));
    expect(result.results.map(row => row.code)).toEqual([0, 0]);
    expect(calls.map(call => call.name)).toEqual(['unit:source-1', 'default-browser', 'unit:source-1', 'default-browser']);
    expect(JSON.parse(calls[2].files ?? '[]')).toEqual(['src/b.test.ts']);
    expect(calls[3].args).toEqual(['run', 'test:e2e', '--', '--project=chromium-desktop', '--project=chromium-narrow',
      'tests/e2e/editor-canary.spec.ts:40', 'tests/e2e/responsive-canary.spec.ts:12']);
    // A repeated failure stays red only after its own rerun.
    const repeated = await runSteps([browserStep, { ...browserStep, name: 'peer' }], false, async step => ({ code: step.name === 'peer' ? 0 : 1, output: playwright }));
    expect(repeated.results.map(row => row.code)).toEqual([1, 0]);
  });
});
