// Where a batch finds its built files. In a process started from source this looks for a build of the commit that is checked
// out, makes one if there is none, and falls back to the source, saying so, when that fails or the cache gives any trouble.
// In a build `foundBuild` names its folder (build.mjs), so a built worker starts others from its own build.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { checkedOutCommit } from './checkout.mjs';
import { BUILDS_FOLDER, INDEX_FILE, SOURCE_INSTEAD, buildFolders, markRunning, pruneBuilds, staleReason, unmarkRunning } from './manifest.mjs';
import { foundBuild } from './foundBuild';
import { WORKERS } from './workers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
/** The workers of one stage start together; the next stage looks again, so an edit in between is not missed. */
const CHECK_AGAIN_AFTER_MS = 3_000;
/** A failed build would most likely fail again, and each try holds the run up. */
const BUILD_AGAIN_AFTER_MS = 10 * 60_000;
let checked = null as { readonly folder: string | null; readonly at: number } | null;
/** The builds this process started workers from. They stay marked until it ends. */
const used = new Set<string>();
let said = '';

/** Why this process does without built files, printed once per reason. */
function readingSource(reason: string): null {
  if (reason !== said) console.error(`${reason} ${SOURCE_INSTEAD}`);
  said = reason;
  return null;
}
const text = (error: unknown) => error instanceof Error ? error.message : String(error);
/** False once someone deleted the build a run was using. */
const present = (folder: string) => existsSync(join(folder, INDEX_FILE));
const deleted = () => readingSource('The built batch files were deleted during the run.');

function keep(folder: string): string {
  if (used.size === 0) process.once('exit', () => { for (const one of used) unmarkRunning(one); });
  used.add(folder);
  return folder;
}

/** Vite's settings evaluated now, as a digest. Asked at most once per look. */
function settingsReader(): () => string {
  let digest = '';
  return () => {
    if (digest) return digest;
    const asked = spawnSync(process.execPath, [join(ROOT, 'scripts/batchBuild/sourceRoute.mjs'), ROOT], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    // Two lines are never equal to a recorded digest, so settings that cannot be read match no build.
    return digest = asked.status === 0 ? asked.stdout.trim().split('\n').at(-1) || '\n' : '\n';
  };
}

/** The folder of built files of the commit that is checked out, or null when there can be none: edited code always runs from source. */
function matchingBuild(): string | null {
  const { commit, reason: changed } = checkedOutCommit(ROOT);
  if (changed !== undefined) return readingSource(`Built batch files are used only for a clean checkout (${changed}).`);
  const settings = settingsReader();
  // Marked before it is checked: another run may be removing old builds at this moment.
  const found = buildFolders(ROOT).find(folder => {
    const marked = markRunning(folder);
    if (marked && staleReason(ROOT, folder, commit, process.env, settings) === null) return true;
    if (marked && !used.has(folder)) unmarkRunning(folder);
    return false;
  });
  if (found) return keep(found);
  const started = performance.now();
  const folder = join(ROOT, BUILDS_FOLDER, randomUUID());
  mkdirSync(folder, { recursive: true });
  markRunning(folder);
  const built = spawnSync(process.execPath, [join(ROOT, 'scripts/batchBuild/build.mjs'), folder], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const reason = built.status === 0 ? staleReason(ROOT, folder, checkedOutCommit(ROOT).commit ?? '', process.env, settingsReader())
    : built.stdout?.trim().split('\n').at(-1) || built.stderr?.split('\n').find(line => /error/i.test(line)) || built.error?.message || 'the build stopped';
  if (reason) {
    rmSync(folder, { recursive: true, force: true });
    return readingSource(`The batch files could not be built (${reason}).`);
  }
  keep(folder);
  pruneBuilds(ROOT);
  console.error(`Batch files built from this commit in ${((performance.now() - started) / 1000).toFixed(1)} s.`);
  return folder;
}

/**
 * Null for source: under a test runner, whose tests are about the source in front of them, and with
 * `GIMPSHOP_BATCH_BUILD=off`, for comparing the two and for tests that start a command without the runner's environment
 * (sourceWorkers.ts).
 */
function build(): string | null {
  if (foundBuild) return present(foundBuild) ? foundBuild : deleted();
  if (process.env.VITEST || process.env.GIMPSHOP_BATCH_BUILD === 'off') return null;
  // A source worker reads the settings of the folder it is started in.
  if (process.cwd() !== ROOT) return readingSource(`The batch was not started in ${ROOT}.`);
  if (checked?.folder && !present(checked.folder)) checked = null;
  if (!checked || performance.now() - checked.at > (checked.folder ? CHECK_AGAIN_AFTER_MS : BUILD_AGAIN_AFTER_MS)) {
    let folder: string | null;
    try { folder = matchingBuild(); } catch (error) { folder = readingSource(`The built batch files cannot be used (${text(error)}).`); }
    checked = { folder, at: performance.now() };
  }
  return checked.folder;
}

/** What to run, after Node itself, for a worker written as the TypeScript file `source`: its build, or vite-node and the source. Never throws. */
export function workerProgram(source: string): [program: string, ...args: string[]] {
  const folder = WORKERS.includes(relative(ROOT, source)) ? build() : null;
  return folder ? [join(ROOT, 'scripts/batchBuild/run.mjs'), folder, source] : [join(ROOT, 'node_modules/vite-node/vite-node.mjs'), source];
}

/** The built Prepare page, or null when this process runs from source, or its build is gone: its page then comes from source too. */
export const builtEditorPage = (): string | null => foundBuild && (present(foundBuild) ? join(foundBuild, 'page') : deleted());
