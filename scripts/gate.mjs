// @ts-check
import { spawn, spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const offlineDirectories = [
  'automationAgentKit', 'cameraIntake', 'campaignEditions', 'campaignLocations', 'campaignReviewChanges',
  'catalogCards', 'catalogue', 'catalogueTone', 'featureAnnotate', 'featureProjects', 'graphicsIntake', 'graphicsPack',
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
  'check-project-mission-boundary.test.ts',
  'check-section-maps.test.ts',
  'check-segmentation-lazy-boundary.test.ts',
  'check-ui-contract.test.ts',
  'check-vendor-bundle-digest.test.ts',
  'chunk-policy.test.ts',
  'ci-agentic-artifact-gate.test.ts',
  'ci-browser-proof.test.ts',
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

/** One classification table drives planning, Vitest exclusions and Playwright projects. */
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
    reason: 'Desktop and narrow editor journeys protect every landing.',
    testPrefixes: [], testFiles: [], sourcePaths: [],
    command: 'test:e2e', projects: ['chromium-desktop', 'chromium-narrow'],
  },
  {
    id: 'hosted-browser', kind: 'browser', always: false,
    reason: 'Hosted admission and browser journeys run when hosted code, tests or imported contracts change.',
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
  },
  {
    id: 'ask-engine', kind: 'browser', always: true,
    reason: 'Ask, image-engine and ambiguous agent journeys protect every landing.',
    testPrefixes: [], testFiles: [], sourcePaths: [],
    command: 'test:e2e:agent-run', projects: ['chromium-agent-run'],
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
    || /^scripts\/(?:gate|refresh-pins)(?:[.]|\/)/.test(path)
    // Browser helpers are not listed: both browser suites run on every landing, and a unit test that imports
    // one is found by related selection.
    || path.startsWith('tests/runner/') || path.startsWith('src/test/')
    || /^tsconfig.*\.json$/.test(path);
}

/** @param {string[]} argv */
export function parseOptions(argv) {
  let full = false, allowConcurrent = false, plan = false, failFast = false, checkJobs = false;
  /** @type {string | undefined} */
  let only;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--full') full = true;
    else if (arg === '--check-jobs') checkJobs = true;
    else if (arg === '--fail-fast') failFast = true;
    else if (arg === '--allow-concurrent') allowConcurrent = true;
    else if (arg === '--plan') plan = true;
    else if (arg === '--only' && argv[index + 1]) only = argv[++index];
    else throw new Error(`Unknown or incomplete gate option: ${arg}`);
  }
  if (only && !TEST_GROUPS.some(group => group.id === only)) throw new Error(`Unknown gate group: ${only}`);
  if (full && only) throw new Error('--full and --only are mutually exclusive.');
  return { full, only, allowConcurrent, plan, failFast, checkJobs };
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

/** @param {{ full?: boolean, only?: string }} options @param {string[] | null} changed
 * @param {Map<string, Set<string>>} [dependencies]
 */
export function planGroups(options, changed, dependencies = new Map()) {
  const allReason = unitFallback(options, changed);
  return TEST_GROUPS.map(group => {
    // The working-set source pin is rewritten by `npm run pins` after every source edit and is checked by its own
    // guard; its bytes changing says nothing about the offline pipelines that live beside it.
    const trigger = changed?.find(file => file !== 'scripts/featureProjects/workingSet/editor-source.json'
      && (group.sourcePaths.some(path => matches(file, path)) || dependencies.get(group.id)?.has(file)));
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
];

// Broad patches use the complete corpus before paying dependency-discovery cost.
export const MAX_CHANGED_FILES = 1200;

/** @param {{ full?: boolean }} options @param {string[] | null} changed */
export function unitFallback(options, changed) {
  if (options.full) return '--full requested';
  if (changed === null) return 'merge base or working-tree diff unavailable';
  const infrastructure = changed.find(isInfrastructure);
  if (infrastructure) return `shared test infrastructure changed: ${infrastructure}`;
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
export function discoverUnitFiles(groups, base) {
  const args = ['vitest', 'list', '--config', 'vitest.parallel.config.ts', '--file-parallelism', '--filesOnly', '--json'];
  if (base) args.push('--changed', base);
  const child = spawnSync(NPX, args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024,
    env: { ...process.env, GATE_UNIT_FILES: '', GATE_UNIT_GROUPS: groups.join(',') } });
  if (child.status !== 0) throw new Error(`Vitest discovery failed: ${child.stderr || child.stdout}`);
  return [...new Set(/** @type {{file: string}[]} */ (JSON.parse(child.stdout)).map(row => relative(ROOT, row.file)))].sort();
}

/** @param {string} scope @param {{related: boolean, selected: number, total: number, proven?: boolean}} units @param {string[]} ran */
export function scopeLine(scope, units, ran) {
  const browsers = [['default-browser', 'default'], ['hosted-browser', 'hosted'], ['ask-engine', 'ask']].filter(([id]) => ran.includes(id)).map(([, label]) => label);
  return `scope=${scope} unit=${units.proven === false ? 'unproven' : units.related ? `related(${units.selected}/${units.total} files)+guards` : `all(${units.selected}/${units.total} files)`} browser=${browsers.join(',') || 'none'}${ran.includes('ui-census') ? ' census' : ''}${ran.includes('bundle-budget') ? ' bundle' : ''}`;
}

/** Keep verify intact; expose each check with the selected landing scope.
 * @param {{full: boolean, selected?: string[]}} [options]
 */
export function staticSteps(options = { full: true }) {
  const scripts = JSON.parse(readFileSync(resolve(ROOT, 'package.json'), 'utf8')).scripts;
  return scripts.verify.split(' && ').map((/** @type {string} */ command) => {
    const match = /^npm run ([\w:-]+)$/.exec(command);
    if (!match) throw new Error(`Unsupported verify step: ${command}`);
    return { name: match[1], command: NPM, args: ['run', match[1], ...(match[1] === 'docs:check' && !options.full ? ['--', '--landing'] : [])],
      env: match[1] === 'docs:check' ? { GATE_SCOPE: options.full ? 'full' : 'scoped' } : {} };
  }).filter(step => step.name !== 'hosted:check' || options.full || options.selected?.includes('hosted-browser'));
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
  }
  if (reasons.length) return [...new Set(reasons)];
  const diagnostic = lines.filter(line => line && !/^>/.test(line)).slice(-3).join(' — ');
  return [diagnostic ? `exit ${code}: ${diagnostic}` : `exit ${code}`];
}

/** @param {import('./gate.mjs').GateStep} step @returns {Promise<{code: number, output: string}>} */
function executeStep(step) {
  return new Promise(resolveResult => {
    let output = '';
    const child = spawn(step.command, step.args, { cwd: ROOT, env: { ...process.env, GATE_UNIT_GROUPS: '', GATE_UNIT_FILES: '', ...step.env } });
    const record = (/** @type {Buffer} */ chunk, /** @type {NodeJS.WriteStream} */ stream) => {
      stream.write(chunk);
      output += chunk.toString();
    };
    child.stdout.on('data', chunk => record(chunk, process.stdout));
    child.stderr.on('data', chunk => record(chunk, process.stderr));
    child.on('error', error => { output += error.message; });
    child.on('close', code => resolveResult({ code: code ?? 1, output }));
  });
}

/** @param {import('./gate.mjs').GateStep[]} steps @param {boolean} failFast
 * @param {(step: import('./gate.mjs').GateStep) => Promise<{code: number, output: string}>} [execute]
 */
export async function runSteps(steps, failFast, execute = executeStep) {
  /** @type {{name: string, code: number, reasons: string[], seconds: number}[]} */
  const results = [];
  /** @type {string[]} */
  const skipped = [];
  for (let index = 0; index < steps.length; index++) {
    const step = steps[index];
    if (step.needsBuild && results.some(result => result.name === 'build' && result.code !== 0)) {
      console.log(`SKIP ${step.name}: build failed`);
      skipped.push(step.name);
      continue;
    }
    const batch = [step];
    if (!failFast && step.overlapGroup && steps[index + 1]?.overlapGroup === step.overlapGroup) batch.push(steps[++index]);
    const completed = await Promise.all(batch.map(async member => {
      console.log(`\n=== ${member.name}: ${member.command} ${member.args.join(' ')} ===`);
      const start = Date.now();
      const { code, output } = await execute(member);
      const seconds = (Date.now() - start) / 1000;
      console.log(`=== ${member.name} exit=${code} wall=${seconds.toFixed(2)}s ===`);
      return { name: member.name, code, reasons: code ? failureReasons(output, code) : [], seconds };
    }));
    // A step that shared the machine with another and went red is run once more alone before it counts:
    // overlap buys time, and it must not buy a false red. A failure that repeats alone is real.
    if (batch.length > 1) {
      for (const [position, member] of batch.entries()) {
        if (completed[position].code === 0) continue;
        console.log(`\n=== ${member.name}: failed while overlapped; running alone ===`);
        const start = Date.now();
        const { code, output } = await execute(member);
        const seconds = (Date.now() - start) / 1000;
        console.log(`=== ${member.name} exit=${code} wall=${seconds.toFixed(2)}s (alone) ===`);
        completed[position] = { name: member.name, code, reasons: code ? failureReasons(output, code) : [], seconds: completed[position].seconds + seconds };
      }
    }
    results.push(...completed);
    if (failFast && completed.some(result => result.code)) break;
  }
  return { results, skipped };
}

export async function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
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
  const plan = planGroups(options, changed, dependencies);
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
    console.log(`scope=${scope} unit=not-run browser=none`);
    process.exitCode = 1;
    return;
  }
  const unitGroupsSelected = selected.filter(id => TEST_GROUPS.some(group => group.id === id && group.kind === 'unit'));
  const fallback = unitFallback(options, changed);
  let allUnits = [...files, ...listFiles(ROOT, 'src'), 'tests/e2e/agent-run-live-score.test.ts', 'tests/e2e/live-gemini-evidence-publication.test.ts']
    .filter(file => /\.test\.tsx?$/.test(file) && unitGroupsSelected.includes(classifyUnitTest(file)));
  let related = !fallback && unitGroupsSelected.includes('editor-unit');
  let selectedUnits = allUnits;
  /** @type {{name: string, code: number, reasons: string[], seconds: number}[]} */
  const discoveryFailures = [];
  const discoveryStart = Date.now();
  try {
    if (unitGroupsSelected.length) allUnits = discoverUnitFiles(unitGroupsSelected);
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
  const steps = [
    ...(!options.only ? staticSteps({ ...options, selected }) : []),
    ...testSteps(selected).map(step => step.name === 'ask-engine' ? { ...step, overlapGroup: 'ask-census', env: { ...step.env, E2E_WORKERS: '2' } } : step.env.GATE_UNIT_GROUPS === undefined ? step : {
      ...step, env: { ...step.env, GATE_UNIT_FILES: related ? JSON.stringify(selectedUnits) : '', GATE_SCOPE: options.full ? 'full' : 'scoped' },
    }),
    ...(!options.only ? [
      { name: 'ui-census', command: NPM, args: ['run', 'ui:census', '--', '--port', '10900', ...(!options.full ? ['--desktop-only'] : [])], env: {}, overlapGroup: 'ask-census' },
      { name: 'bundle-budget', command: NPX, args: ['vite-node', 'scripts/check-bundle-budget.ts'], env: {}, needsBuild: true },
      { name: 'chunk-evaluation', command: NPX, args: ['vite-node', 'scripts/check-chunk-evaluation.ts'], env: {}, needsBuild: true },
    ] : []),
  ];
  const rest = options.failFast && discoveryFailures.length ? { results: [], skipped: [] } : await runSteps(steps, options.failFast);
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
