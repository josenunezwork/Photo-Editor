import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Where development photos live for tests and scripts that read them by name.
 *
 * The photos are git-ignored, so they exist only in the main checkout, not in its linked worktrees. Tests used to
 * hard-code the owner's home path to reach them from a worktree; this resolves the same folder from git instead:
 * `$GIMPSHOP_DEV_PHOTOS` when set, otherwise `tests/fixtures/photos` in the checkout that owns the git directory.
 * On a fresh clone (CI) that folder is missing, so the callers' existence checks skip as before.
 */
export const DEV_PHOTOS_ENV = 'GIMPSHOP_DEV_PHOTOS';

/** Every spelling the repo's other guards treat as held-out: holdout, hold-out, held_out, heldout, … */
const HELD_OUT = /hold[-_ ]?out|held[-_ ]?out/iu;

/** This file sits in `src/test`; the repository root is two folders up. */
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** The environment for git without variables that would point it at another repository than `cwd`. */
function gitEnv(): Record<string, string | undefined> {
  const env = { ...process.env };
  delete env.GIT_DIR;
  delete env.GIT_COMMON_DIR;
  delete env.GIT_WORK_TREE;
  return env;
}

/** The main checkout's root: the parent of git's common directory, or `from` when git cannot answer. */
export function mainCheckoutRoot(from: string = REPO_ROOT): string {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: from,
      encoding: 'utf8',
      env: gitEnv(),
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (common) return dirname(common);
  } catch {
    // Not a repository, or no git: fall through.
  }
  return resolve(from);
}

/** The path with its deepest existing ancestor resolved through symlinks; the missing tail is kept as written. */
function physicalPath(path: string): string {
  let existing = path;
  while (!existsSync(existing)) {
    const parent = dirname(existing);
    if (parent === existing) return path;
    existing = parent;
  }
  return join(realpathSync(existing), relative(existing, path));
}

function refuseHeldOut(path: string): void {
  if (HELD_OUT.test(path) || HELD_OUT.test(physicalPath(path))) throw new Error('Refusing a held-out photo path.');
}

let cachedRoot: string | undefined;

/** The development photo root (`…/tests/fixtures/photos`), or a path under it. Refuses held-out paths, symlinks included. */
export function devPhotosPath(relativePath = '', env: Readonly<Record<string, string | undefined>> = process.env, from?: string): string {
  const override = env[DEV_PHOTOS_ENV]?.trim();
  const root = override
    ? resolve(override)
    : from === undefined
      ? (cachedRoot ??= join(mainCheckoutRoot(), 'tests/fixtures/photos'))
      : join(mainCheckoutRoot(from), 'tests/fixtures/photos');
  refuseHeldOut(root);
  const path = relativePath ? join(root, relativePath) : root;
  refuseHeldOut(path);
  return path;
}
