// @ts-check
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { availableParallelism, totalmem, cpus } from 'node:os';
import { shardCapacity, planUnitShards, validateUnitReport, loadUnitDurations, retainUnitDurations } from './gate-unit-shards.mjs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const REAL_CATALOGUE_TEST = 'src/lib/automation/generalImage/methodLocalMarginText.catalogue.test.ts';
const offlineDirectories = [
  'automationAgentKit', 'cameraIntake', 'campaignEditions', 'campaignLocations', 'campaignReviewChanges',
  'catalogCards', 'catalogue', 'catalogueTone', 'engine-eval', 'featureAnnotate', 'featureProjects', 'graphicsIntake', 'graphicsPack',
  'marketplaceBatch', 'photoCrops', 'photoJudge', 'productFeatures', 'retailReprints', 'retailTickets',
  'studioAssets', 'studioProof', 'webDelivery',
].map(name => `scripts/${name}/`);
const editorScriptTests = new Set([
  'agent-history-fixture.contract.test.ts',
  'agent-invariant-gemini-canary.test.ts',
  'agent-run-build-flags.test.ts',
  'agent-run-evidence-ladder.test.ts',
  'agent-run-gemini-canary.test.ts',
  'agent-run-gemini-eval.test.ts',
  'agent-run-gemini-replay-canary.test.ts',
  'agent-run-local-planner-canary.test.ts',
  'agent-run-mounted-evidence.test.ts',
  'check-agent-parity.test.ts',
  'check-architecture-map.test.ts',
  'check-automation-artifacts.test.ts',
  'check-bundle-budget.startupResidency.test.ts',
  'check-bundle-budget.test.ts',
  'check-chunk-evaluation.test.ts',
  'check-command-palette-boundary.test.ts',
  'check-comment-conventions.test.ts',
  'check-docs-indexes.test.ts',
  'check-docs.test.ts',
  'check-hosted-readiness.test.ts',
  'check-section-maps.test.ts',
  'check-segmentation-lazy-boundary.test.ts',
  'check-startup-timing.test.ts',
  'check-ui-contract.test.ts',
  'check-vendor-bundle-digest.test.ts',
  'chunk-policy.test.ts',
  'ci-agentic-artifact-gate.test.ts',
  'ci-workflows.test.ts',
  'ci-unit-gate.test.ts',
  'clean.process.test.ts',
  'codemod-parent-imports.test.ts',
  'concurrent-capacity-env.test.ts',
  'configure-hosted-runtime.test.ts',
  'design-eval.test.ts',
  'eslint-artifacts.lint.test.ts',
  'evaluate-planning-contracts.test.ts',
  'gemini-model-literal.test.ts',
  'gemini-work-judge.test.ts',
  'gemini-workflow-canary.test.ts',
  'inspect-client-privacy-dist.test.ts',
  'list-source-pins.test.ts',
  'local-ai-companion-plugin.test.ts',
  'mcp-companion.test.ts',
  'measure-closure-ports.test.ts',
  'openai-automation-cli.test.ts',
  'openai-automation-image.test.ts',
  'project-analysis-gemini-canary.test.ts',
  'project-target-criteria-gemini-canary.test.ts',
  'provider-cassette-corpus-claims.test.ts',
  'provider-cassette-corpus-honesty.test.ts',
  'provider-cassette-io.test.ts',
  'provider-deadline.test.ts',
  'run-agent-ladder-cassette-evidence.test.ts',
  'run-cassette-replay-canaries.test.ts',
  'smoke-hosted-deployment.test.ts',
  'smoke-hosted-functions.test.ts',
  'sw-build.test.ts',
  'sw-preload.test.ts',
  'ui-census-open-sample.test.ts',
  'ui-census.fromReport.test.ts',
  'vite-close-bundle-boundary.test.ts',
  'vite.config.chunk-policy.test.ts',
  'vitest.config.reporters.test.ts',
  'gate.test.ts',
  'refresh-pins.test.ts',
]);

const hostedBrowser = {
  id: 'hosted-browser', kind: 'browser', always: false,
  reason: 'Hosted browser journeys cover hosted code, tests and imported contracts.',
  testPrefixes: [], testFiles: [],
  sourcePaths: [
    'src/lib/hosted/', 'src/ui/hosted/', 'supabase/', '.env.hosted.example',
    'src/lib/automation/provider/hostedAgentTurnCore', 'src/lib/automation/provider/hostedAgentTransport',
    'src/lib/automation/provider/hostedAgentTurnLimits',
    'scripts/check-hosted-readiness', 'scripts/configure-hosted-runtime', 'scripts/inspect-hosted-dist',
    'scripts/smoke-hosted-deployment', 'scripts/smoke-hosted-functions',
    'tests/e2e/hosted-access.spec.ts', 'tests/e2e/hosted-erase-context.spec.ts', 'tests/e2e/hosted-projects-sync.spec.ts',
    '.github/workflows/deploy.yml', '.github/workflows/ci.yml', '.github/workflows/nightly.yml',
  ],
  command: 'test:e2e', projects: ['chromium-hosted'],
};

/** One classification table drives planning, Vitest exclusions and optional browser checks. */
export const TEST_GROUPS = [
  {
    id: 'editor-unit', kind: 'unit', always: true,
    reason: 'Editor behavior and repository, build, provider and admission guards run on every landing.',
    testPrefixes: ['src/'], testFiles: [...editorScriptTests].map(name => `scripts/${name}`),
    sourcePaths: [],
  },
  {
    id: 'engine-worker', kind: 'unit', always: false,
    reason: 'The paired image worker depends on its implementation and shared browser contracts.',
    testPrefixes: ['scripts/generalImageWorker/'], testFiles: ['scripts/general-image-worker.collection-journal.contract.test.ts'],
    sourcePaths: ['scripts/general-image-worker', 'scripts/generalImageWorker/', 'src/lib/automation/generalImage/', 'src/automationRuntime/generalImage/'],
  },
  {
    id: 'offline-pipelines', kind: 'unit', always: false,
    reason: 'Offline authoring pipelines run when their code, fixtures or imported editor contracts change.',
    testPrefixes: offlineDirectories, testFiles: ['scripts/ai-treatment-run.test.ts', 'scripts/retailTickets/cli.test.mjs'],
    sourcePaths: [...offlineDirectories, 'scripts/generalImageWorker/', 'scripts/ai-treatment-run', 'scripts/retailTickets/'],
  },
  {
    id: 'default-browser', kind: 'browser', always: true,
    reason: 'Desktop and narrow editor journeys run with browser proof enabled.',
    testPrefixes: [], testFiles: [], sourcePaths: [],
    command: 'test:e2e', projects: ['chromium-desktop', 'chromium-narrow'],
  },
  hostedBrowser,
  {
    id: 'ask-engine', kind: 'browser', always: true,
    reason: 'Ask and image-engine journeys run with browser proof enabled.',
    testPrefixes: [], testFiles: [], sourcePaths: [],
    command: 'test:e2e:agent-run', projects: ['chromium-agent-run'],
  },
  {
    id: 'ui-census', kind: 'browser', always: true,
    reason: 'The UI census checks desktop viewports in scoped proof and all viewports in full or diagnostic proof.',
    testPrefixes: [], testFiles: [], sourcePaths: [],
  },
];

export const AGENT_SPEC_PATTERN = /agent-run\.browser\.spec\.ts$/;

/** @param {string} file @param {string} pattern */
const matches = (file, pattern) => pattern.endsWith('/') ? file.startsWith(pattern) : file === pattern || file.startsWith(`${pattern}.`);

/** @param {string} file */
export function classifyUnitTest(file) {
  if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) throw new Error(`Not a test file: ${file}`);
  if (file === 'scripts/featureProjects/workingSet/entry.process.test.ts'
    || file === 'tests/e2e/agent-run-live-score.test.ts'
    || file === 'tests/e2e/live-gemini-evidence-publication.test.ts') return 'editor-unit';
  const groups = TEST_GROUPS.filter(group => group.kind === 'unit'
    && (group.testPrefixes.some(prefix => file.startsWith(prefix)) || group.testFiles.includes(file)));
  // A test beside the repository's own scripts (not under a pipeline directory) guards the editor's tooling: it
  // runs with the editor units by default, so a new one never stops the gate before it starts.
  if (groups.length === 0 && /^scripts\/[^/]+$/.test(file)) return 'editor-unit';
  if (groups.length !== 1) throw new Error(`Unclassified or overlapping test: ${file}`);
  return groups[0].id;
}

/** @param {string} [root] @param {string} [folder] @returns {string[]} */
export function listFiles(root = ROOT, folder = 'scripts') {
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
  const allowed = TEST_GROUPS.filter(group => group.kind === 'unit').map(group => group.id);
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

/** Resolve literal local imports transitively, including shared contracts outside a group's folder.
 * @param {string[]} seeds @param {string} [root]
 */
export function importedFiles(seeds, root = ROOT) {
  const visited = new Set(seeds);
  const pending = [...seeds];
  for (let file; (file = pending.pop()) !== undefined;) {
    if (!existsSync(resolve(root, file)) || !/\.[cm]?[jt]sx?$/.test(file)) continue;
    const source = readFileSync(resolve(root, file), 'utf8');
    for (const match of source.matchAll(/['"]((?:@\/|\.{1,2}\/|\/src\/)[^'"\s]+)['"]/g)) {
      const specifier = match[1].split('?')[0];
      const path = specifier.startsWith('@/') ? `src/${specifier.slice(2)}`
        : specifier.startsWith('/src/') ? specifier.slice(1)
          : relative(root, resolve(root, dirname(file), specifier));
      const candidates = [path, ...['.ts', '.tsx', '.mjs', '.js', '.json', '/index.ts', '/index.tsx'].map(ext => path + ext)];
      // Keep absent candidates too: a deleted dependency must still trigger its consumers.
      for (const candidate of candidates) {
        if (visited.has(candidate)) continue;
        visited.add(candidate);
        if (existsSync(resolve(root, candidate))) pending.push(candidate);
      }
    }
  }
  return visited;
}

/** @param {string} path */
export function isInfrastructure(path) {
  return /^(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml)$/.test(path)
    || /^(?:vite|vitest|playwright)(?:[./-])/.test(path)
    || /^scripts\/(?:gate|refresh-pins)(?:[.-]|\/)/.test(path)
    // Related unit selection follows imports into browser helpers used by Vitest.
    || path.startsWith('tests/runner/') || path.startsWith('src/test/')
    || /^tsconfig.*\.json$/.test(path);
}

/** @param {string[]} argv */
export function parseOptions(argv) {
  let full = false, browser = false, allowConcurrent = false, plan = false, failFast = false, checkJobs = false;
  /** @type {string | undefined} */
  let only;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--full') full = true;
    else if (arg === '--browser') browser = true;
    else if (arg === '--check-jobs') checkJobs = true;
    else if (arg === '--fail-fast') failFast = true;
    else if (arg === '--allow-concurrent') allowConcurrent = true;
    else if (arg === '--plan') plan = true;
    else if (arg === '--only' && argv[index + 1]) only = argv[++index];
    else throw new Error(`Unknown or incomplete gate option: ${arg}`);
  }
  if (only && !TEST_GROUPS.some(group => group.id === only)) throw new Error(`Unknown gate group: ${only}`);
  if (full && only) throw new Error('--full and --only are mutually exclusive.');
  return { full, browser, only, allowConcurrent, plan, failFast, checkJobs };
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
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z']);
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
  const sources = [
    ...readdirSync(root).filter(name => /^(?:playwright|vitest|vite)[\w.-]*\.[cm]?[jt]s$/.test(name)),
    ...listed('scripts').filter(file => isTest(file) || /^scripts\/(?:gate|refresh-pins|ui-census)[.-]/.test(file)),
    ...listed('tests'), ...listed('src').filter(file => isTest(file) || file.startsWith('src/test/')),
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

/** @param {{ full?: boolean, browser?: boolean, only?: string }} options @param {string[] | null} changed
 * @param {Map<string, Set<string>>} [dependencies]
 * @param {string | null} [manifest] the semantic package.json change; undefined treats any edit as infrastructure
 */
export function planGroups(options, changed, dependencies = new Map(), manifest) {
  const allReason = unitFallback(options, changed, manifest);
  return TEST_GROUPS.filter(group => group.kind === 'unit' || options.browser || group.id === options.only).map(group => {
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
    if (invocation[2] !== 'node') return /^exec\s+(?:vitest(?:\.mjs)?\s+(?:run|--run)|playwright\s+test)(?:\s|$)/.test(args) || /^(?:run\s+)?(?:gate(?::full)?|test:parallel|test:e2e(?::agent-run)?)(?:\s|$)/.test(args);
    if (/\sexec\s|\s--/.test(args.split(/(?:gate\.mjs|vitest|playwright)/)[0])) return false;
    return /^(?:[^\n]*?\/)?(?:gate\.mjs(?:\s|$)|vitest(?:\.mjs)?\s+(?:run|--run)(?:\s|$)|(?:playwright(?:\/cli\.js)?|@playwright\/test\/cli\.js)\s+test(?:\s|$))/.test(args);
  });
}

/** The shared server helper owns the admitted port and process capacity.
 * @param {number} maximum @param {Record<string, string | undefined>} [environment]
 */
export function browserWorkers(maximum, environment = process.env) {
  const workers = Number(environment.E2E_WORKERS ?? '3');
  if (!Number.isInteger(workers) || workers < 1 || workers > maximum) {
    throw new Error(`E2E_WORKERS must be an integer from 1 to ${maximum}; the shared server helper must be qualified before increasing its capacity.`);
  }
  return workers;
}

/** @param {string[]} groups */
export function testSteps(groups) {
  const unit = groups.filter(id => TEST_GROUPS.some(group => group.id === id && group.kind === 'unit'));
  const browser = TEST_GROUPS.filter(group => groups.includes(group.id) && group.command === 'test:e2e');
  const agent = TEST_GROUPS.filter(group => groups.includes(group.id) && group.command === 'test:e2e:agent-run');
  return [
    ...(unit.length ? [{ name: unit.join('+'), command: NPM, args: ['run', 'test:parallel'], env: { GATE_UNIT_GROUPS: unit.join(',') } }] : []),
    ...(browser.length ? [{ name: browser.map(group => group.id).join('+'), command: NPM,
      args: ['run', 'test:e2e', '--', ...browser.flatMap(group => group.projects.map(project => `--project=${project}`))], env: {} }] : []),
    ...(agent.length ? [{ name: agent.map(group => group.id).join('+'), command: NPM,
      args: ['run', 'test:e2e:agent-run', '--', ...agent.flatMap(group => group.projects.map(project => `--project=${project}`))], env: {} }] : []),
  ];
}

/** These contracts read repositories, runtime boundaries or GPU output outside ordinary imports. */
export const UNIT_GUARDS = [
  ['scripts/refresh-pins.test.ts', 'Protect deterministic pin refresh and read-only checks.'],
  ['scripts/gate-unit-shards.test.ts', 'Protect exact shard unions, sizing, pool routing and completed reports.'],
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
  [REAL_CATALOGUE_TEST, 'Protect exact local method parity on the real catalogue when fixtures are present.'],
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

/** @param {string[]} related @param {string[]} all */
export function selectUnitFiles(related, all) {
  const available = new Set(all);
  for (const [file] of UNIT_GUARDS) if (!available.has(file)) throw new Error(`Missing required unit guard: ${file}`);
  return [...new Set([...related, ...UNIT_GUARDS.map(([file]) => file)])].sort();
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

/** @param {string[]} groups @param {string | undefined} [base] */
export function discoverUnitFiles(groups, base) {
  return [...new Set(discoverUnitInventory(groups, base).map(row => row.file))].sort();
}

/** @param {string} scope @param {{related: boolean, selected: number, total: number, proven?: boolean}} units @param {string[]} ran @param {boolean} browser */
export function scopeLine(scope, units, ran, browser) {
  const browsers = [['default-browser', 'default'], ['hosted-browser', 'hosted'], ['ask-engine', 'ask']].filter(([id]) => ran.includes(id)).map(([, label]) => label);
  return `scope=${scope} unit=${units.proven === false ? 'unproven' : units.related ? `related(${units.selected}/${units.total} files)+guards` : `all(${units.selected}/${units.total} files)`} browser=${browser ? browsers.join(',') || 'none' : 'retired'}${ran.includes('ui-census') ? ' census' : ''}${ran.includes('bundle-budget') ? ' bundle' : ''}`;
}

/** Keep verify intact; expose each check with the selected landing scope.
 * The build follows typecheck so their incremental cache writers cannot race.
 * Other source checks retain their order while the independent build releases its readers.
 * @param {{full: boolean, hosted?: boolean, parallel?: boolean}} [options]
 */
export function staticSteps(options = { full: true }) {
  const scripts = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).scripts;
  return scripts.verify.split(' && ').map((/** @type {string} */ command) => {
    const match = /^npm run ([\w:-]+)$/.exec(command);
    if (!match) throw new Error(`Unsupported verify step: ${command}`);
    return { name: match[1], command: NPM, args: ['run', match[1], ...(match[1] === 'docs:check' && !options.full ? ['--', '--landing'] : [])],
      env: match[1] === 'docs:check' ? { GATE_SCOPE: options.full ? 'full' : 'scoped' } : {},
      ...(options.parallel && match[1] === 'build' ? { after: ['typecheck'] } : { serialGroup: 'static' }) };
  }).filter(step => step.name !== 'hosted:check' || options.full || options.hosted);
}

/** @param {string} output @param {number} code */
export function failureReasons(output, code) {
  const lines = output.replace(/\x1b\[[0-9;]*m/g, '').split('\n').map(line => line.trim());
  const reasons = lines.filter(line => /(?:FAIL\s|Error:|error TS\d|error {2}|AssertionError|Snapshot.*mismatch|^FAIL:|^STALE)/i.test(line));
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

/** @param {import('./gate.mjs').GateStep} step @returns {Promise<{code: number, output: string, cpuSeconds?: number, idleCores?: number}>} */
function executeStep(step) {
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

/** Failed Playwright tests as `[project, file:line]`, or null when the run stopped before every test had an outcome.
 * @param {string} output
 */
export function failedBrowserTests(output) {
  const text = output.replace(/\x1b\[[0-9;]*m/g, '');
  // Interrupted or unrun tests have no verdict yet: rerunning only the failures would skip them.
  if (/^\s*\d+ (?:did not run|interrupted)\b/m.test(text)) return null;
  const failed = new Map();
  for (const match of text.matchAll(/^\s*\d+\) \[([\w-]+)\] › (\S+?\.spec\.[cm]?[jt]sx?):(\d+):\d+ ›/gm)) {
    failed.set(`${match[1]} ${match[2]}:${match[3]}`, [match[1], `${match[2]}:${match[3]}`]);
  }
  return failed.size ? [...failed.values()] : null;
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

/**
 * The step to run again after a failure: a unit shard reruns only its unproven files and a browser suite
 * only its failed tests, so one red test no longer costs a whole suite twice. Anything that cannot name
 * its failures (a crash, an interrupted run, a static check) reruns whole.
 * @param {import('./gate.mjs').GateStep} step @param {string} output @param {string} [root]
 */
export function narrowRetry(step, output, root = ROOT) {
  if (step.unitReport && step.unitFiles) {
    const failed = failedUnitFiles(step.unitReport, step.unitFiles, root);
    if (!failed || failed.length === step.unitFiles.length) return step;
    const unitReport = step.unitReport.replace(/\.json$/, '.rerun.json');
    return { ...step, args: step.args.map(arg => arg.startsWith('--outputFile=') ? `--outputFile=${unitReport}` : arg),
      env: { ...step.env, GATE_UNIT_FILES: JSON.stringify(failed) }, unitFiles: failed, unitReport, narrowed: `${failed.length} failed file(s)` };
  }
  const separator = step.args.indexOf('--');
  if (!['test:e2e', 'test:e2e:agent-run'].includes(step.args[1]) || separator < 0) return step;
  const failed = failedBrowserTests(output);
  if (!failed) return step;
  const projects = [...new Set(failed.map(([project]) => project))].map(project => `--project=${project}`);
  const filters = [...new Set(failed.map(([, location]) => location))];
  return { ...step, args: [...step.args.slice(0, separator + 1), ...projects, ...filters], narrowed: `${filters.length} failed test(s)` };
}

/** @param {import('./gate.mjs').GateStep[]} steps @param {boolean} failFast
 * @param {(step: import('./gate.mjs').GateStep) => Promise<{code: number, output: string, cpuSeconds?: number, idleCores?: number}>} [execute]
 * @param {(step: import('./gate.mjs').GateStep, output: string) => import('./gate.mjs').GateStep} [narrow]
 */
export async function runSteps(steps, failFast, execute = executeStep, narrow = narrowRetry) {
  /** @type {{name: string, code: number, reasons: string[], seconds: number}[]} */
  const results = [];
  /** @type {string[]} */
  const skipped = [];
  const seen = new Set();
  for (const step of steps) {
    if (seen.has(step.name)) throw new Error(`Duplicate gate step: ${step.name}`);
    for (const dependency of step.after ?? []) if (!seen.has(dependency)) throw new Error(`Gate dependency must precede ${step.name}: ${dependency}`);
    seen.add(step.name);
  }
  const run = async (/** @type {import('./gate.mjs').GateStep} */ step, alone = false) => {
    console.log(`\n=== ${step.name}: ${step.command} ${step.args.join(' ')}${alone ? ` (alone${step.narrowed ? `, ${step.narrowed}` : ''})` : ''} ===`);
    const start = Date.now();
    let outcome;
    try { outcome = await execute(step); }
    catch (error) { outcome = { code: 1, output: `Error: ${error instanceof Error ? error.message : String(error)}` }; }
    const { code, output, cpuSeconds, idleCores } = outcome;
    const seconds = (Date.now() - start) / 1000;
    const metrics = `${cpuSeconds === undefined ? '' : ` cpu=${cpuSeconds.toFixed(2)}s avgCores=${(cpuSeconds / Math.max(seconds, 0.001)).toFixed(2)}`}${idleCores === undefined ? '' : ` hostIdleCores=${idleCores.toFixed(2)}`}`;
    console.log(`=== ${step.name} exit=${code} wall=${seconds.toFixed(2)}s${metrics}${alone ? ' (alone)' : ''} ===`);
    return { name: step.name, code, reasons: code ? failureReasons(output, code) : [], seconds, output };
  };
  /** @type {Map<string, string>} */
  const outputs = new Map();
  const settle = (/** @type {Awaited<ReturnType<typeof run>>} */ { output, ...row }) => { if (row.code) outputs.set(row.name, output); return row; };
  const buildFailed = (/** @type {typeof results} */ rows) => rows.some(row => row.name === 'build' && row.code !== 0);
  for (let index = 0; index < steps.length; index++) {
    const batch = [steps[index]];
    while (!failFast && batch[0].overlapGroup && steps[index + 1]?.overlapGroup === batch[0].overlapGroup) batch.push(steps[++index]);
    /** @type {Map<string, Promise<void>>} */
    const pending = new Map();
    /** @type {Map<string, string>} */
    const lanes = new Map();
    /** @type {Map<string, typeof results[number]>} */
    const completed = new Map();
    for (const member of batch) {
      const dependencies = [...member.after ?? [], ...(member.serialGroup && lanes.has(member.serialGroup) ? [lanes.get(member.serialGroup)] : [])];
      if (member.serialGroup) lanes.set(member.serialGroup, member.name);
      const job = (async () => {
        await Promise.all(dependencies.map(name => pending.get(name ?? '')));
        if (member.needsBuild && buildFailed([...results, ...completed.values()])) {
          console.log(`SKIP ${member.name}: build failed`);
          skipped.push(member.name);
          return;
        }
        completed.set(member.name, settle(await run(member)));
      })();
      pending.set(member.name, job);
    }
    await Promise.all(pending.values());
    // All peers settle before a failed step runs again; dependent readers cannot race a rebuilt dist.
    if (batch.length > 1) for (const member of batch) {
      const prior = completed.get(member.name);
      if (!prior?.code) continue;
      console.log(`\n=== ${member.name}: failed while overlapped; running its failures alone ===`);
      const retry = settle(await run(narrow(member, outputs.get(member.name) ?? ''), true));
      completed.set(member.name, { ...retry, seconds: prior.seconds + retry.seconds });
    }
    // A build recovered in isolation releases its previously skipped consumers, also in isolation.
    if (!buildFailed([...results, ...completed.values()])) for (const member of batch) {
      if (!skipped.includes(member.name)) continue;
      skipped.splice(skipped.indexOf(member.name), 1);
      completed.set(member.name, settle(await run(member, true)));
    }
    results.push(...batch.flatMap(member => completed.has(member.name) ? [completed.get(member.name)] : []).filter(row => row !== undefined));
    if (failFast && results.some(result => result.code)) break;
  }
  return { results, skipped };
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
  if (['UPDATE_MENU_TREE_PIN', 'UPDATE_RECIPE_SURFACE_PIN', 'UPDATE_EDITOR_COMMAND_PIN', 'UPDATE_EDITOR_STORE_SURFACE'].some(key => process.env[key] === '1') || process.env.VITE_NODE_DEBUG_DUMP) throw new Error('The gate requires read-only unit execution without pin updates or Vite debug dumps.');
  if (!options.plan) {
    const processes = spawnSync('ps', ['-eo', 'pid=,ppid=,command='], { encoding: 'utf8' });
    if (processes.status !== 0 && options.checkJobs) throw new Error('Cannot inspect active jobs.');
    const conflicts = competingJobs(processes.stdout ?? '', process.pid);
    if (conflicts.length && options.checkJobs) throw new Error(`Another gate/test job is active:\n${conflicts.map(row => `${row.pid} ${row.command}`).join('\n')}`);
    if (processes.status !== 0) console.warn('Warning: cannot inspect active jobs; timings may include contention.');
    else if (conflicts.length) console.warn(`Warning: ${conflicts.length} competing gate/test job(s); timings may include contention (use --check-jobs for strict admission).`);
    if (options.checkJobs) { console.log('No competing gate/test jobs.'); return; }
  }
  const files = listFiles();
  assertClassified(files);
  const dependencies = new Map(TEST_GROUPS.filter(group => !group.always).map(group => {
    const candidates = group.id === 'hosted-browser' ? [...files, ...listFiles(ROOT, 'src'), ...listFiles(ROOT, 'tests/e2e')] : files;
    const seeds = candidates.filter(file => group.sourcePaths.some(path => matches(file, path)));
    return [group.id, importedFiles(seeds)];
  }));
  const changed = changedFiles();
  const manifest = changed?.includes('package.json') ? packageManifestChange() : undefined;
  if (manifest === null) console.log('package.json changed only scripts that no gate, Vitest or Playwright command runs');
  const plan = planGroups(options, changed, dependencies, manifest);
  const selected = plan.filter(group => group.selected).map(group => group.id);
  const skipped = plan.filter(group => !group.selected).map(group => group.id);
  const scope = options.only ? `only:${options.only}` : options.full ? 'full' : 'scoped';
  for (const group of plan) console.log(`${group.selected ? 'SELECT' : 'SKIP'} ${group.id}: ${group.selectionReason}. ${group.reason}`);
  console.log('Run the complete proof: npm run gate:full');
  if (options.plan) return;
  const started = Date.now();
  const pinResult = options.only ? { results: [], skipped: [] } : await runSteps([
    { name: 'pins', command: NPM, args: ['run', 'pins', '--', '--check'], env: {} },
  ], options.failFast);
  if (options.failFast && pinResult.results.some(result => result.code)) {
    for (const id of selected) console.log(`NOT RUN ${id}`);
    for (const result of pinResult.results) for (const reason of result.reasons) console.log(`FAIL ${result.name}: ${reason}`);
    console.log(`Gate wall=${((Date.now() - started) / 1000).toFixed(2)}s`);
    console.log(`GATE_RESULT=RED:pins scope=${scope}`);
    console.log(`scope=${scope} unit=not-run browser=${options.browser ? 'none' : 'retired'}`);
    process.exitCode = 1;
    return;
  }
  const unitGroupsSelected = selected.filter(id => TEST_GROUPS.some(group => group.id === id && group.kind === 'unit'));
  const fallback = unitFallback(options, changed, manifest);
  let allUnits = [...files, ...listFiles(ROOT, 'src'), 'tests/e2e/agent-run-live-score.test.ts', 'tests/e2e/live-gemini-evidence-publication.test.ts']
    .filter(file => /\.test\.tsx?$/.test(file) && unitGroupsSelected.includes(classifyUnitTest(file)));
  let related = !fallback && unitGroupsSelected.includes('editor-unit');
  let selectedUnits = allUnits;
  /** @type {{file: string, projectName?: string}[]} */
  let inventory = allUnits.map(file => ({ file }));
  /** @type {{name: string, code: number, reasons: string[], seconds: number}[]} */
  const discoveryFailures = [];
  const discoveryStart = Date.now();
  try {
    if (unitGroupsSelected.length) { const discovered = discoverUnitInventory(unitGroupsSelected); if (!discovered.length) throw new Error('Empty unit discovery for selected groups.'); inventory = discovered; allUnits = [...new Set(inventory.map(row => row.file))].sort(); }
    if (unitGroupsSelected.includes('editor-unit') && !allUnits.includes(REAL_CATALOGUE_TEST)) throw new Error(`Missing real-catalogue suite: ${REAL_CATALOGUE_TEST}`);
    const nonEditor = allUnits.filter(file => classifyUnitTest(file) !== 'editor-unit');
    selectedUnits = related ? selectUnitFiles([...(changed?.length ? discoverUnitFiles(['editor-unit'], process.env.GATE_BASE || 'origin/main') : []), ...nonEditor], allUnits) : allUnits;
  } catch (error) {
    related = false;
    selectedUnits = allUnits;
    discoveryFailures.push({ name: 'unit-discovery', code: 1, reasons: [error instanceof Error ? error.message : String(error)], seconds: (Date.now() - discoveryStart) / 1000 });
    console.error('Unit discovery failed; retaining the full selected corpus and continuing independent checks.');
  }
  if (related && relatedCoversCorpus(selectedUnits.length, allUnits.length)) {
    related = false;
    selectedUnits = allUnits;
    console.log('UNIT_FALLBACK related selection covers at least 90% of available files');
  }
  console.log(`=== unit-discovery wall=${((Date.now() - discoveryStart) / 1000).toFixed(2)}s ===`);
  const units = { related, selected: selectedUnits.length, total: allUnits.length };
  console.log(`UNIT_SELECTION ${units.selected}/${units.total} files: ${fallback || 'Vitest changed selection plus mandatory guards'}`);
  const artifactRoot = resolve(ROOT, '.artifacts/gate');
  mkdirSync(artifactRoot, { recursive: true });
  const reportRoot = mkdtempSync(resolve(artifactRoot, 'run-'));
  const qualification = JSON.parse(readFileSync(resolve(ROOT, 'tests/runner/dependency-qualification.json'), 'utf8'));
  const capacity = shardCapacity(availableParallelism(), totalmem(), qualification.qualifiedSourceWorkers);
  const shardedUnits = selectedUnits.filter(file => file !== REAL_CATALOGUE_TEST);
  const shards = shardedUnits.length ? planUnitShards(inventory, shardedUnits, capacity, file => readFileSync(resolve(ROOT, file), 'utf8'), loadUnitDurations(ROOT)) : [];
  const parallelUnits = capacity.parallel && shards.some(shard => shard.id !== 'all');
  console.log(`UNIT_SHARDS source=${capacity.source} process=${capacity.process} reports=${reportRoot}`);
  // Hosted readiness uses the same change scope even when browser journeys are retired.
  const hosted = Boolean(fallback || groupTrigger(changed, hostedBrowser.sourcePaths, dependencies.get(hostedBrowser.id)));
  const checks = options.only ? [] : staticSteps({ full: options.full, hosted, parallel: parallelUnits });
  // Hosted journeys share the editor browser command, so the step may be named for one or both groups.
  const editorBrowser = testSteps(selected).find(step => step.args[1] === 'test:e2e')?.name;
  const unitEnvironment = { GATE_UNIT_GROUPS: unitGroupsSelected.join(','), GATE_SCOPE: options.full ? 'full' : 'scoped' };
  const unitReportArgs = (/** @type {string} */ report) => ['--no-cache', '--reporter=default', '--reporter=json', `--outputFile=${report}`];
  const unitSteps = shards.map(shard => ({
    name: `unit:${shard.id}`, command: NPM,
    args: ['run', 'test:parallel', '--', ...unitReportArgs(resolve(reportRoot, `${shard.id}.json`))],
    env: { ...unitEnvironment, GATE_UNIT_FILES: JSON.stringify(shard.files) },
    unitFiles: shard.files, unitReport: resolve(reportRoot, `${shard.id}.json`),
    after: !parallelUnits && !options.only ? [checks.at(-1).name] : parallelUnits && shard.browser ? [...(editorBrowser ? [editorBrowser] : []), ...(!options.only ? ['chunk-evaluation'] : []), ...shards.filter(row => !row.browser).map(row => `unit:${row.id}`)] : [],
    browser: shard.browser && parallelUnits,
  }));
  const catalogueReport = resolve(reportRoot, 'real-catalogue.json');
  const catalogueSteps = selectedUnits.includes(REAL_CATALOGUE_TEST) ? [{
    name: 'unit:real-catalogue', command: NPM,
    args: ['run', 'test', '--', '--no-file-parallelism', REAL_CATALOGUE_TEST, ...unitReportArgs(catalogueReport)],
    env: { ...unitEnvironment, GATE_UNIT_FILES: JSON.stringify([REAL_CATALOGUE_TEST]) },
    unitFiles: [REAL_CATALOGUE_TEST], unitReport: catalogueReport,
  }] : [];
  const browserSteps = testSteps(selected).filter(step => step.env.GATE_UNIT_GROUPS === undefined).map(step => ({
    ...step,
    after: step.name === editorBrowser ? [...(checks.some(check => check.name === 'build') ? ['build'] : []), ...(!parallelUnits ? unitSteps.map(row => row.name) : [])]
      : [...(editorBrowser ? [editorBrowser] : []), ...unitSteps.filter(row => !row.browser).map(row => row.name)],
    env: step.name === 'ask-engine' ? { ...step.env, E2E_WORKERS: process.env.E2E_WORKERS || '2' } : step.env,
  }));
  const buildChecks = !options.only ? [
    { name: 'bundle-budget', command: NPX, args: ['vite-node', 'scripts/check-bundle-budget.ts', '--verify-baseline-pin'], env: {}, needsBuild: true, after: ['build', ...(!parallelUnits ? unitSteps.map(row => row.name) : [])], serialGroup: 'artifact' },
    { name: 'chunk-evaluation', command: NPX, args: ['vite-node', 'scripts/check-chunk-evaluation.ts'], env: {}, needsBuild: true, after: ['build', ...(!parallelUnits ? unitSteps.map(row => row.name) : [])], serialGroup: 'artifact' },
  ] : [];
  const steps = [
    ...checks,
    ...unitSteps.filter(step => !step.browser),
    ...browserSteps.filter(step => step.name === editorBrowser),
    ...buildChecks,
    ...unitSteps.filter(step => step.browser),
    ...browserSteps.filter(step => step.name !== editorBrowser),
    ...(selected.includes('ui-census') ? [{ name: 'ui-census', command: NPM, args: ['run', 'ui:census', '--', '--port', process.env.E2E_PORT_BASE ? String(Number(process.env.E2E_PORT_BASE) + 18) : '10900', ...(!options.full && !options.only ? ['--desktop-only'] : [])], env: {},
      after: [...(editorBrowser ? [editorBrowser] : []), ...unitSteps.filter(row => !row.browser).map(row => row.name)] }] : []),
  ].map(step => ({ ...step, overlapGroup: 'landing' }));
  // The catalogue gets a standalone step after the entire overlap group, including any isolated retries.
  const rest = options.failFast && discoveryFailures.length ? { results: [], skipped: [] } : await runSteps([...steps, ...catalogueSteps], options.failFast);
  const allUnitSteps = [...unitSteps, ...catalogueSteps];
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
    console.log('Behavioral provider snapshots require review: npx vitest run src/lib/automation/agent/agentProviderTurn.test.ts -u');
  }
  console.log(`Gate wall=${((Date.now() - started) / 1000).toFixed(2)}s`);
  console.log(`GATE_RESULT=${failures.length ? `RED:${failures.map(result => result.name).join(',')}` : 'GREEN'} scope=${scope} skipped=${[...skipped, ...blocked].join(',') || 'none'}`);
  console.log(scopeLine(scope, { ...units, proven: results.some(result => result.name.split('+').some(id => unitGroupsSelected.includes(id)) && result.code === 0) }, results.filter(result => result.code === 0).flatMap(result => result.name.split('+')), options.browser));
  process.exitCode = failures.length ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(error => {
    console.error(error instanceof Error ? error.message : error);
    console.error('GATE_RESULT=RED:preflight scope=none');
    process.exitCode = 1;
  });
}
