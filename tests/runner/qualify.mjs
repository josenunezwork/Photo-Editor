// Run with each supported Node runtime: node tests/runner/qualify.mjs [--two-source-workers]
// Fixtures stay outside canonical discovery and are removed even after a failed proof.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
if (process.argv.slice(2).some((arg) => arg !== '--two-source-workers') || process.argv.slice(2).length > 1) throw new Error('Only --two-source-workers is accepted; worker counts come from dependency-qualification.json.');
const concurrent = process.argv.includes('--two-source-workers');
const root = fileURLToPath(new URL('../../', import.meta.url));
const qualification = JSON.parse(readFileSync(join(root, 'tests/runner/dependency-qualification.json'), 'utf8'));
const sourceWorkers = qualification.qualifiedSourceWorkers;
if (!Number.isSafeInteger(sourceWorkers) || ![2, 4, 6, 8].includes(sourceWorkers)) throw new Error('Invalid qualifiedSourceWorkers declaration.');
const cleanEnv = { ...process.env };
for (const key of ['NODE_OPTIONS', 'NODE_PATH', 'UPDATE_MENU_TREE_PIN', 'UPDATE_RECIPE_SURFACE_PIN', 'UPDATE_EDITOR_COMMAND_PIN',
  'VITEST_MAX_THREADS', 'VITEST_MIN_THREADS', 'VITEST_MAX_FORKS', 'VITEST_MIN_FORKS']) delete cleanEnv[key];
const directory = mkdtempSync(join(root, 'tests/runner/.qualification-'));
const artifacts = mkdtempSync(join(tmpdir(), concurrent ? 'vitest-two-worker-qualification-' : 'vitest-runner-qualification-'));
const fixtures = {
  'concurrent-handshake.cjs': String.raw`const { BroadcastChannel, threadId } = require('node:worker_threads');
const expectedCount = WORKER_COUNT;
module.exports = (environment, label) => new Promise((resolve, reject) => {
  const run = process.env.TSP5_HANDSHAKE_ID;
  const expected = Array.from({ length: expectedCount }, (_, i) => environment + '-peer-' + i);
  const channel = new BroadcastChannel('tsp5-proof-' + run + '-' + environment);
  const members = new Map([[label, threadId]]);
  const ready = new Set();
  let finished = false;
  const withhold = process.env.TSP5_HANDSHAKE_WITHHOLD === '1' && label === expected.at(-1);
  function finish(error) {
    if (finished) return;
    finished = true;
    clearInterval(timer); clearTimeout(timeout); channel.close();
    error ? reject(error) : resolve({ members: [...members].sort(), ready: [...ready].sort() });
  }
  function publish() {
    if (finished) return;
    if (members.size === expectedCount && !withhold) ready.add(label);
    channel.postMessage({ run, environment, label, threadId, ready: ready.has(label) });
    // Publish our own acknowledgement before any peer can observe our departure.
    if (ready.size === expectedCount) finish();
  }
  const timer = setInterval(publish, 20);
  const timeout = setTimeout(() => finish(new Error('No concurrent fresh peers completed the full BroadcastChannel handshake')), 5000);
  channel.onmessage = ({ data }) => {
    if (finished) return;
    if (data.run !== run || data.environment !== environment || !expected.includes(data.label)
      || !Number.isSafeInteger(data.threadId) || data.threadId <= 0
      || (members.has(data.label) && members.get(data.label) !== data.threadId)
      || [...members].some(([peer, id]) => peer !== data.label && id === data.threadId)) {
      finish(new Error('Invalid concurrent peer identity')); return;
    }
    const changed = !members.has(data.label) || (data.ready === true && !ready.has(data.label));
    members.set(data.label, data.threadId);
    if (data.ready === true) ready.add(data.label);
    if (changed) publish();
  };
  if (!expected.includes(label) || threadId <= 0) finish(new Error('Invalid local peer identity'));
  else publish();
});
`.replace('WORKER_COUNT', String(sourceWorkers)),
  'native-loader.cjs': "module.exports = () => import('./native-state.mjs');\n",
  'native-state.cjs': "const key = Symbol.for('tsp3.native.cjs.evaluations');\nglobalThis[key] = (globalThis[key] || 0) + 1;\nmodule.exports = { evaluations: globalThis[key], counter: 0 };\n",
  'native-state.mjs': "const key = Symbol.for('tsp3.native.esm.evaluations');\nglobalThis[key] = (globalThis[key] || 0) + 1;\nexport const state = { evaluations: globalThis[key], counter: 0 };\n",
  'sentinel.ts': "import { appendFileSync } from 'node:fs';\nimport { createRequire } from 'node:module';\nimport { threadId, isMainThread } from 'node:worker_threads';\nimport { expect, it, vi } from 'vitest';\n\nlet transformedCounter = 0;\nconst require = createRequire(import.meta.url);\ntype NativeState = { evaluations: number; counter: number };\n// Deliberately bypass vite-node to observe Node's actual ESM module cache.\nconst importNative = require('./native-loader.cjs') as () => Promise<{ state: NativeState }>;\n\nexport function registerIsolationSentinel(label: string): void {\n  it('starts with independent native modules, globals, environment, storage, mocks and timers', async () => {\n    const handshake = process.env.TSP5_CONCURRENT === '1' ? await require('./concurrent-handshake.cjs')(typeof document === 'undefined' ? 'node' : 'dom', label) : null;\n    const expectedPool = process.env.TSP4_EXPECT_POOL;\n    const auditKey = Symbol.for('gimpshop.runner.nativeAddonAudit');\n    const auditBefore = Reflect.get(globalThis, auditKey);\n    vi.resetModules();\n    vi.restoreAllMocks();\n    vi.unstubAllGlobals();\n    expect(Reflect.get(globalThis, auditKey)).toBe(auditBefore);\n    if (expectedPool === 'threads') {\n      expect(Object.getOwnPropertyDescriptor(globalThis, auditKey)?.configurable).toBe(false);\n      expect(Object.isFrozen(auditBefore)).toBe(true);\n    }\n    if (typeof document !== 'undefined') {\n      expect(document.querySelector('#tsp4-peer-state')).toBeNull();\n      expect(Reflect.get(Element.prototype, 'tsp4PeerState')).toBeUndefined();\n      const element = document.createElement('div');\n      element.id = 'tsp4-peer-state';\n      document.body.append(element);\n      Reflect.set(Element.prototype, 'tsp4PeerState', label);\n    }\n    expect(isMainThread).toBe(expectedPool === 'forks');\n    expect(threadId > 0).toBe(expectedPool === 'threads');\n    expect(Reflect.get(globalThis, 'tsp4FileSentinel')).toBeUndefined();\n    expect(process.env.TSP4_FILE_SENTINEL).toBeUndefined();\n    expect(localStorage.getItem('tsp4-file-sentinel')).toBeNull();\n    expect(transformedCounter).toBe(0);\n    expect(vi.isFakeTimers()).toBe(false);\n    expect(vi.isMockFunction(Math.random)).toBe(false);\n    const cjs = require('./native-state.cjs') as NativeState;\n    const { state: esm } = await importNative();\n    expect(cjs).toEqual({ evaluations: 1, counter: 0 });\n    expect(esm).toEqual({ evaluations: 1, counter: 0 });\n    cjs.counter += 1;\n    esm.counter += 1;\n    transformedCounter += 1;\n    Reflect.set(globalThis, 'tsp4FileSentinel', label);\n    process.env.TSP4_FILE_SENTINEL = label;\n    localStorage.setItem('tsp4-file-sentinel', label);\n    vi.spyOn(Math, 'random').mockReturnValue(0.125);\n    expect(Math.random()).toBe(0.125);\n    vi.useFakeTimers();\n    let timerCalled = false;\n    setTimeout(() => { timerCalled = true; }, 200);\n    vi.advanceTimersByTime(200);\n    expect(timerCalled).toBe(true);\n    const trace = process.env.TSP4_SENTINEL_TRACE;\n    expect(trace).toBeTruthy();\n    appendFileSync(trace!, JSON.stringify({ label, pid: process.pid, threadId, isMainThread, handshake }) + '\\n');\n    if (process.env.TSP4_ADDON_PROBE === 'require') {\n      try { require('./not-an-addon.node'); } catch { /* The guard must retain caught attempts. */ }\n      vi.resetModules();\n      vi.restoreAllMocks();\n      vi.unstubAllGlobals();\n    }\n    if (process.env.TSP4_FORCE_FAILURE === '1') expect('failure-diagnostic-sentinel').toBe('intentional-mismatch');\n    // Leave state dirty deliberately; the peer file must still start clean.\n  });\n}\n",
  'node-first.test.ts': "import { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('node-first');\n",
  'node-second.test.ts': "import { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('node-second');\n",
  'dom-first.test.ts': "// @vitest-environment jsdom\nimport { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('dom-first');\n",
  'dom-second.test.ts': "// @vitest-environment jsdom\nimport { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('dom-second');\n",
  'not-an-addon.node': 'Intentional non-addon fixture; must never execute native code.\n',
  'late-cleanup.test.ts': "import { createRequire } from 'node:module';\nimport { beforeAll, expect, it, vi } from 'vitest';\nconst require = createRequire(import.meta.url);\nbeforeAll(() => () => {\n  vi.spyOn(process, 'nextTick').mockImplementation(() => undefined);\n  try { require('./not-an-addon.node'); } catch { /* Deliberately caught after the final audit. */ }\n  vi.resetModules(); vi.restoreAllMocks(); vi.unstubAllGlobals();\n});\nit('finishes before the native attempt in cleanup', () => expect(true).toBe(true));\n",
  'dlopen.test.ts': "import { fileURLToPath } from 'node:url';\nimport { expect, it } from 'vitest';\nit('cannot swallow a direct native loader attempt', () => {\n  try { Reflect.apply(process.dlopen, process, [{}, fileURLToPath(new URL('./not-an-addon.node', import.meta.url))]); } catch { /* Deliberately caught. */ }\n  expect(true).toBe(true);\n});\n",
  'environment.test.ts': "import { expect, it } from 'vitest';\nit('passes before environment teardown', () => expect(true).toBe(true));\n",
  'late-environment.mjs': "import { fileURLToPath } from 'node:url';\nimport { builtinEnvironments } from 'vitest/environments';\nimport { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport default {\n  name: 'native-attempt-qualification', transformMode: 'ssr',\n  async setup(global, options) {\n    const environment = await builtinEnvironments.jsdom.setup(global, options);\n    const attempt = () => {\n      try { require(fileURLToPath(new URL('./not-an-addon.node', import.meta.url))); } catch { /* Optional dependencies may catch errors. */ }\n    };\n    if (process.env.TSP4_ENVIRONMENT_ATTEMPT === 'setup') attempt();\n    return { async teardown() { await environment.teardown(global); if (process.env.TSP4_ENVIRONMENT_ATTEMPT === 'teardown') attempt(); } };\n  },\n};\n",
  'vitest.config.ts': "import { resolve } from 'node:path';\nimport { fileURLToPath } from 'node:url';\nimport { defineConfig } from 'vitest/config';\nimport base from '../../../vitest.config';\nconst root = fileURLToPath(new URL('../../../', import.meta.url));\nconst here = fileURLToPath(new URL('.', import.meta.url));\nconst threaded = process.env.TSP4_EXPECT_POOL === 'threads';\nconst setup = typeof base.test?.setupFiles === 'string' ? [base.test.setupFiles] : base.test?.setupFiles ?? [];\nexport default defineConfig({ ...base, test: {\n  ...base.test, projects: undefined, pool: threaded ? 'threads' : 'forks', isolate: true,\n  poolOptions: { threads: { ...(process.env.TSP5_CONCURRENT === '1' ? { minThreads: QUALIFIED_WORKERS - (process.env.TSP5_HANDSHAKE_SHORT_POOL === '1' ? 1 : 0), maxThreads: QUALIFIED_WORKERS - (process.env.TSP5_HANDSHAKE_SHORT_POOL === '1' ? 1 : 0) } : {}), singleThread: false, isolate: true, execArgv: ['--no-addons', '--require', resolve(root, 'tests/runner/native-addons-guard.cjs')] } },\n  include: [resolve(here, '*.test.ts')], exclude: [],\n  setupFiles: threaded ? [...setup, resolve(root, 'tests/runner/native-addons-guard.setup.ts')] : setup,\n} });\n"
};
fixtures['vitest.config.ts'] = fixtures['vitest.config.ts'].replaceAll('QUALIFIED_WORKERS', String(sourceWorkers));
if (concurrent) {
  for (const environment of ['node', 'dom']) {
    for (let i = 0; i < sourceWorkers; i++) {
      const label = `${environment}-peer-${i}`;
      fixtures[`${label}.test.ts`] = `${environment === 'dom' ? '// @vitest-environment jsdom\n' : ''}import { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('${label}');\n`;
    }
  }
}

const results = [];
function run(name, files, pool = 'threads', negative = false, extra = {}, environment = false, { peers = false, handshakeNegative = false } = {}) {
  const trace = join(artifacts, name + '.jsonl');
  const args = [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', ...files.map((file) => join(directory, file)), '--config', join(directory, 'vitest.config.ts'), '--no-file-parallelism'];
  if (peers) args.splice(args.indexOf('--no-file-parallelism'), 1, '--file-parallelism');
  if (environment) args.push('--environment', './' + join(directory, 'late-environment.mjs').slice(root.length));
  const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
    env: { ...cleanEnv, TSP4_EXPECT_POOL: pool, TSP4_SENTINEL_TRACE: trace, TSP5_CONCURRENT: peers ? '1' : '0', TSP5_HANDSHAKE_ID: artifacts, TSP5_HANDSHAKE_SHORT_POOL: '0', TSP5_HANDSHAKE_WITHHOLD: '0', ...extra } });
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  writeFileSync(join(artifacts, name + '.log'), output);
  const failure = handshakeNegative ? 'No concurrent fresh peers completed the full BroadcastChannel handshake' : 'Native addon attempt cannot be swallowed';
  const passed = negative || handshakeNegative ? child.status !== null && child.status !== 0 && output.includes(failure) : child.status === 0;
  const result = { name, exitCode: child.status, passed }; results.push(result);
  if (!passed) throw new Error('Runner qualification failed: ' + name + '; see ' + artifacts);
  if (!negative && !handshakeNegative) {
    const rows = readFileSync(trace, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    const expectedLabels = files.map((file) => file.replace('.test.ts', '')).sort();
    if (rows.length !== files.length || JSON.stringify(rows.map((row) => row.label).sort()) !== JSON.stringify(expectedLabels)
      || new Set(rows.map((row) => row.pid)).size !== (pool === 'forks' ? files.length : 1)
      || new Set(rows.map((row) => row.threadId)).size !== (pool === 'threads' ? files.length : 1)) throw new Error('Fresh worker identity proof failed');
    if (peers && rows.some((row) => !row.handshake
      || JSON.stringify(row.handshake.members.map(([label]) => label).sort()) !== JSON.stringify(expectedLabels)
      || new Set(row.handshake.members.map(([, id]) => id)).size !== sourceWorkers
      || JSON.stringify(row.handshake.ready) !== JSON.stringify(expectedLabels))) throw new Error('Full peer acknowledgement proof failed');
  }
}
const refusalMessage = 'The two-source-worker configuration requires a qualified runtime';
function production(name, options = [], environment = {}, refuse = false, serial = false, ordinary = false) {
  const outputFile = join(artifacts, name + '.json');
  const args = [resolve(root, 'node_modules/vitest/vitest.mjs'), 'list',
    ...(ordinary ? [] : serial ? ['--no-file-parallelism'] : ['--config', 'vitest.parallel.config.ts', '--file-parallelism']),
    '--filesOnly', '--json=' + outputFile, ...options];
  const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
    env: { ...cleanEnv, ...environment } });
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  writeFileSync(join(artifacts, name + '.log'), output);
  const passed = refuse ? child.status !== null && child.status !== 0 && output.includes(refusalMessage) : child.status === 0;
  results.push({ name, exitCode: child.status, passed });
  if (!passed) throw new Error('Production runner qualification failed: ' + name + '; see ' + artifacts);
  return refuse ? [] : JSON.parse(readFileSync(outputFile, 'utf8'));
}
function qualifyProduction() {
  const ordinary = production('discovery-default', [], {}, false, false, true);
  const serial = production('discovery-serial', [], {}, false, true);
  const parallel = production('discovery-parallel');
  const files = (rows) => rows.map((row) => row.file).sort();
  const originalFiles = JSON.stringify(files(ordinary));
  if (ordinary.length <= 1000 || originalFiles !== JSON.stringify(files(serial)) || originalFiles !== JSON.stringify(files(parallel))
    || new Set(files(parallel)).size !== parallel.length) throw new Error('Production discovery differs or duplicates files');
  const serialRoutes = new Map(serial.map((row) => [row.file, row.projectName]));
  // Independently pin actual production fixed-name channel/native-lock users.
  // Import-only, mocked and worker-local storage paths do not need this exception.
  const exclusiveResourceTests = [
    'src/ui/panels/AutomationPanel.agentCommands.test.tsx',
    'src/ui/panels/AutomationPanel.mcpInbox.test.tsx',
    'src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx',
    'src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts',
    'src/lib/library/creativeContinuityCompatibility.test.ts',
    'src/lib/library/creativeContinuityDb.test.ts',
    'src/lib/library/creativeContinuityLifecycle.test.ts',
    'src/lib/library/creativeExampleDb.test.ts',
    'src/lib/library/libraryDb.restore.test.ts',
    'src/lib/library/libraryDb.test.ts',
    'src/lib/library/libraryDb.transactionLifecycle.test.ts',
    'src/lib/library/libraryMaintenance.test.ts',
    'src/lib/library/libraryVersionActions.lazy.test.ts',
    'src/lib/library/projectDocuments.test.ts',
    'src/lib/library/projectSyncSidecars.lazy.test.ts',
    'src/state/libraryStore.test.ts',
    'src/ui/automation/agentRun/creative/references/creativeReferenceHost.test.ts',
    'src/ui/automation/agentRun/project/creativeSeriesCanaryCapture.test.ts',
  ];
  // Independent of the runner's shared serial/parallel processFiles declaration:
  // removing an exception from both schedules must still fail qualification.
  const mustFork = (file) => !file.startsWith('src/') || /\.(browser|process|lint)\.test\.tsx?$/.test(file)
    || file.startsWith('src/lib/automation/provider/') || file.startsWith('src/lib/security/')
    || ['src/lib/automation/spatial/localSegmentation.test.ts',
      'src/lib/automation/benchmark/benchmarkTasks.test.ts',
      'src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts'].includes(file);
  for (const row of parallel) {
    const relative = row.file.slice(root.length);
    if (serialRoutes.get(row.file) !== (mustFork(relative) ? 'process-boundaries' : 'isolated-source')) {
      throw new Error('Incorrect serial process boundary route: ' + relative);
    }
    const expected = /\.browser\.test\.tsx?$/.test(relative) ? 'independent-browsers'
      : mustFork(relative) || exclusiveResourceTests.includes(relative)
        ? 'process-boundaries:' + relative : 'isolated-source';
    if (row.projectName !== expected) throw new Error('Incorrect process boundary route: ' + relative);
  }
  const refusals = [
    ['max-workers', ['--maxWorkers=2']], ['min-workers', ['--minWorkers=1']],
    ['pool', ['--pool=forks']], ['isolate', ['--no-isolate']],
    ['environment', ['--environment=node']], ['serial', ['--no-file-parallelism']],
    ['menu-pin', [], { UPDATE_MENU_TREE_PIN: '1' }],
    ['recipe-pin', [], { UPDATE_RECIPE_SURFACE_PIN: '1' }],
    ['editor-pin', [], { UPDATE_EDITOR_COMMAND_PIN: '1' }],
    ['node-options', [], { NODE_OPTIONS: '--no-warnings' }],
    ['max-concurrency', ['--maxConcurrency=1']],
    ['pool-options', ['--poolOptions.threads.maxThreads=1']],
    ['sequence', ['--sequence.concurrent']],
    ['node-path', [], { NODE_PATH: directory }],
    ['max-threads-env', [], { VITEST_MAX_THREADS: '8' }],
    ['min-threads-env', [], { VITEST_MIN_THREADS: '1' }],
    ['max-forks-env', [], { VITEST_MAX_FORKS: '4' }],
    ['min-forks-env', [], { VITEST_MIN_FORKS: '1' }],
  ];
  for (const [name, options, environment] of refusals) production('refuse-' + name, options, environment, true);
}

try {
  for (const [name, contents] of Object.entries(fixtures)) writeFileSync(join(directory, name), contents);
  const clean = ['node-first.test.ts', 'node-second.test.ts', 'dom-first.test.ts', 'dom-second.test.ts'];
  run('clean-forks', clean, 'forks'); run('clean-threads', clean);
  run('caught-require', ['dom-first.test.ts'], 'threads', true, { TSP4_ADDON_PROBE: 'require' });
  run('caught-dlopen', ['dlopen.test.ts'], 'threads', true);
  run('late-cleanup', ['late-cleanup.test.ts'], 'threads', true);
  run('environment-setup', ['environment.test.ts'], 'threads', true, { TSP4_ENVIRONMENT_ATTEMPT: 'setup' }, true);
  run('environment-teardown', ['environment.test.ts'], 'threads', true, { TSP4_ENVIRONMENT_ATTEMPT: 'teardown' }, true);
  if (concurrent) {
    const cohort = (environment) => Array.from({ length: sourceWorkers }, (_, i) => `${environment}-peer-${i}.test.ts`);
    run('concurrent-node', cohort('node'), 'threads', false, {}, false, { peers: true });
    run('concurrent-dom', cohort('dom'), 'threads', false, {}, false, { peers: true });
    run('insufficient-peer-capacity', cohort('node'), 'threads', false, { TSP5_HANDSHAKE_SHORT_POOL: '1' }, false, { peers: true, handshakeNegative: true });
    run('missing-peer-acknowledgement', cohort('node'), 'threads', false, { TSP5_HANDSHAKE_WITHHOLD: '1' }, false, { peers: true, handshakeNegative: true });
    qualifyProduction();
  }
} finally {
  rmSync(directory, { recursive: true, force: true });
  const receipt = { concurrent, qualifiedSourceWorkers: sourceWorkers, qualifiedBrowserForks: qualification.qualifiedBrowserForks, node: process.version, platform: process.platform,
    packageLockSha256: createHash('sha256').update(readFileSync(join(root, 'package-lock.json'))).digest('hex'), artifacts, results };
  writeFileSync(join(artifacts, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  process.stdout.write(JSON.stringify(receipt, null, 2) + '\n');
}
