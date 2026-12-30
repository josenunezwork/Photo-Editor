import { execFile } from 'node:child_process';
import { chmod, lstat, mkdir, realpath, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, isAbsolute, join, parse } from 'node:path';
import { promisify } from 'node:util';
import { EVAL_CHECKPOINT, evalPathExists } from './resume';
import type { EvalSplitSelection, EvalTaskSplit } from './types';

const runExecFile = promisify(execFile);

export interface EvalArtifactRoots {
  readonly dev: string;
  readonly heldout: string | null;
}

export async function prepareEvalArtifactRoots(
  outRoot: string, split: EvalSplitSelection, freshOutput = false, allowResume = false,
): Promise<EvalArtifactRoots> {
  if (split === 'heldout' && basename(outRoot) !== 'heldout') {
    throw new Error('--split heldout requires a fresh --out directory named heldout.');
  }
  if (split === 'dev') {
    if (freshOutput) {
      await mkdir(dirname(outRoot), { recursive: true });
      if (allowResume && await evalPathExists(join(outRoot, EVAL_CHECKPOINT))) await privateEvalDirectory(outRoot);
      else await mkdir(outRoot, { mode: 0o700 });
    }
    return { dev: outRoot, heldout: null };
  }
  const parent = split === 'heldout' ? dirname(outRoot) : outRoot;
  if (allowResume && await evalPathExists(join(parent, 'heldout', EVAL_CHECKPOINT))) {
    const resolvedParent = await realpath(parent);
    const heldout = join(resolvedParent, 'heldout');
    await privateEvalDirectory(heldout);
    return { dev: resolvedParent, heldout };
  }
  if (freshOutput && split !== 'heldout') {
    await mkdir(dirname(parent), { recursive: true });
    await mkdir(parent, { mode: 0o700 });
  } else {
    await mkdir(parent, { recursive: true });
  }
  const resolvedParent = await realpath(parent);
  const heldout = join(resolvedParent, 'heldout');
  // Keep mkdir exclusive (no recursive: true) so old runs and symlinked destinations cannot enter the private write path.
  await mkdir(heldout, { mode: 0o700 });
  return { dev: resolvedParent, heldout };
}

export async function privateEvalDirectory(path: string): Promise<void> {
  await mkdir(path, { mode: 0o700 }).catch(error => {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  });
  const info = await lstat(path);
  if (!info.isDirectory() || (info.mode & 0o077) !== 0) {
    throw new Error('Expected a private evaluation directory (mode 0700).');
  }
}

/**
 * Creates a private held-out scratch directory bounded by its own Git root so disposable CLI
 * workspaces under TMPDIR never inherit repository instruction files (e.g. AGENTS.md) when
 * `--out` lies inside a checkout or worktree.
 */
export async function preparePrivateEvalScratch(path: string): Promise<void> {
  await privateEvalDirectory(path);
  const gitDir = join(path, '.git');
  if (!await evalPathExists(gitDir)) {
    await runExecFile('git', ['init', '--quiet', path]);
  }
  await chmod(gitDir, 0o700);
  await privateEvalDirectory(gitDir);
}

export function artifactRootFor(roots: EvalArtifactRoots, split: EvalTaskSplit): string {
  if (split === 'dev') return roots.dev;
  if (roots.heldout === null) throw new Error('Held-out output requires a private heldout directory.');
  return roots.heldout;
}

export async function assertPrivateEvalLedger(requestedPath: string): Promise<string> {
  return resolvePrivateEvalFile(requestedPath, '--budget-ledger');
}

export async function resolvePrivateEvalFile(requestedPath: string, label: string): Promise<string> {
  const parent = await realpath(dirname(requestedPath));
  let ancestor = parent;
  while (basename(ancestor) !== 'heldout' && ancestor !== parse(ancestor).root) ancestor = dirname(ancestor);
  if (basename(ancestor) !== 'heldout' || ((await stat(ancestor)).mode & 0o077) !== 0) {
    throw new Error(`${label} must be inside a private heldout directory (mode 0700).`);
  }
  const path = join(parent, basename(requestedPath));
  const existing = await lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (existing && (!existing.isFile() || existing.nlink !== 1 || (existing.mode & 0o077) !== 0)) {
    throw new Error(`${label} must be a private regular file.`);
  }
  return path;
}

// Docker attaches experiment rasters on stdout; use attach without a daemon log copy so pixels never land in daemon logs.
export async function installPrivateEvalDocker(dir: string, executable: string): Promise<void> {
  if (!isAbsolute(executable) || /[\r\n\0]/.test(executable)) throw new Error('Cannot locate the Docker client for the held-out worker.');
  const command = "'" + executable.replaceAll("'", "'\\''") + "'";
  const script = [
    '#!/bin/sh',
    'if [ "$1" = "--host" ] && [ "$3" = "create" ]; then',
    '  eval_socket="$2"',
    '  shift 3',
    `  exec ${command} --host "$eval_socket" create --log-driver none "$@"`,
    'fi',
    `exec ${command} "$@"`,
    '',
  ].join('\n');
  await writeFile(join(dir, 'docker'), script, { flag: 'wx', mode: 0o700 });
}
