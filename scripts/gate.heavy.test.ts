import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync, chmodSync, readFileSync, copyFileSync, realpathSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { promisify } from 'node:util';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import qualification from '../tests/runner/dependency-qualification.json';
import { unitGroups, TEST_GROUPS, classifyUnitTest, listFiles, snapshotHintLines, staticSteps, UNIT_GUARDS, DESKTOP_INSTALL_HINT, REAL_CATALOGUE_TESTS, landerCapacity, unitTimeoutArgs, unitTimeoutEnv, layoutLines } from './gate.mjs';

vi.mock('node:fs', async (importOriginal) => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, readdirSync: vi.fn(fs.readdirSync) };
});

// A landing gate started with a named base or re-exec exports those vars; fixtures test defaults.
// The lander runs this file with GIMPSHOP_LANDER=1, GATE_SCOPE=scoped and GATE_PINS_ONLY=generated; no case may inherit
// those switches, so every child process starts from `gateFreeEnv()` and sets only what the case wants.
const GATE_CONTROL = /^(?:GATE_\w+|HEAVY_TESTS|GIMPSHOP_LANDER|GIMPSHOP_BUILD_OUT_DIR|UPDATE_\w+_PIN|UPDATE_EDITOR_STORE_SURFACE|VITE_NODE_DEBUG_DUMP)$/;
function gateFreeEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  return { ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !GATE_CONTROL.test(key))), ...extra };
}
const inheritedControl = Object.fromEntries(Object.entries(process.env).filter(([key]) => GATE_CONTROL.test(key)));
beforeEach(() => { for (const key of Object.keys(process.env)) if (GATE_CONTROL.test(key)) delete process.env[key]; });
afterAll(() => { Object.assign(process.env, inheritedControl); });
const unitIds = TEST_GROUPS.map(group => group.id);
const temporary: string[] = [];
afterEach(() => { for (const path of temporary.splice(0)) rmSync(path, { recursive: true, force: true }); });
function temporaryRoot() {
  const root = realpathSync(mkdtempSync(resolve(tmpdir(), 'gate-test-')));
  temporary.push(root);
  return root;
}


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


describe('the failure summary names only real failures', () => {
  const snapshotTest = 'src/lib/automation/agent/agentProviderTurn.test.ts';
  const hint = 'Behavioral provider snapshots require review';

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


it('uses the installed Vitest changed-file CLI through the qualified config', async () => {
  if (!qualification.candidatePlatforms.includes(process.platform)
    || !qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]))) return;
  const selectedFile = CHANGED_FILE;
  const output = await parallelListing('changed files');
  const files = (JSON.parse(output) as { file: string }[]).map(row => row.file.replace(`${process.cwd()}/`, ''));
  expect(files.every(file => file === selectedFile && classifyUnitTest(file) === 'editor-unit')).toBe(true);
}, LIST_TIMEOUT);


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

it.each([[], ['--full']].map(flags => ({ flags })))('retains hosted and artifact checks without suite commands ($flags)', ({ flags }) => {
  const result = gateCli(flags);
  expect(result.status, result.stdout).toBe(0);
  expect(result.stdout).not.toMatch(/npm run (?:test:e2e|ui:census)/);
  expect(result.stdout).toContain('=== hosted:check exit=0');
  expect(result.stdout).toContain('=== chunk-evaluation exit=0');
  // A full gate ends with the heavy tier; a scoped one leaves it to `test:heavy -- --changed`.
  expect(result.stdout.includes('=== heavy exit=0')).toBe(flags.includes('--full'));
  expect(result.stdout.trim().split('\n').at(-1)).toMatch(/ bundle$/);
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

describe('landing stops and deterministic reruns', () => {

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

  it('leave the plan together, and only for a scoped gate', () => {
    expect(staticSteps({ full: false, artifact: false }).map(step => step.name)).toEqual(staticSteps({ full: false }).map(step => step.name).filter(name => name !== 'build'));
    expect(staticSteps({ full: true, artifact: false }).map(step => step.name)).toContain('build');
    const quiet = gateCli(['--plan'], 'exit 0', 'echo ok', undefined, { changedPath: 'docs/example.md' });
    expect(quiet.stdout).toContain('SKIP build, privacy-inspection, bundle-budget, chunk-evaluation: no changed file');
    const touched = gateCli(['--plan'], 'exit 0', 'echo ok', undefined, { changedPath: 'src/App.tsx' });
    expect(touched.stdout).toContain('SELECT build, privacy-inspection, bundle-budget, chunk-evaluation: changed: src/App.tsx');
    // Nothing in the build imports this file, but its name selects the agentic steps, which start after the web build.
    const agentic = gateCli(['--plan'], 'exit 0', 'echo ok', undefined, { changedPath: 'scripts/chunk-policy.json' });
    expect(agentic.stdout).toContain('SELECT agentic: changed: scripts/chunk-policy.json');
    expect(agentic.stdout).toContain('SELECT build, privacy-inspection, bundle-budget, chunk-evaluation: the agentic steps follow it');
  });

  it('a gate run without them stays green, and says so', () => {
    const run = gateCli([], 'exit 0', 'echo ok', undefined, { changedPath: 'docs/example.md' });
    expect(run.stdout, run.stderr).toContain('GATE_RESULT=GREEN');
    expect(run.stdout).not.toMatch(/=== (?:build|privacy-inspection|bundle-budget|chunk-evaluation)\b/);
  }, 120_000);
});

describe('the agentic chunk step', () => {
  const askSource = 'src/ui/automation/agentRun/generalImage/GeneralImageTaskEntry.tsx';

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

it('a failing privacy inspection of either artifact turns the landing red', () => {
  const leak = (when: string) => `case "$*" in *inspect-client-privacy-dist*) if [ ${when} ]; then echo "Client privacy dist inspection failed:"; exit 1; fi;; esac; echo ok`;
  const web = gateCli([], 'exit 0', leak('-z "$GIMPSHOP_PRIVACY_DIST"'), undefined, { changedPath: 'src/App.tsx' });
  expect(web.status).toBe(1);
  expect(web.stdout).toContain('GATE_RESULT=RED:privacy-inspection scope');
  const agentic = gateCli([], 'exit 0', leak('"$GIMPSHOP_PRIVACY_DIST" = .tmp/gate-agentic'), undefined, { changedPath: 'src/lib/security/cspPolicy.ts' });
  expect(agentic.status).toBe(1);
  expect(agentic.stdout).toContain('GATE_RESULT=RED:agentic:privacy-inspection scope');
}, 120_000);
