/** The guide for whoever writes a program for the desk: desktop/python/guide.py makes it, with the first paragraph of the help of each function of `cg`. It is our own code and runs before any model has said a word, so it needs no lock. */
import { execFile } from 'node:child_process';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { deskEnv } from './lockedPython';

const GUIDE = resolve(import.meta.dirname, '../../python/guide.py');
/** `own`: for somebody who runs the program themselves and is not asked for it. What it says of pictures and of `cg` is the same. */
export async function deskGuide(env = deskEnv(), reader: 'writer' | 'own' = 'writer', signal?: AbortSignal): Promise<string> {
  const { stdout } = await promisify(execFile)(join(env, 'bin/python'), ['-I', '-B', GUIDE, ...(reader === 'own' ? ['own'] : [])], { env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', PYTHONUTF8: '1' }, encoding: 'utf8', ...(signal ? { signal } : {}) });
  return stdout;
}
