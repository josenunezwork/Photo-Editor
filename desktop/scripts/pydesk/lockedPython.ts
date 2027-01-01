/** How the desk's Python is started: inside the lock of desktop/python/lock.sb, by real paths, and with nothing of the app's own environment. */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const DESK = resolve(import.meta.dirname, '../../python');
/** Where desktop/python/setup.sh makes it (desktop/python/place.txt names the folder for both): one for all working copies, under a print of the list of packages. */
export const deskEnv = (): string => join(homedir(), readFileSync(join(DESK, 'place.txt'), 'utf8').trim(), createHash('sha256').update(readFileSync(join(DESK, 'requirements.txt'))).digest('hex').slice(0, 16));
/** Why the desk cannot open here, or null. How much it is was measured on the wheels for a Mac with Apple's own chip; it changes with requirements.txt. */
export function lacksDesk(): string | null {
  if (process.platform !== 'darwin') return 'The desk has a lock only on macOS, and without the lock it does not open.';
  return existsSync(join(deskEnv(), 'desk-is-ready')) ? null : `Programs need a Python of their own on this Mac, so run this once: sh "${join(DESK, 'setup.sh')}" (it fetches numpy, OpenCV, SciPy, scikit-image, Pillow and psd-tools from PyPI, about 75 MB and 220 MB once unpacked, into ${dirname(deskEnv())}, and needs uv and Python 3.12).`;
}
/** For tests: false where they may be skipped, which is said aloud. With PYDESK_REQUIRED=1 a skip would pass for a proof, so it throws. */
export function canTestDesk(lacks = lacksDesk()): boolean {
  if (lacks === null) return true;
  if (process.env.PYDESK_REQUIRED === '1') throw new Error(`${lacks} PYDESK_REQUIRED=1 asks for these tests.`);
  console.warn(`SKIPPED: ${lacks}`);
  return false;
}

export interface LockedPython { readonly command: string; readonly args: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly cwd: string }

/** `folder`: the request's, with `work/.tmp` in it. Without the lock nothing starts. */
export function lockedPython(folder: string, given?: string): LockedPython {
  const env = given ?? deskEnv(), python = join(env, 'bin/python'), lacks = given && process.platform === 'darwin' ? null : lacksDesk();
  if (lacks) throw new Error(lacks);
  const home = realpathSync(folder), work = join(home, 'work'), desk = realpathSync(DESK), packages = realpathSync(env), own = dirname(dirname(realpathSync(python)));
  const places = { ENV: packages, PYTHON: own, DESK: desk, FOLDER: home, WORK: work };
  return {
    command: '/usr/bin/sandbox-exec',
    args: [...Object.entries(places).flatMap(([name, path]) => ['-D', `${name}=${path}`]), '-f', join(desk, 'lock.sb'), join(packages, 'bin/python'), '-s', '-P', '-B', join(desk, 'kernel.py')],
    // By their way from the working folder: the whole way has the name of the person's account in it.
    env: { PATH: '/usr/bin:/bin', HOME: '.tmp', TMPDIR: '.tmp', LANG: 'en_US.UTF-8', PYTHONUTF8: '1', PYTHONHASHSEED: '0' },
    cwd: work,
  };
}
