import { createHash } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ViteUserConfig } from 'vitest/config';
import { parseCLI } from 'vitest/node';
import qualification from './dependency-qualification.json';

const root = fileURLToPath(new URL('../../', import.meta.url));
const require = createRequire(import.meta.url);
export function withIsolatedSerialProjects(base: ViteUserConfig): ViteUserConfig {
  const processFiles = [
    ...(base.test?.include ?? []).filter((pattern) => !pattern.startsWith('src/')),
    'src/**/*.browser.test.{ts,tsx}',
    'src/**/*.process.test.{ts,tsx}',
    'src/**/*.lint.test.{ts,tsx}',
    'src/lib/automation/provider/**/*.test.{ts,tsx}',
    'src/lib/security/**/*.test.{ts,tsx}',
    'src/lib/automation/spatial/localSegmentation.test.ts',
    // These source tests intentionally load the real Vite/build-budget configuration,
    // whose Rollup dependency loads a native addon. Keep that build-tool boundary in forks.
    'src/lib/automation/benchmark/benchmarkTasks.test.ts',
    'src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts',
  ];

  function candidateAllowed(): boolean {
    try {
      if (!process.argv[1] || realpathSync(process.argv[1]) !== realpathSync(resolve(root, 'node_modules/vitest/vitest.mjs'))) return false;
    } catch { return false; }
    if (process.execArgv.length || process.env.NODE_OPTIONS || process.env.NODE_PATH) return false;
    if (!qualification.candidateNodeMajors.includes(Number(process.versions.node.split('.')[0]))
      || !qualification.candidatePlatforms.includes(process.platform)) return false;
    if (createHash('sha256').update(readFileSync(resolve(root, 'package-lock.json'))).digest('hex') !== qualification.packageLockSha256) return false;
    // jsdom catches optional canvas errors. Installing it changes environment semantics.
    try {
      createRequire(require.resolve('jsdom/package.json')).resolve('canvas');
      return false;
    } catch { /* The reviewed dependency installation has no optional canvas package. */ }
    try {
      const { options } = parseCLI(['vitest', ...process.argv.slice(2)], { allowUnknownOptions: false });
      if (options.config !== undefined
        && (typeof options.config !== 'string'
          || realpathSync(resolve(options.config)) !== realpathSync(resolve(root, 'vitest.config.ts')))) return false;
      if (!['run', 'list'].includes(process.argv[2]) || options.watch === true || options.fileParallelism !== false) return false;
      return !['root', 'workspace', 'project', 'pool', 'poolOptions', 'isolate', 'environment', 'environmentOptions', 'browser', 'sequence', 'runner', 'setupFiles', 'globalSetup', 'mode', 'configLoader', 'shard', 'inspect', 'inspectBrk']
        .some((key) => Reflect.get(options, key) !== undefined);
    } catch {
      return false;
    }
  }

  const settings = {
    environment: base.test?.environment,
    testTimeout: base.test?.testTimeout,
  };
  // Vitest consumes (deletes) scalar defines while initializing each project.
  // Give every project its own object so initialization cannot empty its peer's globals.
  const shared = () => ({ define: { ...base.define }, resolve: base.resolve });
  const setup = typeof base.test?.setupFiles === 'string' ? [base.test.setupFiles] : base.test?.setupFiles ?? [];

  const allowed = candidateAllowed();
  if (!allowed) console.warn('[vitest] Using original forks: isolated threads require a qualified serial CLI run.');
  return allowed ? {
    ...base,
    define: { ...base.define },
    test: {
      ...base.test,
      poolOptions: { threads: { execArgv: ['--no-addons', '--require', resolve(root, 'tests/runner/native-addons-guard.cjs')] } },
      projects: [
        {
          ...shared(),
          test: {
            ...settings,
            name: 'isolated-source',
            pool: 'threads',
            isolate: true,
            poolOptions: { threads: { isolate: true, singleThread: false } },
            sequence: { groupOrder: 0 },
            include: (base.test?.include ?? []).filter((pattern) => pattern.startsWith('src/')),
            exclude: [...base.test?.exclude ?? [], ...processFiles],
            setupFiles: [...setup, './tests/runner/native-addons-guard.setup.ts'],
          },
        },
        {
          ...shared(),
          test: {
            ...settings,
            name: 'process-boundaries',
            pool: 'forks',
            isolate: true,
            poolOptions: { forks: { isolate: true, singleFork: false } },
            sequence: { groupOrder: 1 },
            include: processFiles,
            exclude: base.test?.exclude,
            setupFiles: setup,
          },
        },
      ],
    },
  } : base;
}
