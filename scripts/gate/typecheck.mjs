// @ts-check
// The `typecheck` and `typecheck:scripts` steps: each TypeScript project runs through `tsgo` (the native TypeScript
// preview, several times faster) with the same flags and order as the old `tsc` chain, and falls back to `tsc` per
// project when the binary is missing, when the project is listed in TSC_ONLY_PROJECTS (tsgo's diagnostics differed
// from tsc's there), when GATE_TSGO=0 (every project), or when GIMPSHOP_TYPECHECK_TSC names it ("all", or a comma
// list of project names).
// Usage: node scripts/gate/typecheck.mjs <project|group>...   (groups: typecheck, scripts; projects: see PROJECTS)
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** @type {Readonly<Record<string, readonly string[]>>} */
export const PROJECTS = {
  app: ['-b', 'tsconfig.app.json'],
  'tests.automation': ['--noEmit', '-p', 'tsconfig.tests.automation.json'],
  'tests.app': ['--noEmit', '-p', 'tsconfig.tests.app.json'],
  scripts: ['-p', 'tsconfig.scripts.json'],
  desktop: ['--noEmit', '-p', 'desktop/tsconfig.json'],
};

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
  for (const project of expandProjects(projects)) {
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
  const names = process.argv.slice(2);
  process.exitCode = runTypecheck({ root, projects: names.length ? names : ['typecheck'] }).status;
}
