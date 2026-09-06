// Run with each supported Node runtime: node tests/runner/qualify.mjs [--two-source-workers]
// Fixtures stay outside canonical discovery and are removed even after a failed proof.
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
const concurrent = process.argv.includes('--two-source-workers');
const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = mkdtempSync(join(root, 'tests/runner/.qualification-'));
const artifacts = mkdtempSync(join(tmpdir(), concurrent ? 'vitest-two-worker-qualification-' : 'vitest-runner-qualification-'));
const fixtures = {
  'concurrent-handshake.cjs': "const { BroadcastChannel, threadId } = require('node:worker_threads');\nmodule.exports = (environment) => new Promise((resolve, reject) => {\n const channel = new BroadcastChannel('tsp5-proof-' + process.env.TSP5_HANDSHAKE_ID + '-' + environment);\n let peerSeen = false;\n const publish = () => channel.postMessage({ threadId, acknowledged: peerSeen });\n const timer = setInterval(publish, 20);\n const timeout = setTimeout(() => finish(new Error('No concurrent fresh peer completed the BroadcastChannel handshake')), 5000);\n function finish(error) { clearInterval(timer); clearTimeout(timeout); channel.close(); error ? reject(error) : resolve(); }\n channel.onmessage = ({ data }) => { if (data.threadId === threadId) return; peerSeen = true; publish(); if (data.acknowledged) finish(); };\n publish();\n});\n",
  'native-loader.cjs': "module.exports = () => import('./native-state.mjs');\n",
  'native-state.cjs': "const key = Symbol.for('tsp3.native.cjs.evaluations');\nglobalThis[key] = (globalThis[key] || 0) + 1;\nmodule.exports = { evaluations: globalThis[key], counter: 0 };\n",
  'native-state.mjs': "const key = Symbol.for('tsp3.native.esm.evaluations');\nglobalThis[key] = (globalThis[key] || 0) + 1;\nexport const state = { evaluations: globalThis[key], counter: 0 };\n",
  'sentinel.ts': "import { appendFileSync } from 'node:fs';\nimport { createRequire } from 'node:module';\nimport { threadId, isMainThread } from 'node:worker_threads';\nimport { expect, it, vi } from 'vitest';\n\nlet transformedCounter = 0;\nconst require = createRequire(import.meta.url);\ntype NativeState = { evaluations: number; counter: number };\n// Deliberately bypass vite-node to observe Node's actual ESM module cache.\nconst importNative = require('./native-loader.cjs') as () => Promise<{ state: NativeState }>;\n\nexport function registerIsolationSentinel(label: string): void {\n  it('starts with independent native modules, globals, environment, storage, mocks and timers', async () => {\n    if (process.env.TSP5_CONCURRENT === '1') await require('./concurrent-handshake.cjs')(typeof document === 'undefined' ? 'node' : 'dom');\n    const expectedPool = process.env.TSP4_EXPECT_POOL;\n    const auditKey = Symbol.for('gimpshop.runner.nativeAddonAudit');\n    const auditBefore = Reflect.get(globalThis, auditKey);\n    vi.resetModules();\n    vi.restoreAllMocks();\n    vi.unstubAllGlobals();\n    expect(Reflect.get(globalThis, auditKey)).toBe(auditBefore);\n    if (expectedPool === 'threads') {\n      expect(Object.getOwnPropertyDescriptor(globalThis, auditKey)?.configurable).toBe(false);\n      expect(Object.isFrozen(auditBefore)).toBe(true);\n    }\n    if (typeof document !== 'undefined') {\n      expect(document.querySelector('#tsp4-peer-state')).toBeNull();\n      expect(Reflect.get(Element.prototype, 'tsp4PeerState')).toBeUndefined();\n      const element = document.createElement('div');\n      element.id = 'tsp4-peer-state';\n      document.body.append(element);\n      Reflect.set(Element.prototype, 'tsp4PeerState', label);\n    }\n    expect(isMainThread).toBe(expectedPool === 'forks');\n    expect(threadId > 0).toBe(expectedPool === 'threads');\n    expect(Reflect.get(globalThis, 'tsp4FileSentinel')).toBeUndefined();\n    expect(process.env.TSP4_FILE_SENTINEL).toBeUndefined();\n    expect(localStorage.getItem('tsp4-file-sentinel')).toBeNull();\n    expect(transformedCounter).toBe(0);\n    expect(vi.isFakeTimers()).toBe(false);\n    expect(vi.isMockFunction(Math.random)).toBe(false);\n    const cjs = require('./native-state.cjs') as NativeState;\n    const { state: esm } = await importNative();\n    expect(cjs).toEqual({ evaluations: 1, counter: 0 });\n    expect(esm).toEqual({ evaluations: 1, counter: 0 });\n    cjs.counter += 1;\n    esm.counter += 1;\n    transformedCounter += 1;\n    Reflect.set(globalThis, 'tsp4FileSentinel', label);\n    process.env.TSP4_FILE_SENTINEL = label;\n    localStorage.setItem('tsp4-file-sentinel', label);\n    vi.spyOn(Math, 'random').mockReturnValue(0.125);\n    expect(Math.random()).toBe(0.125);\n    vi.useFakeTimers();\n    let timerCalled = false;\n    setTimeout(() => { timerCalled = true; }, 200);\n    vi.advanceTimersByTime(200);\n    expect(timerCalled).toBe(true);\n    const trace = process.env.TSP4_SENTINEL_TRACE;\n    expect(trace).toBeTruthy();\n    appendFileSync(trace!, JSON.stringify({ label, pid: process.pid, threadId, isMainThread }) + '\\n');\n    if (process.env.TSP4_ADDON_PROBE === 'require') {\n      try { require('./not-an-addon.node'); } catch { /* The guard must retain caught attempts. */ }\n      vi.resetModules();\n      vi.restoreAllMocks();\n      vi.unstubAllGlobals();\n    }\n    if (process.env.TSP4_FORCE_FAILURE === '1') expect('failure-diagnostic-sentinel').toBe('intentional-mismatch');\n    // Leave state dirty deliberately; the peer file must still start clean.\n  });\n}\n",
  'node-first.test.ts': "import { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('node-first');\n",
  'node-second.test.ts': "import { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('node-second');\n",
  'dom-first.test.ts': "// @vitest-environment jsdom\nimport { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('dom-first');\n",
  'dom-second.test.ts': "// @vitest-environment jsdom\nimport { registerIsolationSentinel } from './sentinel';\nregisterIsolationSentinel('dom-second');\n",
  'not-an-addon.node': 'Intentional non-addon fixture; must never execute native code.\n',
  'late-cleanup.test.ts': "import { createRequire } from 'node:module';\nimport { beforeAll, expect, it, vi } from 'vitest';\nconst require = createRequire(import.meta.url);\nbeforeAll(() => () => {\n  vi.spyOn(process, 'nextTick').mockImplementation(() => undefined);\n  try { require('./not-an-addon.node'); } catch { /* Deliberately caught after the final audit. */ }\n  vi.resetModules(); vi.restoreAllMocks(); vi.unstubAllGlobals();\n});\nit('finishes before the native attempt in cleanup', () => expect(true).toBe(true));\n",
  'dlopen.test.ts': "import { fileURLToPath } from 'node:url';\nimport { expect, it } from 'vitest';\nit('cannot swallow a direct native loader attempt', () => {\n  try { Reflect.apply(process.dlopen, process, [{}, fileURLToPath(new URL('./not-an-addon.node', import.meta.url))]); } catch { /* Deliberately caught. */ }\n  expect(true).toBe(true);\n});\n",
  'environment.test.ts': "import { expect, it } from 'vitest';\nit('passes before environment teardown', () => expect(true).toBe(true));\n",
  'late-environment.mjs': "import { fileURLToPath } from 'node:url';\nimport { builtinEnvironments } from 'vitest/environments';\nimport { createRequire } from 'node:module';\nconst require = createRequire(import.meta.url);\nexport default {\n  name: 'native-attempt-qualification', transformMode: 'ssr',\n  async setup(global, options) {\n    const environment = await builtinEnvironments.jsdom.setup(global, options);\n    const attempt = () => {\n      try { require(fileURLToPath(new URL('./not-an-addon.node', import.meta.url))); } catch { /* Optional dependencies may catch errors. */ }\n    };\n    if (process.env.TSP4_ENVIRONMENT_ATTEMPT === 'setup') attempt();\n    return { async teardown() { await environment.teardown(global); if (process.env.TSP4_ENVIRONMENT_ATTEMPT === 'teardown') attempt(); } };\n  },\n};\n",
  'vitest.config.ts': "import { resolve } from 'node:path';\nimport { fileURLToPath } from 'node:url';\nimport { defineConfig } from 'vitest/config';\nimport base from '../../../vitest.config';\nconst root = fileURLToPath(new URL('../../../', import.meta.url));\nconst here = fileURLToPath(new URL('.', import.meta.url));\nconst threaded = process.env.TSP4_EXPECT_POOL === 'threads';\nconst setup = typeof base.test?.setupFiles === 'string' ? [base.test.setupFiles] : base.test?.setupFiles ?? [];\nexport default defineConfig({ ...base, test: {\n  ...base.test, projects: undefined, pool: threaded ? 'threads' : 'forks', isolate: true,\n  poolOptions: { threads: { singleThread: false, isolate: true, execArgv: ['--no-addons', '--require', resolve(root, 'tests/runner/native-addons-guard.cjs')] } },\n  include: [resolve(here, '*.test.ts')], exclude: [],\n  setupFiles: threaded ? [...setup, resolve(root, 'tests/runner/native-addons-guard.setup.ts')] : setup,\n} });\n"
};

const results = [];
function run(name, files, pool = 'threads', negative = false, extra = {}, environment = false) {
  const trace = join(artifacts, name + '.jsonl');
  const args = [resolve(root, 'node_modules/vitest/vitest.mjs'), 'run', ...files.map((file) => join(directory, file)), '--config', join(directory, 'vitest.config.ts'), '--no-file-parallelism'];
  if (concurrent && pool === 'threads' && !negative) args.splice(args.indexOf('--no-file-parallelism'), 1, '--file-parallelism', '--maxWorkers=2', '--minWorkers=2');
  if (environment) args.push('--environment', './' + join(directory, 'late-environment.mjs').slice(root.length));
  const child = spawnSync(process.execPath, args, { cwd: root, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 30_000,
    env: { ...process.env, TSP4_EXPECT_POOL: pool, TSP4_SENTINEL_TRACE: trace, TSP5_CONCURRENT: concurrent && pool === 'threads' && !negative ? '1' : '0', TSP5_HANDSHAKE_ID: artifacts, ...extra } });
  const output = (child.stdout ?? '') + (child.stderr ?? '');
  writeFileSync(join(artifacts, name + '.log'), output);
  const passed = negative ? child.status !== null && child.status !== 0 && output.includes('Native addon attempt cannot be swallowed') : child.status === 0;
  const result = { name, exitCode: child.status, passed }; results.push(result);
  if (!passed) throw new Error('Runner qualification failed: ' + name + '; see ' + artifacts);
  if (!negative) {
    const rows = readFileSync(trace, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    if (rows.length !== 4 || new Set(rows.map((row) => row.pid)).size !== (pool === 'forks' ? 4 : 1)
      || new Set(rows.map((row) => row.threadId)).size !== (pool === 'threads' ? 4 : 1)) throw new Error('Fresh worker identity proof failed');
  }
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
} finally {
  rmSync(directory, { recursive: true, force: true });
  const receipt = { concurrent, node: process.version, platform: process.platform,
    packageLockSha256: createHash('sha256').update(readFileSync(join(root, 'package-lock.json'))).digest('hex'), artifacts, results };
  writeFileSync(join(artifacts, 'receipt.json'), JSON.stringify(receipt, null, 2) + '\n');
  process.stdout.write(JSON.stringify(receipt, null, 2) + '\n');
}
