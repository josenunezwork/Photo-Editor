// Where a batch finds its built files. In a process started from source this looks for a build that matches the source on
// disk, makes one if there is none, and falls back to the source, saying so, when that fails. Inside a built file the
// batch build replaces `foundBuild` (build.mjs), so a worker never mixes its own build with another.
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { BUILDS_FOLDER, buildFolders, markRunning, pruneBuilds, staleReason } from './manifest.mjs';
import { foundBuild } from './foundBuild';
import { WORKERS, builtWorker } from './workers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
/** The workers of one stage start together; the next stage looks again, so an edit in between is not missed. */
const CHECK_AGAIN_AFTER_MS = 3_000;
let checked = null as { readonly folder: string | null; readonly at: number } | null;
let failure = '';

/** Why the last build could not be used, printed once per reason. */
function readingSource(reason: string): null {
  if (reason !== failure) console.error(`The batch files could not be built (${reason}). This run reads the source instead, which starts slower.`);
  failure = reason;
  return null;
}

/** The folder of built files that match the source on disk now, or null when there can be none. */
function matchingBuild(): string | null {
  const found = buildFolders(ROOT).find(folder => staleReason(ROOT, folder, process.env) === null);
  if (found) { markRunning(found); return found; }
  const started = performance.now();
  const folder = join(ROOT, BUILDS_FOLDER, randomUUID());
  try { mkdirSync(folder, { recursive: true }); } catch (error) { return readingSource(error instanceof Error ? error.message : String(error)); }
  const built = spawnSync(process.execPath, [join(ROOT, 'scripts/batchBuild/build.mjs'), folder], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'ignore', 'pipe'] });
  if (built.status !== 0) return readingSource(built.stderr?.trim().split('\n', 1)[0] || built.error?.message || 'the build stopped');
  const stale = staleReason(ROOT, folder, process.env);
  if (stale) return readingSource(stale);
  markRunning(folder);
  pruneBuilds(ROOT);
  console.error(`Batch files built from the current source in ${((performance.now() - started) / 1000).toFixed(1)} s.`);
  return folder;
}

/** Null for source: under a test runner, and with `GIMPSHOP_BATCH_BUILD=off`, which a comparison of the two uses. */
function build(): string | null {
  if (foundBuild) return foundBuild;
  if (process.env.VITEST || process.env.GIMPSHOP_BATCH_BUILD === 'off') return null;
  if (!checked || performance.now() - checked.at > CHECK_AGAIN_AFTER_MS) checked = { folder: matchingBuild(), at: performance.now() };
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
