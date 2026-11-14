// @ts-check
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { dirname, resolve, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const NPM = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const NPX = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const offlineDirectories = [
  'cameraIntake', 'campaignEditions', 'campaignLocations', 'campaignReviewChanges',
  'catalogCards', 'featureAnnotate', 'featureProjects', 'graphicsIntake', 'graphicsPack',
  'marketplaceBatch', 'photoCrops', 'productFeatures', 'retailReprints', 'retailTickets',
  'studioAssets', 'studioProof', 'webDelivery',
].map(name => `scripts/${name}/`);
const editorScriptTests = new Set([
  'agent-colocation.contract.test.ts',
  'agent-invariant-gemini-canary.test.ts',
  'agent-run-build-flags.test.ts',
  'agent-run-evidence-ladder.test.ts',
  'agent-run-gemini-canary.test.ts',
  'agent-run-gemini-eval.test.ts',
  'agent-run-gemini-replay-canary.test.ts',
  'agent-run-live-admission.test.ts',
  'agent-run-live-browser-eval.test.ts',
  'agent-run-local-planner-canary.test.ts',
  'agent-run-mounted-evidence.test.ts',
  'check-agent-parity.test.ts',
  'check-architecture-map.test.ts',
  'check-automation-artifacts.test.ts',
  'check-bundle-budget.startupResidency.test.ts',
  'check-bundle-budget.test.ts',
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
  'run-agent-ladder-mounted-evidence.test.ts',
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
    reason: 'Desktop, narrow and hosted editor journeys protect every landing.',
    testPrefixes: [], testFiles: [], sourcePaths: [],
    command: 'test:e2e', projects: [],
  },
  {
    id: 'ask-engine', kind: 'browser', always: true,
    reason: 'Ask, image-engine and ambiguous agent journeys protect every landing.',
    testPrefixes: [], testFiles: [], sourcePaths: [],
    command: 'test:e2e:agent-run', projects: ['chromium-agent-run'],
  },
  {
    id: 'legacy-agent-run', kind: 'browser', always: false,
    reason: 'Legacy reviewed-run journeys run when their driven surfaces or shared dependencies change.',
    testPrefixes: [], testFiles: [
      'agent-follow-through.agent-run.browser.spec.ts',
      'agent-run-evidence-ladder.browser.spec.ts',
      'agent-run.browser.spec.ts',
      'autopilot-pauses.agent-run.browser.spec.ts',
      'autopilot.agent-run.browser.spec.ts',
      'canvas-reply-project-rollout.agent-run.browser.spec.ts',
      'circle-it.agent-run.browser.spec.ts',
      'geometry-and-review.agent-run.browser.spec.ts',
      'ghost-agent-run.browser.spec.ts',
      'instant-local.agent-run.browser.spec.ts',
      'intake-clarity.agent-run.browser.spec.ts',
      'layer-visibility.agent-run.browser.spec.ts',
      'legible-runs-and-looks.agent-run.browser.spec.ts',
      'mcp-inbox.agent-run.browser.spec.ts',
      'reviewed-procedure-v2.browser.spec.ts',
      'reviewed-procedure-v3.browser.spec.ts',
      'standing-brief.agent-run.browser.spec.ts',
      'touch-agent-run.browser.spec.ts',
      'ux13-workflows.agent-run.browser.spec.ts',
      'ux14-drafts.agent-run.browser.spec.ts',
    ],
    sourcePaths: ['src/lib/automation/agent/', 'src/ui/automation/agentRun/', 'src/automationRuntime/', 'src/state/', 'src/ui/canvas/', 'src/ui/layout/', 'src/lib/shell/', 'src/lib/automation/procedure/', 'src/lib/automation/recipe/', 'src/lib/automation/provider/', 'scripts/mcp-companion.ts', 'src/tools/', 'src/lib/selection/', 'src/lib/layer/', 'src/engine/', 'src/model/', 'src/lib/library/'],
    command: 'test:e2e:agent-run', projects: ['chromium-agent-run-legacy'],
  },
];

export const AGENT_SPEC_PATTERN = /(?:agent-run|reviewed-procedure-v2|reviewed-procedure-v3|agent-run-evidence-ladder)\.browser\.spec\.ts$/;
export const LEGACY_AGENT_SPECS = TEST_GROUPS.find(group => group.id === 'legacy-agent-run').testFiles;

/** @param {string} file @param {string} pattern */
const matches = (file, pattern) => pattern.endsWith('/') ? file.startsWith(pattern) : file === pattern || file.startsWith(`${pattern}.`);

/** @param {string} file */
export function classifyUnitTest(file) {
  if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/.test(file)) throw new Error(`Not a test file: ${file}`);
  if (file === 'tests/e2e/agent-run-live-score.test.ts') return 'editor-unit';
  const groups = TEST_GROUPS.filter(group => group.kind === 'unit'
    && (group.testPrefixes.some(prefix => file.startsWith(prefix)) || group.testFiles.includes(file)));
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
  return files.filter(file => /\.test\.tsx?$/.test(file) && !selected.includes(classifyUnitTest(file)));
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
    || /^scripts\/gate(?:[.]|\/)/.test(path)
    || path.startsWith('tests/runner/') || path.startsWith('src/test/')
    || path.startsWith('tests/e2e/helpers') || /^tsconfig.*\.json$/.test(path);
}

/** @param {string[]} argv */
export function parseOptions(argv) {
  let full = false, allowConcurrent = false, plan = false;
  /** @type {string | undefined} */
  let only;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--full') full = true;
    else if (arg === '--allow-concurrent') allowConcurrent = true;
    else if (arg === '--plan') plan = true;
    else if (arg === '--only' && argv[index + 1]) only = argv[++index];
    else throw new Error(`Unknown or incomplete gate option: ${arg}`);
  }
  if (only && !TEST_GROUPS.some(group => group.id === only)) throw new Error(`Unknown gate group: ${only}`);
  if (full && only) throw new Error('--full and --only are mutually exclusive.');
  return { full, only, allowConcurrent, plan };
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
  const infrastructure = changed?.find(isInfrastructure);
  const allReason = options.full ? '--full requested' : changed === null ? 'merge base or working-tree diff unavailable'
    : infrastructure ? `shared test infrastructure changed: ${infrastructure}` : null;
  return TEST_GROUPS.map(group => {
    const trigger = changed?.find(file => group.sourcePaths.some(path => matches(file, path)) || dependencies.get(group.id)?.has(file));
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
  const agent = TEST_GROUPS.filter(group => groups.includes(group.id) && group.command === 'test:e2e:agent-run');
  return [
    ...(unit.length ? [{ name: unit.join('+'), command: NPM, args: ['run', 'test:parallel'], env: { GATE_UNIT_GROUPS: unit.join(',') } }] : []),
    ...(groups.includes('default-browser') ? [{ name: 'default-browser', command: NPM, args: ['run', 'test:e2e'], env: {} }] : []),
    ...(agent.length ? [{ name: agent.map(group => group.id).join('+'), command: NPM,
      args: ['run', 'test:e2e:agent-run', '--', ...agent.flatMap(group => group.projects.map(project => `--project=${project}`))], env: {} }] : []),
  ];
}

export function main(argv = process.argv.slice(2)) {
  const options = parseOptions(argv);
  const files = listFiles();
  assertClassified(files);
  const dependencies = new Map(TEST_GROUPS.filter(group => !group.always).map(group => {
    const seeds = group.id === 'legacy-agent-run' ? LEGACY_AGENT_SPECS.map(name => `tests/e2e/${name}`)
      : files.filter(file => group.sourcePaths.some(path => matches(file, path)));
    return [group.id, importedFiles(seeds)];
  }));
  const plan = planGroups(options, changedFiles(), dependencies);
  const selected = plan.filter(group => group.selected).map(group => group.id);
  const skipped = plan.filter(group => !group.selected).map(group => group.id);
  const scope = options.only ? `only:${options.only}` : skipped.length ? 'scoped' : 'full';
  for (const group of plan) console.log(`${group.selected ? 'SELECT' : 'SKIP'} ${group.id}: ${group.selectionReason}. ${group.reason}`);
  console.log('Run the complete proof: npm run gate:full');
  if (options.plan) return;
  const processes = spawnSync('ps', ['-eo', 'pid=,ppid=,command='], { encoding: 'utf8' });
  if (processes.status !== 0 && !options.allowConcurrent) throw new Error('Cannot inspect active jobs. Retry or explicitly use --allow-concurrent.');
  const conflicts = competingJobs(processes.stdout ?? '', process.pid);
  if (conflicts.length && !options.allowConcurrent) throw new Error(`Another gate/test job is active; wait for it to finish or explicitly use --allow-concurrent:\n${conflicts.map(row => `${row.pid} ${row.command}`).join('\n')}`);
  if (conflicts.length) console.warn('Concurrency override: timings do not represent quiet-machine performance.');
  const steps = [
    ...(!options.only ? [{ name: 'verify', command: NPM, args: ['run', 'verify'], env: {} }] : []),
    ...testSteps(selected),
    ...(!options.only ? [
      { name: 'ui-census', command: NPM, args: ['run', 'ui:census'], env: {} },
      { name: 'bundle-budget', command: NPX, args: ['vite-node', 'scripts/check-bundle-budget.ts'], env: {} },
    ] : []),
  ];
  const started = Date.now();
  let failed;
  const startedGroups = new Set();
  for (const step of steps) {
    console.log(`\n=== ${step.name}: ${step.command} ${step.args.join(' ')} ===`);
    for (const id of step.name.split('+')) if (selected.includes(id)) startedGroups.add(id);
    const start = Date.now();
    const child = spawnSync(step.command, step.args, { cwd: ROOT, stdio: 'inherit', env: { ...process.env, GATE_UNIT_GROUPS: '', ...step.env } });
    const code = child.status ?? 1;
    console.log(`=== ${step.name} exit=${code} wall=${((Date.now() - start) / 1000).toFixed(2)}s ===`);
    if (code !== 0) { failed = step.name; break; }
  }
  for (const id of selected) {
    if (startedGroups.has(id)) console.log(`RAN ${id}`);
    else if (failed) console.log(`NOT RUN ${id}: stopped at ${failed}`);
  }
  console.log(`Gate wall=${((Date.now() - started) / 1000).toFixed(2)}s`);
  console.log(`GATE_RESULT=${failed ? `RED:${failed}` : 'GREEN'} scope=${scope} skipped=${skipped.join(',') || 'none'}`);
  process.exitCode = failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    console.error('GATE_RESULT=RED:preflight scope=none');
    process.exitCode = 1;
  }
}
