// @ts-check
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { availableParallelism, totalmem, cpus, loadavg } from 'node:os';
import { shardCapacity, loadAwareProcessShards, planUnitShards, shardStepAfter, validateUnitReport, loadUnitDurations, durationLines, retainUnitDurations } from './gate-unit-shards.mjs';
import { matchingContractTests } from './gate/contractLinks.mjs';
import { importedFiles } from './gate/importedFiles.mjs';
import { ensureQualifiedNode, findInstalledNode, qualifiedNodeVersion as readQualifiedNodeVersion, resolveQualifiedNodeAction } from './gate/nodeRuntime.mjs';
import { viteBin } from './gate/build.mjs';
import { resolveIsolatedPython } from './gate/pythonRuntime.mjs';
import { relatedScriptTests } from './gate/relatedTests.mjs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
/** The real-catalogue parity suite, split by fixture so its parts run side by side in their own source shard. */
export const REAL_CATALOGUE_TESTS = ['mailboxes', 'lockers', 'upgraded', 'designer']
  .map(part => `src/lib/automation/generalImage/methodLocalMarginText.catalogue-${part}.test.ts`);
const REAL_CATALOGUE_PATTERN = /^src\/lib\/automation\/generalImage\/methodLocalMarginText\.catalogue-[^/]+\.test\.ts$/;
/** The required parts plus every further split of them (`catalogue-<fixture>.part<N>.test.ts`) among the discovered
 * test files, so each one shares the parts' trigger and their own source shard. @param {string[]} files */
export function realCatalogueTests(files) {
  return [...new Set([...REAL_CATALOGUE_TESTS, ...files.filter(file => REAL_CATALOGUE_PATTERN.test(file)).sort()])];
}
/** The base Vitest test timeout (vitest.config.ts) and the multiple a lander run gives it. */
const BASE_TEST_TIMEOUT_MS = 30_000;
const LANDER_TIMEOUT_SCALE = 3;

const offlineDirectories = [
  'automationAgentKit', 'cameraIntake', 'campaignEditions', 'campaignLocations', 'campaignReviewChanges',
  'catalogCards', 'catalogue', 'catalogueTone', 'engine-eval', 'featureAnnotate', 'featureProjects', 'graphicsIntake', 'graphicsPack',
  'marketplaceBatch', 'photoCrops', 'photoJudge', 'productFeatures', 'retailReprints', 'retailTickets',
  'studioAssets', 'studioProof', 'webDelivery',
].map(name => `scripts/${name}/`);
const editorScriptTests = new Set([
  // Tooling tests in their own folders under scripts/ (landing and saved-Look digest steps).
  'landing/evidenceIgnore.test.ts',
  'methodLocalDigest/methodLocalDigest.test.ts',
  'agent-invariant-gemini-canary.test.ts',
  'agent-run-gemini-canary.test.ts',
  'agent-run-gemini-replay-canary.test.ts',
  'check-agent-parity.test.ts',
  'check-automation-artifacts.test.ts',
  'check-bundle-budget.startupResidency.test.ts',
  'check-bundle-budget.test.ts',
  'check-chunk-evaluation.test.ts',
  'check-comment-conventions.test.ts',
  'check-docs-indexes.test.ts',
  'check-docs.test.ts',
  'check-hosted-readiness.test.ts',
  'check-section-maps.test.ts',
  'check-segmentation-lazy-boundary.test.ts',
  'check-ui-contract.test.ts',
  'check-vendor-bundle-digest.test.ts',
  'chunk-policy.test.ts',
  'ci-workflows.test.ts',
  'ci-unit-gate.test.ts',
  'clean.process.test.ts',
  'concurrent-capacity-env.test.ts',
  'configure-hosted-runtime.test.ts',
  'gemini-workflow-canary.test.ts',
  'inspect-client-privacy-dist.test.ts',
  'local-ai-companion-plugin.test.ts',
  'mcp-companion.test.ts',
  'openai-automation-image.test.ts',
  'project-analysis-gemini-canary.test.ts',
  'project-target-criteria-gemini-canary.test.ts',
  'provider-cassette-io.test.ts',
  'provider-deadline.test.ts',
  'smoke-hosted-deployment.test.ts',
  'smoke-hosted-functions.test.ts',
  'sw-build.test.ts',
  'vite-close-bundle-boundary.test.ts',
  'vite.config.chunk-policy.test.ts',
  'gate.test.ts',
  'refresh-pins.test.ts',
]);

const hostedCheckPaths = [
  'src/lib/hosted/', 'src/ui/hosted/', 'supabase/', '.env.hosted.example',
  'src/lib/automation/provider/hostedAgentTurnCore', 'src/lib/automation/provider/hostedAgentTransport',
  'src/lib/automation/provider/hostedAgentTurnLimits',
  'scripts/check-hosted-readiness', 'scripts/configure-hosted-runtime', 'scripts/inspect-hosted-dist',
  'scripts/smoke-hosted-deployment', 'scripts/smoke-hosted-functions',
  '.github/workflows/deploy.yml', '.github/workflows/ci.yml', '.github/workflows/nightly.yml',
  '.github/workflows/static-checks.yml', '.github/workflows/hosted-database.yml',
];

/** One classification table drives planning and Vitest exclusions. */
export const TEST_GROUPS = [
  {
    id: 'editor-unit', always: true,
    reason: 'Editor behavior and repository, build, provider and admission guards run on every landing.',
    testPrefixes: ['src/', 'tests/unit/'], testFiles: [...editorScriptTests].map(name => `scripts/${name}`),
    sourcePaths: [],
  },
  {
    id: 'engine-worker', always: false,
    reason: 'The paired image worker depends on its implementation and shared browser contracts.',
    testPrefixes: ['scripts/generalImageWorker/'], testFiles: ['scripts/general-image-worker.collection-journal.contract.test.ts'],
    sourcePaths: ['scripts/general-image-worker', 'scripts/generalImageWorker/', 'src/lib/automation/generalImage/', 'src/automationRuntime/generalImage/'],
  },
  {
    id: 'offline-pipelines', always: false,
    reason: 'Offline authoring pipelines run when their code, fixtures or imported editor contracts change.',
    testPrefixes: offlineDirectories, testFiles: ['scripts/ai-treatment-run.test.ts', 'scripts/retailTickets/cli.test.mjs'],
    sourcePaths: [...offlineDirectories, 'scripts/generalImageWorker/', 'scripts/ai-treatment-run', 'scripts/retailTickets/'],
  },
];

/** @param {string} file @param {string} pattern */
const matches = (file, pattern) => pattern.endsWith('/') ? file.startsWith(pattern) : file === pattern || file.startsWith(`${pattern}.`);

const mandatoryEditorGuards = new Set([
  'scripts/featureProjects/workingSet/entry.process.test.ts',
  'scripts/productFeatures/implementation.process.test.ts',
  'scripts/campaignEditions/core/installation.contract.test.ts',
]);

/** @param {string} file */
export function classifyUnitTest(file) {
  if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) throw new Error(`Not a test file: ${file}`);
  if (mandatoryEditorGuards.has(file)) return 'editor-unit';
  const groups = TEST_GROUPS.filter(group => group.testPrefixes.some(prefix => file.startsWith(prefix)) || group.testFiles.includes(file));
  // A script test no group claims (beside the repository's scripts or in a new script directory) runs with the
  // editor units by default, so a new one never stops the gate before it starts. Overlaps still refuse.
  if (groups.length === 0 && file.startsWith('scripts/')) return 'editor-unit';
  if (groups.length !== 1) throw new Error(`Unclassified or overlapping test: ${file}`);
  return groups[0].id;
}

/** @param {string} [root] @param {string} [folder] @returns {string[]} */
export function listFiles(root = ROOT, folder = 'scripts') {
  if (/^tests\/fixtures\/photos(?:\/|$)/i.test(folder)) return [];
  const result = [];
  for (const entry of readdirSync(resolve(root, folder), { withFileTypes: true })) {
    const file = `${folder}/${entry.name}`;
    if (entry.isDirectory()) result.push(...listFiles(root, file));
    else if (entry.isFile()) result.push(file);
  }
  return result.sort();
}

/** New script tests must have an explicit owner before any gate can run.
 * @param {string[]} files
 */
export function assertClassified(files) {
  for (const file of files.filter(file => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file))) classifyUnitTest(file);
}

/** An unset or blank selector retains the complete canonical corpus.
 * @param {string | undefined} value
 */
export function unitGroups(value) {
  const allowed = TEST_GROUPS.map(group => group.id);
  if (!value?.trim()) return allowed;
  const selected = value.split(',').map(id => id.trim());
  if (selected.some(id => !allowed.includes(id))) throw new Error('GATE_UNIT_GROUPS contains an unknown unit group.');
  return [...new Set(selected)];
}

/** @param {string[]} selected @param {string[]} files */
export function excludedUnitTests(selected, files) {
  assertClassified(files);
  const exact = process.env.GATE_UNIT_FILES ? new Set(JSON.parse(process.env.GATE_UNIT_FILES)) : null;
  return files.filter(file => /\.test\.tsx?$/.test(file)
    && (!selected.includes(classifyUnitTest(file)) || (exact !== null && !exact.has(file))));
}

/** The heavy tier: left out of every unit step; `npm run test:heavy` runs it (see heavySteps). */
const HEAVY_TEST_FILE = /\.heavy\.test\.tsx?$/;
const INFRASTRUCTURE_TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;
const GLOBAL_TEST_SETUP_FILES = new Set([
  'src/test/setup.ts',
  'src/test/typedArrayEquality.ts',
  'src/lib/platform/resourceScope.ts',
]);

/** @param {string} path */
export function isInfrastructure(path) {
  if (INFRASTRUCTURE_TEST_FILE.test(path)) return false;
  return /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(path)
    || /^(?:vite|vitest)(?:[./-])/.test(path)
    || /^scripts\/(?:gate|refresh-pins)(?:[.-]|\/)/.test(path)
    // Global test setup and runner modules affect every test file; narrow fixtures under src/test/
    // trigger only the tests that import them through normal dependency discovery.
    || path.startsWith('tests/runner/') || GLOBAL_TEST_SETUP_FILES.has(path)
    || /^tsconfig.*\.json$/.test(path);
}

/** @param {string[]} argv */
export function parseOptions(argv) {
  let full = false, allowConcurrent = false, plan = false, failFast = false, checkJobs = false, stopOnRed = false;
  /** @type {string | undefined} */
  let only;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--full') full = true;
    else if (arg === '--check-jobs') checkJobs = true;
    else if (arg === '--fail-fast') failFast = true;
    else if (arg === '--stop-on-red') stopOnRed = true;
    else if (arg === '--allow-concurrent') allowConcurrent = true;
    else if (arg === '--plan') plan = true;
    else if (arg === '--only' && argv[index + 1]) only = argv[++index];
    else throw new Error(`Unknown or incomplete gate option: ${arg}`);
  }
  if (only && !TEST_GROUPS.some(group => group.id === only)) throw new Error(`Unknown gate group: ${only}`);
  if (full && only) throw new Error('--full and --only are mutually exclusive.');
  return { full, only, allowConcurrent, plan, failFast, checkJobs, stopOnRed };
}

/** A landing stops at its first red step: `--stop-on-red`, or the lander's scoped run (`GIMPSHOP_LANDER=1`).
 * `--fail-fast` keeps its serial meaning; this keeps the overlapped schedule and cancels what is still running.
 * @param {{ full?: boolean, only?: string, stopOnRed?: boolean }} options @param {Record<string, string | undefined>} [env]
 */
export function stopsOnRed(options, env = process.env) {
  return Boolean(options.stopOnRed || (env.GIMPSHOP_LANDER === '1' && !options.full && !options.only));
}

/**
 * Files that differ from the comparison base, or null when that cannot be known (which runs everything).
 * The base is `origin/main` unless `GATE_BASE` names another commit: during a long unpushed stretch every
 * file differs from `origin/main`, so the commit of the last green gate is the useful comparison.
 * A base that does not resolve yields null.
 * @param {string} [root]
 * @param {string} [baseRef]
 */
export function changedFiles(root = ROOT, baseRef = process.env.GATE_BASE || 'origin/main') {
  const git = (/** @type {string[]} */ args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const base = git(['merge-base', 'HEAD', baseRef]);
  if (base.status !== 0 || !base.stdout.trim()) return null;
  const diff = git(['diff', '--name-only', '-z', '--no-renames', base.stdout.trim(), '--']);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '--exclude=/tests/fixtures/photos/', '-z']);
  if (diff.status !== 0 || untracked.status !== 0) return null;
  return [...new Set((diff.stdout + untracked.stdout).split('\0').filter(Boolean))].sort();
}

/** Scripts the gate starts by name; the closure below adds everything they run through npm. */
export const GATE_SCRIPT_ROOTS = ['gate', 'gate:full', 'verify'];

/** Script names a source text runs through npm, as a command line or as spawn arguments.
 * @param {string} text
 */
export function npmScriptReferences(text) {
  const names = new Set();
  for (const match of text.matchAll(/\bnpm\s+(?:run(?:-script)?\s+([\w:.-]+)|(test|start|stop|restart)\b)/g)) names.add(match[1] ?? match[2]);
  for (const match of text.matchAll(/['"]run(?:-script)?['"]\s*,\s*['"]([\w:.-]+)['"]/g)) names.add(match[1]);
  return names;
}

/** Every script a seed runs, transitively, with the pre and post hooks npm runs around each. A script body that
 * runs a repository file is followed into that file, which may start further scripts by name.
 * @param {Record<string, string>} scripts @param {Iterable<string>} seeds
 * @param {(file: string) => string} [readSource] the text of a repository file, or '' when it is absent
 */
export function scriptClosure(scripts, seeds, readSource = () => '') {
  const reached = new Set();
  const read = new Set();
  const pending = [...seeds];
  for (let name; (name = pending.pop()) !== undefined;) {
    for (const each of [name, `pre${name}`, `post${name}`]) {
      if (reached.has(each)) continue;
      reached.add(each);
      if (typeof scripts[each] !== 'string') continue;
      pending.push(...npmScriptReferences(scripts[each]));
      for (const [file] of scripts[each].matchAll(/\b(?:scripts|tests)\/[\w./-]+\.[cm]?[jt]sx?\b/g)) {
        if (read.has(file)) continue;
        read.add(file);
        pending.push(...npmScriptReferences(readSource(file)));
      }
    }
  }
  return reached;
}

/**
 * Why a package.json edit changes what the tests run, or null when it cannot. Every key except `scripts`
 * counts (dependencies, overrides, engines and the module type change how every test resolves and
 * runs); a script counts only when the gate, Vitest or Playwright reach it by name, so a new or edited
 * alias for people does not force the whole unit corpus.
 * @param {string} before @param {string} after @param {Iterable<string>} references script names the
 * gate's own sources, test configs, runners and tests invoke
 * @param {(file: string) => string} [readSource] follows a reached script into the file it runs
 */
export function manifestChange(before, after, references, readSource) {
  let old, next;
  try { old = JSON.parse(before); next = JSON.parse(after); } catch { return 'package.json could not be compared with its base'; }
  const isRecord = (/** @type {unknown} */ value) => typeof value === 'object' && value !== null && !Array.isArray(value);
  if (!isRecord(old) || !isRecord(next)) return 'package.json could not be compared with its base';
  for (const key of [...new Set([...Object.keys(old), ...Object.keys(next)])].sort()) {
    if (key !== 'scripts' && JSON.stringify(old[key]) !== JSON.stringify(next[key])) return `package.json ${key} changed`;
  }
  const oldScripts = isRecord(old.scripts) ? old.scripts : {};
  const nextScripts = isRecord(next.scripts) ? next.scripts : {};
  const seeds = [...GATE_SCRIPT_ROOTS, ...references];
  // Either side's wiring counts: a script the base reached and the edit detached still changed what ran.
  const invoked = new Set([...scriptClosure(oldScripts, seeds, readSource), ...scriptClosure(nextScripts, seeds, readSource)]);
  const edited = [...new Set([...Object.keys(oldScripts), ...Object.keys(nextScripts)])].sort()
    .filter(name => oldScripts[name] !== nextScripts[name]);
  const reached = edited.find(name => invoked.has(name));
  return reached ? `package.json script ${reached} changed` : null;
}

/** Sources that start npm scripts by name whatever the gate selects: the gate's own modules, test configs and
 * runners, and every test. Files a reached script runs are followed separately, so a tool's usage text does not
 * make its own alias infrastructure.
 * @param {string} [root]
 */
export function invokedScriptReferences(root = ROOT) {
  const names = new Set();
  const isTest = (/** @type {string} */ file) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file);
  const listed = (/** @type {string} */ folder) => existsSync(resolve(root, folder)) ? listFiles(root, folder) : [];
  const testSources = existsSync(resolve(root, 'tests'))
    ? readdirSync(resolve(root, 'tests'), { withFileTypes: true }).flatMap(entry => {
      if (entry.name === 'fixtures') return [];
      const path = `tests/${entry.name}`;
      return entry.isDirectory() ? listFiles(root, path) : entry.isFile() ? [path] : [];
    }) : [];
  const sources = [
    ...readdirSync(root).filter(name => /^(?:vitest|vite)[\w.-]*\.[cm]?[jt]s$/.test(name)),
    ...listed('scripts').filter(file => isTest(file) || /^scripts\/(?:gate|refresh-pins)[.-]/.test(file)),
    ...testSources, ...listed('src').filter(file => isTest(file) || file.startsWith('src/test/')),
  ].filter(file => /\.[cm]?[jt]sx?$/.test(file));
  for (const file of sources) for (const name of npmScriptReferences(readFileSync(resolve(root, file), 'utf8'))) names.add(name);
  return names;
}

/** The semantic package.json change against the merge base; a base without the file counts as a change.
 * @param {string} [root] @param {string} [baseRef]
 */
export function packageManifestChange(root = ROOT, baseRef = process.env.GATE_BASE || 'origin/main') {
  const git = (/** @type {string[]} */ args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const base = git(['merge-base', 'HEAD', baseRef]);
  if (base.status !== 0 || !base.stdout.trim()) return 'merge base unavailable for package.json';
  const before = git(['show', `${base.stdout.trim()}:package.json`]);
  if (before.status !== 0) return 'package.json is absent at the merge base';
  if (!existsSync(resolve(root, 'package.json'))) return 'package.json was deleted';
  const readSource = (/** @type {string} */ file) => existsSync(resolve(root, file)) ? readFileSync(resolve(root, file), 'utf8') : '';
  return manifestChange(before.stdout, readFileSync(resolve(root, 'package.json'), 'utf8'), invokedScriptReferences(root), readSource);
}

/** @param {string[] | null} changed @param {string[]} paths @param {Set<string>} [dependencies] */
function groupTrigger(changed, paths, dependencies) {
  // The working-set pin changes after source edits independently of the offline pipelines beside it.
  return changed?.find(file => file !== 'scripts/featureProjects/workingSet/editor-source.json'
    && (paths.some(path => matches(file, path)) || dependencies?.has(file)));
}

/** @param {string[] | null} changed @param {string} [root] */
export function needsHostedCheck(changed, root = ROOT) {
  if (!changed?.length) return false;
  if (groupTrigger(changed, hostedCheckPaths)) return true;
  const seeds = [...listFiles(root, 'scripts'), ...listFiles(root, 'src')]
    .filter(file => hostedCheckPaths.some(path => matches(file, path)));
  return Boolean(groupTrigger(changed, hostedCheckPaths, importedFiles(seeds, root)));
}

/** @param {{ full?: boolean, only?: string }} options @param {string[] | null} changed
 * @param {Map<string, Set<string>>} [dependencies]
 * @param {string | null} [manifest] the semantic package.json change; undefined treats any edit as infrastructure
 */
export function planGroups(options, changed, dependencies = new Map(), manifest) {
  const allReason = unitFallback(options, changed, manifest);
  return TEST_GROUPS.map(group => {
    const trigger = groupTrigger(changed, group.sourcePaths, dependencies.get(group.id));
    const selected = options.only ? group.id === options.only : Boolean(allReason || group.always || trigger);
    return { ...group, selected, selectionReason: options.only ? `--only ${options.only}`
      : allReason ?? (group.always ? 'always required' : trigger ? `changed: ${trigger}` : 'no relevant source or imported contract changed') };
  });
}

/** Ignore ancestor launchers and inspect executable commands, not text embedded in prompts.
 * @param {string} output @param {number} pid
 */
export function competingJobs(output, pid) {
  const rows = output.trim().split('\n').map(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return match ? { pid: Number(match[1]), ppid: Number(match[2]), command: match[3] } : null;
  }).filter(row => row !== null);
  const ancestors = new Set([pid]);
  for (let parent = rows.find(row => row.pid === pid); parent && !ancestors.has(parent.ppid); parent = rows.find(row => row.pid === parent.ppid)) ancestors.add(parent.ppid);
  return rows.filter(row => {
    if (ancestors.has(row.pid)) return false;
    const invocation = /^((?:[^\n]*?\/)?)(node|npm|npx)\s+(.*)$/.exec(row.command);
    if (!invocation || /\s(?:exec|run)\s|\s--|\s[/.]/.test(invocation[1])) return false;
    if (invocation[2] === 'node' && /^\(vitest(?:\s+\d+)?\)/.test(invocation[3])) return true;
    const args = invocation[3].replace(/^(?:--[^ ]+\s+)*/, '');
    if (invocation[2] !== 'node') return /^exec\s+(?:vitest(?:\.mjs)?\s+(?:run|--run)|playwright\s+test)(?:\s|$)/.test(args) || /^(?:run\s+)?(?:gate(?::full)?|test:parallel)(?:\s|$)/.test(args);
    if (/\sexec\s|\s--/.test(args.split(/(?:gate\.mjs|vitest|playwright)/)[0])) return false;
    return /^(?:[^\n]*?\/)?(?:gate\.mjs(?:\s|$)|vitest(?:\.mjs)?\s+(?:run|--run)(?:\s|$)|(?:playwright(?:\/cli\.js)?|@playwright\/test\/cli\.js)\s+test(?:\s|$))/.test(args);
  });
}

/** These contracts read repositories, runtime boundaries or GPU output outside ordinary imports. */
export const UNIT_GUARDS = [
  ['scripts/refresh-pins.test.ts', 'Protect deterministic pin refresh and read-only checks.'],
  ['scripts/gate-unit-shards.test.ts', 'Protect exact shard unions, sizing, pool routing and completed reports.'],
  ['scripts/gate-python-runtime.test.ts', 'Protect isolated Python resolution and fail-loud preflight.'],
  ['scripts/gate/contractLinks.test.ts', 'Keep every tree-walking test linked to the paths it reads.'],
  ['scripts/gate.test.ts', 'Planner and runner admission must not depend on the changed import graph.'],
  ['scripts/check-bundle-budget.test.ts', 'Protect shipped byte and authority boundaries.'],
  ['scripts/check-bundle-budget.startupResidency.test.ts', 'Protect startup residency.'],
  ['scripts/check-chunk-evaluation.test.ts', 'Protect cold and entry-first production chunk evaluation orders.'],
  ['scripts/chunk-policy.test.ts', 'Protect emitted roots and precache classification.'],
  ['scripts/vite.config.chunk-policy.test.ts', 'Protect first-match chunk routing.'],
  ['scripts/check-ui-contract.test.ts', 'Protect copy and theme contracts across source text.'],
  ['scripts/check-comment-conventions.test.ts', 'Protect comment rules across source text.'],
  ['scripts/check-docs.test.ts', 'Protect documentation and source inventories.'],
  ['scripts/check-docs-indexes.test.ts', 'Protect script and document indexes.'],
  ['scripts/check-section-maps.test.ts', 'Protect large-file navigation.'],
  ['scripts/check-agent-parity.test.ts', 'Protect command surface parity.'],
  ['scripts/check-automation-artifacts.test.ts', 'Protect generated command artifacts.'],
  ['scripts/check-hosted-readiness.test.ts', 'Protect hosted admission.'],
  ['src/theme/tokens.contrast.test.ts', 'Protect text and control contrast across every theme surface.'],
  ['src/lib/security/cspPolicy.test.ts', 'Protect source header and browser isolation policy.'],
  ['scripts/inspect-client-privacy-dist.test.ts', 'Protect provider credential absence.'],
  ['src/lib/automation/agent/agentProviderTurn.test.ts', 'Protect behavioral provider wire snapshots.'],
  ['src/lib/automation/provider/agentBrowserProviderTurn.test.ts', 'Protect browser provider admission.'],
  ['src/engine/shaders/ops/composite.parity.browser.test.ts', 'Smoke-test real GPU parity.'],
  ['scripts/featureProjects/workingSet/entry.process.test.ts', 'Keep native-entry refusal tests in every landing.'],
  ['src/lib/automation/generalImage/methodLocalCatalog.test.ts', 'Protect saved-Look source digests read from disk.'],
  ['scripts/productFeatures/implementation.process.test.ts', 'Protect product-features runtime source closure read from disk.'],
  ['scripts/campaignEditions/core/installation.contract.test.ts', 'Protect campaign-editions runtime source closure read from disk.'],
  ['scripts/source-closure.test.ts', 'Verify every hand-kept source-closure list covers its real runtime import graph.'],
  ['src/lib/automation/recipe/recipes.surfacePin.test.ts', 'Protect published recipes wire schemas, markdown and playbook surface.'],
  ['src/ui/displayNumber.contract.test.ts', 'Protect irregular countNoun plurals across UI and shell source.'],
  ['src/ui/dialogs/dialogTitles.contract.test.ts', 'Protect Title Case on Dialog and ConfirmDialog titles across every src/ .tsx file.'],
  ['src/ui/automation/agentRun/creative/partner/testing/strictRenderBacklog.test.ts', 'Keep new Ask set tests mounted under React StrictMode across src/ tests.'],
  ['src/ui/canvas/segmentation-lazy/desktopNativeSegmentation.test.ts', 'Keep desktop native segmentation models unreachable from automation, project and script paths.'],
  ['src/ui/automation/agentRun/creative/partner/askSetEffects.test.ts', 'Keep Ask set cancelling cleanups behind useRealUnmount across partner hooks.'],
  ['src/engine/canvas2dBoundary.contract.test.ts', 'Keep 2D canvas contexts and round trips inside the engine and export allowlist.'],
  ['src/lib/platform/host/platformSeam.contract.test.ts', 'Protect the platform host seam across tracked src/ and desktop/ files.'],
  ['src/ui/projects/projectDocumentCommitRoutes.test.ts', 'Keep every direct project head writer classified and publishing receipts.'],
  ['src/lib/automation/generalImage/methodLocalCatalogClosure.test.ts', 'Keep Method and catalogue saved-Look closures covered by LOCAL_METHOD_IMPLEMENTATION_FILES.'],
];

// Broad patches use the complete corpus before paying dependency-discovery cost.
export const MAX_CHANGED_FILES = 1200;

/** @param {{ full?: boolean }} options @param {string[] | null} changed
 * @param {string | null} [manifest] the semantic package.json change; undefined treats any edit as infrastructure
 */
export function unitFallback(options, changed, manifest) {
  if (options.full) return '--full requested';
  if (changed === null) return 'merge base or working-tree diff unavailable';
  const infrastructure = changed.find(path => isInfrastructure(path) && !(path === 'package.json' && manifest === null));
  if (infrastructure) return `shared test infrastructure changed: ${infrastructure === 'package.json' && manifest ? manifest : infrastructure}`;
  if (changed.some(path => path.startsWith('public/'))) return 'public assets or browser policy changed';
  if (changed.some(path => path.startsWith('src/') && !/\.(?:[cm]?[jt]sx?|css|glsl)$/.test(path))) return 'non-module source assets changed';
  // Retained evidence under .artifacts/ is never imported or served; thousands of untracked receipts there are not a large change.
  const counted = changed.filter(path => !path.startsWith('.artifacts/'));
  if (counted.length > MAX_CHANGED_FILES) return `${counted.length} changed files exceed ${MAX_CHANGED_FILES}`;
  return null;
}

/** @param {number} selected @param {number} total */
export const relatedCoversCorpus = (selected, total) => selected >= total * 0.9;

/** Tests of the gate's own selectors and checks: a hole in one lets other changes land unproven, so every landing runs
 * all of them (about 5 s) and a new one needs no entry in UNIT_GUARDS. */
const GATE_TESTS = 'scripts/gate/';

/** @param {string[]} related @param {string[]} all @param {readonly string[]} [changed] */
export function selectUnitFiles(related, all, changed = []) {
  const available = new Set(all);
  for (const [file] of UNIT_GUARDS) if (!available.has(file)) throw new Error(`Missing required unit guard: ${file}`);
  const linked = matchingContractTests(changed, { scope: 'gate' }).filter(file => available.has(file));
  return [...new Set([...related, ...linked, ...all.filter(file => file.startsWith(GATE_TESTS)), ...UNIT_GUARDS.map(([file]) => file)])].sort();
}

/**
 * Script-group tests (engine worker, offline pipelines) a scoped landing runs. With a whole-corpus reason every test in
 * a selected group runs; otherwise only the tests whose references reach a change (see gate/relatedTests.mjs).
 * @param {string[]} selectedGroups @param {string[]} files repository files under scripts/
 * @param {string[] | null} changed @param {string | null} wholeGroups a reason to run each selected group whole
 * @param {string} [root]
 */
export function scriptGroupSelection(selectedGroups, files, changed, wholeGroups, root = ROOT) {
  const groups = TEST_GROUPS.filter(group => !group.always && selectedGroups.includes(group.id));
  const isUnit = (/** @type {string} */ file) => /\.test\.tsx?$/.test(file) && !HEAVY_TEST_FILE.test(file);
  const candidates = files.filter(file => isUnit(file) && groups.some(group => classifyUnitTest(file) === group.id));
  if (wholeGroups || changed === null) {
    return { selected: new Set(candidates), lines: groups.map(group => `PLAN_UNITS ${group.id}: all ${candidates.filter(file => classifyUnitTest(file) === group.id).length} tests (${wholeGroups ?? 'no comparison base'})`) };
  }
  const sources = files.filter(file => !/\.(?:test|spec)\./.test(file) && /\.[cm]?[jt]sx?$/.test(file)
    && groups.some(group => group.sourcePaths.some(path => path.startsWith('scripts/') && matches(file, path))));
  const { selected } = relatedScriptTests({ tests: candidates, changed, sources, root });
  const chosen = new Set(selected);
  return { selected: chosen, lines: groups.map(group => {
    const all = candidates.filter(file => classifyUnitTest(file) === group.id);
    return `PLAN_UNITS ${group.id}: related ${all.filter(file => chosen.has(file)).length}/${all.length} tests (references to the change, process tests beside it, folder fallback)`;
  }) };
}

/** Vitest owns dependency discovery, including dynamic imports and uncommitted/untracked sources.
 * @param {string[]} groups @param {string | undefined} [base]
 */
export function discoverUnitInventory(groups, base) {
  const args = ['vitest', 'list', '--config', 'vitest.parallel.config.ts', '--file-parallelism', '--filesOnly', '--json'];
  if (base) args.push('--changed', base);
  const child = spawnSync(NPX, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GATE_UNIT_FILES: '', GATE_UNIT_GROUPS: groups.join(',') } });
  if (child.status !== 0) throw new Error(`Vitest discovery failed: ${child.stderr || child.stdout}`);
  return /** @type {{file: string, projectName?: string}[]} */ (JSON.parse(child.stdout)).map(row => ({ ...row, file: relative(ROOT, row.file) }));
}

/** The same discovery as a child the gate does not wait on, so it runs beside typecheck and build.
 * @param {string[]} groups @param {string | undefined} [base]
 * @returns {Promise<{file: string, projectName?: string}[]>}
 */
export function discoverUnitInventoryAsync(groups, base) {
  const args = ['vitest', 'list', '--config', 'vitest.parallel.config.ts', '--file-parallelism', '--filesOnly', '--json'];
  if (base) args.push('--changed', base);
  return new Promise((resolveList, rejectList) => {
    const child = spawn(NPX, args, { cwd: ROOT, env: { ...process.env, GATE_UNIT_FILES: '', GATE_UNIT_GROUPS: groups.join(',') } });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('error', rejectList);
    child.on('close', status => {
      if (status !== 0) { rejectList(new Error(`Vitest discovery failed: ${stderr || stdout}`)); return; }
      try { resolveList(/** @type {{file: string, projectName?: string}[]} */ (JSON.parse(stdout)).map(row => ({ ...row, file: relative(ROOT, row.file) }))); }
      catch (error) { rejectList(error); }
    });
  });
}

/** A lander run (`GIMPSHOP_LANDER=1`) gives every test three times the base timeout, so load on a shared machine
 * delays a landing instead of failing it; a real hang still fails. @param {Record<string, string | undefined>} [env] */
export function unitTimeoutArgs(env = process.env) {
  return env.GIMPSHOP_LANDER === '1' ? [`--testTimeout=${BASE_TEST_TIMEOUT_MS * LANDER_TIMEOUT_SCALE}`] : [];
}

/** The same scale for suites that set their own budget (the real-catalogue parts). @param {Record<string, string | undefined>} [env] */
export function unitTimeoutEnv(env = process.env) {
  return env.GIMPSHOP_LANDER === '1' ? { GATE_TEST_TIMEOUT_SCALE: String(LANDER_TIMEOUT_SCALE) } : {};
}

/** Under the lander the process controller count follows the host's one-minute load (see loadAwareProcessShards).
 * @param {{source: number, process: number, parallel: boolean}} capacity @param {number} cores @param {number} load1
 * @param {Record<string, string | undefined>} [env]
 */
export function landerCapacity(capacity, cores, load1, env = process.env) {
  if (env.GIMPSHOP_LANDER !== '1' || !capacity.parallel) return capacity;
  return { ...capacity, process: loadAwareProcessShards(capacity.process, cores, load1), configuredProcess: capacity.process, load1 };
}

/** What `--plan` and every run print about how the units will be laid out.
 * @param {{ failFast?: boolean, only?: string }} options
 * @param {{source: number, process: number, parallel: boolean, configuredProcess?: number, load1?: number}} capacity
 * @param {Record<string, string | undefined>} [env]
 */
export function layoutLines(options, capacity, env = process.env) {
  if (!capacity.parallel) return ['PLAN_LAYOUT serial: discovery first, then one unit command after the checks (host below the sharding floor)'];
  const overlap = !options.failFast && !options.only;
  const load = capacity.configuredProcess !== undefined && capacity.configuredProcess !== capacity.process
    ? ` (load-aware: configured ${capacity.configuredProcess}, load1 ${capacity.load1?.toFixed(1)})`
    : capacity.load1 !== undefined ? ` (load-aware at load1 ${capacity.load1.toFixed(1)})` : '';
  return [
    `PLAN_LAYOUT discovery=${overlap ? 'beside typecheck and build' : 'first'} source=${capacity.source} process=${capacity.process}${load}${env.GATE_PROCESS_SHARDS?.trim() ? ' (GATE_PROCESS_SHARDS)' : ''} packing=longest recorded duration first`,
    `PLAN_LAYOUT catalogue=${REAL_CATALOGUE_TESTS.length} parts in their own source shard, beside the other shards; browsers shard after chunk-evaluation`,
    `PLAN_LAYOUT timeout=${env.GIMPSHOP_LANDER === '1' ? `${LANDER_TIMEOUT_SCALE}x (lander)` : '1x'}; an overlapped failure reruns after every shard, one file per child, and must pass`,
  ];
}

/** @param {string[]} groups @param {string | undefined} [base] */
export function discoverUnitFiles(groups, base) {
  return [...new Set(discoverUnitInventory(groups, base).map(row => row.file))].sort();
}

/** @param {string} scope @param {{related: boolean, selected: number, total: number, proven?: boolean}} units @param {string[]} ran */
export function scopeLine(scope, units, ran) {
  return `scope=${scope} unit=${units.proven === false ? 'unproven' : units.related ? `related(${units.selected}/${units.total} files)+guards` : `all(${units.selected}/${units.total} files)`}${ran.includes('bundle-budget') ? ' bundle' : ''}`;
}

/**
 * The pin check. A landing (`GATE_PINS_ONLY=generated`, set by the lander) has already regenerated the generated
 * pins on the merged tree and refreshes the heavy pins (whole-source hash, bundle baseline) after the tests, so
 * checking the heavy pins first would fail every landing that touches source by construction.
 */
export function pinCheckArgs(env = process.env) {
  const only = env.GATE_PINS_ONLY?.trim();
  return ['run', 'pins', '--', '--check', ...(only ? ['--only', only] : [])];
}

/** The bundle check: budgets always; the exact baseline-pin match only when the gate also checks the heavy pins. */
export function bundleBudgetArgs(env = process.env) {
  const only = env.GATE_PINS_ONLY?.trim();
  return ['vite-node', 'scripts/check-bundle-budget.ts', ...(only && only !== 'heavy' ? [] : ['--verify-baseline-pin'])];
}

/** What the production build and the checks that read it take from the repository, besides what their scripts import. */
const ARTIFACT_INPUTS = /^(?:(?:src|public|native)\/|(?:index\.html|\.env[^/]*|\.npmrc|\.browserslistrc|[\w.-]+\.config\.[cm]?[jt]s|tsconfig[^/]*\.json|package(?:-lock)?\.json)$|scripts\/bundle-(?:baseline|growth-allowances)\.json$)/;
const ARTIFACT_SCRIPTS = ['vite.config.ts', 'scripts/gate/build.mjs', 'scripts/check-bundle-budget.ts', 'scripts/check-chunk-evaluation.ts', 'scripts/inspect-client-privacy-dist.ts'];
/** The gate steps that make or read the production build. */
export const ARTIFACT_STEPS = ['build', 'privacy-inspection', 'bundle-budget', 'chunk-evaluation'];

/** Every file the production build or a check that reads it can reach: a read of all of src/. @param {string} [root] */
export const artifactImports = (root = ROOT) =>
  importedFiles([...ARTIFACT_SCRIPTS, ...listFiles(root, 'src').filter(file => !INFRASTRUCTURE_TEST_FILE.test(file))], root);

/**
 * Why this change needs the production build, or null when no changed file can alter the build or the verdict of a check
 * that reads it. Test files under src/ count: Tailwind scans them, so a class name in a test reaches the shipped CSS.
 * @param {{ full?: boolean }} options @param {string[] | null} changed @param {string} [root]
 * @param {() => Set<string>} [imports] a caller asking about many changes walks the sources once (artifactImports)
 */
export function artifactReason(options, changed, root = ROOT, imports = () => artifactImports(root)) {
  if (options.full) return 'full';
  if (changed === null) return 'changed files unknown';
  const direct = changed.find(file => ARTIFACT_INPUTS.test(file));
  if (direct) return `changed: ${direct}`;
  if (!changed.length) return null;
  const imported = imports();
  const trigger = changed.find(file => imported.has(file));
  return trigger ? `changed: ${trigger}` : null;
}

/** The package `build` scripts that are exactly `tsc -b` followed by a plain Vite build; see staticSteps. */
export const VITE_PACKAGE_BUILDS = new Set(['tsc -b && vite build', 'tsc -b && node node_modules/vite/bin/vite.js build', 'node scripts/gate/typecheck.mjs app && node node_modules/vite/bin/vite.js build']);

/** Keep verify intact; expose each check with the selected landing scope.
 * The build follows typecheck so their incremental cache writers cannot race.
 * Other source checks retain their order while the independent build releases its readers.
 * @param {{full: boolean, hosted?: boolean, parallel?: boolean, artifact?: boolean}} [options] `artifact: false` leaves the build out (artifactReason)
 */
export function staticSteps(options = { full: true }, scripts = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).scripts) {
  const names = scripts.verify.split(' && ').map((/** @type {string} */ command) => {
    const match = /^npm run ([\w:-]+)$/.exec(command);
    if (!match) throw new Error(`Unsupported verify step: ${command}`);
    return match[1];
  });
  // The package build is `tsc -b` then Vite (VITE_PACKAGE_BUILDS: the bare `vite` bin, or Vite's own entry run by node);
  // tsconfig.json covers src (typecheck) and vite.config.ts (typecheck:scripts), so when both run first the gate
  // builds with Vite alone (about 42 s less per landing). Any other build script keeps `npm run build`.
  const viteOnly = VITE_PACKAGE_BUILDS.has(scripts.build) && ['typecheck', 'typecheck:scripts'].every(name => names.indexOf(name) >= 0 && names.indexOf(name) < names.indexOf('build'));
  return names.map((/** @type {string} */ name) => ({ name,
    ...(name === 'build' && viteOnly ? { command: process.execPath, args: ['scripts/gate/build.mjs'] }
      : { command: NPM, args: ['run', name, ...(name === 'docs:check' && !options.full ? ['--', '--landing'] : [])] }),
    env: name === 'docs:check' ? { GATE_SCOPE: options.full ? 'full' : 'scoped' } : {},
    // Source checks give the same verdict on a rerun; only the build (memory, workers) can fail transiently.
    ...(name === 'build' ? {} : { deterministic: true }),
    // `tsc -b` shared an incremental cache with typecheck; the Vite-only build writes none and starts at once.
    ...(options.parallel && name === 'build' ? { after: viteOnly ? [] : ['typecheck'] } : { serialGroup: 'static' }) }))
    .filter((/** @type {{name: string}} */ step) => step.name !== 'hosted:check' || options.full || options.hosted)
    .filter((/** @type {{name: string}} */ step) => step.name !== 'build' || options.full || options.artifact !== false);
}

/** Paths whose change selects the desktop step: the shell itself and the host contract its bridge implements. */
export const DESKTOP_TRIGGER_PATHS = ['desktop/', 'src/lib/platform/host/'];
/** Shown when `desktop/node_modules` is missing, so the red verdict names the fix. */
export const DESKTOP_INSTALL_HINT = 'desktop/node_modules is missing. Install it with: cp -cR ~/.gimpshop-tools/cache/desktop_node_modules/<hash>/node_modules desktop/node_modules'
  + ' (the hash is the one folder in that cache), or ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --prefix desktop';

/** The desktop shell's own checks (tests, types, lint), each with its own exit code. A scoped landing runs them only
 * when the change touches `desktop/**` or the host folder; `--full` always runs them. Missing dependencies are red, with
 * the install hint, never a silent skip. CI never reaches this script (ci.yml has no gate step); under CI the step is
 * skipped with a printed line so the Electron binary is never fetched.
 * @param {{ full?: boolean, only?: string }} options @param {string[] | null} changed
 * @param {string} [root] @param {Record<string, string | undefined>} [env]
 * @returns {{ lines: string[], steps: import('./gate.mjs').GateStep[] }}
 */
export function desktopSteps(options, changed, root = ROOT, env = process.env) {
  if (options.only) return { lines: [], steps: [] };
  const trigger = changed?.find(file => DESKTOP_TRIGGER_PATHS.some(path => matches(file, path)));
  const reason = options.full ? 'full' : changed === null ? 'changed files unknown' : trigger ? `changed: ${trigger}` : '';
  if (!reason) return { lines: ['SKIP desktop: no desktop or host file changed'], steps: [] };
  if (env.CI || env.GITHUB_ACTIONS) return { lines: ['SKIP desktop (ci)'], steps: [] };
  const lines = [`SELECT desktop: ${reason}`];
  if (!existsSync(resolve(root, 'desktop/node_modules'))) {
    const script = `console.error(${JSON.stringify(`RED desktop: ${DESKTOP_INSTALL_HINT}`)}); process.exit(1);`;
    return { lines, steps: [{ name: 'desktop:deps', command: process.execPath, args: ['-e', script], env: {}, deterministic: true }] };
  }
  const step = (/** @type {string} */ name, /** @type {string} */ command, /** @type {string[]} */ args) =>
    ({ name: `desktop:${name}`, command, args, env: {}, deterministic: true, serialGroup: 'desktop' });
  return { lines, steps: [
    step('test', NPX, ['vitest', 'run', '--root', 'desktop', '--maxWorkers=2']),
    step('tsc', NPX, ['tsc', '-p', 'desktop/tsconfig.json']),
    step('eslint', NPX, ['eslint', 'desktop']),
  ] };
}

/** What the agentic build and its two checks read outside src/; the scripts these import count too (importedFiles). */
const AGENTIC_SCRIPTS = ['vite.config.ts', 'scripts/check-chunk-evaluation.ts', 'scripts/inspect-client-privacy-dist.ts'];
/** Files under src/ that no build reads unless a source imports them (agenticReason looks). Fixtures always count. */
const NOT_BUILT_ALONE = /^src\/.*\.(?:md|snap|(?:test|spec)\.[cm]?[jt]sx?)$/;
const BUNDLE_PINS = /^scripts\/bundle-(?:baseline|growth-allowances)\.json$/;

/** Every file the agentic build or its checks can reach: a read of all of src/. @param {string} [root] */
export const agenticImports = (root = ROOT) =>
  importedFiles([...AGENTIC_SCRIPTS, ...listFiles(root, 'src').filter(file => !NOT_BUILT_ALONE.test(file))], root);

/**
 * Why this change needs the agentic build, or null. Every file the web build takes in counts, but not the bundle pins
 * (only the web budget reads them) and not a test or note that no source imports (Tailwind scans tests for the
 * stylesheet, which no agentic check reads).
 * There is no list of folders to keep, because a forgotten one lands green and breaks the desktop app: a project page
 * closed the cycle that stopped Ask opening there on 2026-12-22. Following imports from the entry would leave out only
 * 270 of 4,282 source files, and wrongly: `import.meta.glob` reaches some of them.
 * @param {{ full?: boolean }} options @param {string[] | null} changed @param {string} [root]
 * @param {() => Set<string>} [imports] see artifactReason
 */
export function agenticReason(options, changed, root = ROOT, imports = () => agenticImports(root)) {
  if (options.full) return 'full';
  if (changed === null) return 'changed files unknown';
  const candidates = changed.filter(file => !BUNDLE_PINS.test(file));
  const direct = candidates.find(file => ARTIFACT_INPUTS.test(file) && !NOT_BUILT_ALONE.test(file));
  if (direct) return `changed: ${direct}`;
  if (!candidates.length) return null;
  const imported = imports();
  const trigger = candidates.find(file => imported.has(file));
  return trigger ? `changed: ${trigger}` : null;
}

const AGENTIC_DIST = '.tmp/gate-agentic';
/** Reads an artifact already built; which policy it holds it to comes from the same VITE_ flags the build had. */
const PRIVACY_INSPECTION = ['vite-node', '--script', 'scripts/inspect-client-privacy-dist.ts'];

/** The agentic build (the desktop app's) with its static import-cycle check and privacy inspection. The web build's checks say nothing about it:
 * the image engine is compiled out of the web build, so a cycle through it closes only here (Ask could not open in it,
 * 2026-12-22). A scoped landing runs these steps when agenticReason names a file; `--full` always does.
 * It builds after the web build, in its own folder, and leaves the web dist and its reuse stamp alone.
 * @param {{ full?: boolean, only?: string }} options @param {string[] | null} changed @param {string} [root]
 * @param {() => Set<string>} [imports] see artifactReason
 * @returns {{ lines: string[], steps: import('./gate.mjs').GateStep[] }}
 */
export function agenticSteps(options, changed, root = ROOT, imports = undefined) {
  if (options.only) return { lines: [], steps: [] };
  const reason = agenticReason(options, changed, root, imports);
  if (!reason) return { lines: ['SKIP agentic: no changed file reaches the agentic build or its checks'], steps: [] };
  // Vite runs vite.config.ts's closing hook in the check too, so every step names the same folder and mode.
  // The build reuses minified chunks like gate/build.mjs does: the emitted bytes are the same, and it takes 34-52 s for 59.
  const env = { VITE_AGENTIC_BUILD: 'true', VITE_HOSTED_ACCESS_ENABLED: '', GIMPSHOP_BUILD_OUT_DIR: AGENTIC_DIST };
  return { lines: [`SELECT agentic: ${reason}`], steps: [
    { name: 'agentic:build', command: process.execPath, args: [viteBin(root, 'vite') ?? 'node_modules/vite/bin/vite.js', 'build'], env: { GIMPSHOP_BUILD_CACHE: process.env.GIMPSHOP_BUILD_CACHE ?? '1', ...env }, needsBuild: true, after: ['build'], serialGroup: 'agentic' },
    { name: 'agentic:chunk-cycles', command: NPX, args: ['vite-node', 'scripts/check-chunk-evaluation.ts', '--whole-manifest', AGENTIC_DIST], env, needsBuild: true, after: ['agentic:build'], serialGroup: 'agentic', deterministic: true },
    { name: 'agentic:privacy-inspection', command: NPX, args: PRIVACY_INSPECTION, env: { ...env, GIMPSHOP_PRIVACY_DIST: AGENTIC_DIST }, needsBuild: true, after: ['agentic:build'], serialGroup: 'agentic', deterministic: true },
  ] };
}

/** The heavy tier's own step, for `--full` only: a scoped landing leaves it to `npm run test:heavy -- --changed <base>`.
 * It joins no overlap group, so it starts after every other step and its long tests have the machine to themselves.
 * @param {{ full?: boolean, only?: string }} options
 * @returns {import('./gate.mjs').GateStep[]}
 */
export function heavySteps(options) {
  return options.full && !options.only ? [{ name: 'heavy', command: NPM, args: ['run', 'test:heavy'], env: {} }] : [];
}

/** A deterministic check reruns only when it crashed (signal, out of memory) rather than reporting a verdict.
 * @param {import('./gate.mjs').GateStep} step @param {number} code @param {string} output
 */
export function retriesAfterFailure(step, code, output) {
  if (!step.deterministic) return true;
  return code >= 128 || /JavaScript heap out of memory|ENOMEM|Killed: 9|SIGKILL|SIGSEGV/.test(output);
}

/** @param {string} output @param {number} code */
export function failureReasons(output, code) {
  const lines = output.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(line => line.trim());
  // FAIL counts only as a line's own verdict: eval output such as `judge=FAIL (0/3)` is a measurement, not a failure.
  const reasons = lines.filter(line => /^FAIL[\s:]/.test(line) || /(?:Error:|error TS\d|error {2}|AssertionError|Snapshot.*mismatch|^STALE)/i.test(line));
  for (let index = 0; index < lines.length; index++) {
    if (/^(?:src|scripts)\/.*:\d+$/.test(lines[index])) {
      const details = lines.slice(index + 1).filter(Boolean).slice(0, 2).join(' — ');
      reasons.push(`${lines[index]}: ${details}`);
    }
    if (/^check-[\w-]+:.*violation/.test(lines[index])) reasons.push(lines[index]);
    if (/(?:failed|exceeded):$/i.test(lines[index]) && lines[index + 1]?.startsWith('- ')) {
      reasons.push(lines[index]);
      for (let bullet = index + 1; lines[bullet]?.startsWith('- '); bullet++) reasons.push(lines[bullet]);
    }
  }
  if (reasons.length) return [...new Set(reasons)];
  const timing = lines.findLastIndex(line => /^real\s+\d+(?:\.\d+)?$/.test(line));
  let content = lines;
  if (timing >= 0 && /^user\s+\d+(?:\.\d+)?$/.test(lines[timing + 1] ?? '')
    && /^sys\s+\d+(?:\.\d+)?$/.test(lines[timing + 2] ?? '')) {
    const counter = /^\d+\s+(?:maximum resident set size|average (?:shared memory|unshared data|unshared stack) size|page (?:reclaims|faults)|swaps|block (?:input|output) operations|messages (?:sent|received)|signals received|(?:voluntary|involuntary) context switches|instructions retired|cycles elapsed|peak memory footprint)$/;
    let end = timing + 3;
    while (end < lines.length && (!lines[end] || counter.test(lines[end]))) end++;
    content = [...lines.slice(0, timing), ...lines.slice(end)];
  }
  const diagnostic = content.filter(line => line && !/^>/.test(line)).slice(-3).join(' — ');
  return [diagnostic ? `exit ${code}: ${diagnostic}` : `exit ${code}`];
}

/** Every descendant of a process, deepest first, from one `ps` table. @param {number} pid */
function descendants(pid) {
  const table = spawnSync('ps', ['-eo', 'pid=,ppid='], { encoding: 'utf8' }).stdout ?? '';
  /** @type {Map<number, number[]>} */
  const children = new Map();
  for (const line of table.trim().split('\n')) {
    const [child, parent] = line.trim().split(/\s+/).map(Number);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)?.push(child);
  }
  /** @type {number[]} */
  const found = [];
  const visit = (/** @type {number} */ id) => { for (const child of children.get(id) ?? []) { visit(child); found.push(child); } };
  visit(pid);
  return found;
}

/** @param {import('./gate.mjs').GateStep} step @param {AbortSignal} [signal] cancels the step and its process tree
 * @returns {Promise<{code: number, output: string, cpuSeconds?: number, idleCores?: number}>} */
function executeStep(step, signal) {
  if (step.unitChunks && step.unitReport && step.unitFiles) return executeChunks(step, signal);
  return new Promise(resolveResult => {
    let output = '';
    const before = cpus();
    const timed = existsSync('/usr/bin/time');
    const command = timed ? '/usr/bin/time' : step.command;
    const args = timed ? [process.platform === 'darwin' ? '-lp' : '-p', step.command, ...step.args] : step.args;
    if (step.unitReport) rmSync(step.unitReport, { force: true });
    const child = spawn(command, args, { cwd: ROOT, env: { ...process.env, GATE_UNIT_GROUPS: '', GATE_UNIT_FILES: '', ...step.env } });
    const record = (/** @type {Buffer} */ chunk, /** @type {NodeJS.WriteStream} */ stream) => {
      stream.write(chunk);
      output += chunk.toString();
    };
    const cancel = () => {
      for (const pid of [...descendants(child.pid ?? -1), child.pid ?? -1]) { try { process.kill(pid, 'SIGTERM'); } catch { /* already gone */ } }
    };
    if (signal?.aborted) cancel();
    signal?.addEventListener('abort', cancel, { once: true });
    child.stdout.on('data', chunk => record(chunk, process.stdout));
    child.stderr.on('data', chunk => record(chunk, process.stderr));
    child.on('error', error => { output += error.message; });
    child.on('close', status => {
      let code = status ?? 1;
      if (code === 0 && step.unitReport && step.unitFiles) {
        try { validateUnitReport(step.unitReport, step.unitFiles, ROOT); }
        catch (error) { code = 1; output += `\nError: ${error instanceof Error ? error.message : String(error)}`; }
      }
      const after = cpus();
      const delta = (/** @type {keyof import('node:os').CpuInfo['times']} */ key) => after.reduce((sum, cpu, index) => sum + cpu.times[key] - (before[index]?.times[key] ?? cpu.times[key]), 0);
      const total = ['user', 'nice', 'sys', 'idle', 'irq'].reduce((sum, key) => sum + delta(/** @type {keyof import('node:os').CpuInfo['times']} */ (key)), 0);
      const user = [...output.matchAll(/^user\s+(\d+(?:\.\d+)?)$/gm)].at(-1);
      const system = [...output.matchAll(/^sys\s+(\d+(?:\.\d+)?)$/gm)].at(-1);
      resolveResult({ code, output, ...(timed && user && system ? { cpuSeconds: Number(user[1]) + Number(system[1]) } : {}), idleCores: total ? delta('idle') / total * after.length : 0 });
    });
  });
}

/** Runs a unit step's files a chunk at a time, one Vitest child after another, then requires the combined report.
 * @param {import('./gate.mjs').GateStep} step @param {AbortSignal} [signal]
 * @returns {Promise<{code: number, output: string, cpuSeconds?: number, idleCores?: number}>} */
async function executeChunks(step, signal) {
  const report = /** @type {string} */ (step.unitReport);
  const chunks = /** @type {string[][]} */ (step.unitChunks);
  let output = '', code = 0, cpuSeconds = 0;
  /** @type {unknown[]} */
  const rows = [];
  for (const [index, files] of chunks.entries()) {
    if (signal?.aborted) return { code: 143, output };
    const part = report.replace(/\.json$/, `.part${index + 1}.json`);
    const result = await executeStep({ ...step, unitChunks: undefined, unitFiles: files, unitReport: part,
      args: step.args.map(arg => arg.startsWith('--outputFile=') ? `--outputFile=${part}` : arg),
      env: { ...step.env, GATE_UNIT_FILES: JSON.stringify(files) } }, signal);
    output += result.output;
    cpuSeconds += result.cpuSeconds ?? 0;
    if (result.code) code = result.code;
    try { rows.push(...JSON.parse(readFileSync(part, 'utf8')).testResults); } catch { code ||= 1; }
  }
  writeFileSync(report, JSON.stringify({ success: code === 0, testResults: rows }));
  if (code === 0) {
    try { validateUnitReport(report, /** @type {string[]} */ (step.unitFiles), ROOT); }
    catch (error) { code = 1; output += `\nError: ${error instanceof Error ? error.message : String(error)}`; }
  }
  return { code, output, cpuSeconds };
}

/** Selected unit files without a passing verdict in a Vitest JSON report, or null when the report cannot say.
 * @param {string} report @param {string[]} expected @param {string} [root]
 */
export function failedUnitFiles(report, expected, root = ROOT) {
  let value;
  try { value = JSON.parse(readFileSync(report, 'utf8')); } catch { return null; }
  if (!Array.isArray(value?.testResults)) return null;
  const passed = new Set(value.testResults.filter((/** @type {{status: string}} */ row) => row.status === 'passed')
    .map((/** @type {{name: string}} */ row) => relative(root, resolve(root, row.name))));
  const failed = expected.filter(file => !passed.has(file)).sort();
  return failed.length ? failed : null;
}

/** The failing files and tests a Vitest JSON report names, or null when it names none (a crash, a missing report).
 * A unit step's log also carries what passing tests print, so the report, not the log, says what failed.
 * @param {string} report @param {string[]} expected @param {string} [root]
 */
export function unitFailureReasons(report, expected, root = ROOT) {
  let value;
  try { value = JSON.parse(readFileSync(report, 'utf8')); } catch { return null; }
  if (!Array.isArray(value?.testResults)) return null;
  const headline = (/** @type {string | undefined} */ message) => {
    const line = (message ?? '').replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(text => text.trim()).find(Boolean);
    return line ? `: ${line}` : '';
  };
  /** @type {string[]} */
  const reasons = [];
  for (const row of value.testResults) {
    const file = relative(root, resolve(root, row.name));
    const failed = (row.assertionResults ?? []).filter((/** @type {{status: string}} */ test) => test.status === 'failed');
    for (const test of failed) reasons.push(`FAIL ${file} > ${test.fullName}${headline(test.failureMessages?.[0])}`);
    if (!failed.length && row.status === 'failed') reasons.push(`FAIL ${file}${headline(row.message)}`);
  }
  if (!reasons.length) return null;
  const reported = new Set(value.testResults.map((/** @type {{name: string}} */ row) => relative(root, resolve(root, row.name))));
  const missing = expected.filter(file => !reported.has(file));
  if (missing.length) reasons.push(`${missing.length} file(s) gave no result: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? ', …' : ''}`);
  return [...new Set(reasons)];
}

const PROVIDER_SNAPSHOT_TEST = 'src/lib/automation/agent/agentProviderTurn.test.ts';

/** The snapshot review hint, only when the provider snapshot test itself is among the failures.
 * @param {{reasons: string[]}[]} failures */
export function snapshotHintLines(failures) {
  // The path must be the failing file itself (after Vitest's optional project badge), not a mention in a message.
  const verdict = new RegExp(`(?:^|: )FAIL\\s+(?:\\|\\S+\\|\\s+)?${PROVIDER_SNAPSHOT_TEST.replaceAll('.', '\\.')}(?:\\s|:|$)`);
  return failures.some(result => result.reasons.some(reason => verdict.test(reason)))
    ? [`Behavioral provider snapshots require review: npx vitest run ${PROVIDER_SNAPSHOT_TEST} -u`] : [];
}

/**
 * A unit shard retries only its unproven files when its report identifies them. Other steps retry whole.
 * @param {import('./gate.mjs').GateStep} step @param {string} output @param {string} [root]
 */
export function narrowRetry(step, _output, root = ROOT) {
  if (step.unitReport && step.unitFiles) {
    const failed = failedUnitFiles(step.unitReport, step.unitFiles, root);
    if (!failed) return step;
    const unitReport = step.unitReport.replace(/\.json$/, '.rerun.json');
    // The rerun runs after every shard has finished, one failed file per Vitest child, so a file that failed under
    // load is judged with nothing else of the gate beside it. Every file still has to pass; nothing is skipped.
    return { ...step, args: step.args.map(arg => arg.startsWith('--outputFile=') ? `--outputFile=${unitReport}` : arg),
      env: { ...step.env, GATE_UNIT_FILES: JSON.stringify(failed) }, unitFiles: failed, unitReport,
      unitChunks: failed.map(file => [file]), narrowed: `${failed.length} failed file(s), one at a time` };
  }
  return step;
}

/** @param {import('./gate.mjs').GateStep[]} steps @param {boolean} failFast
 * @param {(step: import('./gate.mjs').GateStep, signal?: AbortSignal) => Promise<{code: number, output: string, cpuSeconds?: number, idleCores?: number}>} [execute]
 * @param {(step: import('./gate.mjs').GateStep, output: string) => import('./gate.mjs').GateStep} [narrow]
 * @param {{ stopOnRed?: boolean, extend?: { group: string, steps: Promise<{ steps: import('./gate.mjs').GateStep[], stop?: string }> } }} [options]
 * stopOnRed: keep the overlapped schedule but cancel the batch at the first deterministic red verdict, and stop after
 * the first red batch (unit shards still get their isolated rerun). extend: steps that join the first batch of that
 * overlap group once known (the unit shards, after discovery that runs beside the checks); `stop` names a red step
 * that cancels the batch under stopOnRed. Their dependencies must name steps given earlier.
 */
export async function runSteps(steps, failFast, execute = executeStep, narrow = narrowRetry, options = {}) {
  /** @type {{name: string, code: number, reasons: string[], seconds: number}[]} */
  const results = [];
  /** @type {string[]} */
  const skipped = [];
  /** @type {string[]} */
  const cancelled = [];
  const seen = new Set();
  for (const step of steps) {
    if (seen.has(step.name)) throw new Error(`Duplicate gate step: ${step.name}`);
    for (const dependency of step.after ?? []) if (!seen.has(dependency)) throw new Error(`Gate dependency must precede ${step.name}: ${dependency}`);
    seen.add(step.name);
  }
  const run = async (/** @type {import('./gate.mjs').GateStep} */ step, alone = false, /** @type {AbortSignal | undefined} */ signal = undefined) => {
    console.log(`\n=== ${step.name}: ${step.command} ${step.args.join(' ')}${alone ? ` (alone${step.narrowed ? `, ${step.narrowed}` : ''})` : ''} ===`);
    const start = Date.now();
    let outcome;
    try { outcome = await execute(step, signal); }
    catch (error) { outcome = { code: 1, output: `Error: ${error instanceof Error ? error.message : String(error)}` }; }
    const { code, output, cpuSeconds, idleCores } = outcome;
    const seconds = (Date.now() - start) / 1000;
    const metrics = `${cpuSeconds === undefined ? '' : ` cpu=${cpuSeconds.toFixed(2)}s avgCores=${(cpuSeconds / Math.max(seconds, 0.001)).toFixed(2)}`}${idleCores === undefined ? '' : ` hostIdleCores=${idleCores.toFixed(2)}`}`;
    console.log(`=== ${step.name} exit=${code} wall=${seconds.toFixed(2)}s${metrics}${alone ? ' (alone)' : ''}${signal?.aborted ? ' (cancelled)' : ''} ===`);
    return { name: step.name, code, reasons: code ? (step.unitReport && unitFailureReasons(step.unitReport, step.unitFiles ?? [])) || failureReasons(output, code) : [], seconds, output };
  };
  /** @type {Map<string, string>} */
  const outputs = new Map();
  const settle = (/** @type {Awaited<ReturnType<typeof run>>} */ { output, ...row }) => { if (row.code) outputs.set(row.name, output); return row; };
  const buildFailed = (/** @type {typeof results} */ rows) => rows.some(row => row.name === 'build' && row.code !== 0);
  // A second build (agentic:build) keeps its folder between landings, so a check that ran after it failed would pass on
  // the previous commit's files and, being green, would not run again once the build recovered.
  const ownBuildMissing = (/** @type {import('./gate.mjs').GateStep} */ step, /** @type {typeof results} */ rows) =>
    (step.after ?? []).find(name => name.endsWith(':build') && !rows.some(row => row.name === name && row.code === 0));
  let extended = false;
  for (let index = 0; index < steps.length; index++) {
    const batch = [steps[index]];
    while (!failFast && batch[0].overlapGroup && steps[index + 1]?.overlapGroup === batch[0].overlapGroup) batch.push(steps[++index]);
    const controller = new AbortController();
    /** @type {string | null} */
    let stoppedBy = null;
    /** @type {Map<string, Promise<void>>} */
    const pending = new Map();
    /** @type {Map<string, string>} */
    const lanes = new Map();
    /** @type {Map<string, typeof results[number]>} */
    const completed = new Map();
    const launch = (/** @type {import('./gate.mjs').GateStep} */ member) => {
      const dependencies = [...member.after ?? [], ...(member.serialGroup && lanes.has(member.serialGroup) ? [lanes.get(member.serialGroup)] : [])];
      if (member.serialGroup) lanes.set(member.serialGroup, member.name);
      const job = (async () => {
        await Promise.all(dependencies.map(name => pending.get(name ?? '')));
        if (controller.signal.aborted) {
          cancelled.push(member.name);
          return;
        }
        if (member.needsBuild && buildFailed([...results, ...completed.values()])) {
          console.log(`SKIP ${member.name}: build failed`);
          skipped.push(member.name);
          return;
        }
        const missing = ownBuildMissing(member, [...results, ...completed.values()]);
        if (missing) {
          console.log(`SKIP ${member.name}: ${missing} failed`);
          skipped.push(member.name);
          return;
        }
        const outcome = await run(member, false, options.stopOnRed ? controller.signal : undefined);
        if (controller.signal.aborted && stoppedBy !== member.name) {
          cancelled.push(member.name);
          return;
        }
        completed.set(member.name, settle(outcome));
        if (options.stopOnRed && outcome.code && !retriesAfterFailure(member, outcome.code, outcome.output) && !controller.signal.aborted) {
          stoppedBy = member.name;
          console.log(`\n=== STOP ${member.name} is red; cancelling the rest of the landing ===`);
          controller.abort();
        }
      })();
      pending.set(member.name, job);
    };
    for (const member of batch) launch(member);
    const extension = options.extend && !extended && batch[0].overlapGroup === options.extend.group;
    if (extension && options.extend) {
      extended = true;
      const { steps: more, stop } = await options.extend.steps;
      if (stop && options.stopOnRed && !controller.signal.aborted) {
        stoppedBy = stop;
        console.log(`\n=== STOP ${stop} is red; cancelling the rest of the landing ===`);
        controller.abort();
      }
      for (const member of more) {
        if (seen.has(member.name)) throw new Error(`Duplicate gate step: ${member.name}`);
        for (const dependency of member.after ?? []) if (!seen.has(dependency)) throw new Error(`Gate dependency must precede ${member.name}: ${dependency}`);
        seen.add(member.name);
        batch.push(member);
        launch(member);
      }
    }
    await Promise.all(pending.values());
    // All peers settle before a failed step runs again; dependent readers cannot race a rebuilt dist.
    // A deterministic check that reported a verdict is not rerun: the same source gives the same answer.
    if (batch.length > 1 && !stoppedBy) for (const member of batch) {
      const prior = completed.get(member.name);
      if (!prior?.code) continue;
      if (!retriesAfterFailure(member, prior.code, outputs.get(member.name) ?? '')) continue;
      console.log(`\n=== ${member.name}: failed while overlapped; running its failures alone ===`);
      const retry = settle(await run(narrow(member, outputs.get(member.name) ?? ''), true));
      completed.set(member.name, { ...retry, seconds: prior.seconds + retry.seconds });
    }
    // A build recovered in isolation releases its previously skipped consumers, also in isolation.
    if (!stoppedBy && !buildFailed([...results, ...completed.values()])) for (const member of batch) {
      if (!skipped.includes(member.name) || ownBuildMissing(member, [...results, ...completed.values()])) continue;
      skipped.splice(skipped.indexOf(member.name), 1);
      completed.set(member.name, settle(await run(member, true)));
    }
    results.push(...batch.flatMap(member => completed.has(member.name) ? [completed.get(member.name)] : []).filter(row => row !== undefined));
    if ((failFast || options.stopOnRed) && results.some(result => result.code)) {
      for (const member of steps.slice(index + 1)) cancelled.push(member.name);
      break;
    }
  }
  if (cancelled.length) console.log(`CANCELLED after the first red step: ${cancelled.join(', ')}`);
  return { results, skipped: [...skipped, ...(options.stopOnRed ? cancelled : [])] };
}

export { findInstalledNode, importedFiles, resolveQualifiedNodeAction };

/** Read the exact qualified Node version pinned by the working-set runtime contract.
 * @param {string} [root]
 */
export function qualifiedNodeVersion(root = ROOT) {
  return readQualifiedNodeVersion(root);
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
  if (['UPDATE_RECIPE_SURFACE_PIN', 'UPDATE_EDITOR_COMMAND_PIN'].some(key => process.env[key] === '1') || process.env.VITE_NODE_DEBUG_DUMP) throw new Error('The gate requires read-only unit execution without pin updates or Vite debug dumps.');
  if (!options.plan && !options.checkJobs) {
    const nodeCheck = ensureQualifiedNode({ root: ROOT, scriptPath: fileURLToPath(import.meta.url), argv, label: 'The gate' });
    if (nodeCheck.reexeced) {
      process.exitCode = nodeCheck.status;
      return;
    }
  }
  if (!options.plan) {
    const processes = spawnSync('ps', ['-eo', 'pid=,ppid=,command='], { encoding: 'utf8' });
    if (processes.status !== 0 && options.checkJobs) throw new Error('Cannot inspect active jobs.');
    const conflicts = competingJobs(processes.stdout ?? '', process.pid);
    if (conflicts.length && options.checkJobs) throw new Error(`Another gate/test job is active:\n${conflicts.map(row => `${row.pid} ${row.command}`).join('\n')}`);
    if (processes.status !== 0) console.warn('Warning: cannot inspect active jobs; timings may include contention.');
    else if (conflicts.length) console.warn(`Warning: ${conflicts.length} competing gate/test job(s); timings may include contention (use --check-jobs for strict admission).`);
    if (options.checkJobs) { console.log('No competing gate/test jobs.'); return; }
  }
  const pythonExecutable = options.plan ? null : resolveIsolatedPython();
  if (pythonExecutable) console.log(`PYTHON_RUNTIME=${pythonExecutable}`);
  const files = listFiles();
  assertClassified(files);
  const dependencies = new Map(TEST_GROUPS.filter(group => !group.always).map(group => {
    const seeds = files.filter(file => group.sourcePaths.some(path => matches(file, path)));
    return [group.id, importedFiles(seeds)];
  }));
  const changed = changedFiles();
  const manifest = changed?.includes('package.json') ? packageManifestChange() : undefined;
  if (manifest === null) console.log('package.json changed only scripts that no gate or Vitest command runs');
  const plan = planGroups(options, changed, dependencies, manifest);
  const selected = plan.filter(group => group.selected).map(group => group.id);
  const skipped = plan.filter(group => !group.selected).map(group => group.id);
  const scope = options.only ? `only:${options.only}` : options.full ? 'full' : 'scoped';
  for (const group of plan) console.log(`${group.selected ? 'SELECT' : 'SKIP'} ${group.id}: ${group.selectionReason}. ${group.reason}`);
  const scriptPlan = scriptGroupSelection(selected, files, changed, unitFallback(options, changed, manifest) ?? (options.only ? `--only ${options.only}` : null));
  for (const line of scriptPlan.lines) console.log(line);
  const desktop = desktopSteps(options, changed);
  for (const line of desktop.lines) console.log(line);
  const agentic = agenticSteps(options, changed);
  for (const line of agentic.lines) console.log(line);
  // The agentic steps start after the web build, so a change that selects them needs it too.
  const artifact = options.only ? null : artifactReason(options, changed) ?? (agentic.steps.length ? 'the agentic steps follow it' : null);
  if (!options.only) console.log(artifact ? `SELECT ${ARTIFACT_STEPS.join(', ')}: ${artifact}` : `SKIP ${ARTIFACT_STEPS.join(', ')}: no changed file reaches the production build or its checks`);
  const stopOnRed = stopsOnRed(options);
  if (stopOnRed) console.log('STOP_ON_RED the first red step cancels the rest of the landing');
  const qualification = JSON.parse(readFileSync(resolve(ROOT, 'tests/runner/dependency-qualification.json'), 'utf8'));
  const sized = shardCapacity(availableParallelism(), totalmem(), qualification.qualifiedSourceWorkers, process.env.GATE_PROCESS_SHARDS);
  const capacity = landerCapacity(sized, availableParallelism(), loadavg()[0]);
  for (const line of layoutLines(options, capacity)) console.log(line);
  console.log('Run the complete proof: npm run gate:full');
  if (options.plan) return;
  const started = Date.now();
  const pinResult = options.only ? { results: [], skipped: [] } : await runSteps([
    { name: 'pins', command: NPM, args: pinCheckArgs(), env: {} },
  ], options.failFast);
  if ((options.failFast || stopOnRed) && pinResult.results.some(result => result.code)) {
    for (const id of selected) console.log(`NOT RUN ${id}`);
    for (const result of pinResult.results) for (const reason of result.reasons) console.log(`FAIL ${result.name}: ${reason}`);
    console.log(`Gate wall=${((Date.now() - started) / 1000).toFixed(2)}s`);
    console.log(`GATE_RESULT=RED:pins scope=${scope}`);
    console.log(`scope=${scope} unit=not-run`);
    process.exitCode = 1;
    return;
  }
  const unitGroupsSelected = selected;
  const fallback = unitFallback(options, changed, manifest);
  const artifactRoot = resolve(ROOT, '.artifacts/gate');
  mkdirSync(artifactRoot, { recursive: true });
  const reportRoot = mkdtempSync(resolve(artifactRoot, 'run-'));
  const hosted = Boolean(fallback || needsHostedCheck(changed));
  // Discovery (the related `vitest list --changed` takes 50-70 s) runs beside typecheck and build on a host that
  // shards units; fail-fast and the serial route keep discovering first.
  const overlapDiscovery = capacity.parallel && !options.failFast && !options.only;
  const checks = options.only ? [] : staticSteps({ full: options.full, hosted, parallel: true, artifact: artifact !== null });
  const unitEnvironment = {
    GATE_UNIT_GROUPS: unitGroupsSelected.join(','),
    GATE_SCOPE: options.full ? 'full' : 'scoped',
    GATE_NODE_REEXECED: '',
    ...(pythonExecutable ? { ENGINE_GUARD_PYTHON: pythonExecutable } : {}),
    ...unitTimeoutEnv(),
  };
  const unitReportArgs = (/** @type {string} */ report) => ['--no-cache', '--reporter=default', '--reporter=json', `--outputFile=${report}`, ...unitTimeoutArgs()];
  /** @type {{name: string, code: number, reasons: string[], seconds: number}[]} */
  const discoveryFailures = [];
  /** @type {import('./gate.mjs').GateStep[]} */
  let unitSteps = [];
  let units = { related: false, selected: 0, total: 0 };
  /** @param {boolean} parallelUnits @param {string[]} buildNames */
  const planUnitSteps = async (parallelUnits, buildNames) => {
    let allUnits = [...files, ...listFiles(ROOT, 'src'), ...listFiles(ROOT, 'tests/unit')]
      .filter(file => /\.test\.tsx?$/.test(file) && !HEAVY_TEST_FILE.test(file) && unitGroupsSelected.includes(classifyUnitTest(file)));
    let related = !fallback && unitGroupsSelected.includes('editor-unit');
    let selectedUnits = allUnits;
    /** @type {{file: string, projectName?: string}[]} */
    let inventory = allUnits.map(file => ({ file }));
    const discoveryStart = Date.now();
    try {
      const listRelated = related && Boolean(changed?.length);
      const [discovered, relatedListing] = await Promise.all([
        unitGroupsSelected.length ? discoverUnitInventoryAsync(unitGroupsSelected) : Promise.resolve(null),
        listRelated ? discoverUnitInventoryAsync(['editor-unit'], process.env.GATE_BASE || 'origin/main') : Promise.resolve([]),
      ]);
      if (discovered) { if (!discovered.length) throw new Error('Empty unit discovery for selected groups.'); inventory = discovered; allUnits = [...new Set(inventory.map(row => row.file))].sort(); }
      if (unitGroupsSelected.includes('editor-unit')) {
        const missing = REAL_CATALOGUE_TESTS.filter(file => !allUnits.includes(file));
        if (missing.length) throw new Error(`Missing real-catalogue suite: ${missing.join(', ')}`);
      }
      selectedUnits = allUnits;
      if (related) {
        const relatedEditor = [...new Set(relatedListing.map(row => row.file))];
        // Keep a direct editor-unit rerun usable for a catalogue failure. The import scan also sees deleted dependencies,
        // and the photos are read from disk rather than imported by Vitest.
        if (options.only === 'editor-unit' || (changed?.length
          && groupTrigger(changed, ['tests/fixtures/photos/smb/'], importedFiles(realCatalogueTests(allUnits))))) {
          relatedEditor.push(...realCatalogueTests(allUnits));
        }
        // Script groups follow their own reference graph instead of running every engine-worker and pipeline test.
        const nonEditor = allUnits.filter(file => classifyUnitTest(file) !== 'editor-unit' && scriptPlan.selected.has(file));
        selectedUnits = selectUnitFiles([...relatedEditor, ...nonEditor], allUnits, changed ?? []);
      }
    } catch (error) {
      related = false;
      selectedUnits = allUnits;
      inventory = allUnits.map(file => ({ file }));
      discoveryFailures.push({ name: 'unit-discovery', code: 1, reasons: [error instanceof Error ? error.message : String(error)], seconds: (Date.now() - discoveryStart) / 1000 });
      console.error('Unit discovery failed; retaining the full selected corpus and continuing independent checks.');
    }
    if (related && relatedCoversCorpus(selectedUnits.length, allUnits.length)) {
      related = false;
      selectedUnits = allUnits;
      console.log('UNIT_FALLBACK related selection covers at least 90% of available files');
    }
    console.log(`=== unit-discovery wall=${((Date.now() - discoveryStart) / 1000).toFixed(2)}s${overlapDiscovery ? ' (beside the checks)' : ''} ===`);
    units = { related, selected: selectedUnits.length, total: allUnits.length };
    console.log(`UNIT_SELECTION ${units.selected}/${units.total} files: ${fallback || 'Vitest changed selection, script reference selection and mandatory guards'}`);
    const durations = loadUnitDurations(ROOT);
    if (capacity.parallel) for (const line of durationLines(durations)) console.log(line);
    const shards = selectedUnits.length ? planUnitShards(inventory, selectedUnits, capacity, file => readFileSync(resolve(ROOT, file), 'utf8'), durations, realCatalogueTests(allUnits)) : [];
    const sharded = capacity.parallel && shards.some(shard => shard.id !== 'all');
    console.log(`UNIT_SHARDS source=${capacity.source} process=${capacity.process}${shards.some(shard => shard.id === 'source-catalogue') ? ' catalogue=1' : ''} reports=${reportRoot}`);
    unitSteps = shards.map(shard => ({
      name: `unit:${shard.id}`, command: NPM,
      args: ['run', 'test:parallel', '--', ...unitReportArgs(resolve(reportRoot, `${shard.id}.json`))],
      env: { ...unitEnvironment, GATE_UNIT_FILES: JSON.stringify(shard.files) },
      unitFiles: shard.files, unitReport: resolve(reportRoot, `${shard.id}.json`),
      // The browsers shard waits only for chunk evaluation's browser, not for the CPU-only process shards. One
      // unsharded command keeps the serial route: after the checks and the artifact checks. A late process
      // controller waits for the source shard it replaces (planProcessShards).
      after: options.only ? shardStepAfter(shard) : !sharded ? (parallelUnits ? buildNames : [checks.at(-1)?.name ?? '']) : shard.browser && artifact ? ['chunk-evaluation'] : shardStepAfter(shard),
      browser: shard.browser && sharded,
    }));
    return sharded;
  };
  const buildChecks = (/** @type {boolean} */ parallelUnits, /** @type {string[]} */ unitNames) => artifact ? [
    { name: 'privacy-inspection', command: NPX, args: PRIVACY_INSPECTION, env: {}, needsBuild: true, after: ['build', ...(!parallelUnits ? unitNames : [])], serialGroup: 'artifact', deterministic: true },
    { name: 'bundle-budget', command: NPX, args: bundleBudgetArgs(), env: {}, needsBuild: true, after: ['build', ...(!parallelUnits ? unitNames : [])], serialGroup: 'artifact' },
    { name: 'chunk-evaluation', command: NPX, args: ['vite-node', 'scripts/check-chunk-evaluation.ts'], env: {}, needsBuild: true, after: ['build', ...(!parallelUnits ? unitNames : [])], serialGroup: 'artifact' },
  ] : [];
  const stopsEarly = (options.failFast || stopOnRed);
  /** @type {{results: {name: string, code: number, reasons: string[], seconds: number}[], skipped: string[]}} */
  let rest;
  if (overlapDiscovery) {
    const artifacts = buildChecks(true, []);
    const initial = [...checks, ...artifacts, ...desktop.steps, ...agentic.steps].map(step => ({ ...step, overlapGroup: 'landing' }));
    const pendingUnits = planUnitSteps(true, [...checks, ...artifacts].map(step => step.name)).then(() => ({
      steps: stopsEarly && discoveryFailures.length ? [] : unitSteps.map(step => ({ ...step, overlapGroup: 'landing' })),
      ...(stopsEarly && discoveryFailures.length ? { stop: 'unit-discovery' } : {}),
    }));
    rest = await runSteps([...initial, ...heavySteps(options)], options.failFast, executeStep, narrowRetry, { stopOnRed, extend: { group: 'landing', steps: pendingUnits } });
  } else {
    const parallelUnits = await planUnitSteps(false, []);
    const artifacts = buildChecks(parallelUnits, unitSteps.map(step => step.name));
    // Discovered first, so the static checks keep the serial order when units cannot shard.
    const ordered = options.only ? [] : [...staticSteps({ full: options.full, hosted, parallel: parallelUnits, artifact: artifact !== null }), ...desktop.steps];
    const steps = [
      ...ordered,
      ...unitSteps.filter(step => !step.browser),
      ...artifacts,
      ...agentic.steps,
      ...unitSteps.filter(step => step.browser),
    ].map(step => ({ ...step, overlapGroup: 'landing' }));
    steps.push(...heavySteps(options));
    rest = stopsEarly && discoveryFailures.length ? { results: [], skipped: [] }
      : await runSteps(steps, options.failFast, executeStep, narrowRetry, { stopOnRed });
  }
  const allUnitSteps = unitSteps;
  const shardResults = rest.results.filter(result => allUnitSteps.some(step => step.name === result.name));
  if (allUnitSteps.length && shardResults.length) {
    const complete = shardResults.length === allUnitSteps.length;
    if (complete && shardResults.every(result => result.code === 0)) retainUnitDurations(ROOT, allUnitSteps.map(step => step.unitReport));
    rest.results = rest.results.filter(result => !allUnitSteps.some(step => step.name === result.name));
    rest.results.push({ name: unitGroupsSelected.join('+'), code: complete && shardResults.every(result => result.code === 0) ? 0 : 1,
      reasons: [...shardResults.flatMap(result => result.reasons.map(reason => `${result.name}: ${reason}`)), ...(!complete ? ['Not every unit shard ran.'] : [])],
      seconds: shardResults.reduce((sum, result) => sum + result.seconds, 0) });
  }
  const results = [...pinResult.results, ...discoveryFailures, ...rest.results];
  const blocked = rest.skipped;
  for (const id of selected) console.log(`${results.some(result => result.name.split('+').includes(id)) ? 'RAN' : 'NOT RUN'} ${id}`);
  const failures = results.filter(result => result.code !== 0);
  if (failures.length) {
    console.log('\nGate failures:');
    for (const result of failures) for (const reason of result.reasons) console.log(`FAIL ${result.name}: ${reason}`);
    for (const line of snapshotHintLines(failures)) console.log(line);
  }
  console.log(`Gate wall=${((Date.now() - started) / 1000).toFixed(2)}s`);
  console.log(`GATE_RESULT=${failures.length ? `RED:${failures.map(result => result.name).join(',')}` : 'GREEN'} scope=${scope} skipped=${[...skipped, ...blocked].join(',') || 'none'}`);
  console.log(scopeLine(scope, { ...units, proven: results.some(result => result.name.split('+').some(id => unitGroupsSelected.includes(id)) && result.code === 0) }, results.filter(result => result.code === 0).flatMap(result => result.name.split('+'))));
  process.exitCode = failures.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    console.error('GATE_RESULT=RED:preflight scope=none');
    process.exitCode = 1;
  });
}
