import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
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

const HELD_OUT = /holdout|heldout/iu;

/** The main checkout's root: the parent of git's common directory, or `from` when git cannot answer. */
export function mainCheckoutRoot(from: string = dirname(fileURLToPath(import.meta.url))): string {
  try {
    const common = execFileSync('git', ['rev-parse', '--path-format=absolute', '--git-common-dir'], {
      cwd: from,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (common) return dirname(common);
  } catch {
    // Not a repository, or no git: fall through.
  }
  return resolve(from);
}

let cachedRoot: string | undefined;

/** The development photo root (`…/tests/fixtures/photos`), or a path under it. Refuses held-out paths. */
export function devPhotosPath(relative = '', env: Readonly<Record<string, string | undefined>> = process.env, from?: string): string {
  const override = env[DEV_PHOTOS_ENV]?.trim();
  const root = override
    ? resolve(override)
    : from === undefined
      ? (cachedRoot ??= join(mainCheckoutRoot(), 'tests/fixtures/photos'))
      : join(mainCheckoutRoot(from), 'tests/fixtures/photos');
  const path = relative ? join(root, relative) : root;
  if (HELD_OUT.test(path)) throw new Error('Refusing a held-out photo path.');
  return path;
}
