/** The guide for whoever writes a program for the desk: desktop/python/guide.py makes it from the help of `cg` itself. It is our own code and runs before any model has said a word, so it needs no lock. */
import { execFile } from 'node:child_process';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';

import { deskEnv } from './lockedPython';

const GUIDE = resolve(import.meta.dirname, '../../python/guide.py');
export async function deskGuide(env = deskEnv()): Promise<string> {
  const { stdout } = await promisify(execFile)(join(env, 'bin/python'), ['-I', '-B', GUIDE], { env: { PATH: '/usr/bin:/bin', LANG: 'en_US.UTF-8', PYTHONUTF8: '1' }, encoding: 'utf8' });
  return stdout;
}
