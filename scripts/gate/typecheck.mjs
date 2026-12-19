// @ts-check
// The `typecheck` and `typecheck:scripts` steps: each TypeScript project runs through `tsgo` (the native TypeScript
// preview, several times faster) with the same flags and order as the old `tsc` chain, and falls back to `tsc` per
// project when the binary is missing, when the project is listed in TSC_ONLY_PROJECTS (tsgo's diagnostics differed
// from tsc's there), when GATE_TSGO=0 (every project), or when GIMPSHOP_TYPECHECK_TSC names it ("all", or a comma
// list of project names).
// Projects whose dependencies have passed run side by side (DEPENDS: the test projects read the declarations the app
// project emits); the output and exit status stay exactly those of the old in-order `&&` chain, because each project's
// output is buffered and printed in order up to the first failure. GIMPSHOP_TYPECHECK_SERIAL=1 runs them one at a time.
// Usage: node scripts/gate/typecheck.mjs <project|group>...   (groups: typecheck, scripts; projects: see PROJECTS)
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {Readonly<Record<string, readonly string[]>>} */
export const PROJECTS = {
  app: ['-b', 'tsconfig.app.json'],
  'tests.automation': ['--noEmit', '-p', 'tsconfig.tests.automation.json'],
  'tests.app': ['--noEmit', '-p', 'tsconfig.tests.app.json'],
  scripts: ['--noEmit', '-p', 'tsconfig.scripts.json'],
  desktop: ['--noEmit', '-p', 'desktop/tsconfig.json'],
};

// Projects that must pass before another starts: the test and scripts projects reference tsconfig.app.json and read
// the declarations `app` emits. Every project writes its own tsbuildinfo, so concurrent runs never share a cache file.
/** @type {Readonly<Record<string, readonly string[]>>} */
export const DEPENDS = {
  'tests.automation': ['app'],
  'tests.app': ['app'],
  scripts: ['app'],
};

const APP_BUILD_INFO = 'node_modules/.cache/tsc-app/tsconfig.app.tsbuildinfo';

/** @type {Readonly<Record<string, readonly string[]>>} */
export const GROUPS = {
  typecheck: ['app', 'tests.automation', 'tests.app'],
  scripts: ['scripts'],
};

// Projects whose tsgo diagnostics do not match tsc's; they stay on tsc. Empty since 2026-12-11 (tsgo
// 7.0.0-dev.20260707.2): `baseUrl` is gone from tsconfig.json and the tsgo-only diagnostics were fixed at their source;
// every project then agreed with tsc on the clean tree and on an injected type error.
// Add a project back here if a tsgo update makes its diagnostics differ from tsc's again.
/** @type {ReadonlySet<string>} */
export const TSC_ONLY_PROJECTS = new Set();

export const TSC_ENV = 'GIMPSHOP_TYPECHECK_TSC';
/** `GATE_TSGO=0` routes every project to tsc (the gate-wide fallback switch). */
export const TSGO_ENV = 'GATE_TSGO';
/** `GIMPSHOP_TYPECHECK_SERIAL=1` runs the projects one at a time (the fallback for the side-by-side run). */
export const SERIAL_ENV = 'GIMPSHOP_TYPECHECK_SERIAL';

/** @param {readonly string[]} names */
export function expandProjects(names) {
  /** @type {string[]} */
  const out = [];
  for (const name of names) {
    const members = GROUPS[name] ?? (PROJECTS[name] ? [name] : null);
    if (!members) throw new Error(`unknown typecheck project or group: ${name} (known: ${[...Object.keys(GROUPS), ...Object.keys(PROJECTS)].join(', ')})`);
    for (const member of members) if (!out.includes(member)) out.push(member);
  }
  return out;
}

/**
 * Which compiler runs a project.
 * @param {{ project: string, env?: NodeJS.ProcessEnv, tsgoAvailable: boolean }} input
 * @returns {{ compiler: 'tsgo' | 'tsc', reason: string }}
 */
export function chooseCompiler({ project, env = {}, tsgoAvailable }) {
  if ((env[TSGO_ENV] ?? '').trim() === '0') return { compiler: 'tsc', reason: `${TSGO_ENV}=0` };
  const forced = (env[TSC_ENV] ?? '').split(',').map(part => part.trim()).filter(Boolean);
  if (forced.includes('all') || forced.includes('1') || forced.includes(project)) return { compiler: 'tsc', reason: `${TSC_ENV}=${env[TSC_ENV]}` };
  if (TSC_ONLY_PROJECTS.has(project)) return { compiler: 'tsc', reason: 'tsgo diagnostics differ from tsc for this project' };
  if (!tsgoAvailable) return { compiler: 'tsc', reason: 'tsgo binary not installed' };
  return { compiler: 'tsgo', reason: 'default' };
}

/** @param {string} root @param {'tsgo' | 'tsc'} compiler */
export function compilerBinary(root, compiler) {
  return resolve(root, 'node_modules/.bin', process.platform === 'win32' ? `${compiler}.cmd` : compiler);
}

/** @param {readonly string[]} projects @param {string} root @param {(path: string) => boolean} exists */
function resolveOrder(projects, root, exists) {
  const order = expandProjects(projects);
  const needsApp = order.some(project => (DEPENDS[project] ?? []).includes('app'));
  // `scripts` reads app declarations in place of the source it used to parse, so it always refreshes them first (an
  // up-to-date `tsc -b` is quick); a stale cache would hide an app change that breaks a script. The test projects only
  // need a first build.
  const needsFresh = order.includes('scripts');
  if (needsApp && !order.includes('app') && (needsFresh || !exists(resolve(root, APP_BUILD_INFO)))) {
    return ['app', ...order];
  }
  return order;
}

/**
 * Run the projects in order, stopping at the first failure like the old `&&` chain.
 * @param {{ root: string, projects: readonly string[], env?: NodeJS.ProcessEnv,
 *   exists?: (path: string) => boolean,
 *   run?: (binary: string, args: readonly string[], cwd: string) => number,
 *   log?: (line: string) => void }} options
 * @returns {{ status: number, runs: { project: string, compiler: 'tsgo' | 'tsc', reason: string, status: number }[] }}
 */
export function runTypecheck({ root, projects, env = process.env, exists = existsSync, run = defaultRun, log = line => console.log(line) }) {
  const tsgoAvailable = exists(compilerBinary(root, 'tsgo'));
  /** @type {{ project: string, compiler: 'tsgo' | 'tsc', reason: string, status: number }[]} */
  const runs = [];
  for (const project of resolveOrder(projects, root, exists)) {
    const { compiler, reason } = chooseCompiler({ project, env, tsgoAvailable });
    const args = PROJECTS[project];
    log(`typecheck ${project}: ${compiler} ${args.join(' ')}${reason === 'default' ? '' : ` (${reason})`}`);
    const status = run(compilerBinary(root, compiler), args, root);
    runs.push({ project, compiler, reason, status });
    if (status !== 0) return { status, runs };
  }
  return { status: 0, runs };
}

/** @param {string} binary @param {readonly string[]} args @param {string} cwd */
function defaultRun(binary, args, cwd) {
  const result = spawnSync(binary, [...args], { cwd, stdio: 'inherit', env: process.env, shell: process.platform === 'win32' });
  if (result.error) console.error(result.error.message);
  return result.status ?? 1;
}

/** @param {NodeJS.ProcessEnv} env @returns {'serial' | 'parallel'} */
export function runMode(env) {
  return (env[SERIAL_ENV] ?? '').trim() === '1' ? 'serial' : 'parallel';
}

/**
 * Start each project once the projects it depends on (DEPENDS, those earlier in the run order) have passed; a project
 * whose dependency failed never starts. Report like runTypecheck: each project's log line and buffered output in run
 * order, stopping at the first failure, whose status is returned. Output of projects after it is discarded.
 * @param {{ root: string, projects: readonly string[], env?: NodeJS.ProcessEnv,
 *   exists?: (path: string) => boolean,
 *   start?: (binary: string, args: readonly string[], cwd: string) => Promise<{ status: number, output: string }>,
 *   log?: (line: string) => void, write?: (text: string) => void }} options
 * @returns {Promise<{ status: number, runs: { project: string, compiler: 'tsgo' | 'tsc', reason: string, status: number }[] }>}
 */
export async function runTypecheckParallel({ root, projects, env = process.env, exists = existsSync, start = defaultStart,
  log = line => console.log(line), write = text => { process.stdout.write(text); } }) {
  const tsgoAvailable = exists(compilerBinary(root, 'tsgo'));
  const order = resolveOrder(projects, root, exists);
  /** @type {Map<string, Promise<{ status: number, output: string } | null>>} */
  const pending = new Map();
  const plans = order.map(project => {
    const plan = { project, ...chooseCompiler({ project, env, tsgoAvailable }), args: PROJECTS[project] };
    const deps = (DEPENDS[project] ?? []).flatMap(dep => pending.get(dep) ?? []);
    pending.set(project, Promise.all(deps).then(done => done.every(dep => dep?.status === 0)
      ? start(compilerBinary(root, plan.compiler), plan.args, root) : null));
    return plan;
  });
  /** @type {{ project: string, compiler: 'tsgo' | 'tsc', reason: string, status: number }[]} */
  const runs = [];
  for (const { project, compiler, reason, args } of plans) {
    const result = await pending.get(project);
    if (!result) break;                  // unreachable: a skipped project's failed dependency was reported first
    log(`typecheck ${project}: ${compiler} ${args.join(' ')}${reason === 'default' ? '' : ` (${reason})`}`);
    if (result.output) write(result.output);
    runs.push({ project, compiler, reason, status: result.status });
    if (result.status !== 0) {
      await Promise.allSettled(pending.values());  // let the other compilers finish so none outlives the run
      return { status: result.status, runs };
    }
  }
  return { status: 0, runs };
}

/** @param {string} binary @param {readonly string[]} args @param {string} cwd */
function defaultStart(binary, args, cwd) {
  // The compiler formats like the serial run's inherited stdio: --pretty when our stdout is a terminal.
  const argv = process.stdout.isTTY ? [...args, '--pretty'] : [...args];
  return new Promise(done => {
    /** @type {Buffer[]} */
    const chunks = [];
    const child = spawn(binary, argv, { cwd, env: process.env, stdio: ['ignore', 'pipe', 'pipe'], shell: process.platform === 'win32' });
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.on('data', chunk => chunks.push(chunk));
    child.on('error', error => { chunks.push(Buffer.from(`${error.message}\n`)); });
    child.on('close', code => done({ status: code ?? 1, output: Buffer.concat(chunks).toString() }));
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const names = process.argv.slice(2);
  const projects = names.length ? names : ['typecheck'];
  process.exitCode = runMode(process.env) === 'serial' ? runTypecheck({ root, projects }).status
    : (await runTypecheckParallel({ root, projects })).status;
}
