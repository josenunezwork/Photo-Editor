/** How the desk's Python is started: inside the lock of desktop/python/lock.sb, by real paths, and with nothing of the app's own environment. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';

import { hasMacSandbox, wrapWithMacSandbox } from './macSandbox';

/** The files of the packaged app, where this runs in one: they lie beside each other, wherever the app was put. */
function appFiles(): string | null {
  const { resourcesPath } = process as { readonly resourcesPath?: string };
  return resourcesPath && existsSync(join(resourcesPath, 'pydesk/kernel.py')) ? resourcesPath : null;
}
/** kernel.py and cg: the app's own, or those of the working copy that this file, or a bundle made of it, lies in. */
export function deskCode(): string {
  const app = appFiles();
  if (app) return join(app, 'pydesk');
  for (let at = import.meta.dirname ?? __dirname; ; at = dirname(at)) {
    if (existsSync(join(at, 'desktop/python/kernel.py'))) return join(at, 'desktop/python');
    if (at === dirname(at)) throw new Error('The code of the desk is not here.');
  }
}
/** The app's own Python, or the same one where desktop/scripts/deskPython.mjs makes it: one for all working copies, under a print of the files it is made of. */
export function deskEnv(): string {
  const app = appFiles(), code = deskCode();
  return app ? join(app, 'python') : join(homedir(), readFileSync(join(code, 'place.txt'), 'utf8').trim(), createHash('sha256').update(readFileSync(join(code, 'pinned.json'))).digest('hex').slice(0, 16));
}
/** Two prints: of our own Python files, the same in the app and in the working copy it was made from, and of all that lies under them. The place of that is named by its print; in the app the file that says it is whole holds it (packDeskPython.mjs). */
export async function deskPrints(env = deskEnv()): Promise<{ readonly cg: string; readonly python: string }> {
  const code = deskCode(), names = (await readdir(code, { recursive: true })).filter((one) => one.endsWith('.py') && !/(?:^|\/)(?:tests\/|test_)/u.test(one)).sort(), made = createHash('sha256');
  const files = await Promise.all(names.map((name) => readFile(join(code, name))));
  for (const [n, file] of files.entries()) made.update(`${names[n]!} ${file.length}\n`).update(file);
  return { cg: made.digest('hex').slice(0, 16), python: (await readFile(join(env, 'desk-is-ready'), 'utf8')).trim() || basename(env) };
}
/** For a person, where the Python is not whole: what Python and macOS say of that themselves is for developers. */
export const damagedDesk = (): string => (appFiles() ? 'A part of Creative Gates is missing or damaged, so no program can run here: install the app again.' : `A part of the desk's Python is missing or damaged: remove ${deskEnv()} and run sh "${join(deskCode(), 'setup.sh')}".`);
/** Why the desk cannot open here, or null. */
export function lacksDesk(): string | null {
  if (process.platform !== 'darwin') return 'The desk has a lock only on macOS, and without the lock it does not open.';
  if (existsSync(join(deskEnv(), 'desk-is-ready'))) return null;
  return appFiles() ? damagedDesk() : `Programs need a Python of their own on this Mac, so run this once: sh "${join(deskCode(), 'setup.sh')}" (it fetches Python, numpy, OpenCV, SciPy, Pillow and psd-tools from their makers, about 80 MB and 210 MB once unpacked, into ${dirname(deskEnv())}).`;
}
/** For tests: false where they may be skipped, which is said aloud. With PYDESK_REQUIRED=1 a skip would pass for a proof, so it throws. */
export function canTestDesk(lacks = lacksDesk()): boolean {
  if (lacks === null) return true;
  if (process.env.PYDESK_REQUIRED === '1') throw new Error(`${lacks} PYDESK_REQUIRED=1 asks for these tests.`);
  console.warn(`SKIPPED: ${lacks}`);
  return false;
}

export interface LockedPython { readonly command: string; readonly args: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly cwd: string }

/** `folder`: the request's, with `work/.tmp` in it. The Python looks at its lock before it does anything, and closes itself in by rules of its own where the outer one does not hold (desktop/python/ownlock.py). */
export function lockedPython(folder: string, given?: string, /** LARGE_PIXELS */ isForLarge = false): LockedPython {
  const env = given ?? deskEnv(), lacks = given && process.platform === 'darwin' ? null : lacksDesk();
  if (lacks) throw new Error(lacks);
  if (!existsSync(join(env, 'bin/python'))) throw new Error(damagedDesk());
  const home = realpathSync(folder), work = join(home, 'work'), desk = realpathSync(deskCode()), packages = realpathSync(env), python = join(packages, 'bin/python'), own = dirname(dirname(realpathSync(python)));
  const places = { ENV: packages, PYTHON: own, DESK: desk, FOLDER: home, WORK: work }, rules = join(desk, 'lock.sb'), ownRules = join(desk, 'ownlock.sb');
  const run: [string, ...string[]] = [python, '-s', '-P', '-B', join(desk, 'kernel.py'), ownRules, JSON.stringify(places)];
  const { command, args } = hasMacSandbox() ? wrapWithMacSandbox({ profilePath: rules, params: places, run }) : { command: run[0], args: run.slice(1) };
  return {
    command, args,
    // By their way from the working folder: the whole way has the name of the person's account in it.
    // A Mac keeps large blocks that a process let go as the process's own, for the next ones. Of pictures of 50 megapixels that came to several GB that nobody used, and they counted against the limit of the cell. To give them back costs time, so it is done only for large photos.
    env: { PATH: '/usr/bin:/bin', HOME: '.tmp', TMPDIR: '.tmp', LANG: 'en_US.UTF-8', PYTHONUTF8: '1', PYTHONHASHSEED: '0', ...(isForLarge ? { MallocLargeCache: '0' } : {}) },
    cwd: work,
  };
}
