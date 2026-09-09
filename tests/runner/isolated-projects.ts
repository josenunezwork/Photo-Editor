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
  return withIsolatedProjects(base, false);
}

/** Explicit opt-in: unsupported inputs refuse rather than broadening concurrency. */
export function withTwoSourceWorkerProjects(base: ViteUserConfig): ViteUserConfig {
  return withIsolatedProjects(base, true);
}

function withIsolatedProjects(base: ViteUserConfig, parallel: boolean): ViteUserConfig {
  const browserFiles = 'src/**/*.browser.test.{ts,tsx}';
  const processFiles = [
    ...(base.test?.include ?? []).filter((pattern) => !pattern.startsWith('src/')),
    browserFiles,
    'src/**/*.process.test.{ts,tsx}',
    'src/**/*.lint.test.{ts,tsx}',
    'src/lib/automation/provider/**/*.test.{ts,tsx}',
    'src/lib/security/**/*.test.{ts,tsx}',
    'src/lib/automation/spatial/localSegmentation.test.ts',
    // These source tests intentionally load the real Vite/build-budget configuration,
    // whose Rollup dependency loads a native addon. Keep that build-tool boundary in forks.
    'src/lib/automation/benchmark/benchmarkTasks.test.ts',
    'src/ui/automation/agentRun/look/agentLookBoundary.contract.test.ts',
    // Production observers and tile-integrity callers use fixed-name Node channels/locks.
    // Threads share these resource names; serial routing stays unchanged.
    ...(parallel ? [
      'src/ui/panels/AutomationPanel.agentCommands.test.tsx',
      'src/ui/panels/AutomationPanel.mcpInbox.test.tsx',
      'src/ui/automation/agentRun/creative/partner/context/ProjectContextWorkspaceAdapter.test.tsx',
      'src/ui/automation/agentRun/creative/partner/context/projectContextController.test.ts',
      // Node's native navigator.locks shares gimpshop-library-tile-integrity-v1.
      // creativePartnerBrowserTurn.test.ts is already covered by the provider prefix.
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
    ] : []),
  ];

  function candidateAllowed(): boolean {
    try {
      if (!process.argv[1] || realpathSync(process.argv[1]) !== realpathSync(resolve(root, 'node_modules/vitest/vitest.mjs'))) return false;
    } catch { return false; }
    if (parallel && (!Number.isSafeInteger(qualification.qualifiedBrowserForks)
      || qualification.qualifiedBrowserForks < 1 || qualification.qualifiedBrowserForks > 4)) return false;
    if (parallel && (!Number.isSafeInteger(qualification.qualifiedSourceWorkers)
      || ![2, 4, 6, 8].includes(qualification.qualifiedSourceWorkers))) return false;
    // Vitest applies these after user config and would replace the qualified counts.
    if (parallel && ['VITEST_MAX_THREADS', 'VITEST_MIN_THREADS', 'VITEST_MAX_FORKS', 'VITEST_MIN_FORKS']
      .some((key) => process.env[key] !== undefined)) return false;
    if (parallel && ['UPDATE_MENU_TREE_PIN', 'UPDATE_RECIPE_SURFACE_PIN', 'UPDATE_EDITOR_COMMAND_PIN']
      .some((key) => process.env[key] === '1')) return false;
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
      if (parallel && options.config === undefined) return false;
      if (options.config !== undefined
        && (typeof options.config !== 'string'
          || realpathSync(resolve(options.config)) !== realpathSync(resolve(root, parallel ? 'vitest.parallel.config.ts' : 'vitest.config.ts')))) return false;
      if (!['run', 'list'].includes(process.argv[2]) || options.watch === true || options.fileParallelism !== parallel) return false;
      if (parallel && ['maxWorkers', 'minWorkers', 'maxConcurrency'].some((key) => Reflect.get(options, key) !== undefined)) return false;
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
  if (parallel && !allowed) throw new Error('The two-source-worker configuration requires a qualified runtime, its explicit config, --file-parallelism, and no worker overrides or pin-regeneration modes. Use the canonical serial command: npm test -- --no-file-parallelism.');
  if (!allowed) console.warn('[vitest] Using original forks: isolated threads require a qualified serial CLI run.');
  // Vitest 3 reads fork capacity from the root, and the required CLI fileParallelism
  // overrides project-level false. Unique ordered singleton projects keep every
  // non-browser process boundary exclusive without singleFork worker reuse.
  // Load glob only after admission: older, unqualified Node runtimes retain base.
  const exclusiveFiles = parallel && allowed
    ? [...new Set((require('node:fs') as typeof import('node:fs')).globSync(processFiles, {
      cwd: root, exclude: [...base.test?.exclude ?? [], browserFiles],
    }))].sort()
    : [];
  return allowed ? {
    ...base,
    define: { ...base.define },
    test: {
      ...base.test,
      ...(parallel ? { fileParallelism: true } : {}),
      poolOptions: {
        ...(parallel ? { forks: { minForks: 1, maxForks: qualification.qualifiedBrowserForks, isolate: true } } : {}),
        threads: {
          ...(parallel ? {
            minThreads: qualification.qualifiedSourceWorkers,
            maxThreads: qualification.qualifiedSourceWorkers,
            isolate: true,
          } : {}),
          execArgv: ['--no-addons', '--require', resolve(root, 'tests/runner/native-addons-guard.cjs')],
        },
      },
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
        ...(parallel ? [{
          ...shared(),
          test: {
            ...settings,
            name: 'independent-browsers',
            pool: 'forks' as const,
            isolate: true,
            poolOptions: { forks: { isolate: true, singleFork: false } },
            sequence: { groupOrder: 1 },
            include: [browserFiles],
            exclude: base.test?.exclude,
            setupFiles: setup,
          },
        }, ...exclusiveFiles.map((file, index) => ({
          ...shared(),
          test: {
            ...settings,
            name: `process-boundaries:${file}`,
            pool: 'forks' as const,
            isolate: true,
            poolOptions: { forks: { isolate: true, singleFork: false } },
            sequence: { groupOrder: index + 2 },
            include: [file],
            exclude: base.test?.exclude,
            setupFiles: setup,
          },
        }))] : [{
          ...shared(),
          test: {
            ...settings,
            name: 'process-boundaries',
            pool: 'forks' as const,
            isolate: true,
            poolOptions: { forks: { isolate: true, singleFork: false } },
            sequence: { groupOrder: 1 },
            include: processFiles,
            exclude: base.test?.exclude,
            setupFiles: setup,
          },
        }]),
      ],
    },
  } : base;
}
