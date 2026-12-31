/** How the desk's Python is started: inside the lock of desktop/python/lock.sb, by real paths, and with nothing of the app's own environment. */
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const DESK = resolve(import.meta.dirname, '../../python');
/** Where desktop/python/setup.sh makes it. */
export const DESK_ENV = resolve(import.meta.dirname, '../../../.tmp/pydesk/env');

export interface LockedPython { readonly command: string; readonly args: readonly string[]; readonly env: Readonly<Record<string, string>>; readonly cwd: string }

/** `folder`: the request's, with `work/.tmp` in it. Without the lock nothing starts. */
export function lockedPython(folder: string, env = DESK_ENV): LockedPython {
  if (process.platform !== 'darwin') throw new Error('The desk has a lock only on macOS, and without the lock it does not open.');
  const python = join(env, 'bin/python');
  if (!existsSync(python)) throw new Error('The desk has no Python yet. Run desktop/python/setup.sh.');
  const home = realpathSync(folder), work = join(home, 'work'), desk = realpathSync(DESK), packages = realpathSync(env), own = dirname(dirname(realpathSync(python)));
  const places = { ENV: packages, PYTHON: own, DESK: desk, FOLDER: home, WORK: work };
  return {
    command: '/usr/bin/sandbox-exec',
    args: [...Object.entries(places).flatMap(([name, path]) => ['-D', `${name}=${path}`]), '-f', join(desk, 'lock.sb'), join(packages, 'bin/python'), '-s', '-P', '-B', join(desk, 'kernel.py')],
    env: { PATH: '/usr/bin:/bin', HOME: work, TMPDIR: join(work, '.tmp'), LANG: 'en_US.UTF-8', PYTHONUTF8: '1', PYTHONHASHSEED: '0' },
    cwd: work,
  };
}
