/** One cell in a Python of its own, and the desk's lock tried from the inside with either hold on it taken away. The tests use it, and the packaged app's own check. */
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { messageReader, writtenMessage } from './frames';
import { lockedPython, type LockedPython } from './lockedPython';

export interface CellSaid { readonly ok: boolean; readonly printed: string; /** The error of the cell, or why nothing started. */ readonly why: string; /** Until the Python was ready, and until the cell was done. */ readonly ms: readonly [ready: number, done: number] }

export function runOneCell({ args, command, cwd, env }: LockedPython, code: string, most = 100_000): Promise<CellSaid> {
  return new Promise((done) => {
    const began = performance.now(), child = spawn(command, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] }), timer = setTimeout(() => child.kill('SIGKILL'), most);
    let ok = false, printed = '', ready = 0, over = 0, why = '';
    const read = messageReader((message) => {
      if (message.is === 'ready') ready = performance.now() - began;
      else if (message.is === 'printed') printed += String(message.text);
      else if (message.is === 'done') { ok = message.ok === true; why = typeof message.why === 'string' ? message.why : ''; over = performance.now() - began; }
    }, () => 0);
    child.stdout.on('data', (piece: Buffer) => { try { read(piece); } catch { child.kill('SIGKILL'); } });
    child.stderr.setEncoding('utf8').on('data', (piece: string) => { why = (why + piece).slice(-2000); });
    child.on('error', ({ message }) => { why = message; });
    child.on('close', () => { clearTimeout(timer); done({ ok, printed, why: why.trim(), ms: [ready, over] }); });
    child.stdin.on('error', () => undefined);
    for (const part of writtenMessage({ is: 'cell', cell: 1, code })) child.stdin.write(part);
    // It ends by itself once it has nothing more to hear.
    child.stdin.end();
  });
}

/** It opens no signed file for writing: without the lock that succeeds, and then macOS ends every process that runs the file. */
export const FORBIDDEN = `
import ctypes, ownlock, os, socket, subprocess, sys
def numbered(name):
    room, size = ctypes.create_string_buffer(4096), ctypes.c_size_t(4096)
    ownlock._told(ownlock.SYSTEM.sysctlbyname(name, room, ctypes.byref(size), None, 0))
def homes():
    ownlock._told(ownlock.SYSTEM.sysctl((ctypes.c_int * 6)(4, 17, 0, 0, 1, 0), 6, None, ctypes.byref(ctypes.c_size_t(0)), None, 0))
def shared():
    at = ownlock.SYSTEM.shmget(0, 4096, 0o1600)
    if at < 0: ownlock._told(at)
    ownlock.SYSTEM.shmctl(at, 0, None)
def tried(name, act):
    try: act()
    except PermissionError: print('refused', name)
    except Exception as error: print('THROUGH', name, error)
    else: print('THROUGH', name)
tried('a server', lambda: socket.socket().bind(('127.0.0.1', 0)))
tried('the network', lambda: socket.create_connection(('192.0.2.1', 443), 2))
tried('a program', lambda: subprocess.run(['/bin/ls']))
tried('a second Python', lambda: os.fork() or os._exit(0))
tried('who uses this Mac', lambda: os.listdir('/Users'))
tried('a file outside', lambda: open(os.path.join(os.getcwd(), '../../outside.txt'), 'w'))
tried('the code of cg', lambda: open(cg.__file__, 'ab'))
tried('a library', lambda: open(np.__file__, 'ab'))
tried('the Python itself', lambda: open(os.path.join(sys.prefix, 'desk-is-ready'), 'ab'))
tried('the number of this Mac', ownlock.read_number_of_mac)
tried('the name of this Mac', ownlock.read_name_of_mac)
tried('the words of another process', ownlock.read_words_of_parent)
tried('the print of this system', lambda: numbered(b'kern.uuid'))
tried('the home network', homes)
tried('memory that outlives it', shared)`;
export const FORBIDDEN_THINGS = FORBIDDEN.match(/^tried\(/gmu)!.length;

export type Hold = 'both' | 'outer alone' | 'own alone' | 'neither' | /** The outer one lets something through, and then macOS takes no second one. */ 'outer with a gap';
/** What a cell says that tries all that is forbidden, by who holds the lock. */
export async function triedLock(holds: readonly Hold[] = ['both', 'outer alone', 'own alone', 'neither', 'outer with a gap'], env?: string): Promise<ReadonlyMap<Hold, CellSaid>> {
  const said = new Map<Hold, CellSaid>();
  for (const hold of holds) {
    const at = realpathSync(mkdtempSync(join(tmpdir(), 'desk-lock-')));
    try {
      const folder = join(at, 'request');
      mkdirSync(join(folder, 'work/.tmp'), { recursive: true });
      const how = lockedPython(folder, env), all = [how.command, ...how.args], python = all.findIndex((one) => one.endsWith('/bin/python')), open = join(folder, 'open.sb');
      writeFileSync(open, '(version 1)(allow default)');
      // The rules by which the Python closes itself in are the last but one thing it is told.
      if (hold === 'outer alone' || hold === 'neither') all.splice(-2, 1, open);
      if (hold === 'outer with a gap') {
        const at = all.indexOf('-f') + 1, gap = join(folder, 'gap.sb');
        writeFileSync(gap, `${readFileSync(all[at]!, 'utf8')}\n(allow iokit-get-properties)`);
        all[at] = gap;
      }
      const [command, ...args] = hold === 'own alone' || hold === 'neither' ? all.slice(python) : all;
      said.set(hold, await runOneCell({ ...how, command: command!, args }, FORBIDDEN));
    } finally { rmSync(at, { recursive: true, force: true }); }
  }
  return said;
}
export const isHeld = ({ ok, printed }: CellSaid): boolean => ok && !printed.includes('THROUGH') && printed.match(/^refused/gmu)?.length === FORBIDDEN_THINGS;
export const isShut = ({ ok, printed, why }: CellSaid): boolean => !ok && printed === '' && why.includes('does not hold');
