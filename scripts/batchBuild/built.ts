// Where a batch finds its built files. In a process started from source this looks for a build that matches the source on
// disk, makes one if there is none, and falls back to the source, saying so, when that fails. Inside a built file the
// batch build replaces `foundBuild` (build.mjs), so a worker never mixes its own build with another.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, rmSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { BUILDS_FOLDER, buildFolders, markRunning, pruneBuilds, staleReason, unmarkRunning } from './manifest.mjs';
import { foundBuild } from './foundBuild';
import { WORKERS, builtWorker } from './workers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
/** The workers of one stage start together; the next stage looks again, so an edit in between is not missed. */
const CHECK_AGAIN_AFTER_MS = 3_000;
/** A failed build would most likely fail again, and each try holds the run up. */
const BUILD_AGAIN_AFTER_MS = 10 * 60_000;
let checked = null as { readonly folder: string | null; readonly at: number } | null;
/** The builds this process started workers from. They stay marked until it ends. */
const used = new Set<string>();
let failure = '';

/** Why the last build could not be used, printed once per reason. */
function readingSource(reason: string): null {
  if (reason !== failure) console.error(`The batch files could not be built (${reason}). This run reads the source instead, which starts slower.`);
  failure = reason;
  return null;
}

function keep(folder: string): string {
  if (used.size === 0) process.once('exit', () => { for (const one of used) unmarkRunning(one); });
  used.add(folder);
  return folder;
}

/** The folder of built files that match the source on disk now, or null when there can be none. */
function matchingBuild(): string | null {
  // Marked before it is checked: another run may be removing old builds at this moment.
  const found = buildFolders(ROOT).find(folder => {
    const marked = markRunning(folder);
    if (marked && staleReason(ROOT, folder, process.env) === null) return true;
    if (marked && !used.has(folder)) unmarkRunning(folder);
    return false;
  });
  if (found) return keep(found);
  const started = performance.now();
  const folder = join(ROOT, BUILDS_FOLDER, randomUUID());
  try { mkdirSync(folder, { recursive: true }); markRunning(folder); } catch (error) { return readingSource(error instanceof Error ? error.message : String(error)); }
  const built = spawnSync(process.execPath, [join(ROOT, 'scripts/batchBuild/build.mjs'), folder], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const reason = built.status === 0 ? staleReason(ROOT, folder, process.env)
    : built.stdout?.trim().split('\n').at(-1) || built.stderr?.split('\n').find(line => /error/i.test(line)) || built.error?.message || 'the build stopped';
  if (reason) {
    rmSync(folder, { recursive: true, force: true });
    return readingSource(reason);
  }
  keep(folder);
  pruneBuilds(ROOT);
  console.error(`Batch files built from the current source in ${((performance.now() - started) / 1000).toFixed(1)} s.`);
  return folder;
}

/** Null for source: under a test runner, and with `GIMPSHOP_BATCH_BUILD=off`, which a comparison of the two uses. */
function build(): string | null {
  if (foundBuild) return foundBuild;
  if (process.env.VITEST || process.env.GIMPSHOP_BATCH_BUILD === 'off') return null;
  if (!checked || performance.now() - checked.at > (checked.folder ? CHECK_AGAIN_AFTER_MS : BUILD_AGAIN_AFTER_MS)) checked = { folder: matchingBuild(), at: performance.now() };
  return checked.folder;
}

/** What to run, after Node itself, for a worker written as the TypeScript file `source`: its built file, or vite-node and the source. */
export function workerProgram(source: string): [program: string, ...args: string[]] {
  const name = relative(ROOT, source);
  const folder = WORKERS.includes(name) ? build() : null;
  return folder ? [join(folder, builtWorker(name))] : [join(ROOT, 'node_modules/vite-node/vite-node.mjs'), source];
}

/** The built Prepare page, or null when this process runs from source: its page then does too. */
export const builtEditorPage = (): string | null => foundBuild && join(foundBuild, 'page');
