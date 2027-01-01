/** Ends desks from outside by the folder they work in, whatever their cell is at: a cell may run for minutes, and holds its memory as long. */
import { execFile } from 'node:child_process';
import { realpath } from 'node:fs/promises';

/** What a command says, also where it ends with an error because a process is gone already. */
const said = (command: string, ...args: readonly string[]): Promise<string> => new Promise((done) => { execFile(command, args, { env: { LC_ALL: 'C' }, maxBuffer: 2 ** 24, timeout: 5000 }, (_error, text) => { done(text); }); });

/** The processes that this one started and that work in the folder or under it. */
export async function startedIn(folder: string): Promise<readonly number[]> {
  const home = await realpath(folder).catch(() => null), own = (await said('/bin/ps', '-axo', 'pid=,ppid=')).split('\n').flatMap((line) => { const [pid, parent] = line.trim().split(/\s+/u); return pid && parent === process.pid.toString() ? [pid] : []; });
  if (home === null || own.length === 0) return [];
  // Of each: a line `p` with its number, then a line `n` with the folder it works in.
  return (await said('/usr/sbin/lsof', '-a', '-d', 'cwd', '-p', own.join(','), '-Fpn')).split(/^p/mu).flatMap((one) => { const place = /^n(.*)$/mu.exec(one)?.[1]; return place !== undefined && `${place}/`.startsWith(`${home}/`) ? [Number.parseInt(one, 10)] : []; });
}
export async function endPythonsIn(folder: string): Promise<void> {
  for (const pid of await startedIn(folder)) try { process.kill(pid, 'SIGKILL'); } catch { /* It ended by itself. */ }
}
