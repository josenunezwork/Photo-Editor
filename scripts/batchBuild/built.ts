import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { checkedOutCommit } from './checkout.mjs';
import { BUILDS_FOLDER, INDEX_FILE, SOURCE_INSTEAD, buildFolders, markRunning, pruneBuilds, staleReason, unmarkRunning } from './manifest.mjs';
import { foundBuild } from './foundBuild';
import { WORKERS } from './workers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const CHECK_AGAIN_AFTER_MS = 3_000;
const BUILD_AGAIN_AFTER_MS = 10 * 60_000;
let checked = null as { readonly folder: string | null; readonly at: number } | null;
const used = new Set<string>();
let said = '';

function readingSource(reason: string): null {
  if (reason !== said) console.error(`${reason} ${SOURCE_INSTEAD}`);
  said = reason;
  return null;
}
const text = (error: unknown) => error instanceof Error ? error.message : String(error);
const present = (folder: string) => existsSync(join(folder, INDEX_FILE));
const deleted = () => readingSource('The built batch files were deleted during the run.');

function keep(folder: string): string {
  if (used.size === 0) process.once('exit', () => { for (const one of used) unmarkRunning(one); });
  used.add(folder);
  return folder;
}

function settingsReader(): () => string {
  let digest = '';
  return () => {
    if (digest) return digest;
    const asked = spawnSync(process.execPath, [join(ROOT, 'scripts/batchBuild/sourceRoute.mjs'), ROOT], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    // Two lines are never equal to a recorded digest, so settings that cannot be read match no build.
    return digest = asked.status === 0 ? asked.stdout.trim().split('\n').at(-1) || '\n' : '\n';
  };
}

function matchingBuild(): string | null {
  const { commit, reason: changed } = checkedOutCommit(ROOT);
  if (changed !== undefined) return readingSource(`Built batch files are used only for a clean checkout (${changed}).`);
  const settings = settingsReader();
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

function build(): string | null {
  if (foundBuild) return present(foundBuild) ? foundBuild : deleted();
  if (process.env.VITEST || process.env.GIMPSHOP_BATCH_BUILD === 'off') return null;
  if (process.cwd() !== ROOT) return readingSource(`The batch was not started in ${ROOT}.`);
  if (checked?.folder && !present(checked.folder)) checked = null;
  if (!checked || performance.now() - checked.at > (checked.folder ? CHECK_AGAIN_AFTER_MS : BUILD_AGAIN_AFTER_MS)) {
    let folder: string | null;
    try { folder = matchingBuild(); } catch (error) { folder = readingSource(`The built batch files cannot be used (${text(error)}).`); }
    checked = { folder, at: performance.now() };
  }
  return checked.folder;
}

export function workerProgram(source: string): [program: string, ...args: string[]] {
  const folder = WORKERS.includes(relative(ROOT, source)) ? build() : null;
  return folder ? [join(ROOT, 'scripts/batchBuild/run.mjs'), folder, source] : [join(ROOT, 'node_modules/vite-node/vite-node.mjs'), source];
}

export const builtEditorPage = (): string | null => foundBuild && (present(foundBuild) ? join(foundBuild, 'page') : deleted());
