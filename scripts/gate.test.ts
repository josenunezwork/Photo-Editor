import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, readFileSync, copyFileSync, realpathSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import qualification from '../tests/runner/dependency-qualification.json';
import {
  unitGroups, TEST_GROUPS, assertClassified, changedFiles,
  classifyUnitTest, competingJobs, pinCheckArgs, bundleBudgetArgs, excludedUnitTests, importedFiles, isInfrastructure,
  listFiles, parseOptions, planGroups, needsHostedCheck, runSteps, failureReasons, unitFailureReasons, snapshotHintLines, staticSteps, UNIT_GUARDS, MAX_CHANGED_FILES, unitFallback, selectUnitFiles, scopeLine, relatedCoversCorpus,
  manifestChange, packageManifestChange, invokedScriptReferences, narrowRetry,
  retriesAfterFailure, artifactReason, desktopSteps, DESKTOP_INSTALL_HINT, agenticSteps, agenticReason, scriptGroupSelection, stopsOnRed, REAL_CATALOGUE_TESTS, realCatalogueTests, landerCapacity, unitTimeoutArgs, unitTimeoutEnv, layoutLines,
} from './gate.mjs';
import type { GateStep } from './gate.mjs';
import { relatedScriptTests } from './gate/relatedTests.mjs';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, readdirSync: vi.fn(fs.readdirSync) };
});

// A landing gate started with a named base or re-exec exports those vars; fixtures test defaults.
// The lander runs this file with GIMPSHOP_LANDER=1, GATE_SCOPE=scoped and GATE_PINS_ONLY=generated; no case may inherit
// those switches, so every child process starts from `gateFreeEnv()` and sets only what the case wants.
const GATE_CONTROL = /^(?:GATE_\w+|GIMPSHOP_LANDER|GIMPSHOP_BUILD_OUT_DIR|UPDATE_\w+_PIN|UPDATE_EDITOR_STORE_SURFACE|VITE_NODE_DEBUG_DUMP)$/;
function gateFreeEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !GATE_CONTROL.test(key))), ...extra };
}
const inheritedControl = Object.fromEntries(Object.entries(process.env).filter(([key]) => GATE_CONTROL.test(key)));
beforeEach(() => { for (const key of Object.keys(process.env)) if (GATE_CONTROL.test(key)) delete process.env[key]; });
afterAll(() => { Object.assign(process.env, inheritedControl); });

const selected = (paths: string[] | null, options = {}) => planGroups(options, paths).filter(group => group.selected).map(group => group.id);
const unitIds = TEST_GROUPS.map(group => group.id);
const temporary: string[] = [];
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });
function temporaryRoot() {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), 'gate-test-')));
  temporary.push(root);
  return root;
}

describe('gate scope', () => {
  it('runs editor units by default', () => {
    const changes = ['src/ui/panels/ColorPanel.tsx'];
    expect(selected(changes)).toEqual(['editor-unit']);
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
  it('fails open when the base cannot be read', () => {
    expect(selected(null)).toEqual(unitIds);
    expect(selected([])).toEqual(['editor-unit']);
    expect(selected(Array.from({ length: MAX_CHANGED_FILES + 1 }, (_, index) => `src/${index}.ts`))).toEqual(unitIds);
  });
  it.each(['package.json', 'package-lock.json', 'vitest.config.ts', 'vite.config.ts', 'scripts/gate.mjs', 'scripts/gate-unit-shards.mjs', 'scripts/gate/typecheck.mjs', 'src/test/setup.ts', 'src/test/typedArrayEquality.ts', 'src/lib/platform/resourceScope.ts', 'tests/runner/isolated-projects.ts'])(
    'fails open for infrastructure %s', path => {
      expect(isInfrastructure(path)).toBe(true);
      expect(selected([path])).toEqual(unitIds);
      expect(isInfrastructure(`docs/${path}`)).toBe(false);
    },
  );
  it.each([
    'scripts/gate.test.ts',
    'scripts/gate-unit-shards.test.ts',
    'scripts/gate-python-runtime.test.ts',
    'scripts/gate/typecheck.test.ts',
    'scripts/gate/testFast.test.ts',
    'scripts/refresh-pins.test.ts',
    'src/test/perspectiveRoomFixture.ts',
    'src/test/markedSpotHealFixture.ts',
    'src/test/scenePickOverflowFixture.ts',
    'tests/runner/example.test.ts',
  ])('keeps test files and narrow src/test fixtures scoped instead of forcing a full-corpus run (%s)', path => {
    expect(isInfrastructure(path)).toBe(false);
    expect(selected([path])).toEqual(['editor-unit']);
  });
  it('classifies every transitive import of src/test/setup.ts as infrastructure so global setup changes never skip tests', () => {
    const setupClosure = [...importedFiles(['src/test/setup.ts'])].filter(file => existsSync(file)).sort();
    expect(setupClosure.length).toBeGreaterThanOrEqual(2);
    for (const file of setupClosure) {
      expect(isInfrastructure(file), file).toBe(true);
    }
  });
  it('supports full and explicit group runs and rejects ambiguous or unknown flags', () => {
    expect(selected([], parseOptions(['--full']))).toEqual(unitIds);
    for (const group of TEST_GROUPS) {
      expect(selected(null, parseOptions(['--only', group.id]))).toEqual([group.id]);
    }
    expect(parseOptions(['--allow-concurrent', '--plan'])).toMatchObject({ allowConcurrent: true, plan: true });
    for (const args of [['--full', '--only', 'editor-unit'], ['--only'], ['--only', 'missing'], ['--typo'], ['--browser'], ['--only', 'ui-census'], ['--only', 'hosted-browser'], ['--only', 'default-browser'], ['--only', 'ask-engine']]) {
      expect(() => parseOptions(args)).toThrow();
    }
  });
});

describe('test inventory', () => {
  it('prunes synthetic photo fixtures before script reference discovery', () => {
    const root = temporaryRoot();
    const photos = resolve(root, 'tests/fixtures/photos');
    const unit = resolve(root, 'tests/unit');
    mkdirSync(resolve(photos, 'heldout'), { recursive: true });
    mkdirSync(unit, { recursive: true });
    const npmRun = ['npm', 'run'].join(' ');
    writeFileSync(resolve(photos, 'heldout/fixture.ts'), `// ${npmRun} fixture-only`);
    writeFileSync(resolve(unit, 'actual.test.ts'), `// ${npmRun} source-check`);

    vi.mocked(readdirSync).mockClear();
    const references = invokedScriptReferences(root);
    expect(vi.mocked(readdirSync).mock.calls.map(([path]) => path)).toContain(unit);
    expect(vi.mocked(readdirSync).mock.calls.filter(([path]) =>
      String(path) === photos || String(path).startsWith(`${photos}/`))).toEqual([]);
    expect([...references]).toEqual(['source-check']);
  });

  it('excludes synthetic photo fixtures from script typechecking', () => {
    const root = temporaryRoot();
    mkdirSync(resolve(root, 'tests/fixtures/photos/heldout'), { recursive: true });
    mkdirSync(resolve(root, 'tests/unit'), { recursive: true });
    writeFileSync(resolve(root, 'tests/fixtures/photos/heldout/fixture.ts'), 'export {};');
    writeFileSync(resolve(root, 'tests/unit/actual.test.ts'), 'export {};');
    const config = ts.readConfigFile('tsconfig.scripts.json', ts.sys.readFile).config;
    copyFileSync('tsconfig.json', resolve(root, 'tsconfig.json'));

    const parsed = ts.parseJsonConfigFileContent(config, ts.sys, root);
    expect(parsed.errors).toEqual([]);
    expect(parsed.fileNames).toEqual([resolve(root, 'tests/unit/actual.test.ts')]);
  });

  it('classifies every script test, defaults a top-level one to the editor units and refuses a new pipeline directory', () => {
    expect(() => assertClassified(listFiles())).not.toThrow();
    expect(classifyUnitTest('scripts/new-test.test.ts')).toBe('editor-unit');
    expect(classifyUnitTest('scripts/engine-eval/eval.test.ts')).toBe('offline-pipelines');
    expect(classifyUnitTest('scripts/engine-eval/judge.test.ts')).toBe('offline-pipelines');
    expect(classifyUnitTest('scripts/newPipeline/new-test.test.ts')).toBe('editor-unit');
    expect(() => assertClassified(['scripts/newPipeline/new-test.test.ts'])).not.toThrow();
    expect(() => classifyUnitTest('scripts/not-a-test.ts')).toThrow('Not a test');
    expect(pinCheckArgs({})).toEqual(['run', 'pins', '--', '--check']);
    expect(pinCheckArgs({ GATE_PINS_ONLY: 'generated' })).toEqual(['run', 'pins', '--', '--check', '--only', 'generated']);
    expect(bundleBudgetArgs({})).toContain('--verify-baseline-pin');
    expect(bundleBudgetArgs({ GATE_PINS_ONLY: 'generated' })).not.toContain('--verify-baseline-pin');
    const files = new Set(listFiles());
    for (const group of TEST_GROUPS) {
      for (const file of group.testFiles) expect(files.has(file), file).toBe(true);
    }
  });
  it('assigns each existing unit test once, preserving the full union', () => {
    const files = [...listFiles(), ...listFiles(undefined, 'src'), ...listFiles(undefined, 'tests/unit')]
      .filter(file => /\.test\.tsx?$/.test(file));
    const groups = TEST_GROUPS.map(group => group.id);
    const partitions = groups.map(id => files.filter(file => classifyUnitTest(file) === id));
    expect(new Set(partitions.flat()).size).toBe(files.length);
    expect(partitions.flat().length).toBe(files.length);
    expect(excludedUnitTests(groups, listFiles())).toEqual([]);
    expect(excludedUnitTests(['editor-unit'], listFiles())).toContain('scripts/generalImageWorker/provider.test.ts');
    expect(excludedUnitTests(['offline-pipelines'], ['src/ui/App.test.tsx'])).toContain('src/ui/App.test.tsx');
    expect(excludedUnitTests(['editor-unit'], listFiles())).not.toContain('scripts/check-docs.test.ts');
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
  mkdirSync(resolve(root, 'tests/fixtures/photos/heldout'), { recursive: true });
  writeFileSync(resolve(root, 'tests/fixtures/photos/heldout/fixture.ts'), 'local photo metadata');
  expect(changedFiles(root)).toEqual(['branch', 'deleted', 'staged', 'unstaged', 'untracked']);
  rmSync(resolve(root, 'tests'), { recursive: true });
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


const realCatalogue = REAL_CATALOGUE_TESTS;

/** `vitest list` through the real parallel config. Asynchronous: a synchronous child blocks this worker for up to
 * ~17 s on a loaded host, long enough for Vitest's worker RPC (`onTaskUpdate`) to time out as an unhandled error. */
const LIST_TIMEOUT = 120_000;
async function listParallelConfig(env: Record<string, string>, extra: string[] = []): Promise<string> {
  const { stdout } = await promisify(execFile)(process.execPath, [
    'node_modules/vitest/vitest.mjs', 'list', '--config', 'vitest.parallel.config.ts',
    '--file-parallelism', '--filesOnly', '--json', ...extra,
  ], { cwd: process.cwd(), encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, env: gateFreeEnv(env) });
  return stdout;
}

const qualifiedRuntime = qualification.candidatePlatforms.includes(process.platform)
  && qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]));
/** The unit groups the parallel-config describe lists through a real `vitest list`: all of them, and the unset default. */
const LISTED_GROUPS = ['', 'editor-unit', 'engine-worker', 'offline-pipelines'];
const EXACT_FILES = ['scripts/check-docs.test.ts', 'src/engine/blendReference.test.ts'];
const CHANGED_FILE = 'src/engine/blendReference.test.ts';
/** Every real `vitest list` of this file, started together once before the first case so the listings share one wall
 * slot (and overlap the synchronous cases) instead of running one after another. Each case awaits only its own
 * promise; a failure names its listing. Each child is still a whole real run of vitest.parallel.config.ts. */
const parallelListings = new Map<string, Promise<string>>();
function parallelListing(name: string): Promise<string> {
  const listing = parallelListings.get(name);
  if (!listing) throw new Error(`no parallel-config listing named ${JSON.stringify(name)} was started`);
  return listing;
}
beforeAll(() => {
  const start = (name: string, env: Record<string, string>, extra: string[] = []) => {
    const listing = listParallelConfig(env, extra).catch((error: unknown) => {
      throw Object.assign(new Error(`vitest list failed for ${name}: ${error instanceof Error ? error.message : String(error)}`), { cause: error });
    });
    listing.catch(() => undefined);
    parallelListings.set(name, listing);
  };
  for (const value of LISTED_GROUPS) start(`group ${JSON.stringify(value)}`, { GATE_UNIT_GROUPS: value });
  start('exact files', { GATE_UNIT_FILES: JSON.stringify(EXACT_FILES) });
  // The changed-file case returns before listing on an unsupported runtime, so its listing is never started there.
  if (qualifiedRuntime) start('changed files', { GATE_UNIT_GROUPS: 'editor-unit', GATE_UNIT_FILES: JSON.stringify([CHANGED_FILE]) }, ['--changed', 'HEAD']);
});

/** A host above the sharding floor for every qualified source-worker count (shardCapacity needs workers + 4 cores, 24 GiB). */
const SHARDING_HOST = { cores: 16, memoryGiB: 64 } as const;

function gateCli(args: string[], psBody = 'exit 0', npmBody = 'echo unit-groups=$GATE_UNIT_GROUPS', discoveryBody?: string, options: { reports?: boolean; env?: Record<string, string>; changedPath?: string; nodePath?: string; requiredNode?: string; catalogueParts?: string[]; shardingHost?: boolean; desktopDeps?: boolean; discoveryPrefix?: string } = {}) {
  const root = temporaryRoot();
  for (const folder of ['scripts/gate', 'scripts/featureProjects/workingSet', 'src', 'tests/runner', 'tests/unit']) mkdirSync(resolve(root, folder), { recursive: true });
  // The desktop step is red without installed dependencies; a fixture has them unless a case says otherwise.
  if (options.desktopDeps !== false) mkdirSync(resolve(root, 'desktop/node_modules'), { recursive: true });
  const gateFiles = ['scripts/gate.mjs', 'scripts/gate-unit-shards.mjs', 'scripts/gate/contractLinks.json', 'scripts/gate/contractLinks.mjs', 'scripts/gate/importedFiles.mjs', 'scripts/gate/nodeRuntime.mjs', 'scripts/gate/pythonRuntime.mjs', 'scripts/gate/relatedTests.mjs', 'scripts/gate/build.mjs', 'scripts/gate/buildStamp.mjs', 'scripts/featureProjects/workingSet/entry-runtime.json', 'package.json', 'tests/runner/dependency-qualification.json'];
  for (const file of gateFiles) copyFileSync(resolve(file), resolve(root, file));
  if (options.requiredNode) {
    const runtimePath = resolve(root, 'scripts/featureProjects/workingSet/entry-runtime.json');
    const runtime = JSON.parse(readFileSync(runtimePath, 'utf8'));
    writeFileSync(runtimePath, JSON.stringify({ ...runtime, node: options.requiredNode }, null, 2) + '\n');
  }
  const catalogueFiles = [...realCatalogue, ...(options.catalogueParts ?? [])];
  const testFiles = [...new Set([...UNIT_GUARDS.map(([file]) => file), ...catalogueFiles])];
  if (options.changedPath) {
    testFiles.push(...Array.from({ length: 6 }, (_, index) => `src/unrelated${index}.test.ts`));
  }
  for (const file of testFiles) {
    mkdirSync(resolve(root, file, '..'), { recursive: true });
    writeFileSync(resolve(root, file), catalogueFiles.includes(file) ? "import './catalogueDependency';" : '');
  }
  const reportWriter = resolve(root, 'report.cjs');
  writeFileSync(reportWriter, `const fs = require('node:fs'); const path = require('node:path');
    const output = process.argv.find(arg => arg.startsWith('--outputFile='))?.slice('--outputFile='.length);
    if (output) fs.writeFileSync(output, JSON.stringify({ success: true, testResults: JSON.parse(process.env.GATE_UNIT_FILES).map(file => ({ name: path.resolve(${JSON.stringify(root)}, file), startTime: 0, endTime: 1, status: 'passed', assertionResults: [] })) }));`);
  const unitBody = `${options.reports === false ? '' : `'${process.execPath}' '${reportWriter}' "$@"\n`}${npmBody}`;
  const inventory = JSON.stringify(testFiles.map(file => ({ file: resolve(root, file) })));
  const relatedInventory = options.changedPath
    ? 'for arg do if [ "$arg" = --changed ]; then printf "[]\\n"; exit; fi; done\n'
    : '';
  const npxBody = `if [ "$1" = vitest ]; then ${options.discoveryPrefix ?? ''}${discoveryBody ?? `${relatedInventory}printf '%s\\n' '${inventory}'`}; else ${unitBody}; fi`;
  const commands = { ps: psBody, npm: unitBody, npx: npxBody };
  for (const [name, body] of Object.entries(commands)) {
    const file = resolve(root, name);
    writeFileSync(file, `#!/bin/sh\n${body}\n`);
    chmodSync(file, 0o755);
  }
  // build.mjs runs the installed Vite package's bin with Node (never `npx vite`); this stand-in package hands the
  // build to the fixture's `npx` stub as `npx vite build`, so every case keeps the build semantics it asserts.
  const viteDir = resolve(root, 'node_modules/vite');
  mkdirSync(viteDir, { recursive: true });
  writeFileSync(resolve(viteDir, 'package.json'), JSON.stringify({ bin: { vite: 'bin.cjs' } }));
  writeFileSync(resolve(viteDir, 'bin.cjs'), `const { spawnSync } = require('node:child_process');
    const result = spawnSync(${JSON.stringify(resolve(root, 'npx'))}, ['vite', ...process.argv.slice(2)], { stdio: 'inherit' });
    process.exit(result.status ?? 1);`);
  if (options.changedPath) {
    const changedFile = resolve(root, options.changedPath);
    if (!realCatalogue.includes(options.changedPath)) {
      mkdirSync(resolve(changedFile, '..'), { recursive: true });
      writeFileSync(changedFile, 'baseline\n');
    }
    const git = (...args: string[]) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd: root, stdio: 'pipe' });
    git('init', '-q');
    git('add', '--', ...new Set([...gateFiles, ...testFiles, ...Object.keys(commands), 'report.cjs', options.changedPath]));
    git('-c', 'user.name=Gate fixture', '-c', 'user.email=gate@example.test', 'commit', '--no-gpg-sign', '-qm', 'Baseline');
    writeFileSync(changedFile, '\nchanged', { flag: 'a' });
  }
  // The gate sizes its layout from the host (shardCapacity); a CI runner is below the sharding floor and gets the
  // serial layout. Cases that assert the parallel layout report a fixed host above the floor instead.
  const hostPreload = resolve(root, 'sharding-host.mjs');
  if (options.shardingHost) {
    writeFileSync(hostPreload, `import os from 'node:os'; import { syncBuiltinESMExports } from 'node:module';
      os.availableParallelism = () => ${SHARDING_HOST.cores}; os.totalmem = () => ${SHARDING_HOST.memoryGiB} * 1024 ** 3;
      os.loadavg = () => [1, 1, 1]; syncBuiltinESMExports();`);
  }
  return spawnSync(options.nodePath ?? process.execPath, [resolve(root, 'scripts/gate.mjs'), ...args], {
    cwd: root, encoding: 'utf8',
    env: {
      ...gateFreeEnv(),
      GATE_NODE_REEXECED: '',
      // The gate skips the desktop step on a CI runner. These fixtures stand for a developer's Mac unless a case says CI.
      CI: '',
      GITHUB_ACTIONS: '',
      ...(options.shardingHost ? { NODE_OPTIONS: `--import=${hostPreload}` } : {}),
      ...options.env,
      ...(options.changedPath ? { GATE_BASE: 'HEAD' } : {}),
      PATH: `${root}:${options.env?.PATH ?? process.env.PATH ?? ''}`,
    },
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

it('runs the real-catalogue parts as ordinary shard members and requires their report', () => {
  const npmBody = 'printf "files=%s\\n" "$GATE_UNIT_FILES"';
  const completed = gateCli(['--full'], 'exit 0', npmBody);
  expect(completed.status, completed.stdout).toBe(0);
  expect(REAL_CATALOGUE_TESTS).toEqual(['mailboxes', 'lockers', 'upgraded', 'designer']
    .map(part => `src/lib/automation/generalImage/methodLocalMarginText.catalogue-${part}.test.ts`));
  expect(completed.stdout).not.toContain('unit:real-catalogue');
  expect(completed.stdout).not.toContain('--no-file-parallelism');
  // Every part runs exactly once, inside a unit shard invocation.
  const invocations = completed.stdout.split('\n').filter(line => line.startsWith('files=[')).map(line => JSON.parse(line.slice('files='.length)) as string[]);
  for (const part of realCatalogue) expect(invocations.flat().filter(file => file === part), part).toHaveLength(1);
  expect(completed.stdout).toContain('unit=all(');

  const withoutReport = 'if [ "$2" = test:parallel ]; then for arg do case "$arg" in --outputFile=*) rm "${arg#--outputFile=}" ;; esac; done; fi';
  const missing = gateCli(['--only', 'editor-unit'], 'exit 0', withoutReport, undefined, { changedPath: 'docs/example.md' });
  expect(missing.status).toBe(1);
  expect(missing.stdout).toContain('FAIL editor-unit: unit:all:');
  expect(missing.stdout).toContain('unit=unproven');
});

it.each([
  { changedPath: 'docs/example.md', catalogueRuns: false },
  { changedPath: 'src/lib/automation/generalImage/catalogueDependency.ts', catalogueRuns: true },
  { changedPath: 'tests/fixtures/photos/smb/lockers/example.jpg', catalogueRuns: true },
  { changedPath: REAL_CATALOGUE_TESTS[0], catalogueRuns: true },
])('scopes real-catalogue parity for a change to $changedPath', ({ changedPath, catalogueRuns }) => {
  const result = gateCli([], undefined, 'printf "files=%s\\n" "$GATE_UNIT_FILES"', undefined, { changedPath });
  expect(result.status, result.stdout).toBe(0);
  expect(result.stdout).toContain('unit=related(');
  const ran = result.stdout.split('\n').filter(line => line.startsWith('files=[')).flatMap(line => JSON.parse(line.slice('files='.length)) as string[]);
  // The parts are selected together: all four or none.
  expect(realCatalogue.map(part => ran.includes(part))).toEqual(realCatalogue.map(() => catalogueRuns));
});

const cataloguePart = 'src/lib/automation/generalImage/methodLocalMarginText.catalogue-lockers.part2.test.ts';

it('widens the required real-catalogue parts with tracked part files', () => {
  expect(realCatalogueTests(['src/a.test.ts', cataloguePart, REAL_CATALOGUE_TESTS[1]])).toEqual([...REAL_CATALOGUE_TESTS, cataloguePart]);
});

it('routes a split real-catalogue part file with the base parts', () => {
  const npmBody = 'printf "files=%s\\n" "$GATE_UNIT_FILES"';
  const triggered = gateCli([], undefined, npmBody, undefined, { changedPath: 'src/lib/automation/generalImage/catalogueDependency.ts', catalogueParts: [cataloguePart] });
  expect(triggered.status, triggered.stdout).toBe(0);
  const ran = triggered.stdout.split('\n').filter(line => line.startsWith('files=[')).flatMap(line => JSON.parse(line.slice('files='.length)) as string[]);
  expect(ran).toContain(cataloguePart);
  const full = gateCli(['--full'], undefined, npmBody, undefined, { catalogueParts: [cataloguePart] });
  expect(full.status, full.stdout).toBe(0);
  const shards = full.stdout.split('\n').filter(line => line.startsWith('files=[')).map(line => JSON.parse(line.slice('files='.length)) as string[]);
  expect(shards.flat().filter(file => file === cataloguePart)).toHaveLength(1);
  // A sharded host gives the parts their own source shard; the part joins it. A serial host runs one command.
  if (/UNIT_SHARDS .*catalogue=1/.test(full.stdout)) {
    expect(shards.find(files => files.includes(REAL_CATALOGUE_TESTS[0]))?.slice().sort()).toEqual([...REAL_CATALOGUE_TESTS, cataloguePart].sort());
  }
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
  expect(failed.stdout.trim().split('\n').at(-1)).toBe('scope=full unit=not-run');
});

it.each([[], ['--full']].map(flags => ({ flags })))('omits retired groups from the plan without launching children ($flags)', ({ flags }) => {
  const plan = gateCli([...flags, '--plan']);
  expect(plan.status).toBe(0);
  expect(plan.stdout).toContain('SELECT offline-pipelines:');
  expect(plan.stdout).not.toMatch(/(?:default-browser|hosted-browser|ask-engine|ui-census|unit-groups=)/);
  expect(gateCli(['--unknown']).status).toBe(1);
});

it('defaults blank unit selectors to the full corpus and rejects unknown or empty members', () => {
  const all = TEST_GROUPS.map(group => group.id);
  for (const value of [undefined, '', '   ']) expect(unitGroups(value)).toEqual(all);
  expect(unitGroups('engine-worker, engine-worker')).toEqual(['engine-worker']);
  for (const value of ['unknown', 'ask-engine', 'editor-unit,', ',']) expect(() => unitGroups(value)).toThrow();
});

describe('the actual parallel config preserves the selected file union', () => {
  const tree = () => [...listFiles(), ...listFiles(undefined, 'src'), ...listFiles(undefined, 'tests/unit')];
  // One `vitest list` per group, started together so the cases cost one wall slot; each case reads its own result.
  // A failure names its group; the listing is never repeated per case.
  // The listings themselves are started by the file-level batch above (parallelListings), together with the two
  // standalone listings below; here the describe waits for its own groups.
  it('lists every unit group', () => expect(LISTED_GROUPS.slice(1)).toEqual(unitIds));
  beforeAll(async () => {
    await Promise.allSettled(LISTED_GROUPS.map(value => parallelListing(`group ${JSON.stringify(value)}`)));
  }, LIST_TIMEOUT);

  it.each(LISTED_GROUPS.map(value => ({ value })))('for %j', async ({ value }) => {
    const expected = tree()
      // The heavy tier runs only through `npm run test:heavy`.
      .filter(file => /\.test\.tsx?$/.test(file) && !/\.heavy\.test\./.test(file) && unitGroups(value).includes(classifyUnitTest(file))).sort();
    const discover = () => parallelListing(`group ${JSON.stringify(value)}`);
    // Unsupported platforms retain the runner's refusal instead of widening its admission.
    if (!qualification.candidatePlatforms.includes(process.platform)
      || !qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]))) {
      await expect(discover()).rejects.toThrow('requires a qualified runtime');
      return;
    }
    const discovered = (JSON.parse(await discover()) as { file: string }[]).map(row => row.file.replace(`${process.cwd()}/`, '')).sort();
    expect(discovered).toEqual(expected);
  }, LIST_TIMEOUT);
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


describe('the failure summary names only real failures', () => {
  const snapshotTest = 'src/lib/automation/agent/agentProviderTurn.test.ts';
  const hint = 'Behavioral provider snapshots require review';

  it('does not read a printed measurement as a failing line', () => {
    const log = 'eval a judge=FAIL (0/3)\n✓ does not fail when empty\n FAIL  src/a.test.ts > breaks';
    expect(failureReasons(log, 1)).toEqual(['FAIL  src/a.test.ts > breaks']);
    expect(failureReasons('ok\njudge=FAIL (0/3)', 1)).toEqual(['exit 1: ok — judge=FAIL (0/3)']);
    expect(failureReasons('FAIL: budget', 1)).toEqual(['FAIL: budget']);
  });

  it('takes a unit shard\'s failures from its report, not from what its passing tests printed', async () => {
    const root = temporaryRoot();
    const path = resolve(root, 'shard.json');
    const files = ['src/a.test.ts', 'src/b.test.ts', 'src/c.test.ts', 'src/d.test.ts'];
    writeFileSync(path, JSON.stringify({ success: false, testResults: [
      { name: files[0], status: 'passed', assertionResults: [{ status: 'passed', fullName: 'fine' }] },
      { name: files[1], status: 'failed', message: '', assertionResults: [{ status: 'failed', fullName: 'adds up', failureMessages: ['AssertionError: expected 1 to be 2\n    at b.test.ts:3'] }] },
      { name: files[2], status: 'failed', message: 'Cannot find module x', assertionResults: [] },
    ] }));
    const expected = ['FAIL src/b.test.ts > adds up: AssertionError: expected 1 to be 2', 'FAIL src/c.test.ts: Cannot find module x', '1 file(s) gave no result: src/d.test.ts'];
    expect(unitFailureReasons(path, files, root)).toEqual(expected);
    const step = { name: 'unit:source-1', command: 'fixture', args: [], env: {}, unitFiles: files, unitReport: path };
    const { results } = await runSteps([step], false, async () => ({ code: 1, output: 'Error: printed by a passing test\njudge=FAIL (0/3)' }));
    expect(results[0].reasons).toEqual(expected);
  });

  it('falls back to the log when the report is missing or names no failure', async () => {
    const root = temporaryRoot();
    const path = resolve(root, 'shard.json');
    expect(unitFailureReasons(path, ['src/a.test.ts'], root)).toBeNull();
    const step = { name: 'unit:source-1', command: 'fixture', args: [], env: {}, unitFiles: ['src/a.test.ts'], unitReport: path };
    const { results } = await runSteps([step], false, async () => ({ code: 134, output: 'FATAL ERROR: JavaScript heap out of memory' }));
    expect(results[0].reasons).toEqual(['FATAL ERROR: JavaScript heap out of memory']);
    writeFileSync(path, JSON.stringify({ success: false, testResults: [{ name: resolve(root, 'src/a.test.ts'), status: 'passed', assertionResults: [] }] }));
    expect(unitFailureReasons(path, ['src/a.test.ts'], root)).toBeNull();
  });

  it('gives the snapshot hint only when the provider snapshot test failed', () => {
    for (const reason of [`unit:source-1: FAIL ${snapshotTest} > wire: Error: Snapshot mismatched`, `FAIL ${snapshotTest}`, `unit:all: FAIL  |isolated-source| ${snapshotTest} > wire`]) {
      expect(snapshotHintLines([{ reasons: [reason] }])).toEqual([expect.stringContaining(hint)]);
    }
    for (const reason of ['FAIL src/a.test.ts > b', `FAIL src/a.test.ts > reads ${snapshotTest}`, `1 file(s) gave no result: ${snapshotTest}`]) {
      expect(snapshotHintLines([{ reasons: [reason] }])).toEqual([]);
    }
    const red = gateCli(['--full'], 'exit 0', 'echo Error: fixture; exit 2');
    expect(red.stdout).toContain('Gate failures:');
    expect(red.stdout).not.toContain(hint);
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
  it('adds contract-linked scanners matching changed files, including .test.tsx edits', () => {
    const extraScanner = 'src/test/devPhotos.test.ts';
    const allWithContract = [...all, extraScanner];
    expect(selectUnitFiles([], allWithContract, ['src/ui/dialogs/ExportDialog.test.tsx'])).toContain(extraScanner);
    expect(selectUnitFiles([], allWithContract, ['docs/README.md'])).not.toContain(extraScanner);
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
  it('reports unit scope and completed bundle proof', () => {
    expect(scopeLine('scoped', {related: true, selected: 214, total: 2140}, ['bundle-budget']))
      .toBe('scope=scoped unit=related(214/2140 files)+guards bundle');
    expect(scopeLine('scoped', {related: true, selected: 2, total: 10, proven: false}, [])).toBe('scope=scoped unit=unproven');
    expect(scopeLine('full', {related: false, selected: 2140, total: 2140}, [])).toBe('scope=full unit=all(2140/2140 files)');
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
    'scripts/gate.test.ts', 'scripts/gate-unit-shards.test.ts', 'scripts/gate-python-runtime.test.ts', 'scripts/refresh-pins.test.ts', 'scripts/check-bundle-budget.test.ts',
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
    'src/lib/automation/generalImage/methodLocalCatalog.test.ts',
    'scripts/productFeatures/implementation.process.test.ts',
    'scripts/campaignEditions/core/installation.contract.test.ts',
    'scripts/source-closure.test.ts',
    'src/lib/automation/recipe/recipes.surfacePin.test.ts',
    'src/state/editorStore.publicSurface.test.ts',
    'src/ui/displayNumber.contract.test.ts',
    'src/ui/dialogs/dialogTitles.contract.test.ts',
    'src/ui/automation/agentRun/creative/partner/testing/strictRenderBacklog.test.ts',
    'src/ui/canvas/segmentation-lazy/desktopNativeSegmentation.test.ts',
    'src/ui/automation/agentRun/creative/partner/askSetEffects.test.ts',
    'src/engine/canvas2dBoundary.contract.test.ts',
    'src/lib/platform/host/platformSeam.contract.test.ts',
    'src/ui/projects/projectDocumentCommitRoutes.test.ts',
    'src/lib/automation/generalImage/methodLocalCatalogClosure.test.ts',
  ]));
  for (const [guard] of UNIT_GUARDS) {
    expect(classifyUnitTest(guard), guard).toBe('editor-unit');
  }
});

it('the actual parallel config preserves exact file selection across source and process projects', async () => {
  const exact = [...EXACT_FILES];
  const discover = () => parallelListing('exact files');
  if (!qualification.candidatePlatforms.includes(process.platform)
    || !qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]))) {
    await expect(discover()).rejects.toThrow('requires a qualified runtime');
    return;
  }
  expect((JSON.parse(await discover()) as {file: string}[]).map(row => row.file.replace(`${process.cwd()}/`, '')).sort()).toEqual(exact.sort());
}, LIST_TIMEOUT);


it('continues after discovery failure and honors fail-fast for that failure', () => {
  const continued = gateCli(['--full'], 'exit 0', 'echo checked', 'exit 3');
  expect(continued.status).toBe(1);
  expect(continued.stdout).toContain('=== typecheck:');
  expect(continued.stdout).toContain('=== build:');
  expect(continued.stdout).toContain('GATE_RESULT=RED:unit-discovery');
  const stopped = gateCli(['--full', '--fail-fast'], 'exit 0', 'echo checked', 'exit 3');
  expect(stopped.status).toBe(1);
  expect(stopped.stdout).not.toContain('=== typecheck:');
  expect(stopped.stdout).toContain('unit=unproven');
});

it('reports multiple CLI failures in one run and does not claim unit proof', () => {
  const failed = gateCli(['--full'], 'exit 0', 'echo Error: fixture; exit 2');
  expect(failed.status).toBe(1);
  expect(failed.stdout).toContain('SKIP bundle-budget: build failed');
  expect(failed.stdout).toContain('FAIL typecheck: Error: fixture');
  expect(failed.stdout).toContain('FAIL build: Error: fixture');
  expect(failed.stdout).toContain('unit=unproven');
});


it('does not turn an empty change set into full dependency discovery', () => {
  expect(selectUnitFiles([], UNIT_GUARDS.map(([file]) => file))).toHaveLength(UNIT_GUARDS.length);
});


it('uses the installed Vitest changed-file CLI through the qualified config', async () => {
  if (!qualification.candidatePlatforms.includes(process.platform)
    || !qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]))) return;
  const selectedFile = CHANGED_FILE;
  const output = await parallelListing('changed files');
  const files = (JSON.parse(output) as { file: string }[]).map(row => row.file.replace(`${process.cwd()}/`, ''));
  expect(files.every(file => file === selectedFile && classifyUnitTest(file) === 'editor-unit')).toBe(true);
}, LIST_TIMEOUT);


it('uses the complete corpus at ninety percent but retains selection below it', () => {
  expect(relatedCoversCorpus(90, 100)).toBe(true);
  expect(relatedCoversCorpus(100, 100)).toBe(true);
  expect(relatedCoversCorpus(89, 100)).toBe(false);
});


it('overlaps only an explicit adjacent pair and keeps fail-fast serial', async () => {
  const steps = ['unit', 'gpu-unit', 'process-unit', 'bundle'].map(name => ({name, command: 'fixture', args: [], env: {}, overlapGroup: ['gpu-unit', 'process-unit'].includes(name) ? 'workers' : undefined}));
  let active = 0, maximum = 0;
  const execute = async () => {
    active++; maximum = Math.max(maximum, active);
    await new Promise(resolve => setImmediate(resolve));
    active--; return {code: 0, output: ''};
  };
  expect((await runSteps(steps, false, execute)).results.map(result => result.name)).toEqual(['unit', 'gpu-unit', 'process-unit', 'bundle']);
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
  expect(isInfrastructure('tests/unit/helpers.ts')).toBe(false);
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
    { name: 'unit' },
    { name: 'bundle', after: ['build'], needsBuild: true, serialGroup: 'artifacts' },
    { name: 'chunk', after: ['build'], needsBuild: true, serialGroup: 'artifacts' },
    { name: 'gpu-unit', after: ['chunk', 'unit'] },
  ].map(step => ({ ...step, command: 'fixture', args: [], env: {}, overlapGroup: 'landing' }));
  const result = await runSteps(steps, false, async step => {
    events.push(`start:${step.name}`);
    if (step.name === 'unit') await heldUnit;
    if (step.name === 'chunk') releaseUnit();
    await new Promise(resolve => setImmediate(resolve));
    events.push(`end:${step.name}`);
    return { code: 0, output: '' };
  });
  expect(result.results.map(row => row.name)).toEqual(steps.map(step => step.name));
  expect(events.indexOf('start:unit')).toBeLessThan(events.indexOf('end:static-first'));
  for (const [before, after] of [['end:static-first', 'start:build'], ['end:build', 'start:bundle'], ['end:bundle', 'start:chunk'], ['end:unit', 'start:gpu-unit'], ['end:chunk', 'start:gpu-unit']]) {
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

it('never checks the folder an earlier landing left when the second build fails', async () => {
  const steps = [{ name: 'build' }, { name: 'agentic:build', after: ['build'], needsBuild: true }, { name: 'agentic:privacy-inspection', after: ['agentic:build'], needsBuild: true }]
    .map(step => ({ ...step, command: 'fixture', args: [], env: {}, overlapGroup: 'g' }));
  const landing = async (failures: number) => {
    let builds = 0;
    const calls: string[] = [];
    const result = await runSteps(steps, false, async step => {
      calls.push(step.name);
      return { code: step.name === 'agentic:build' && ++builds <= failures ? 1 : 0, output: '' };
    });
    return { calls, skipped: result.skipped, codes: result.results.map(row => row.code) };
  };
  expect(await landing(1)).toEqual({ calls: ['build', 'agentic:build', 'agentic:build', 'agentic:privacy-inspection'], skipped: [], codes: [0, 0, 0] });
  expect(await landing(2)).toEqual({ calls: ['build', 'agentic:build', 'agentic:build'], skipped: ['agentic:privacy-inspection'], codes: [0, 1] });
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

it('builds with Vite alone after the type checks cover tsc -b, and keeps the package build otherwise', () => {
  const parallel = staticSteps({ full: true, parallel: true });
  // tsconfig.json (src + vite.config.ts) is covered by typecheck and typecheck:scripts, which verify runs first.
  expect(parallel.find(step => step.name === 'build')).toMatchObject({ command: process.execPath, args: ['scripts/gate/build.mjs'], after: [] });
  expect(parallel.find(step => step.name === 'build')?.deterministic).toBeUndefined();
  expect(parallel.filter(step => step.name !== 'build').every(step => step.deterministic === true)).toBe(true);
  const scripts = { verify: 'npm run typecheck && npm run typecheck:scripts && npm run build', typecheck: 'tsc -b tsconfig.app.json', 'typecheck:scripts': 'tsc -p tsconfig.scripts.json' };
  for (const build of ['tsc -b && vite build', 'tsc -b && node node_modules/vite/bin/vite.js build']) {
    expect(staticSteps({ full: true }, { ...scripts, build }).find(step => step.name === 'build')).toMatchObject({ command: process.execPath, args: ['scripts/gate/build.mjs'] });
  }
  // A build script that does more, or a verify without the script typecheck first, keeps `npm run build` and its order.
  for (const variant of [{ ...scripts, build: 'tsc -b && vite build && node stamp.mjs' }, { ...scripts, build: 'tsc -b && node node_modules/vite/bin/vite.js build --mode x' }, { ...scripts, verify: 'npm run typecheck && npm run build', build: 'tsc -b && vite build' }]) {
    const build = staticSteps({ full: true, parallel: true }, variant).find(step => step.name === 'build');
    expect(build).toMatchObject({ args: ['run', 'build'], after: ['typecheck'] });
  }
});

it('releases the production build while source checks retain their order', () => {
  const parallel = staticSteps({ full: true, parallel: true });
  expect(parallel.find(step => step.name === 'build')?.serialGroup).toBeUndefined();
  expect(parallel.filter(step => step.name !== 'build').every(step => step.serialGroup === 'static')).toBe(true);
  expect(staticSteps({ full: true }).every(step => step.serialGroup === 'static')).toBe(true);
  expect(parallel.map(step => step.name)).toEqual(staticSteps({ full: true }).map(step => step.name));
});

it.each([[], ['--full']].map(flags => ({ flags })))('retains hosted and artifact checks without suite commands ($flags)', ({ flags }) => {
  const result = gateCli(flags);
  expect(result.status, result.stdout).toBe(0);
  expect(result.stdout).not.toMatch(/npm run (?:test:e2e|ui:census)/);
  expect(result.stdout).toContain('=== hosted:check exit=0');
  expect(result.stdout).toContain('=== chunk-evaluation exit=0');
  expect(result.stdout.trim().split('\n').at(-1)).toMatch(/ bundle$/);
});

it('defers documentation completeness while retaining truth checks in the landing command', () => {
  expect(staticSteps({ full: false }).find(step => step.name === 'docs:check')?.args).toEqual(['run', 'docs:check', '--', '--landing']);
  expect(staticSteps({ full: true }).find(step => step.name === 'docs:check')?.args).toEqual(['run', 'docs:check']);
  expect(staticSteps({ full: false }).find(step => step.name === 'docs:check')?.env).toEqual({ GATE_SCOPE: 'scoped' });
  expect(staticSteps({ full: true }).find(step => step.name === 'docs:check')?.env).toEqual({ GATE_SCOPE: 'full' });
});


describe('hosted gate scope', () => {
  it.each(['src/ui/hosted/HostedAccessGate.tsx', 'src/lib/hosted/api.test.ts', 'supabase/migrations/new.sql',
    'scripts/check-hosted-readiness.test.ts', 'src/lib/automation/provider/hostedAgentTransport.ts',
    '.github/workflows/deploy.yml', '.github/workflows/ci.yml', '.github/workflows/nightly.yml',
    '.github/workflows/static-checks.yml', '.github/workflows/hosted-database.yml'])(
    'runs hosted readiness for changes to %s', path => {
      expect(needsHostedCheck([path])).toBe(true);
    },
  );

  it('checks hosted dependencies and skips unrelated edits in scoped proof', () => {
    const root = temporaryRoot();
    mkdirSync(resolve(root, 'scripts'));
    mkdirSync(resolve(root, 'src/lib/hosted'), { recursive: true });
    writeFileSync(resolve(root, 'src/lib/hosted/api.ts'), "import '../shared';");
    expect(needsHostedCheck(['src/lib/shared.ts'], root)).toBe(true);
    expect(needsHostedCheck(['src/lib/unrelated.ts'], root)).toBe(false);
    expect(staticSteps({ full: false }).map(step => step.name)).not.toContain('hosted:check');
    expect(staticSteps({ full: false, hosted: true }).map(step => step.name)).toContain('hosted:check');
    expect(staticSteps({ full: true }).map(step => step.name)).toContain('hosted:check');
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
    // A test checking displayed command guidance is conservatively treated as a reference.
    expect(invokedScriptReferences().has('method')).toBe(true);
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
    for (const name of ['test:parallel', 'pins', 'automation:artifacts:check']) expect(references.has(name), name).toBe(true);
    const real = readFileSync('package.json', 'utf8');
    const parsed = JSON.parse(real) as { scripts: Record<string, string> };
    expect(manifestChange(real, JSON.stringify({ ...parsed, scripts: { ...parsed.scripts, 'zz:people-only-alias': 'echo hi' } }), references)).toBeNull();
    expect(manifestChange(real, JSON.stringify({ ...parsed, scripts: { ...parsed.scripts, typecheck: 'tsc --noEmit --pretty' } }), references)).toBe('package.json script typecheck changed');
  });
  it('scans test sources and excludes fixture data from script reference discovery', () => {
    const root = temporaryRoot();
    mkdirSync(resolve(root, 'tests/unit'), { recursive: true });
    mkdirSync(resolve(root, 'tests/fixtures'), { recursive: true });
    writeFileSync(resolve(root, 'tests/unit/example.test.ts'), "expect(copy).toContain('npm run displayed-command');");
    writeFileSync(resolve(root, 'tests/fixtures/data.ts'), "'npm run fixture-only-command'");
    const references = invokedScriptReferences(root);
    expect(references.has('displayed-command')).toBe(true);
    expect(references.has('fixture-only-command')).toBe(false);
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
  const staticStep = { name: 'typecheck', command: 'npm', args: ['run', 'typecheck'], env: {}, overlapGroup: 'landing' };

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
    // One failed file per Vitest child.
    expect(narrowed.unitChunks).toEqual([['src/b.test.ts'], ['src/d.test.ts']]);
    expect(narrowed.narrowed).toBe('2 failed file(s), one at a time');
  });
  it('reruns a whole shard when its report is missing or names no failure', () => {
    const root = temporaryRoot();
    const files = ['src/a.test.ts', 'src/b.test.ts'];
    const missing = unitStep(root, files, resolve(root, 'absent.json'));
    expect(narrowRetry(missing, '', root)).toBe(missing);
    const clean = unitStep(root, files, report(root, [['src/a.test.ts', 'passed'], ['src/b.test.ts', 'passed']]));
    expect(narrowRetry(clean, '', root)).toBe(clean);
  });
  it('a failed group reruns only its failed ids and still reruns before counting red', async () => {
    const root = temporaryRoot();
    const files = ['src/a.test.ts', 'src/b.test.ts'];
    const path = report(root, [['src/a.test.ts', 'passed'], ['src/b.test.ts', 'failed']]);
    const steps = [unitStep(root, files, path), staticStep];
    const calls: { name: string; files?: string; args: string[] }[] = [];
    const result = await runSteps(steps, false, async step => {
      calls.push({ name: step.name, files: step.env.GATE_UNIT_FILES, args: step.args });
      const first = calls.filter(call => call.name === step.name).length === 1;
      return { code: first ? 1 : 0, output: 'Error: fixture' };
    }, (step, output) => narrowRetry(step, output, root));
    expect(result.results.map(row => row.code)).toEqual([0, 0]);
    expect(calls.map(call => call.name)).toEqual(['unit:source-1', 'typecheck', 'unit:source-1', 'typecheck']);
    expect(JSON.parse(calls[2].files ?? '[]')).toEqual(['src/b.test.ts']);
    expect(calls[3].args).toEqual(staticStep.args);
    // A repeated failure stays red only after its own rerun.
    const repeated = await runSteps([staticStep, { ...staticStep, name: 'peer' }], false, async step => ({ code: step.name === 'peer' ? 0 : 1, output: 'Error: fixture' }));
    expect(repeated.results.map(row => row.code)).toEqual([1, 0]);
  });
});

describe('gate runtime preflight (Node and isolated Python)', () => {
  it('fails loudly at start with a one-line remedy when no isolated Python qualifies', () => {
    const result = gateCli(['--only', 'editor-unit'], 'exit 0', 'echo unit-groups=$GATE_UNIT_GROUPS', undefined, {
      env: { ENGINE_GUARD_PYTHON: '/nonexistent/python-missing' },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('ENGINE_GUARD_PYTHON=/nonexistent/python-missing');
    expect(result.stderr).toContain('GATE_RESULT=RED:preflight');
    expect(result.stdout).not.toContain('=== unit:');
  });

  it('resolves isolated Python once and exports ENGINE_GUARD_PYTHON to unit shards', () => {
    const result = gateCli(['--only', 'editor-unit'], 'exit 0', 'printf "shard-python=%s\\n" "$ENGINE_GUARD_PYTHON"');
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toMatch(/^PYTHON_RUNTIME=\S+/m);
    const resolved = /^PYTHON_RUNTIME=(\S+)/m.exec(result.stdout)?.[1];
    expect(resolved).toBeTruthy();
    expect(result.stdout).toContain(`shard-python=${resolved}`);
  });

  it('fails loudly at start when the required Node version is not installed', () => {
    const emptyHome = temporaryRoot();
    const result = gateCli(['--only', 'editor-unit'], 'exit 0', 'echo ran', undefined, {
      requiredNode: 'v24.99.0',
      env: { HOME: emptyHome },
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toContain('requires Node v24.99.0');
    expect(result.stderr).toContain('npx -y node@24.99.0 -v');
    expect(result.stderr).toContain('GATE_RESULT=RED:preflight');
    expect(result.stdout).not.toContain('=== unit:');
  });

  it('re-executes under the cached qualified Node when launched from another Node version', () => {
    const altNode = '/opt/homebrew/bin/node';
    if (!existsSync(altNode)) return;
    const altVersion = execFileSync(altNode, ['-v'], { encoding: 'utf8' }).trim();
    if (altVersion === process.version) return;
    const result = gateCli(['--only', 'editor-unit'], 'exit 0', 'printf "child-node=%s\\n" "$(node -v)"', undefined, {
      nodePath: altNode,
      env: { PATH: '/opt/homebrew/bin:/usr/bin:/bin' },
    });
    expect(result.status, result.stderr || result.stdout).toBe(0);
    expect(result.stdout).toContain(`re-executing under`);
    expect(result.stdout).toContain('child-node=v24.20.0');
    expect(result.stdout).toContain('GATE_RESULT=GREEN');
  });
});

describe('path-scoped script groups', () => {
  // A small pipeline: a unit test per module, a process test that starts the CLI by path, a Python helper only the
  // CLI names, and an unrelated pipeline beside it.
  function pipelineRoot() {
    const root = temporaryRoot();
    const files: Record<string, string> = {
      'scripts/catalogue/a.ts': 'export const a = 1;',
      'scripts/catalogue/b.ts': 'export const b = 2;',
      'scripts/catalogue/cli.ts': "import { a } from './a'; spawnSync('python3', [resolve(here, 'helper.py')]); console.log(a);",
      'scripts/catalogue/helper.py': 'print(1)',
      'scripts/catalogue/a.test.ts': "import { a } from './a';",
      'scripts/catalogue/b.test.ts': "import { b } from './b';",
      'scripts/catalogue/cli.process.test.ts': "const cli = resolve(here, 'cli.ts'); spawnSync(process.execPath, [cli]);",
      'scripts/webDelivery/w.ts': 'export const w = 3;',
      'scripts/webDelivery/w.test.ts': "import { w } from './w';",
      'scripts/generalImageWorker/worker.ts': "import { a } from '../catalogue/a';",
      'scripts/generalImageWorker/worker.test.ts': "import './worker';",
    };
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(resolve(root, path, '..'), { recursive: true });
      writeFileSync(resolve(root, path), text);
    }
    return { root, files: Object.keys(files).sort() };
  }
  const both = ['editor-unit', 'engine-worker', 'offline-pipelines'];

  it('selects only the tests a scripts/catalogue change reaches, plus the process tests beside it', () => {
    const { root, files } = pipelineRoot();
    const pick = (changed: string[]) => [...scriptGroupSelection(both, files, changed, null, root).selected].sort();
    // a.ts: its unit test, the CLI's process test (by the quoted path), and the worker test importing it across folders.
    expect(pick(['scripts/catalogue/a.ts'])).toEqual(['scripts/catalogue/a.test.ts', 'scripts/catalogue/cli.process.test.ts', 'scripts/generalImageWorker/worker.test.ts']);
    // b.ts: its unit test and the folder's process test; nothing in other pipelines.
    expect(pick(['scripts/catalogue/b.ts'])).toEqual(['scripts/catalogue/b.test.ts', 'scripts/catalogue/cli.process.test.ts']);
    expect(pick(['scripts/webDelivery/w.ts'])).toEqual(['scripts/webDelivery/w.test.ts']);
    // A file no test names (a Python helper, a fixture read from a directory) runs its whole pipeline folder.
    expect(pick(['scripts/catalogue/helper.py'])).toEqual(['scripts/catalogue/a.test.ts', 'scripts/catalogue/b.test.ts', 'scripts/catalogue/cli.process.test.ts']);
    // A deleted module still selects the test that imported it.
    rmSync(resolve(root, 'scripts/catalogue/b.ts'));
    expect(pick(['scripts/catalogue/b.ts'])).toContain('scripts/catalogue/b.test.ts');
    // The landing adds every mandatory guard to the related tests.
    const all = [...files.filter(file => file.endsWith('.test.ts')), ...UNIT_GUARDS.map(([file]) => file)];
    const landing = selectUnitFiles(pick(['scripts/catalogue/a.ts']), all);
    for (const [guard] of UNIT_GUARDS) expect(landing).toContain(guard);
    expect(landing).not.toContain('scripts/catalogue/b.test.ts');
    expect(landing).not.toContain('scripts/webDelivery/w.test.ts');
  });

  it('runs every test of a selected group for shared infrastructure, a full run or an unknown base', () => {
    const { root, files } = pipelineRoot();
    const tests = files.filter(file => file.endsWith('.test.ts'));
    const reason = unitFallback({}, ['scripts/catalogue/a.ts', 'scripts/gate.mjs']);
    expect(reason).toContain('shared test infrastructure');
    expect([...scriptGroupSelection(both, files, ['scripts/catalogue/a.ts', 'scripts/gate.mjs'], reason, root).selected].sort()).toEqual(tests);
    expect([...scriptGroupSelection(both, files, null, null, root).selected].sort()).toEqual(tests);
    expect(scriptGroupSelection(both, files, ['vitest.config.ts'], unitFallback({}, ['vitest.config.ts']), root).lines.join('\n')).toMatch(/PLAN_UNITS offline-pipelines: all 4 tests/);
    // An unselected group contributes nothing.
    expect([...scriptGroupSelection(['editor-unit', 'offline-pipelines'], files, ['scripts/catalogue/a.ts'], null, root).selected]).not.toContain('scripts/generalImageWorker/worker.test.ts');
  });

  it('follows only literal imports in ordinary sources, so a path inventory is not a dependency', () => {
    const root = temporaryRoot();
    for (const [path, text] of Object.entries({
      'scripts/catalogue/inventory.ts': "export const FILES = ['scripts/catalogue/x.ts'];",
      'scripts/catalogue/x.ts': 'export {};',
      'scripts/catalogue/inventory.test.ts': "import './inventory';",
    })) { mkdirSync(resolve(root, path, '..'), { recursive: true }); writeFileSync(resolve(root, path), text); }
    const result = relatedScriptTests({ tests: ['scripts/catalogue/inventory.test.ts'], changed: ['scripts/catalogue/x.ts'], root });
    // Not reached through the inventory string; the folder fallback still runs the folder's tests.
    expect(result.reasons.get('scripts/catalogue/inventory.test.ts')).toContain('its folder runs');
  });

  it('narrows a real catalogue CLI change well below the whole offline corpus', () => {
    const files = listFiles();
    const result = scriptGroupSelection(['editor-unit', 'offline-pipelines'], files, ['scripts/catalogue/cli.ts'], null);
    const corpus = files.filter(file => /\.test\.tsx?$/.test(file) && classifyUnitTest(file) === 'offline-pipelines');
    expect(result.selected.size).toBeGreaterThan(0);
    expect(result.selected.size).toBeLessThan(corpus.length / 4);
    for (const file of result.selected) expect(classifyUnitTest(file)).toBe('offline-pipelines');
  });
});

describe('landing stops and deterministic reruns', () => {
  const fixture = (name: string, extra: Partial<GateStep> = {}): GateStep => ({ name, command: 'fixture', args: [], env: {}, overlapGroup: 'landing', ...extra });

  it('does not rerun a deterministic check that reported a verdict, but reruns one that crashed', async () => {
    const lint = fixture('lint', { deterministic: true });
    expect(retriesAfterFailure(lint, 1, 'src/a.ts:1 error  Strings must use singlequote')).toBe(false);
    expect(retriesAfterFailure(lint, 134, '')).toBe(true);
    expect(retriesAfterFailure(lint, 1, 'FATAL ERROR: Reached heap limit - JavaScript heap out of memory')).toBe(true);
    expect(retriesAfterFailure(fixture('unit:source-1'), 1, 'FAIL x')).toBe(true);
    const calls: string[] = [];
    const result = await runSteps([lint, fixture('peer')], false, async step => { calls.push(step.name); return { code: step.name === 'lint' ? 1 : 0, output: 'error  rule' }; });
    expect(calls).toEqual(['lint', 'peer']);
    expect(result.results.map(row => [row.name, row.code])).toEqual([['lint', 1], ['peer', 0]]);
  });

  it('cancels running and waiting steps at the first deterministic red verdict while keeping the overlap', async () => {
    const events: string[] = [];
    const steps = [fixture('typecheck', { deterministic: true, serialGroup: 'static' }), fixture('lint', { deterministic: true, serialGroup: 'static' }),
      fixture('unit:process-1'), fixture('bundle', { after: ['unit:process-1'] }), fixture('unit:real-catalogue', { overlapGroup: undefined })];
    const result = await runSteps(steps, false, (step, signal) => new Promise(done => {
      events.push(`start:${step.name}`);
      if (step.name === 'typecheck') { setImmediate(() => done({ code: 2, output: 'error TS2322: fixture' })); return; }
      // A long unit shard ends only when the gate cancels it.
      signal?.addEventListener('abort', () => { events.push(`cancel:${step.name}`); done({ code: 143, output: '' }); });
    }), narrowRetry, { stopOnRed: true });
    expect(events).toEqual(['start:typecheck', 'start:unit:process-1', 'cancel:unit:process-1']);
    expect(result.results.map(row => [row.name, row.code])).toEqual([['typecheck', 2]]);
    expect(result.skipped.sort()).toEqual(['bundle', 'lint', 'unit:process-1', 'unit:real-catalogue']);
  });

  it('still gives a failed unit shard its isolated rerun before stopping, and stops after a red batch', async () => {
    const attempts = new Map<string, number>();
    const steps = [fixture('unit:source-1'), fixture('typecheck', { deterministic: true }), fixture('unit:real-catalogue', { overlapGroup: undefined })];
    const run = (secondPasses: boolean) => runSteps(steps, false, async step => {
      const attempt = (attempts.get(step.name) ?? 0) + 1; attempts.set(step.name, attempt);
      return { code: step.name === 'unit:source-1' && (attempt === 1 || !secondPasses) ? 1 : 0, output: 'FAIL fixture' };
    }, step => step, { stopOnRed: true });
    const recovered = await run(true);
    expect(recovered.results.map(row => row.code)).toEqual([0, 0, 0]);
    attempts.clear();
    const red = await run(false);
    expect(attempts.get('unit:source-1')).toBe(2);
    expect(red.results.map(row => row.name)).toEqual(['unit:source-1', 'typecheck']);
    expect(red.skipped).toEqual(['unit:real-catalogue']);
  });

  it('stops on red for the lander scoped run or on request, never for a full or diagnostic run', () => {
    expect(parseOptions(['--stop-on-red']).stopOnRed).toBe(true);
    expect(parseOptions([]).stopOnRed).toBe(false);
    expect(stopsOnRed({}, { GIMPSHOP_LANDER: '1' })).toBe(true);
    expect(stopsOnRed({}, {})).toBe(false);
    expect(stopsOnRed({ full: true }, { GIMPSHOP_LANDER: '1' })).toBe(false);
    expect(stopsOnRed({ only: 'editor-unit' }, { GIMPSHOP_LANDER: '1' })).toBe(false);
    expect(stopsOnRed({ stopOnRed: true }, {})).toBe(true);
  });

  it('the lander gate stops at a red typecheck without running the unit command waiting on the checks', () => {
    const npmBody = 'if [ "$2" = typecheck ]; then echo "error TS2322: fixture"; exit 2; fi; echo ok';
    const lander = { GIMPSHOP_LANDER: '1', GATE_SCOPE: 'scoped', GATE_PINS_ONLY: 'generated' };
    const result = gateCli([], 'exit 0', npmBody, undefined, { env: lander });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('STOP_ON_RED');
    expect(result.stdout).toContain('=== STOP typecheck is red');
    expect(result.stdout).toContain('FAIL typecheck: error TS2322: fixture');
    expect(result.stdout).not.toContain('=== unit:all: ');
    expect(result.stdout).not.toContain('typecheck: failed while overlapped');
    const plain = gateCli([], 'exit 0', npmBody);
    expect(plain.stdout).not.toContain('=== STOP ');
    expect(plain.stdout).toContain('=== unit:all: ');
  });
});

describe('the gate critical path (discovery overlap, shard layout, lander timeouts, mass-failure reruns)', () => {
  const lander = { GIMPSHOP_LANDER: '1', GATE_SCOPE: 'scoped', GATE_PINS_ONLY: 'generated' };
  const fixture = (name: string, extra: Partial<GateStep> = {}): GateStep => ({ name, command: 'fixture', args: [], env: {}, overlapGroup: 'landing', ...extra });

  it('starts typecheck and build while unit discovery is still running, and keeps fail-fast discovering first', () => {
    // Causal, not timed: discovery cannot answer until the build's own process has started (it writes a marker named
    // after its script, `npm run build` or `npx vite build`), and the gate prints a step's header before spawning it.
    // A gate that held the checks behind discovery would leave the wait to its cap and record the timeout.
    const marks = temporaryRoot();
    const waitForChecks = `i=0; while [ ! -f "$GATE_FIXTURE_MARKS/typecheck" ] || [ ! -f "$GATE_FIXTURE_MARKS/build" ]; do i=$((i+1)); if [ $i -gt 300 ]; then : > "$GATE_FIXTURE_MARKS/timed-out"; break; fi; sleep 0.05; done; `;
    const plain = gateCli(['--full'], 'exit 0', 'case "$2" in typecheck|build) : > "$GATE_FIXTURE_MARKS/$2";; esac; echo checked', undefined,
      { env: { ...lander, GATE_FIXTURE_MARKS: marks }, shardingHost: true, discoveryPrefix: waitForChecks });
    expect(plain.status, plain.stdout).toBe(0);
    expect(existsSync(resolve(marks, 'timed-out')), 'discovery waited out its cap: the checks did not start beside it').toBe(false);
    expect(plain.stdout).toContain('(beside the checks)');
    expect(plain.stdout.indexOf('=== typecheck:')).toBeLessThan(plain.stdout.indexOf('=== unit-discovery wall='));
    expect(plain.stdout.indexOf('=== build:')).toBeLessThan(plain.stdout.indexOf('=== unit-discovery wall='));
    expect(plain.stdout).toContain('GATE_RESULT=GREEN');
    const serial = gateCli(['--full', '--fail-fast'], 'exit 0', 'echo checked', undefined, { shardingHost: true });
    expect(serial.status, serial.stdout).toBe(0);
    expect(serial.stdout).not.toContain('(beside the checks)');
    expect(serial.stdout.indexOf('=== unit-discovery wall=')).toBeLessThan(serial.stdout.indexOf('=== typecheck:'));
  });

  it('stops a lander landing on a red discovery even though the checks already started', () => {
    // Only discovery is red: `desktop:test` (`npx vitest run --root desktop`) shares the stub and would race it.
    const redDiscovery = 'for arg do if [ "$arg" = desktop ]; then exit 0; fi; done; exit 3';
    const result = gateCli([], 'exit 0', 'sleep 1; echo checked', redDiscovery, { env: lander, shardingHost: true });
    expect(result.status).toBe(1);
    expect(result.stdout).toContain('=== STOP unit-discovery is red');
    expect(result.stdout).toContain('GATE_RESULT=RED:unit-discovery');
    expect(result.stdout).not.toContain('=== unit:all: ');
    expect(result.stdout).toContain('unit=unproven');
  });

  it('lets steps join the running batch once known, honouring their dependencies and the stop on red', async () => {
    const events: string[] = [];
    let release!: (value: { steps: GateStep[]; stop?: string }) => void;
    const later = new Promise<{ steps: GateStep[]; stop?: string }>(resolve => { release = resolve; });
    const run = runSteps([fixture('typecheck'), fixture('chunk-evaluation')], false, async step => {
      events.push(`start:${step.name}`);
      if (step.name === 'typecheck') release({ steps: [fixture('unit:process-1'), fixture('unit:browsers', { after: ['chunk-evaluation'] })] });
      await new Promise(resolve => setImmediate(resolve));
      events.push(`end:${step.name}`);
      return { code: 0, output: '' };
    }, narrowRetry, { extend: { group: 'landing', steps: later } });
    const result = await run;
    expect(result.results.map(row => row.name)).toEqual(['typecheck', 'chunk-evaluation', 'unit:process-1', 'unit:browsers']);
    expect(events.indexOf('start:unit:process-1')).toBeLessThan(events.indexOf('end:chunk-evaluation'));
    expect(events.indexOf('end:chunk-evaluation')).toBeLessThan(events.indexOf('start:unit:browsers'));

    const stopped = await runSteps([fixture('typecheck')], false, (step, signal) => new Promise(done => {
      signal?.addEventListener('abort', () => done({ code: 143, output: '' }));
    }), narrowRetry, { stopOnRed: true, extend: { group: 'landing', steps: Promise.resolve({ steps: [], stop: 'unit-discovery' }) } });
    expect(stopped.results).toEqual([]);
    expect(stopped.skipped).toEqual(['typecheck']);

    await expect(runSteps([fixture('typecheck')], false, async () => ({ code: 0, output: '' }), narrowRetry,
      { extend: { group: 'landing', steps: Promise.resolve({ steps: [fixture('unit:browsers', { after: ['chunk-evaluation'] })] }) } })).rejects.toThrow('precede');
  });

  it('gives lander unit runs three times the test timeout and leaves other runs at the base', () => {
    expect(unitTimeoutArgs({ GIMPSHOP_LANDER: '1' })).toEqual(['--testTimeout=90000']);
    expect(unitTimeoutEnv({ GIMPSHOP_LANDER: '1' })).toEqual({ GATE_TEST_TIMEOUT_SCALE: '3' });
    expect(unitTimeoutArgs({})).toEqual([]);
    expect(unitTimeoutEnv({})).toEqual({});
    const npmBody = 'if [ "$2" = test:parallel ]; then printf "unit-args=%s scale=%s\\n" "$*" "$GATE_TEST_TIMEOUT_SCALE"; fi';
    const landing = gateCli([], 'exit 0', npmBody, undefined, { env: lander, shardingHost: true });
    expect(landing.status, landing.stdout).toBe(0);
    const line = landing.stdout.split('\n').find(row => row.startsWith('unit-args='));
    expect(line).toContain('--testTimeout=90000');
    expect(line).toContain('scale=3');
    expect(landing.stdout).toContain('PLAN_LAYOUT timeout=3x (lander)');
    const plain = gateCli([], 'exit 0', npmBody, undefined, { shardingHost: true });
    expect(plain.stdout.split('\n').find(row => row.startsWith('unit-args='))).not.toContain('--testTimeout');
    expect(plain.stdout.split('\n').find(row => row.startsWith('unit-args='))).toMatch(/ scale=$/);
  });

  it('prints the shard layout in the plan', () => {
    const plan = gateCli(['--plan'], 'exit 0', 'echo checked', undefined, { env: { ...lander, GATE_PROCESS_SHARDS: '6' } });
    expect(plan.status, plan.stdout).toBe(0);
    expect(plan.stdout).toMatch(/PLAN_LAYOUT (?:discovery=beside typecheck and build source=\d process=\d \(load-aware[^)]*\) \(GATE_PROCESS_SHARDS\)|serial)/);
    expect(layoutLines({}, { source: 2, process: 8, parallel: true }, {})).toEqual([
      'PLAN_LAYOUT discovery=beside typecheck and build source=2 process=8 packing=longest recorded duration first',
      'PLAN_LAYOUT catalogue=4 parts in their own source shard, beside the other shards; browsers shard after chunk-evaluation',
      'PLAN_LAYOUT timeout=1x; an overlapped failure reruns after every shard, one file per child, and must pass',
    ]);
    expect(layoutLines({ failFast: true }, { source: 2, process: 8, parallel: true }, {})[0]).toContain('discovery=first');
    expect(gateCli(['--plan'], 'exit 0', 'echo checked', undefined, { env: { GATE_PROCESS_SHARDS: '0' } }).status).toBe(1);
  });

  it('sizes process controllers to the load under the lander only, and records it in the plan', () => {
    const sized = { source: 2, process: 8, parallel: true };
    expect(landerCapacity(sized, 18, 4, { GIMPSHOP_LANDER: '1' })).toEqual({ ...sized, process: 4, configuredProcess: 8, load1: 4 });
    expect(landerCapacity(sized, 18, 165.7, { GIMPSHOP_LANDER: '1' }).process).toBe(3);
    expect(landerCapacity(sized, 18, 0, { GIMPSHOP_LANDER: '1' }).process).toBe(6);
    expect(landerCapacity({ ...sized, process: 2 }, 18, 0, { GIMPSHOP_LANDER: '1' }).process).toBe(2);
    expect(landerCapacity(sized, 18, 165.7, {})).toBe(sized);
    expect(layoutLines({}, landerCapacity(sized, 18, 52.25, { GIMPSHOP_LANDER: '1' }), {})[0])
      .toBe('PLAN_LAYOUT discovery=beside typecheck and build source=2 process=3 (load-aware: configured 8, load1 52.3) packing=longest recorded duration first');
    const plan = gateCli(['--plan'], 'exit 0', 'echo checked', undefined, { env: lander });
    expect(plan.stdout).toMatch(/PLAN_LAYOUT (?:serial|.* \(load-aware)/);
  });

  it('reruns failed files one per Vitest child after every shard and still requires every file to pass', () => {
    const failFirst = String.raw`if [ "$2" = test:parallel ] && [ ! -f tried ]; then touch tried; node -e 'const fs=require("fs");const o=process.argv.find(a=>a.startsWith("--outputFile=")).slice(13);const r=JSON.parse(fs.readFileSync(o,"utf8"));r.testResults.slice(0,3).forEach(t=>{t.status="failed"});r.success=false;fs.writeFileSync(o,JSON.stringify(r))' -- "$@"; exit 1; fi; if [ "$2" = test:parallel ]; then printf "files=%s\n" "$GATE_UNIT_FILES"; fi`;
    const recovered = gateCli(['--full'], 'exit 0', failFirst);
    expect(recovered.status, recovered.stdout).toBe(0);
    expect(recovered.stdout).toMatch(/unit:all: .*\(alone, 3 failed file\(s\), one at a time\)/);
    const chunks = recovered.stdout.split('\n').filter(line => line.startsWith('files=[')).map(line => JSON.parse(line.slice('files='.length)) as string[]);
    // Only the 3 failed files rerun, one per Vitest child, each exactly once, after the shard and its peers settled.
    expect(chunks.map(chunk => chunk.length)).toEqual([1, 1, 1]);
    expect(new Set(chunks.flat()).size).toBe(3);
    expect(recovered.stdout.indexOf('failed while overlapped')).toBeGreaterThan(recovered.stdout.indexOf('=== chunk-evaluation exit='));
    expect(recovered.stdout).toContain('GATE_RESULT=GREEN');

    const alwaysRed = String.raw`if [ "$2" = test:parallel ]; then node -e 'const fs=require("fs");const o=process.argv.find(a=>a.startsWith("--outputFile=")).slice(13);const r=JSON.parse(fs.readFileSync(o,"utf8"));r.testResults.slice(0,3).forEach(t=>{t.status="failed"});r.success=false;fs.writeFileSync(o,JSON.stringify(r))' -- "$@"; exit 1; fi`;
    const red = gateCli(['--full'], 'exit 0', alwaysRed);
    expect(red.status).toBe(1);
    expect(red.stdout).toContain('one at a time');
    expect(red.stdout).toContain('unit=unproven');
  }, 120_000);
});

describe('the production build and the checks that read it', () => {
  it('are needed by anything the build or those checks take in', () => {
    for (const file of ['src/App.tsx', 'src/App.test.tsx', 'src/index.css', 'public/_headers', 'index.html', 'package.json', 'package-lock.json', 'tailwind.config.js', 'postcss.config.js',
      'vite.config.ts', 'tsconfig.app.json', '.env.production', 'native/heal-wasm/heal.wasm', 'scripts/bundle-baseline.json', 'scripts/bundle-growth-allowances.json',
      'scripts/chunk-policy.ts', 'scripts/sw-build.ts', 'scripts/check-bundle-budget.ts', 'scripts/worker-closure-guard.ts', 'scripts/check-chunk-evaluation.ts', 'scripts/inspect-client-privacy-dist.ts', 'scripts/remote-model-artifacts.ts', 'scripts/gate/build.mjs']) {
      expect(artifactReason({}, ['docs/example.md', file]), file).toBe(`changed: ${file}`);
    }
    expect(artifactReason({ full: true }, [])).toBe('full');
    expect(artifactReason({}, null)).toBe('changed files unknown');
  });

  it('are not needed by documents, script tests, pins or scripts nothing in the build imports', () => {
    expect(artifactReason({}, ['docs/example.md', 'README.md', 'scripts/gate.test.ts', 'tests/e2e/example.spec.ts', 'scripts/check-docs.ts', 'scripts/featureProjects/workingSet/editor-source.json'])).toBeNull();
    expect(artifactReason({}, [])).toBeNull();
  });

  it('leave the plan together, and only for a scoped gate', () => {
    expect(staticSteps({ full: false, artifact: false }).map(step => step.name)).toEqual(staticSteps({ full: false }).map(step => step.name).filter(name => name !== 'build'));
    expect(staticSteps({ full: true, artifact: false }).map(step => step.name)).toContain('build');
    const quiet = gateCli(['--plan'], 'exit 0', 'echo ok', undefined, { changedPath: 'docs/example.md' });
    expect(quiet.stdout).toContain('SKIP build, privacy-inspection, bundle-budget, chunk-evaluation: no changed file');
    const touched = gateCli(['--plan'], 'exit 0', 'echo ok', undefined, { changedPath: 'src/App.tsx' });
    expect(touched.stdout).toContain('SELECT build, privacy-inspection, bundle-budget, chunk-evaluation: changed: src/App.tsx');
    // The agentic steps start after the web build and must never be selected without it.
    expect(touched.stdout).toContain('SELECT agentic: changed: src/App.tsx');
  });

  it('a gate run without them stays green, and says so', () => {
    const run = gateCli([], 'exit 0', 'echo ok', undefined, { changedPath: 'docs/example.md' });
    expect(run.stdout, run.stderr).toContain('GATE_RESULT=GREEN');
    expect(run.stdout).not.toMatch(/=== (?:build|privacy-inspection|bundle-budget|chunk-evaluation)\b/);
  }, 120_000);
});

it('a failing privacy inspection of either artifact turns the landing red', () => {
  const leak = (when: string) => `case "$*" in *inspect-client-privacy-dist*) if [ ${when} ]; then echo "Client privacy dist inspection failed:"; exit 1; fi;; esac; echo ok`;
  const web = gateCli([], 'exit 0', leak('-z "$GIMPSHOP_PRIVACY_DIST"'), undefined, { changedPath: 'src/App.tsx' });
  expect(web.status).toBe(1);
  expect(web.stdout).toContain('GATE_RESULT=RED:privacy-inspection scope');
  const agentic = gateCli([], 'exit 0', leak('"$GIMPSHOP_PRIVACY_DIST" = .tmp/gate-agentic'), undefined, { changedPath: 'src/lib/security/cspPolicy.ts' });
  expect(agentic.status).toBe(1);
  expect(agentic.stdout).toContain('GATE_RESULT=RED:agentic:privacy-inspection scope');
}, 120_000);

describe('the agentic chunk step', () => {
  const askSource = 'src/ui/automation/agentRun/generalImage/GeneralImageTaskEntry.tsx';

  it('is selected by any source the build can hold, and by none of what it cannot', () => {
    // The first two landed the project-page cycle that kept Ask from opening in the desktop build (2026-12-22).
    for (const file of ['src/ui/projects/families-lazy/ProjectProductFamiliesGrid.tsx', 'src/lib/library/types.ts', 'src/a-new-folder/new.ts',
      'src/driver/parts/canvas.part.ts', 'package-lock.json', 'scripts/worker-build-gate.ts', askSource, 'src/ui/canvas/agent/partner/askSetFullSizeKeep.ts', 'src/lib/automation/generalImage/types.ts',
      'src/lib/automation/agent/creativePartner/documentUnits.ts', 'src/automationRuntime/generalImage/generalImageMethods.ts',
      'vite.config.ts', 'scripts/chunk-policy.ts', 'scripts/check-chunk-evaluation.ts', 'src/lib/security/cspPolicy.ts', 'scripts/inspect-client-privacy-dist.ts']) {
      expect(agenticSteps({}, [file]).lines).toEqual([`SELECT agentic: changed: ${file}`]);
    }
    expect(agenticSteps({ full: true }, ['docs/example.md']).lines).toEqual(['SELECT agentic: full']);
    expect(agenticSteps({}, null).lines).toEqual(['SELECT agentic: changed files unknown']);
    for (const file of ['scripts/catalogue/run.ts', 'scripts/gate.mjs', 'scripts/bundle-baseline.json', 'scripts/chunk-policy.test.ts', askSource.replace('.tsx', '.test.tsx'), 'docs/vite.config.ts']) {
      expect(agenticSteps({}, [file])).toEqual({ lines: ['SKIP agentic: no changed file reaches the agentic build or its checks'], steps: [] });
    }
    expect(agenticSteps({ only: 'editor-unit' }, [askSource])).toEqual({ lines: [], steps: [] });
  });

  it('counts a note or test that a source imports, a file outside src/ that one reads, and every public file', () => {
    const root = temporaryRoot();
    mkdirSync(resolve(root, 'src'), { recursive: true });
    writeFileSync(resolve(root, 'src/a.ts'), "import './help.md?raw';\nimport { x } from './b.test';\nimport data from '../data/list.json';\n");
    const files = ['src/help.md', 'src/b.test.ts', 'data/list.json', 'public/notes.md'];
    expect(files.map(file => agenticReason({}, [file], root))).toEqual(files.map(file => `changed: ${file}`));
    expect(['src/other.md', 'src/c.test.ts', 'data/other.json'].map(file => agenticReason({}, [file], root))).toEqual([null, null, null]);
  });

  it('builds the agentic artifact in its own folder after the web build, then checks every static cycle and the privacy boundary in it', () => {
    const { steps } = agenticSteps({}, [askSource]);
    expect(steps.map(step => [step.name, step.after])).toEqual([['agentic:build', ['build']], ['agentic:chunk-cycles', ['agentic:build']], ['agentic:privacy-inspection', ['agentic:build']]]);
    expect(steps[1].args).toEqual(['vite-node', 'scripts/check-chunk-evaluation.ts', '--whole-manifest', '.tmp/gate-agentic']);
    for (const step of steps) expect(step.env).toMatchObject({ VITE_AGENTIC_BUILD: 'true', GIMPSHOP_BUILD_OUT_DIR: '.tmp/gate-agentic' });
    // Without this the inspection would read the web dist and pass on the wrong artifact.
    expect(steps[2].env).toMatchObject({ GIMPSHOP_PRIVACY_DIST: '.tmp/gate-agentic' });
  });

  it('turns the landing red when the agentic chunks form a cycle, and leaves other landings alone', () => {
    const cyclic = 'case "$*" in *--whole-manifest*) echo "Static import cycles across the manifest (1):"; exit 1;; esac; echo ok';
    const green = gateCli([], 'exit 0', 'echo ok', undefined, { changedPath: askSource });
    expect(green.status, green.stdout).toBe(0);
    for (const name of ['agentic:build', 'agentic:chunk-cycles']) expect(green.stdout).toContain(`=== ${name} exit=0`);
    const red = gateCli([], 'exit 0', cyclic, undefined, { changedPath: askSource });
    expect(red.status).toBe(1);
    expect(red.stdout).toContain('GATE_RESULT=RED:agentic:chunk-cycles');
    const other = gateCli([], 'exit 0', cyclic, undefined, { changedPath: 'docs/example.md' });
    expect(other.status, other.stdout).toBe(0);
    expect(other.stdout).not.toContain('=== agentic:');
  }, 120_000);
});

describe('the desktop step', () => {
  const root = '/nonexistent-root';
  const names = (steps: { name: string }[]) => steps.map(step => step.name);

  it('is selected by a desktop or host change and by --full, and by nothing else', () => {
    for (const file of ['desktop/src/main.ts', 'src/lib/platform/host/desktopBridgeContract.ts']) {
      expect(desktopSteps({}, [file], root, {}).lines).toEqual([`SELECT desktop: changed: ${file}`]);
    }
    expect(desktopSteps({ full: true }, ['docs/example.md'], root, {}).lines).toEqual(['SELECT desktop: full']);
    expect(desktopSteps({}, null, root, {}).lines).toEqual(['SELECT desktop: changed files unknown']);
    for (const file of ['src/lib/platform/hosting.ts', 'src/App.tsx', 'docs/desktop/notes.md', 'scripts/gate.mjs']) {
      expect(desktopSteps({}, [file], root, {})).toEqual({ lines: ['SKIP desktop: no desktop or host file changed'], steps: [] });
    }
    expect(desktopSteps({ only: 'editor-unit', full: true }, ['desktop/src/main.ts'], root, {})).toEqual({ lines: [], steps: [] });
  });

  it('runs test, tsc and eslint as three steps, and under CI is skipped with a printed line', () => {
    const present = temporaryRoot();
    mkdirSync(resolve(present, 'desktop/node_modules'), { recursive: true });
    const { steps } = desktopSteps({}, ['desktop/src/main.ts'], present, {});
    expect(names(steps)).toEqual(['desktop:test', 'desktop:tsc', 'desktop:eslint']);
    expect(steps.map(step => step.args.join(' '))).toEqual([
      'vitest run --root desktop --maxWorkers=2', 'tsc -p desktop/tsconfig.json', 'eslint desktop']);
    for (const env of [{ CI: 'true' }, { GITHUB_ACTIONS: 'true' }]) {
      expect(desktopSteps({ full: true }, [], present, env)).toEqual({ lines: ['SKIP desktop (ci)'], steps: [] });
    }
  });

  it('is red with the install hint when desktop/node_modules is missing, through the real runner', async () => {
    const { steps } = desktopSteps({ full: true }, [], temporaryRoot(), {});
    expect(names(steps)).toEqual(['desktop:deps']);
    const result = await runSteps(steps, false);
    expect(result.results.map(row => [row.name, row.code])).toEqual([['desktop:deps', 1]]);
    expect(result.results[0].reasons.join('\n')).toContain('ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --prefix desktop');
    expect(DESKTOP_INSTALL_HINT).toContain('cp -cR');
  });

  it('a failing desktop check reaches the runner result', async () => {
    const present = temporaryRoot();
    mkdirSync(resolve(present, 'desktop/node_modules'), { recursive: true });
    const { steps } = desktopSteps({ full: true }, [], present, {});
    const ran = await runSteps(steps, false, async step => ({ code: step.name === 'desktop:tsc' ? 2 : 0, output: step.name === 'desktop:tsc' ? 'Error: type error' : '' }));
    expect(ran.results.map(row => [row.name, row.code])).toEqual([['desktop:test', 0], ['desktop:tsc', 2], ['desktop:eslint', 0]]);
  });

  it('keeps an unrelated landing from selecting the step, and a desktop landing runs all three', () => {
    const quiet = gateCli(['--plan'], 'exit 0', 'echo ok', undefined, { changedPath: 'docs/example.md' });
    expect(quiet.stdout).toContain('SKIP desktop: no desktop or host file changed');
    const touched = gateCli(['--plan'], 'exit 0', 'echo ok', undefined, { changedPath: 'src/lib/platform/host/desktopBridgeContract.ts' });
    expect(touched.stdout).toContain('SELECT desktop: changed: src/lib/platform/host/desktopBridgeContract.ts');
    const onCi = gateCli(['--plan'], 'exit 0', 'echo ok', undefined, { changedPath: 'src/lib/platform/host/desktopBridgeContract.ts', env: { CI: 'true' } });
    expect(onCi.stdout).toContain('SKIP desktop (ci)');
  });

  it('reaches the gate exit code: green when the checks pass, red naming the failing check when one fails', () => {
    const green = gateCli([], 'exit 0', 'echo ok', undefined, { changedPath: 'desktop/src/main.ts' });
    expect(green.status, green.stdout).toBe(0);
    for (const name of ['desktop:test', 'desktop:tsc', 'desktop:eslint']) expect(green.stdout).toContain(`=== ${name} exit=0`);
    const red = gateCli([], 'exit 0', 'if [ "$1" = tsc ]; then echo tsc-red; exit 3; fi', undefined, { changedPath: 'desktop/src/main.ts' });
    expect(red.status).toBe(1);
    expect(red.stdout).toContain('GATE_RESULT=RED:desktop:tsc');
    const skipped = gateCli([], 'exit 0', 'if [ "$1" = tsc ]; then exit 3; fi', undefined, { changedPath: 'docs/example.md' });
    expect(skipped.status, skipped.stdout).toBe(0);
    expect(skipped.stdout).not.toContain('=== desktop:');
  }, 120_000);

  it('a full gate without desktop dependencies is red with the hint, never silent', () => {
    const red = gateCli(['--full'], 'exit 0', 'echo ok', undefined, { desktopDeps: false });
    expect(red.status).toBe(1);
    expect(red.stdout).toContain('GATE_RESULT=RED:desktop:deps');
    expect(`${red.stdout}${red.stderr}`).toContain(DESKTOP_INSTALL_HINT);
  }, 120_000);
});
