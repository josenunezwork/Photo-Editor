import { execFileSync } from 'node:child_process';
import { freemem, totalmem } from 'node:os';

/** The bytes that a new process can have here. Node's own number counts as taken what macOS only keeps until somebody needs the room, and that is most of a Mac in use. */
export function freeMemory(): number {
  try {
    const level = Number(execFileSync('/usr/sbin/sysctl', ['-n', 'kern.memorystatus_level'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }));
    if (level > 0 && level <= 100) return totalmem() * level / 100;
  } catch { /* Not a Mac. */ }
  return freemem();
}
