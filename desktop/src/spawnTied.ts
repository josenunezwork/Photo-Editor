import { spawn, type ChildProcessByStdio, type SpawnOptions } from 'node:child_process';
import type { Readable, Writable } from 'node:stream';

/**
 * macOS tells no command that whoever started it is gone. So a shell stands beside it, in one group with it, and waits at a pipe that only this process
 * holds: however this process ends, the system closes the pipe, and the shell ends the group, politely first. It is there before the command, which then
 * takes the place of the shell that began both. So there is no moment without it, and the number, the output and the end are the command's own.
 */
const TIED = `command -v "$1" >/dev/null 2>&1 || exit 127
( { trap '' HUP INT TERM; read -r _; kill -TERM 0; /bin/sleep 2; kill -KILL 0; } <&3 >/dev/null 2>&1 & )
unset PWD
exec 3<&-
exec "$@"`;
/** What a shell says of a command that is not there. */
const NOT_THERE = 127;

interface TiedOptions<Beside> extends Omit<SpawnOptions, 'detached' | 'shell' | 'stdio'> { readonly stdio: readonly ['pipe', 'pipe', Beside] }
/** `spawn` for a command that costs while it runs, such as `claude`, or that may never end by itself. Nothing of its group outlives it or this process. `signal` ends the whole group, and once it has come nothing is started. */
export function spawnTied<Beside extends 'ignore' | 'inherit' | 'pipe'>(command: string, args: readonly string[], { stdio, ...more }: TiedOptions<Beside>): ChildProcessByStdio<Writable, Readable, Beside extends 'pipe' ? Readable : null> {
  more.signal?.throwIfAborted();
  const child = spawn('/bin/sh', ['-c', TIED, 'tied', command, ...args], { ...more, detached: true, stdio: [...stdio, 'pipe'] }), letGo = (): void => { child.stdio[3]!.destroy(); };
  more.signal?.addEventListener('abort', letGo, { once: true });
  child.once('exit', (code) => {
    more.signal?.removeEventListener('abort', letGo);
    try { process.kill(-child.pid!, 'SIGKILL'); } catch { /* None of them is left. */ }
    // A command that is ended in its first milliseconds may leave a shell that was born a moment too late for this kill. It waits at the pipe, and `close` for the pipe.
    letGo();
    if (code === NOT_THERE) child.emit('error', Object.assign(new Error(`spawn ${command} ENOENT`), { code: 'ENOENT' }));
  });
  return child as ReturnType<typeof spawnTied<Beside>>;
}
